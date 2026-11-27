#!/usr/bin/env node
/**
 * server.mjs — Servidor web nativo (cero dependencias npm) para el Screener Europeo
 * y el Playbook de Opciones. Diseñado para ejecutarse tras Cloudflare Tunnel (cloudflared).
 */

import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { runScreener } from "./screener-europa/screener.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadDotEnv() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadDotEnv();

const CFG = {
  host: process.env.HOST || "127.0.0.1",
  port: Number(process.env.PORT || 3080),
  capital: Number(process.env.CAPITAL || 45000),
  rate: Number(process.env.RISK_RATE || 0.025),
  withDax: String(process.env.WITH_DAX || "false").toLowerCase() === "true",
  autoRefreshHourCet: Number(process.env.AUTO_REFRESH_HOUR_CET ?? 19),
  authUser: process.env.AUTH_USER || "",
  authPass: process.env.AUTH_PASS || ""
};

const OUT_DIR = path.join(__dirname, "screener-europa", "output");
const REPORT_JSON_PATH = path.join(OUT_DIR, "latest_report.json");
const REPORT_MD_PATH = path.join(OUT_DIR, "latest_report.md");
const MANUAL_PATH = path.join(__dirname, "manual-operativa-opciones.html");

let isRefreshing = false;
let lastRefreshAt = 0;
let lastAutoRefreshDay = "";

function setSecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "no-referrer");
}

function sendJson(res, status, obj) {
  setSecurityHeaders(res);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(obj));
}

function sendText(res, status, contentType, body) {
  setSecurityHeaders(res);
  res.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function checkBasicAuth(req, res) {
  if (!CFG.authUser || !CFG.authPass) return true;
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Basic ")) {
    const decoded = Buffer.from(auth.slice(6), "base64").toString("utf8");
    const sep = decoded.indexOf(":");
    if (sep >= 0) {
      const user = decoded.slice(0, sep);
      const pass = decoded.slice(sep + 1);
      if (safeEqual(user, CFG.authUser) && safeEqual(pass, CFG.authPass)) {
        return true;
      }
    }
  }
  setSecurityHeaders(res);
  res.writeHead(401, {
    "WWW-Authenticate": 'Basic realm="Screener Opciones Eurex"',
    "Content-Type": "text/plain; charset=utf-8"
  });
  res.end("Autenticación requerida");
  return false;
}

async function ensureReportExists() {
  try {
    const raw = await fsp.readFile(REPORT_JSON_PATH, "utf8");
    return JSON.parse(raw);
  } catch {
    const { report } = await runScreener({
      capital: CFG.capital,
      rate: CFG.rate,
      offline: false,
      withDax: CFG.withDax
    });
    lastRefreshAt = Date.now();
    return report;
  }
}

function getMadridParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    hour12: false
  });
  const map = Object.fromEntries(fmt.formatToParts(date).map(p => [p.type, p.value]));
  return {
    dayKey: `${map.year}-${map.month}-${map.day}`,
    weekday: map.weekday,
    hour: Number(map.hour)
  };
}

function scheduleAutoRefresh() {
  if (!Number.isFinite(CFG.autoRefreshHourCet) || CFG.autoRefreshHourCet < 0) return;
  const timer = setInterval(async () => {
    const { dayKey, weekday, hour } = getMadridParts();
    if (weekday === "Sat" || weekday === "Sun") return;
    if (hour >= CFG.autoRefreshHourCet && lastAutoRefreshDay !== dayKey && !isRefreshing) {
      lastAutoRefreshDay = dayKey;
      isRefreshing = true;
      try {
        await runScreener({
          capital: CFG.capital,
          rate: CFG.rate,
          offline: false,
          withDax: CFG.withDax
        });
        lastRefreshAt = Date.now();
        console.log(`[auto-refresh] EOD actualizado (${dayKey} ${hour}:xx CET)`);
      } catch (err) {
        console.error("[auto-refresh] Error:", err.message);
      } finally {
        isRefreshing = false;
      }
    }
  }, 15 * 60 * 1000);
  timer.unref();
}

