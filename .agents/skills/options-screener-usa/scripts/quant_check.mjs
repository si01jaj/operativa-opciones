#!/usr/bin/env node
/**
 * quant_check.mjs — Validador cuantitativo sin dependencias para Screener de Opciones.
 * Modos soportados:
 *   1) spread  : Credit Spread / Iron Condor (ratio crédito/ancho, WR salida anticipada vs vencimiento, fricción, riesgo cartera)
 *   2) debit   : Vertical Debit Spread (ratio débito/ancho, asimetría R:R neta, fricción, riesgo cartera)
 *   3) bwb     : Broken-Wing Butterfly a crédito (riesgo en ala rota, asimetría, riesgo cartera)
 *   4) forward : Volatilidad Forward entre T1 y T2, Implied Move ±1σ, VRP y ratio de Vega
 */

function parseArgs(argv) {
  const mode = argv[2] || "help";
  const opts = {};
  for (let i = 3; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
      opts[key] = isNaN(Number(val)) ? val : Number(val);
    }
  }
  return { mode, opts };
}

function round(n, d = 2) {
  return Number(Number(n).toFixed(d));
}

function checkSpread(o) {
  const type = o.type || "vertical";
  const width = Number(o.width ?? 5);
  const credit = Number(o.credit ?? 1.5);
  const mult = Number(o.mult ?? 100);
  const qty = Number(o.qty ?? 1);
  const capital = Number(o.capital ?? 30000);
  const delta = Number(o.delta ?? 0.28);
  const tpPct = Number(o.tp ?? 50) / 100;
  const slMult = Number(o.sl ?? 1.5);
  const cost = Number(o.cost ?? 4); // coste ida+vuelta por spread en moneda de la cuenta

  const blockers = [];
  const warnings = [];

  if (width <= 0 || credit <= 0 || credit >= width) {
    return { status: "REJECT", error: `Crédito (${credit}) debe ser > 0 y menor que el ancho (${width}).` };
  }

  const creditWidthPct = (credit / width) * 100;
  const maxSingleLoss = (width - credit) * mult + cost;
  const maxLossTotal = maxSingleLoss * qty;
  const riskPctCapital = (maxLossTotal / capital) * 100;
  const frictionPct = (cost / (credit * mult)) * 100;

  const expBreakevenWR = ((width - credit) / width) * 100;
  const avgWinNet = Math.max(0.01, credit * tpPct * mult - cost);
  const rawEarlyLoss = credit * slMult * mult + cost;
  const avgLossNet = Math.min(rawEarlyLoss, maxSingleLoss);
  const earlyExitRequiredWR = (avgLossNet / (avgWinNet + avgLossNet)) * 100;
  const approxOTMProb = (1 - delta) * 100;

  if (riskPctCapital > 2.5) {
    blockers.push(`Riesgo máximo (${round(riskPctCapital)}%) supera el límite prudente por operación (2.5%). Reduce contratos o ancho.`);
  }
  if (frictionPct > 8.0) {
    blockers.push(`Fricción ida+vuelta (${round(frictionPct)}%) supera el máximo admisible (8% del crédito). Horquilla/comisión excesiva.`);
  }
  if (rawEarlyLoss > maxSingleLoss) {
    warnings.push(`El stop configurado (${slMult}x crédito = ${round(rawEarlyLoss)}) supera la pérdida máxima real del spread (${round(maxSingleLoss)}): stop inalcanzable salvo mala horquilla.`);
  }
  if (creditWidthPct > delta * 100 + 8) {
    warnings.push(`Crédito/Ancho (${round(creditWidthPct)}%) anormalmente alto frente a |Delta| (${round(delta * 100)}%): revisar ex-dividendo, evento binario o cotización ilíquida.`);
  }
  if (creditWidthPct < 18 && delta >= 0.25) {
    warnings.push(`Crédito/Ancho pobre (${round(creditWidthPct)}%) para el delta asumido (${delta}): valorar estructura a débito.`);
  }

  return {
    status: blockers.length > 0 ? "REJECT" : (warnings.length > 0 ? "CAUTION" : "PASS"),
    mode: "spread",
    structure: type,
    metrics: {
      creditWidthPct: round(creditWidthPct),
      maxLossTotal: round(maxLossTotal),
      riskPctCapital: round(riskPctCapital),
      frictionPctOfCredit: round(frictionPct),
      expirationBinaryBreakevenWR: round(expBreakevenWR),
      earlyExitRequiredWR: round(earlyExitRequiredWR),
      approxProbOTMByDelta: round(approxOTMProb)
    },
    blockers,
    warnings
  };
}

