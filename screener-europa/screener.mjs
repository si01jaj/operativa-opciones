#!/usr/bin/env node
/**
 * screener.mjs — CLI principal del Screener Europeo (Opción 1: Coste 0 €)
 * Fuentes: Eurex Official Statistics JSON + STOXX V2TX + Yahoo Finance (HV20).
 * Uso:
 *   node screener.mjs --capital 45000 --rate 0.025
 *   node screener.mjs --capital 45000 --offline
 *   node screener.mjs --with-dax
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchMarketSnapshot, loadCachedSnapshot } from "./lib/eurex_fetcher.mjs";
import { analyzeMacroRegime, enrichUnderlying, scanStrategies } from "./lib/strategy_scanner.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseCli(argv) {
  const args = { capital: 45000, rate: 0.025, offline: false, json: false, withDax: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--offline") args.offline = true;
    else if (a === "--json") args.json = true;
    else if (a === "--with-dax") args.withDax = true;
    else if (a === "--capital" && argv[i + 1]) args.capital = Number(argv[++i]);
    else if (a === "--rate" && argv[i + 1]) args.rate = Number(argv[++i]);
  }
  return args;
}

function buildMarkdownReport(report) {
  const { macro, underlyings, approved, rejected, params } = report;
  const universeLabel = report.params.withDax ? "Euro Stoxx 50 (OESX) & DAX (ODAX)" : "Euro Stoxx 50 (OESX)";
  const lines = [];
  lines.push(`# 🇪🇺 Screener Diario ${universeLabel} (EOD Coste 0 €) — Sesión ${report.busDate}`);
  lines.push("");
  lines.push(`> **Nota de fuente EOD:** Precios de liquidación oficial (*dSettle*) de Eurex del cierre \`${report.busDateLabel}\` con estimación conservadora de horquilla/comisiones. **Verificar siempre el *bid/ask* real en iBroker/DEGIRO antes de enviar orden límite combo.**`);
  lines.push("");
  lines.push("## 1. Semáforo Macro Eurozona (VSTOXX & Prisma)");
  lines.push(`- **VSTOXX (V2TX):** \`${macro.v2tx}%\` (${macro.v2txDate}) · **IV Rank 52w:** \`${macro.ivRank52w}%\` · **IV Percentile 52w:** \`${macro.ivPct52w}%\` *(Rango 52s: ${macro.min52w}% – ${macro.max52w}%)*`);
  lines.push(`- **Curva Futuros VSTOXX (FVS):** ${macro.fvs1 ? `FVS1 (${macro.fvs1.date}, ${macro.fvs1.dte}d) = \`${macro.fvs1.settle}\`` : "N/D"} | ${macro.fvs2 ? `FVS2 (${macro.fvs2.date}, ${macro.fvs2.dte}d) = \`${macro.fvs2.settle}\`` : "N/D"} → **${macro.curveState}**`);
  lines.push(`- **Régimen y Techo Garantías Prisma:** \`${macro.volRegime}\` → Máximo **${macro.maxPrismaPct}%** de \`${params.capital.toLocaleString("es-ES")} €\` sobre liquidez neta (mantener ≥ ${100 - macro.maxPrismaPct}% libre).`);
  lines.push("");
  lines.push("## 2. Superficie de Volatilidad Calculada (Black-76 sobre Futuro / Paridad)");
  lines.push("| Índice | Contado | Tendencia | HV20 / HV30 | Vencimiento (DTE) | Futuro Ref. | IV ATM | Skew 25d | VRP (IV−HV20) | Mov. Impl. ±1σ | Vol Forward |");
  lines.push("|---|---|---|---|---|---|---|---|---|---|---|");

  for (const u of underlyings) {
    u.chains.forEach((ch, idx) => {
      const fwTxt = idx === 0 && u.forwardTerm
        ? `${u.forwardTerm.forwardVolPct ?? "INV"}% (Vega ${u.forwardTerm.vegaRatio}×)`
        : "—";
      lines.push(
        `| **${u.code}** (${u.mult}€) | ${u.spotClose} | ${u.hist.trend} | ${u.hist.hv20}% / ${u.hist.hv30}% | ${ch.expiry.date} (${ch.expiry.dte}d) | ${ch.forward} (${ch.forwardSource}) | **${ch.atmIV}%** | ${ch.skew25d ?? "—"} pts | ${ch.vrpPts >= 0 ? "+" : ""}${ch.vrpPts} pts | ±${ch.impliedMove1SD} (±${ch.impliedMovePct}%) | ${fwTxt} |`
      );
    });
  }

  lines.push("");
  lines.push("## 3. Candidatos Aprobados / En Observación");
  if (approved.length === 0) {
    lines.push("No hay estructuras que pasen sin bloqueos el filtro cuantitativo hoy. **Decisión recomendada: NO OPERAR / Liquidez en EUR.**");
  } else {
    lines.push("| # | Estado | Activo | Estrategia | Vto (DTE) | Patas | Créd/Déb (€) | Riesgo Máx (€ / %) | WR Exig. (TP50) | Fricción | Score |");
    lines.push("|---|---|---|---|---|---|---|---|---|---|---|");
    approved.forEach((c, i) => {
      const priceTxt = c.category === "DEBIT" || c.category === "CALENDAR" ? `Déb ${c.netPriceEur}€` : `Créd ${c.netPriceEur}€`;
      const wrTxt = c.earlyExitRequiredWR ? `${c.earlyExitRequiredWR}%` : "N/A";
      lines.push(`| ${i + 1} | **${c.status}** | ${c.underlying} | ${c.type} | ${c.expiry} (${c.dte}d) | \`${c.legsDesc}\` | ${priceTxt} (×${c.qty}) | ${c.maxLossEur}€ (${c.riskPctCapital}%) | ${wrTxt} | ${c.frictionPct}% | **${c.score}** |`);
    });
    lines.push("");
    lines.push("### Detalle Operativo");
    approved.forEach((c, i) => {
      lines.push(`- **#${i + 1} ${c.underlying} — ${c.type} (\`${c.legsDesc}\`, ${c.dte} DTE, Score ${c.score}/100):**`);
      lines.push(`  - *Tesis y Edge:* ${c.thesis}. ${c.edgeNote}.`);
      lines.push(`  - *Greeks netos:* Δ \`${c.netDelta}\` | Θ \`${c.netThetaEur} €/día\` | ν \`${c.netVegaEur} €/pt IV\` | OI mín pata: \`${c.minOI}\`.`);
      lines.push(`  - *Gestión:* TP al 50% del crédito (o 20–30% en BWB/Calendar) o salida por tiempo a 21 DTE.${c.warnings.length ? ` ⚠ **Alertas:** ${c.warnings.join(" ")}` : ""}`);
    });
  }

  lines.push("");
  lines.push("## 4. Estructuras Descartadas por Control Cuantitativo (Veto Automático)");
  if (rejected.length === 0) {
    lines.push("Ninguna estructura evaluada fue vetada por bloqueantes duros.");
  } else {
    rejected.forEach(c => {
      lines.push(`- **${c.underlying} ${c.type}** (\`${c.legsDesc}\`, ${c.dte}d): ${c.blockers.join(" | ")}`);
    });
  }

  return lines.join("\n");
}

function buildHtmlDashboard(report) {
  const safeJson = JSON.stringify(report).replace(/<\/script/gi, "<\\/script");
  const universeTitle = report.params.withDax ? "Euro Stoxx 50 (OESX) &amp; DAX (ODAX)" : "Euro Stoxx 50 (OESX)";
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Screener Europeo ${report.params.withDax ? "OESX + ODAX" : "OESX"} — ${report.busDate}</title>
<style>
  :root{--bg:#0b1017;--card:#121923;--card2:#182230;--bd:#263447;--tx:#e6edf5;--mu:#93a3b8;--ac:#38bdf8;--ok:#34d399;--wa:#fbbf24;--er:#f87171;color-scheme:dark}
  :root[data-theme="light"]{--bg:#f3f6fa;--card:#fff;--card2:#f8fafd;--bd:#d5dfec;--tx:#111b29;--mu:#526277;--ac:#0369a1;--ok:#15803d;--wa:#b45309;--er:#b91c1c;color-scheme:light}
  *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
  .wrap{max-width:1180px;margin:0 auto;padding:18px 16px 40px}
  .card{background:var(--card);border:1px solid var(--bd);border-radius:12px;padding:16px;margin-bottom:14px}
  .grid4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
  .grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  @media(max-width:860px){.grid4,.grid2{grid-template-columns:1fr}}
  .kpi{background:var(--card2);border:1px solid var(--bd);border-radius:9px;padding:10px 12px}
  .lbl{font-size:.73rem;color:var(--mu);text-transform:uppercase}.val{font-size:1.05rem;font-weight:700;font-variant-numeric:tabular-nums}
  .pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:.73rem;font-weight:700;border:1px solid var(--bd)}
  .ok{color:var(--ok)}.wa{color:var(--wa)}.er{color:var(--er)}.ac{color:var(--ac)}.mu{color:var(--mu)}
  .mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
  table{width:100%;border-collapse:collapse;font-size:.82rem}th,td{padding:8px 9px;border-bottom:1px solid var(--bd);text-align:left;vertical-align:top}
  th{color:var(--mu);font-size:.74rem;text-transform:uppercase}
  .wrap-tbl{overflow-x:auto}
  button{background:var(--card2);color:var(--tx);border:1px solid var(--bd);padding:6px 11px;border-radius:7px;cursor:pointer;font-weight:600;font-size:.8rem}
  .hdr{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px}
</style>
</head>
<body>
<div class="wrap">
  <div class="card hdr">
    <div>
      <span class="pill ac">SCREENER EUREX EOD (0 €) · SESIÓN ${report.busDate}</span>
      <h1 style="margin:6px 0 2px;font-size:1.35rem">Panel Cuantitativo ${universeTitle}</h1>
      <p class="mu" style="margin:0;font-size:.82rem">Cierres oficiales Eurex (dSettle) · Black-76 sobre futuro/paridad · Fricción estimada EOD (validar bid/ask en iBroker/DEGIRO antes de operar).</p>
    </div>
    <button type="button" id="themeBtn">☀/☾ Tema</button>
  </div>
  <div id="app"></div>
</div>
<script>
const R = ${safeJson};
document.getElementById("themeBtn").onclick = () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
};
const m = R.macro;
const statusCls = s => s === "PASS" ? "ok" : (s === "CAUTION" ? "wa" : "er");
const curveCls = m.curveState === "BACKWARDATION" ? "er" : (m.curveState === "CONTANGO" ? "ok" : "wa");

const surfRows = R.underlyings.flatMap(u => u.chains.map((ch, idx) => \`
  <tr>
    <td><strong>\${u.code}</strong> (\${u.mult}€)</td>
    <td class="mono">\${u.spotClose} <span class="mu">(\${u.hist.trend})</span></td>
    <td class="mono">\${u.hist.hv20}% / \${u.hist.hv30}%</td>
    <td class="mono">\${ch.expiry.date} (\${ch.expiry.dte}d)</td>
    <td class="mono">\${ch.forward} <span class="mu" style="font-size:.74rem">\${ch.forwardSource}</span></td>
    <td class="mono"><strong>\${ch.atmIV}%</strong></td>
    <td class="mono">\${ch.skew25d ?? "—"} pts</td>
    <td class="mono \${ch.vrpPts >= 2 ? 'ok' : (ch.vrpPts < 0 ? 'er' : 'wa')}">\${ch.vrpPts >= 0 ? '+' : ''}\${ch.vrpPts} pts</td>
    <td class="mono">±\${ch.impliedMove1SD} (±\${ch.impliedMovePct}%)</td>
    <td class="mono">\${idx === 0 && u.forwardTerm ? (u.forwardTerm.forwardVolPct ?? 'INV') + '% (' + u.forwardTerm.vegaRatio + '×)' : '—'}</td>
  </tr>
\`)).join("");

const candRows = R.approved.map((c, i) => \`
  <tr>
    <td class="mono">\${i + 1}</td>
    <td><span class="pill \${statusCls(c.status)}">\${c.status}</span></td>
    <td><strong>\${c.underlying}</strong></td>
    <td><strong>\${c.type}</strong><div class="mu mono" style="font-size:.75rem">\${c.legsDesc}</div></td>
    <td class="mono">\${c.expiry} (\${c.dte}d)</td>
    <td class="mono">\${c.category === "DEBIT" || c.category === "CALENDAR" ? "Déb " : "Créd "}\${c.netPriceEur}€ (×\${c.qty})</td>
    <td class="mono">\${c.maxLossEur}€ (\${c.riskPctCapital}%)</td>
    <td class="mono">\${c.earlyExitRequiredWR ? c.earlyExitRequiredWR + "%" : "—"}</td>
    <td class="mono">\${c.frictionPct}%</td>
    <td class="mono">Δ \${c.netDelta} · Θ \${c.netThetaEur}€ · ν \${c.netVegaEur}€</td>
    <td class="mono"><strong>\${c.score}</strong></td>
  </tr>
  <tr><td colspan="11" class="mu" style="font-size:.78rem;padding-top:2px">
    <strong>Tesis:</strong> \${c.thesis}. \${c.edgeNote}.
    \${c.warnings.length ? '<span class="wa"> ⚠ ' + c.warnings.join(' ') + '</span>' : ''}
  </td></tr>
\`).join("") || '<tr><td colspan="11" class="mu">Ningún candidato superó los filtros sin veto hoy. Mantener liquidez.</td></tr>';

const rejRows = R.rejected.map(c => \`
  <li><strong>\${c.underlying} \${c.type}</strong> (<code class="mono">\${c.legsDesc}</code>, \${c.dte}d): <span class="er">\${c.blockers.join(" | ")}</span></li>
\`).join("") || '<li class="mu">Sin descartes por bloqueantes duros.</li>';

document.getElementById("app").innerHTML = \`
  <div class="grid4" style="margin-bottom:14px">
    <div class="kpi"><div class="lbl">VSTOXX (V2TX)</div><div class="val">\${m.v2tx}%</div><div class="mu" style="font-size:.76rem">IVR \${m.ivRank52w}% · IVP \${m.ivPct52w}% (52s)</div></div>
    <div class="kpi"><div class="lbl">Curva Futuros FVS</div><div class="val \${curveCls}">\${m.curveState}</div><div class="mu mono" style="font-size:.76rem">FVS1 \${m.fvs1?.settle ?? "—"} · FVS2 \${m.fvs2?.settle ?? "—"}</div></div>
    <div class="kpi"><div class="lbl">Régimen Volatilidad</div><div class="val">\${m.volRegime}</div><div class="mu" style="font-size:.76rem">Fecha dato: \${m.v2txDate}</div></div>
    <div class="kpi"><div class="lbl">Techo Garantías Prisma</div><div class="val ac">Máx \${m.maxPrismaPct}% BP</div><div class="mu" style="font-size:.76rem">Capital ref: \${R.params.capital.toLocaleString("es-ES")} €</div></div>
  </div>
  <div class="card">
    <h2 style="margin:0 0 10px;font-size:1.05rem">Superficie Implícita Black-76 &amp; Volatilidad Realizada</h2>
    <div class="wrap-tbl"><table><thead><tr><th>Índice</th><th>Spot / Tendencia</th><th>HV20 / HV30</th><th>Vencimiento</th><th>Ref. Futuro</th><th>IV ATM</th><th>Skew 25d</th><th>VRP (IV−HV20)</th><th>Mov. Impl. ±1σ</th><th>Vol Forward</th></tr></thead><tbody>\${surfRows}</tbody></table></div>
  </div>
  <div class="card">
    <h2 style="margin:0 0 10px;font-size:1.05rem">Candidatos Evaluados (\${R.approved.length})</h2>
    <div class="wrap-tbl"><table><thead><tr><th>#</th><th>Estado</th><th>Activo</th><th>Estrategia</th><th>Vto</th><th>Prima</th><th>Riesgo Máx</th><th>WR (TP50)</th><th>Fricción</th><th>Greeks Netos</th><th>Score</th></tr></thead><tbody>\${candRows}</tbody></table></div>
  </div>
  <div class="card">
    <h2 style="margin:0 0 8px;font-size:1.05rem">Estructuras Vetadas Automáticamente (\${R.rejected.length})</h2>
    <ul style="margin:0;padding-left:18px;font-size:.82rem">\${rejRows}</ul>
  </div>
\`;
</script>
</body>
</html>`;
}

export async function runScreener({
  capital = 45000,
  rate = 0.025,
  offline = false,
  withDax = false
} = {}) {
  const snapshot = offline
    ? await loadCachedSnapshot(__dirname)
    : await fetchMarketSnapshot(__dirname, { includeDax: withDax });

  const macro = analyzeMacroRegime(snapshot);
  const selectedKeys = withDax
    ? Object.keys(snapshot.underlyings || {})
    : ["OESX"].filter(k => snapshot.underlyings?.[k]);
  const underlyings = selectedKeys.map(k => enrichUnderlying(snapshot.underlyings[k], rate));

  const allCandidates = underlyings.flatMap(u => scanStrategies(u, macro, capital));
  const approved = allCandidates
    .filter(c => c.status !== "REJECT")
    .sort((a, b) => b.score - a.score);
  const rejected = allCandidates
    .filter(c => c.status === "REJECT")
    .sort((a, b) => b.score - a.score);

  const report = {
    generatedAt: new Date().toISOString(),
    sourceMode: offline ? "OFFLINE_CACHE" : "LIVE_EOD",
    busDate: snapshot.busDate,
    busDateLabel: snapshot.busDateLabel,
    params: { capital, riskFreeRate: rate, withDax },
    macro,
    underlyings: underlyings.map(u => ({
      code: u.code,
      name: u.name,
      mult: u.mult,
      spotClose: u.spotClose,
      putCallRatio: u.putCallRatio,
      hist: u.hist,
      forwardTerm: u.forwardTerm,
      chains: u.chains.map(c => ({
        expiry: c.expiry,
        forward: c.forward,
        forwardSource: c.forwardSource,
        atmStrike: c.atmStrike,
        atmIV: c.atmIV,
        put25dIV: c.put25dIV,
        call25dIV: c.call25dIV,
        skew25d: c.skew25d,
        vrpPts: c.vrpPts,
        impliedMove1SD: c.impliedMove1SD,
        impliedMovePct: c.impliedMovePct,
        nearMoneyCount: c.nearMoneyCount,
        nearMoneyNullCount: c.nearMoneyNullCount
      }))
    })),
    approved,
    rejected
  };

  const outDir = path.join(__dirname, "output");
  await fs.mkdir(outDir, { recursive: true });
  const markdown = buildMarkdownReport(report);
  const html = buildHtmlDashboard(report);

  await Promise.all([
    fs.writeFile(path.join(outDir, "latest_report.json"), JSON.stringify(report, null, 2), "utf8"),
    fs.writeFile(path.join(outDir, "latest_report.md"), markdown, "utf8"),
    fs.writeFile(path.join(outDir, "dashboard_europa.html"), html, "utf8")
  ]);

  return { report, markdown, html, outDir };
}

async function main() {
  const args = parseCli(process.argv);
  const { report, outDir } = await runScreener({
    capital: args.capital,
    rate: args.rate,
    offline: args.offline,
    withDax: args.withDax
  });
  const { macro, approved, rejected } = report;

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`\n=== SCREENER EUROPA (${report.sourceMode}) · Sesión ${report.busDate} ===`);
  console.log(`VSTOXX: ${macro.v2tx}% (IVR ${macro.ivRank52w}% / IVP ${macro.ivPct52w}%) | Curva FVS: ${macro.curveState} | Techo Prisma: ${macro.maxPrismaPct}%`);
  for (const u of report.underlyings) {
    const c0 = u.chains[0];
    console.log(
      `${u.code}: Spot ${u.spotClose} (${u.hist.trend}) | HV20 ${u.hist.hv20}% | ` +
      (c0 ? `Front ${c0.expiry.date} (${c0.expiry.dte}d): IV ATM ${c0.atmIV}% | Skew25d ${c0.skew25d} | VRP ${c0.vrpPts} | Nulls ATM±5%: ${c0.nearMoneyNullCount}/${c0.nearMoneyCount}` : "sin cadenas")
    );
  }
  console.log(`\nAprobados / Observación: ${approved.length} | Vetados: ${rejected.length}`);
  approved.slice(0, 6).forEach((c, i) => {
    console.log(
      `  ${i + 1}. [${c.status} ${c.score}] ${c.underlying} ${c.type} (${c.legsDesc}, ${c.dte}d) -> ` +
      `Riesgo ${c.maxLossEur}€ (${c.riskPctCapital}%) | Fricción ${c.frictionPct}%`
    );
  });
  console.log(`\nArchivos generados en: ${outDir}\n`);
}

if (path.resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error("ERROR EN SCREENER:", err.message);
    process.exit(1);
  });
}