function buildPortalHtml() {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Screener OESX · Eurex EOD</title>
<style>
  :root{--bg:#0b1017;--card:#121923;--card2:#182230;--bd:#263447;--tx:#e6edf5;--mu:#93a3b8;--ac:#38bdf8;--ac-ink:#06131f;--ok:#34d399;--wa:#fbbf24;--er:#f87171;color-scheme:dark}
  :root[data-theme="light"]{--bg:#f3f6fa;--card:#fff;--card2:#f8fafd;--bd:#d5dfec;--tx:#111b29;--mu:#526277;--ac:#0369a1;--ac-ink:#fff;--ok:#15803d;--wa:#b45309;--er:#b91c1c;color-scheme:light}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--tx);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
  .wrap{max-width:1180px;margin:0 auto;padding:18px 16px 48px}
  .card{background:var(--card);border:1px solid var(--bd);border-radius:12px;padding:16px;margin-bottom:14px}
  .hdr{display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px}
  .toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .grid4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:14px}
  @media(max-width:860px){.grid4{grid-template-columns:1fr}}
  .kpi{background:var(--card2);border:1px solid var(--bd);border-radius:9px;padding:11px 13px}
  .lbl{font-size:.73rem;color:var(--mu);text-transform:uppercase}.val{font-size:1.05rem;font-weight:700;font-variant-numeric:tabular-nums}
  .pill{display:inline-block;padding:2px 9px;border-radius:999px;font-size:.73rem;font-weight:700;border:1px solid var(--bd)}
  .ok{color:var(--ok)}.wa{color:var(--wa)}.er{color:var(--er)}.ac{color:var(--ac)}.mu{color:var(--mu)}
  .mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
  .btn, a.btn{background:var(--card2);color:var(--tx);border:1px solid var(--bd);padding:7px 12px;border-radius:8px;cursor:pointer;font-weight:600;font-size:.82rem;text-decoration:none;display:inline-flex;align-items:center;gap:5px}
  .btn:hover, a.btn:hover{border-color:var(--ac)}
  .btn-primary{background:var(--ac);border-color:var(--ac);color:var(--ac-ink)}
  .btn:disabled{opacity:.55;cursor:not-allowed}
  input[type="number"]{background:var(--bg);color:var(--tx);border:1px solid var(--bd);border-radius:7px;padding:6px 8px;width:105px;font:inherit}
  .chk-lbl{display:inline-flex;align-items:center;gap:5px;font-size:.82rem;color:var(--mu);cursor:pointer}
  table{width:100%;border-collapse:collapse;font-size:.83rem}
  th,td{padding:8px 9px;border-bottom:1px solid var(--bd);text-align:left;vertical-align:top}
  th{color:var(--mu);font-size:.74rem;text-transform:uppercase}
  .wrap-tbl{overflow-x:auto}
</style>
</head>
<body>
<div class="wrap">
  <div class="card hdr">
    <div>
      <span class="pill ac" id="hdr-badge">SCREENER EUREX EOD · CARGANDO...</span>
      <h1 style="margin:6px 0 3px;font-size:1.35rem" id="hdr-title">Panel Cuantitativo Euro Stoxx 50 (OESX)</h1>
      <p class="mu" style="margin:0;font-size:.82rem">Cierres oficiales Eurex (dSettle) · Black-76 sobre futuro/paridad · Fricción estimada EOD (validar bid/ask en iBroker/DEGIRO antes de operar).</p>
    </div>
    <div class="toolbar">
      <a href="/manual" class="btn">📘 Manual &amp; Calculadoras</a>
      <a href="/api/report.md" download="screener_eurex.md" class="btn">⬇ Informe .MD</a>
      <button type="button" id="themeBtn" class="btn">☀/☾ Tema</button>
    </div>
  </div>

  <div class="card toolbar" style="justify-content:space-between">
    <div class="toolbar">
      <label class="mu" style="font-size:.82rem">Capital (€):
        <input id="inp-cap" type="number" min="5000" step="1000" value="${CFG.capital}" class="mono">
      </label>
      <label class="chk-lbl">
        <input id="inp-dax" type="checkbox" ${CFG.withDax ? "checked" : ""}> Incluir DAX (ODAX)
      </label>
      <button type="button" id="btn-refresh" class="btn btn-primary">↻ Actualizar Eurex ahora</button>
      <button type="button" id="btn-recalc" class="btn">⚡ Recalcular con caché</button>
    </div>
    <span id="status-msg" class="mu" style="font-size:.8rem"></span>
  </div>

  <div id="app"></div>
</div>

<script>
const statusCls = s => s === "PASS" ? "ok" : (s === "CAUTION" ? "wa" : "er");

document.getElementById("themeBtn").onclick = () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
};

function renderReport(R) {
  const m = R.macro;
  const curveCls = m.curveState === "BACKWARDATION" ? "er" : (m.curveState === "CONTANGO" ? "ok" : "wa");
  document.getElementById("hdr-badge").textContent = "SCREENER EUREX (" + R.sourceMode + ") · SESIÓN " + R.busDate;
  document.getElementById("hdr-title").textContent = R.params.withDax
    ? "Panel Cuantitativo Euro Stoxx 50 (OESX) & DAX (ODAX)"
    : "Panel Cuantitativo Euro Stoxx 50 (OESX)";
  document.getElementById("inp-cap").value = R.params.capital;
  document.getElementById("inp-dax").checked = !!R.params.withDax;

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
  \`).join("") || '<tr><td colspan="11" class="mu">Ningún candidato superó los filtros sin veto hoy. Decisión recomendada: mantener liquidez.</td></tr>';

  const rejRows = R.rejected.map(c => \`
    <li><strong>\${c.underlying} \${c.type}</strong> (<code class="mono">\${c.legsDesc}</code>, \${c.dte}d): <span class="er">\${c.blockers.join(" | ")}</span></li>
  \`).join("") || '<li class="mu">Sin descartes por bloqueantes duros.</li>';

  document.getElementById("app").innerHTML = \`
    <div class="grid4">
      <div class="kpi"><div class="lbl">VSTOXX (V2TX)</div><div class="val">\${m.v2tx}%</div><div class="mu" style="font-size:.76rem">IVR \${m.ivRank52w}% · IVP \${m.ivPct52w}% (52s)</div></div>
      <div class="kpi"><div class="lbl">Curva Futuros FVS</div><div class="val \${curveCls}">\${m.curveState}</div><div class="mu mono" style="font-size:.76rem">FVS1 \${m.fvs1?.settle ?? "—"} · FVS2 \${m.fvs2?.settle ?? "—"}</div></div>
      <div class="kpi"><div class="lbl">Régimen Volatilidad</div><div class="val">\${m.volRegime}</div><div class="mu" style="font-size:.76rem">Dato STOXX: \${m.v2txDate}</div></div>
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
}

async function loadInitial() {
  const res = await fetch("/api/report");
  const data = await res.json();
  renderReport(data);
  document.getElementById("status-msg").textContent = "Generado: " + new Date(data.generatedAt).toLocaleString("es-ES");
}

async function triggerRefresh(offline) {
  const b1 = document.getElementById("btn-refresh");
  const b2 = document.getElementById("btn-recalc");
  const msg = document.getElementById("status-msg");
  b1.disabled = true; b2.disabled = true;
  msg.textContent = offline ? "Recalculando desde caché..." : "Descargando Eurex + STOXX + Yahoo...";
  try {
    const cap = Number(document.getElementById("inp-cap").value) || 45000;
    const dax = document.getElementById("inp-dax").checked ? "1" : "0";
    const res = await fetch("/api/refresh?capital=" + encodeURIComponent(cap) + "&withDax=" + dax + "&offline=" + (offline ? "1" : "0"), { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
    renderReport(data);
    msg.textContent = "Actualizado: " + new Date(data.generatedAt).toLocaleString("es-ES");
  } catch (err) {
    msg.textContent = "Aviso: " + err.message;
  } finally {
    b1.disabled = false; b2.disabled = false;
  }
}

document.getElementById("btn-refresh").onclick = () => triggerRefresh(false);
document.getElementById("btn-recalc").onclick = () => triggerRefresh(true);
loadInitial().catch(e => {
  document.getElementById("status-msg").textContent = "Error cargando informe: " + e.message;
});
</script>
</body>
</html>`;
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const pathname = url.pathname;

      if (pathname === "/health" && req.method === "GET") {
        let meta = {};
        try {
          const r = JSON.parse(await fsp.readFile(REPORT_JSON_PATH, "utf8"));
          meta = { busDate: r.busDate, generatedAt: r.generatedAt, capital: r.params?.capital };
        } catch {}
        return sendJson(res, 200, { status: "ok", ...meta, isRefreshing });
      }

      if (!checkBasicAuth(req, res)) return;

      if (pathname === "/" && req.method === "GET") {
        return sendText(res, 200, "text/html; charset=utf-8", buildPortalHtml());
      }

      if (pathname === "/manual" && req.method === "GET") {
        const html = await fsp.readFile(MANUAL_PATH, "utf8");
        const navBar = '<div style="background:#121923;border-bottom:1px solid #263447;padding:8px 16px;font:13px system-ui,sans-serif;display:flex;justify-content:space-between;align-items:center"><a href="/" style="color:#38bdf8;text-decoration:none;font-weight:700">← Volver al Screener Eurex (OESX)</a><span style="color:#93a3b8">Manual &amp; Calculadoras de Operativa</span></div>';
        const patched = html.replace(/<body([^>]*)>/i, `<body$1>${navBar}`);
        return sendText(res, 200, "text/html; charset=utf-8", patched);
      }

      if (pathname === "/api/report" && req.method === "GET") {
        const report = await ensureReportExists();
        return sendJson(res, 200, report);
      }

      if (pathname === "/api/report.md" && req.method === "GET") {
        await ensureReportExists();
        const md = await fsp.readFile(REPORT_MD_PATH, "utf8");
        return sendText(res, 200, "text/markdown; charset=utf-8", md);
      }

      if (pathname === "/api/refresh" && req.method === "POST") {
        if (isRefreshing) {
          return sendJson(res, 409, { error: "Ya hay una actualización en curso." });
        }
        const offline = url.searchParams.get("offline") === "1" || url.searchParams.get("offline") === "true";
        const elapsed = Date.now() - lastRefreshAt;
        if (!offline && elapsed < 30000) {
          const waitSec = Math.ceil((30000 - elapsed) / 1000);
          return sendJson(res, 429, { error: `Espera ${waitSec}s antes de volver a consultar Eurex en vivo (o usa Recalcular con caché).` });
        }
        const capitalParam = Number(url.searchParams.get("capital"));
        const capital = Number.isFinite(capitalParam) && capitalParam >= 1000 ? capitalParam : CFG.capital;
        const withDaxParam = url.searchParams.get("withDax");
        const withDax = withDaxParam === null ? CFG.withDax : (withDaxParam === "1" || withDaxParam === "true");

        isRefreshing = true;
        try {
          const { report } = await runScreener({
            capital,
            rate: CFG.rate,
            offline,
            withDax
          });
          if (!offline) lastRefreshAt = Date.now();
          return sendJson(res, 200, report);
        } finally {
          isRefreshing = false;
        }
      }

      return sendJson(res, 404, { error: "Ruta no encontrada" });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || "Error interno" });
    }
  });
}

if (path.resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  const server = createServer();
  server.listen(CFG.port, CFG.host, () => {
    console.log(`Screener Opciones escuchando en http://${CFG.host}:${CFG.port} (capital=${CFG.capital} EUR, withDax=${CFG.withDax})`);
  });
  scheduleAutoRefresh();
}