function checkDebit(o) {
  const width = Number(o.width ?? 5);
  const debit = Number(o.debit ?? 2.1);
  const mult = Number(o.mult ?? 100);
  const qty = Number(o.qty ?? 1);
  const capital = Number(o.capital ?? 30000);
  const cost = Number(o.cost ?? 4);

  const blockers = [];
  const warnings = [];

  if (width <= 0 || debit <= 0 || debit >= width) {
    return { status: "REJECT", error: `Débito (${debit}) debe ser > 0 y menor que el ancho (${width}).` };
  }

  const debitWidthPct = (debit / width) * 100;
  const maxLossTotal = (debit * mult + cost) * qty;
  const maxProfitTotal = ((width - debit) * mult - cost) * qty;
  const rewardRiskNet = maxProfitTotal / maxLossTotal;
  const riskPctCapital = (maxLossTotal / capital) * 100;
  const frictionPct = (cost / (debit * mult)) * 100;

  if (riskPctCapital > 2.5) blockers.push(`Riesgo total (${round(riskPctCapital)}%) excede 2.5% de la cartera.`);
  if (debitWidthPct > 55) warnings.push(`Débito/Ancho elevado (${round(debitWidthPct)}%): pagas más del 55% del ancho, reduciendo asimetría R:R (${round(rewardRiskNet)}:1).`);
  if (frictionPct > 8.0) blockers.push(`Fricción (${round(frictionPct)}%) superior al 8% del débito.`);

  return {
    status: blockers.length > 0 ? "REJECT" : (warnings.length > 0 ? "CAUTION" : "PASS"),
    mode: "debit",
    metrics: {
      debitWidthPct: round(debitWidthPct),
      maxLossTotal: round(maxLossTotal),
      maxProfitNetTotal: round(maxProfitTotal),
      rewardToRiskNet: round(rewardRiskNet),
      riskPctCapital: round(riskPctCapital),
      frictionPctOfDebit: round(frictionPct)
    },
    blockers,
    warnings
  };
}

function checkBWB(o) {
  const narrowWing = Number(o.narrow ?? 10);
  const brokenWing = Number(o.broken ?? 15);
  const credit = Number(o.credit ?? 0.8); // positivo = crédito recibido
  const mult = Number(o.mult ?? 100);
  const qty = Number(o.qty ?? 1);
  const capital = Number(o.capital ?? 30000);
  const cost = Number(o.cost ?? 6);

  const blockers = [];
  const warnings = [];

  if (brokenWing <= narrowWing) {
    return { status: "REJECT", error: `El ala rota (${brokenWing}) debe ser más ancha que el ala estrecha (${narrowWing}).` };
  }

  const maxRiskPoints = (brokenWing - narrowWing) - credit;
  const maxLossTotal = Math.max(0, maxRiskPoints * mult + cost) * qty;
  const maxTentProfitTotal = ((narrowWing + credit) * mult - cost) * qty;
  const riskPctCapital = (maxLossTotal / capital) * 100;

  if (credit < 0) warnings.push(`BWB abierto por débito (${credit}): pierdes la ventaja de riesgo cero en el lado no roto.`);
  if (riskPctCapital > 2.5) blockers.push(`Riesgo en el ala rota (${round(riskPctCapital)}%) supera el 2.5% de la cartera.`);

  return {
    status: blockers.length > 0 ? "REJECT" : (warnings.length > 0 ? "CAUTION" : "PASS"),
    mode: "bwb",
    metrics: {
      netCreditPoints: round(credit),
      maxLossTotal: round(maxLossTotal),
      maxTentProfitTotal: round(maxTentProfitTotal),
      riskPctCapital: round(riskPctCapital)
    },
    blockers,
    warnings
  };
}

function checkForward(o) {
  const spot = Number(o.spot ?? 5000);
  const t1 = Number(o.t1 ?? 14);
  const iv1 = Number(o.iv1 ?? 20) / 100;
  const t2 = Number(o.t2 ?? 45);
  const iv2 = Number(o.iv2 ?? 18.5) / 100;
  const hv = Number(o.hv ?? 15) / 100;

  const blockers = [];
  const warnings = [];

  if (t2 <= t1 || t1 <= 0) {
    return { status: "REJECT", error: `T2 (${t2}) debe ser estrictamente mayor que T1 (${t1} > 0).` };
  }

  const var1 = (t1 / 365) * iv1 * iv1;
  const var2 = (t2 / 365) * iv2 * iv2;
  const diffVar = var2 - var1;
  const move1 = spot * iv1 * Math.sqrt(t1 / 365);
  const move1Pct = (move1 / spot) * 100;
  const vrpFrontPts = (iv1 - hv) * 100;
  const vegaRatioBackFront = Math.sqrt(t2 / t1);

  if (diffVar <= 0) {
    return {
      status: "REJECT",
      mode: "forward",
      error: `Varianza total invertida (T2*IV2^2 <= T1*IV1^2). Concentración extrema de evento en T1 o datos corruptos.`,
      metrics: { impliedMoveT1: round(move1), impliedMoveT1Pct: round(move1Pct), vegaRatioBackFront: round(vegaRatioBackFront) }
    };
  }

  const fwdVolPct = Math.sqrt(diffVar / ((t2 - t1) / 365)) * 100;
  const slopePts = (iv2 - iv1) * 100;
  const termStructure = slopePts >= 0.3 ? "CONTANGO" : (slopePts <= -0.5 ? "BACKWARDATION" : "FLAT");

  if (termStructure === "BACKWARDATION") {
    warnings.push(`Curva invertida (${round(slopePts)} pts): si operas un Calendar de evento, recuerda que la pata larga tiene ${round(vegaRatioBackFront)}x más Vega en dinero que la corta.`);
  }
  if (vrpFrontPts < 0) {
    warnings.push(`VRP negativa en front (${round(vrpFrontPts)} pts: IV1 < HV20). Desfavorable para venta pura de volatilidad; priorizar débito/convexidad.`);
  }

  return {
    status: blockers.length > 0 ? "REJECT" : (warnings.length > 0 ? "CAUTION" : "PASS"),
    mode: "forward",
    metrics: {
      termStructure,
      forwardVolPct: round(fwdVolPct),
      vrpFrontPts: round(vrpFrontPts),
      impliedMove1SD: round(move1),
      impliedMove1SDPct: round(move1Pct),
      vegaRatioBackToFront: round(vegaRatioBackFront)
    },
    blockers,
    warnings
  };
}

const { mode, opts } = parseArgs(process.argv);
let result;
switch (mode) {
  case "spread":  result = checkSpread(opts); break;
  case "debit":   result = checkDebit(opts); break;
  case "bwb":     result = checkBWB(opts); break;
  case "forward": result = checkForward(opts); break;
  default:
    result = {
      usage: "node quant_check.mjs <spread|debit|bwb|forward> [--key value ...]",
      examples: [
        "node quant_check.mjs spread --type vertical --width 5 --credit 1.6 --mult 100 --qty 2 --capital 35000 --delta 0.28 --tp 50 --sl 1.5 --cost 5",
        "node quant_check.mjs debit --width 10 --debit 4.2 --mult 100 --qty 1 --capital 35000 --cost 3",
        "node quant_check.mjs bwb --narrow 10 --broken 15 --credit 0.75 --mult 10 --qty 2 --capital 40000 --cost 12",
        "node quant_check.mjs forward --spot 5150 --t1 14 --iv1 21 --t2 45 --iv2 18.5 --hv 14.5"
      ]
    };
}
console.log(JSON.stringify(result, null, 2));
