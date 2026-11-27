/**
 * strategy_scanner.mjs — Motor de diagnóstico macro VSTOXX, enriquecimiento de cadenas
 * con Black-76, generación de estructuras (Bull Put, Bear Call, Iron Condor, Put BWB,
 * Debit Spreads, Calendar ATM), validación cuantitativa y puntuación 0-100.
 */

import {
  black76Greeks,
  calcForwardVol,
  calcHistoricalStats,
  impliedVolBlack76,
  inferForwardFromChain
} from "./black76.mjs";

const round = (n, d = 2) => (Number.isFinite(n) ? Number(n.toFixed(d)) : null);

function computeRankAndPercentile(series, current) {
  const last252 = series.slice(-252).map(x => x.value);
  if (!last252.length || !Number.isFinite(current)) {
    return { min52w: null, max52w: null, ivRank52w: null, ivPct52w: null };
  }
  const min52w = Math.min(...last252);
  const max52w = Math.max(...last252);
  const ivRank52w = max52w > min52w ? ((current - min52w) / (max52w - min52w)) * 100 : 50;
  const below = last252.filter(v => v < current).length;
  const ivPct52w = (below / last252.length) * 100;
  return {
    min52w: round(min52w),
    max52w: round(max52w),
    ivRank52w: round(ivRank52w, 1),
    ivPct52w: round(ivPct52w, 1)
  };
}

export function analyzeMacroRegime(snapshot) {
  const v2txHistory = snapshot.v2txHistory || [];
  const latestV2 = v2txHistory[v2txHistory.length - 1] || { date: snapshot.busDate, value: null };
  const v2tx = latestV2.value;
  const stats = computeRankAndPercentile(v2txHistory, v2tx);

  const fvs = (snapshot.fvsFutures || []).filter(f => f.dte > 0);
  const fvs1 = fvs[0] || null;
  const fvs2 = fvs[1] || null;

  let curveState = "DESCONOCIDA";
  if (Number.isFinite(v2tx) && fvs1) {
    if (v2tx > fvs1.dSettle + 0.3 || (fvs2 && fvs1.dSettle > fvs2.dSettle + 0.3)) {
      curveState = "BACKWARDATION";
    } else if (v2tx < fvs1.dSettle - 0.3 && (!fvs2 || fvs1.dSettle <= fvs2.dSettle + 0.2)) {
      curveState = "CONTANGO";
    } else {
      curveState = "FLAT/MIXTA";
    }
  }

  let volRegime = "NORMAL";
  let maxPrismaPct = 35;
  if (v2tx < 15) {
    volRegime = "COMPLACENCIA (IV BAJA)";
    maxPrismaPct = 25;
  } else if (v2tx <= 24) {
    volRegime = "NORMAL / MODERADA";
    maxPrismaPct = 35;
  } else {
    volRegime = "ESTRÉS / IV ALTA";
    maxPrismaPct = 45;
  }

  if (curveState === "BACKWARDATION") {
    maxPrismaPct = Math.min(maxPrismaPct, 25);
  }

  return {
    v2txDate: latestV2.date,
    v2tx: round(v2tx),
    ...stats,
    fvs1: fvs1 ? { date: fvs1.date, dte: fvs1.dte, settle: round(fvs1.dSettle) } : null,
    fvs2: fvs2 ? { date: fvs2.date, dte: fvs2.dte, settle: round(fvs2.dSettle) } : null,
    curveState,
    volRegime,
    maxPrismaPct
  };
}

function nearestBy(arr, target, getter) {
  let best = null;
  let bestDist = Infinity;
  for (const item of arr) {
    const v = getter(item);
    if (!Number.isFinite(v)) continue;
    const dist = Math.abs(v - target);
    if (dist < bestDist) {
      bestDist = dist;
      best = item;
    }
  }
  return best;
}

export function enrichUnderlying(uData, r) {
  const hist = calcHistoricalStats((uData.yahoo?.series || []).map(x => x.close));
  const spot = uData.spotClose || hist.lastClose;
  const enrichedChains = [];

  for (const ch of uData.chains || []) {
    const T = ch.expiry.dte / 365;
    const callsMap = new Map(ch.calls.map(c => [String(c.strike), c]));
    const putsMap = new Map(ch.puts.map(p => [String(p.strike), p]));

    // Buscar futuro exacto del mismo vencimiento; si no existe, inferir por paridad Put-Call
    const exactFut = (uData.futures || []).find(f => f.date === ch.expiry.date);
    const forward = exactFut ? exactFut.dSettle : inferForwardFromChain(callsMap, putsMap, spot, T, r);
    const forwardSource = exactFut ? `Futuro oficial (${exactFut.date})` : "Paridad Put-Call";

    const calls = [];
    for (const c of ch.calls) {
      const iv = impliedVolBlack76(true, c.dSettle, forward, c.strike, T, r);
      const greeks = iv ? black76Greeks(true, forward, c.strike, T, r, iv) : null;
      calls.push({
        ...c,
        ivPct: iv ? iv * 100 : null,
        delta: greeks?.delta ?? null,
        gamma: greeks?.gamma ?? null,
        theta: greeks?.theta ?? null,
        vega: greeks?.vega ?? null
      });
    }

    const puts = [];
    for (const p of ch.puts) {
      const iv = impliedVolBlack76(false, p.dSettle, forward, p.strike, T, r);
      const greeks = iv ? black76Greeks(false, forward, p.strike, T, r, iv) : null;
      puts.push({
        ...p,
        ivPct: iv ? iv * 100 : null,
        delta: greeks?.delta ?? null,
        gamma: greeks?.gamma ?? null,
        theta: greeks?.theta ?? null,
        vega: greeks?.vega ?? null
      });
    }

    // Diagnóstico de convergencia cerca del dinero (ATM ±5%)
    const nearMoney = [...calls, ...puts].filter(o => Math.abs(o.strike - forward) / forward <= 0.05);
    const nearNulls = nearMoney.filter(o => o.ivPct === null).length;

    const validCalls = calls.filter(c => c.ivPct !== null && c.delta !== null);
    const validPuts = puts.filter(p => p.ivPct !== null && p.delta !== null);

    const atmCall = nearestBy(validCalls, forward, c => c.strike);
    const atmPut = nearestBy(validPuts, forward, p => p.strike);
    const atmIV = atmCall && atmPut ? 0.5 * (atmCall.ivPct + atmPut.ivPct) : (atmCall?.ivPct ?? atmPut?.ivPct ?? null);

    const put25 = nearestBy(validPuts, -0.25, p => p.delta);
    const call25 = nearestBy(validCalls, 0.25, c => c.delta);
    const skew25d = put25 && call25 ? put25.ivPct - call25.ivPct : null;
    const vrpPts = atmIV && hist.hv20 ? atmIV - hist.hv20 : null;
    const impliedMove1SD = atmIV ? forward * (atmIV / 100) * Math.sqrt(T) : null;

    enrichedChains.push({
      expiry: ch.expiry,
      T,
      forward: round(forward, 2),
      forwardSource,
      atmStrike: atmCall?.strike ?? atmPut?.strike ?? null,
      atmIV: round(atmIV, 2),
      put25dIV: round(put25?.ivPct, 2),
      call25dIV: round(call25?.ivPct, 2),
      skew25d: round(skew25d, 2),
      vrpPts: round(vrpPts, 2),
      impliedMove1SD: round(impliedMove1SD, 1),
      impliedMovePct: impliedMove1SD ? round((impliedMove1SD / forward) * 100, 2) : null,
      nearMoneyCount: nearMoney.length,
      nearMoneyNullCount: nearNulls,
      calls,
      puts
    });
  }

  let forwardTerm = null;
  if (enrichedChains.length >= 2 && enrichedChains[0].atmIV && enrichedChains[1].atmIV) {
    const c1 = enrichedChains[0];
    const c2 = enrichedChains[1];
    const fw = calcForwardVol(c1.expiry.dte, c1.atmIV, c2.expiry.dte, c2.atmIV);
    forwardTerm = {
      t1: c1.expiry.dte,
      iv1: c1.atmIV,
      t2: c2.expiry.dte,
      iv2: c2.atmIV,
      forwardVolPct: fw?.forwardVolPct ? round(fw.forwardVolPct, 2) : null,
      invertedVariance: !!fw?.invertedVariance,
      vegaRatio: fw?.vegaRatio ? round(fw.vegaRatio, 2) : null
    };
  }

  return {
    code: uData.code,
    name: uData.name,
    mult: uData.mult,
    spotClose: round(spot, 2),
    putCallRatio: uData.putCallRatio,
    totalVolume: uData.totalVolume,
    totalOI: uData.totalOI,
    hist: {
      hv20: round(hist.hv20, 2),
      hv30: round(hist.hv30, 2),
      sma20: round(hist.sma20, 2),
      sma50: round(hist.sma50, 2),
      high20: round(hist.high20, 2),
      low20: round(hist.low20, 2),
      trend: hist.trend
    },
    forwardTerm,
    chains: enrichedChains
  };
}

/**
 * Fricción conservadora EOD (comisiones ida+vuelta + estimación de horquilla por pata).
 * OESX: 0.5 pt/pata + 2 EUR comisión/pata/lado.
 * ODAX: 1.5 pts/pata + 2 EUR comisión/pata/lado.
 */
function estimateEodFriction(code, mult, legsCount) {
  const slipPtsPerLeg = code === "OESX" ? 0.5 : 1.5;
  const commEurPerLegRoundTrip = 4.0; // ~2 EUR apertura + ~2 EUR cierre
  const slipEur = legsCount * slipPtsPerLeg * mult;
  const commEur = legsCount * commEurPerLegRoundTrip;
  return { slipEur, commEur, totalEur: slipEur + commEur };
}

function evaluateCandidate({
  underlying,
  chain,
  type,
  category, // "CREDIT" | "DEBIT" | "BWB" | "CALENDAR"
  legsDesc,
  legsCount,
  widthPts,
  narrowPts,
  netPricePts, // crédito positivo para CREDIT/BWB, débito positivo para DEBIT/CALENDAR
  deltaShortAbs,
  minOI,
  netDelta,
  netThetaEur,
  netVegaEur,
  macro,
  capital,
  thesis,
  edgeNote,
  forwardInfo
}) {
  const mult = underlying.mult;
  const friction = estimateEodFriction(underlying.code, mult, legsCount);
  const blockers = [];
  const warnings = [];
  let maxLossEur = 0;
  let maxProfitEur = 0;
  let creditWidthPct = null;
  let debitWidthPct = null;
  let expBreakevenWR = null;
  let earlyExitRequiredWR = null;
  let frictionPct = 0;
  let qty = 1;

  if (category === "CREDIT") {
    const maxSingleLoss = (widthPts - netPricePts) * mult + friction.totalEur;
    const budgetEur = capital * (macro.curveState === "BACKWARDATION" ? 0.015 : 0.025);
    qty = Math.max(1, Math.floor(budgetEur / maxSingleLoss));
    // Limitar contratos por defecto en screener conservador
    if (maxSingleLoss > budgetEur) qty = 1;

    maxLossEur = maxSingleLoss * qty;
    maxProfitEur = (netPricePts * mult - friction.totalEur) * qty;
    creditWidthPct = (netPricePts / widthPts) * 100;
    frictionPct = (friction.totalEur / (netPricePts * mult)) * 100;
    expBreakevenWR = ((widthPts - netPricePts) / widthPts) * 100;

    const avgWinNet = Math.max(1, netPricePts * 0.5 * mult - friction.totalEur);
    const avgLossNet = Math.min(netPricePts * 1.5 * mult + friction.totalEur, maxSingleLoss);
    earlyExitRequiredWR = (avgLossNet / (avgWinNet + avgLossNet)) * 100;

    if (creditWidthPct < 16) blockers.push(`Crédito/Ancho insuficiente (${round(creditWidthPct, 1)}% < 16%).`);
    if (macro.curveState === "BACKWARDATION" && type === "Iron Condor") {
      blockers.push("Curva VSTOXX en BACKWARDATION: se veta Iron Condor hasta que se estabilice.");
    }
    if (macro.curveState === "BACKWARDATION" && type === "Bull Put Spread") {
      warnings.push("VSTOXX en BACKWARDATION: esperar giro claro o entrar con tamaño reducido (≤1.5% riesgo).");
    }
    if ((chain.vrpPts ?? 0) < 0) {
      warnings.push(`VRP negativa (${chain.vrpPts} pts): IV ATM inferior a HV20, prima poco atractiva.`);
    }
  } else if (category === "DEBIT") {
    const maxSingleLoss = netPricePts * mult + friction.totalEur;
    maxLossEur = maxSingleLoss;
    maxProfitEur = (widthPts - netPricePts) * mult - friction.totalEur;
    debitWidthPct = (netPricePts / widthPts) * 100;
    frictionPct = (friction.totalEur / (netPricePts * mult)) * 100;
    expBreakevenWR = (netPricePts / widthPts) * 100;
    if (debitWidthPct > 55) warnings.push(`Débito/Ancho alto (${round(debitWidthPct, 1)}% > 55%): asimetría ajustada.`);
  } else if (category === "BWB") {
    // netPricePts >= 0 significa crédito neto; widthPts aquí representa (ala rota - ala estrecha)
    const wing = Number(narrowPts ?? 50);
    const maxRiskPts = widthPts - netPricePts;
    maxLossEur = Math.max(0, maxRiskPts * mult + friction.totalEur);
    maxProfitEur = (wing + netPricePts) * mult - friction.totalEur;
    const targetProfitPts = wing * 0.25 + Math.max(0, netPricePts);
    frictionPct = (friction.totalEur / (targetProfitPts * mult)) * 100;
    if (netPricePts < 0) blockers.push(`Put BWB no alcanza crédito neto (${round(netPricePts, 1)} pts < 0).`);
  } else if (category === "CALENDAR") {
    maxLossEur = netPricePts * mult + friction.totalEur;
    maxProfitEur = maxLossEur * 0.30; // objetivo realista 25-30% del débito
    frictionPct = (friction.totalEur / (netPricePts * mult)) * 100;
    if (forwardInfo?.invertedVariance) {
      blockers.push("Varianza total invertida entre T1 y T2: evento extremo o datos anómalos.");
    }
    if (macro.curveState === "BACKWARDATION") {
      warnings.push(`Backwardation en VSTOXX: la pata larga tiene ${forwardInfo?.vegaRatio ?? "?"}× Vega monetaria; riesgo de caída paralela.`);
    }
  }

  const riskPctCapital = (maxLossEur / capital) * 100;
  const maxRiskLimit = macro.curveState === "BACKWARDATION" ? 1.5 : 2.5;
  if (riskPctCapital > maxRiskLimit) {
    blockers.push(`Riesgo máx (${round(riskPctCapital, 2)}% = ${round(maxLossEur, 0)} €) supera el límite del ${maxRiskLimit}% de cartera (${capital} €).`);
  }
  if (frictionPct > 8.0) {
    blockers.push(`Fricción EOD estimada (${round(frictionPct, 1)}%) supera el tope del 8%.`);
  }
  if (minOI < 200) {
    blockers.push(`Liquidez insuficiente: Open Interest mínimo en patas (${minOI}) < 200 contratos.`);
  }

  // Rúbrica 0-100 alineada con playbook-europa.md
  let score = 0;
  // 1. Ventaja Vol / Precio (0-35)
  if (category === "CREDIT" || category === "BWB") {
    const vrp = chain.vrpPts ?? 0;
    score += Math.max(0, Math.min(20, 10 + vrp * 2.2));
    score += Math.max(0, Math.min(15, (chain.skew25d ?? 0) * 2.5));
  } else if (category === "DEBIT") {
    const vrp = chain.vrpPts ?? 0;
    score += vrp < 2 ? 22 : 12;
    score += debitWidthPct <= 48 ? 13 : 6;
  } else if (category === "CALENDAR") {
    score += (macro.v2tx ?? 20) < 18 ? 24 : 14;
    score += !forwardInfo?.invertedVariance ? 10 : 0;
  }

  // 2. Ejecutabilidad Eurex (0-25)
  if (frictionPct <= 4) score += 25;
  else if (frictionPct <= 6) score += 19;
  else if (frictionPct <= 8) score += 13;
  else score += 4;
  if (underlying.code === "OESX") score = Math.min(100, score + 3);

  // 3. Alineación técnica y tendencia (0-20)
  const tr = underlying.hist.trend;
  if (
    (type.includes("Bull") && tr === "ALCISTA") ||
    (type.includes("Bear") && tr === "BAJISTA") ||
    (type.includes("Condor") && tr === "LATERAL") ||
    (type.includes("Calendar") && tr === "LATERAL") ||
    (type.includes("Call Debit") && tr === "ALCISTA") ||
    (type.includes("Put Debit") && tr === "BAJISTA")
  ) {
    score += 20;
  } else if (tr === "LATERAL") {
    score += 13;
  } else {
    score += 7;
  }

  // 4. Eficiencia de Capital (0-20)
  if (riskPctCapital <= 1.5) score += 15;
  else if (riskPctCapital <= 2.5) score += 10;
  else score += 2;
  if (netThetaEur > 0 && (category === "CREDIT" || category === "BWB" || category === "CALENDAR")) score += 5;
  if (category === "DEBIT" && netPricePts / widthPts <= 0.45) score += 5;

  score = Math.round(Math.max(0, Math.min(100, score)));
  if (blockers.length > 0) score = Math.min(score, 64);

  const status = blockers.length > 0 ? "REJECT" : (warnings.length > 0 || score < 70 ? "CAUTION" : "PASS");

  return {
    underlying: underlying.code,
    mult,
    expiry: chain.expiry.date,
    dte: chain.expiry.dte,
    forwardRef: chain.forward,
    type,
    category,
    legsDesc,
    qty,
    netPricePts: round(netPricePts, 2),
    netPriceEur: round(netPricePts * mult * qty, 1),
    widthPts: round(widthPts, 1),
    creditWidthPct: round(creditWidthPct, 1),
    debitWidthPct: round(debitWidthPct, 1),
    maxLossEur: round(maxLossEur, 1),
    maxProfitEur: round(maxProfitEur, 1),
    riskPctCapital: round(riskPctCapital, 2),
    frictionEurPerSpread: round(friction.totalEur, 1),
    frictionPct: round(frictionPct, 1),
    expBreakevenWR: round(expBreakevenWR, 1),
    earlyExitRequiredWR: round(earlyExitRequiredWR, 1),
    deltaShortAbs: round(deltaShortAbs, 2),
    minOI,
    netDelta: round(netDelta * qty, 3),
    netThetaEur: round(netThetaEur * mult * qty, 2),
    netVegaEur: round(netVegaEur * mult * qty, 2),
    thesis,
    edgeNote,
    score,
    status,
    blockers,
    warnings
  };
}

export function scanStrategies(underlying, macro, capital) {
  const candidates = [];
  const chains = underlying.chains || [];
  const widthChoices = underlying.code === "OESX" ? [50, 100] : [200, 400];
  const debitWidths = underlying.code === "OESX" ? [100, 150] : [300, 400];

  for (const ch of chains) {
    if (ch.expiry.dte < 21 || ch.expiry.dte > 65) continue;
    const validPuts = ch.puts.filter(p => p.delta !== null && p.ivPct !== null);
    const validCalls = ch.calls.filter(c => c.delta !== null && c.ivPct !== null);
    const putByStrike = new Map(validPuts.map(p => [p.strike, p]));
    const callByStrike = new Map(validCalls.map(c => [c.strike, c]));

    // 1. Bull Put Spread (|Δ| corto ~ 0.22 - 0.27)
    const shortPut = nearestBy(validPuts.filter(p => p.delta <= -0.18 && p.delta >= -0.30), -0.24, p => p.delta);
    if (shortPut) {
      const seenW = new Set();
      for (const w of widthChoices) {
        const longPut = putByStrike.get(shortPut.strike - w) || nearestBy(validPuts.filter(p => p.strike < shortPut.strike), shortPut.strike - w, p => p.strike);
        if (!longPut || longPut.strike >= shortPut.strike) continue;
        const realW = shortPut.strike - longPut.strike;
        if (seenW.has(realW)) continue;
        seenW.add(realW);
        const credit = shortPut.dSettle - longPut.dSettle;
        if (credit <= 0 || credit >= realW) continue;
        candidates.push(evaluateCandidate({
          underlying,
          chain: ch,
          type: "Bull Put Spread",
          category: "CREDIT",
          legsDesc: `-${shortPut.strike}P / +${longPut.strike}P`,
          legsCount: 2,
          widthPts: realW,
          netPricePts: credit,
          deltaShortAbs: Math.abs(shortPut.delta),
          minOI: Math.min(shortPut.openInterest, longPut.openInterest),
          netDelta: -shortPut.delta + longPut.delta,
          netThetaEur: -shortPut.theta + longPut.theta,
          netVegaEur: -shortPut.vega + longPut.vega,
          macro,
          capital,
          thesis: `Alcista / No-caída bajo ${shortPut.strike} (tendencia ${underlying.hist.trend})`,
          edgeNote: `VRP ${ch.vrpPts ?? "?"} pts | Skew 25d ${ch.skew25d ?? "?"} pts | Pata corta bajo mínimo 20d (${underlying.hist.low20})`
        }));
      }
    }

    // 2. Bear Call Spread (Δ corto ~ 0.22 - 0.27)
    const shortCall = nearestBy(validCalls.filter(c => c.delta >= 0.18 && c.delta <= 0.30), 0.24, c => c.delta);
    if (shortCall) {
      const seenW = new Set();
      for (const w of widthChoices) {
        const longCall = callByStrike.get(shortCall.strike + w) || nearestBy(validCalls.filter(c => c.strike > shortCall.strike), shortCall.strike + w, c => c.strike);
        if (!longCall || longCall.strike <= shortCall.strike) continue;
        const realW = longCall.strike - shortCall.strike;
        if (seenW.has(realW)) continue;
        seenW.add(realW);
        const credit = shortCall.dSettle - longCall.dSettle;
        if (credit <= 0 || credit >= realW) continue;
        candidates.push(evaluateCandidate({
          underlying,
          chain: ch,
          type: "Bear Call Spread",
          category: "CREDIT",
          legsDesc: `-${shortCall.strike}C / +${longCall.strike}C`,
          legsCount: 2,
          widthPts: realW,
          netPricePts: credit,
          deltaShortAbs: Math.abs(shortCall.delta),
          minOI: Math.min(shortCall.openInterest, longCall.openInterest),
          netDelta: -shortCall.delta + longCall.delta,
          netThetaEur: -shortCall.theta + longCall.theta,
          netVegaEur: -shortCall.vega + longCall.vega,
          macro,
          capital,
          thesis: `Bajista / Techo bajo ${shortCall.strike} (tendencia ${underlying.hist.trend})`,
          edgeNote: `VRP ${ch.vrpPts ?? "?"} pts | Pata corta sobre máximo 20d (${underlying.hist.high20})`
        }));
      }
    }

    // 3. Iron Condor (|Δ| ~ 0.17 por lado, alas simétricas)
    const icPutShort = nearestBy(validPuts.filter(p => p.delta <= -0.13 && p.delta >= -0.22), -0.17, p => p.delta);
    const icCallShort = nearestBy(validCalls.filter(c => c.delta >= 0.13 && c.delta <= 0.22), 0.17, c => c.delta);
    if (icPutShort && icCallShort && icPutShort.strike < icCallShort.strike) {
      const seenIc = new Set();
      for (const w of widthChoices) {
        const icPutLong = putByStrike.get(icPutShort.strike - w) || nearestBy(validPuts.filter(p => p.strike < icPutShort.strike), icPutShort.strike - w, p => p.strike);
        const icCallLong = callByStrike.get(icCallShort.strike + w) || nearestBy(validCalls.filter(c => c.strike > icCallShort.strike), icCallShort.strike + w, c => c.strike);
        if (!icPutLong || !icCallLong) continue;
        const wPut = icPutShort.strike - icPutLong.strike;
        const wCall = icCallLong.strike - icCallShort.strike;
        const maxW = Math.max(wPut, wCall);
        const keyIc = `${icPutLong.strike}-${icCallLong.strike}`;
        if (seenIc.has(keyIc)) continue;
        seenIc.add(keyIc);
        const credit = (icPutShort.dSettle - icPutLong.dSettle) + (icCallShort.dSettle - icCallLong.dSettle);
        if (credit > 0 && credit < maxW) {
          candidates.push(evaluateCandidate({
            underlying,
            chain: ch,
            type: "Iron Condor",
            category: "CREDIT",
            legsDesc: `+${icPutLong.strike}/-${icPutShort.strike}P · -${icCallShort.strike}/+${icCallLong.strike}C`,
            legsCount: 4,
            widthPts: maxW,
            netPricePts: credit,
            deltaShortAbs: Math.abs(icPutShort.delta) + Math.abs(icCallShort.delta),
            minOI: Math.min(icPutLong.openInterest, icPutShort.openInterest, icCallShort.openInterest, icCallLong.openInterest),
            netDelta: -icPutShort.delta + icPutLong.delta - icCallShort.delta + icCallLong.delta,
            netThetaEur: -icPutShort.theta + icPutLong.theta - icCallShort.theta + icCallLong.theta,
            netVegaEur: -icPutShort.vega + icPutLong.vega - icCallShort.vega + icCallLong.vega,
            macro,
            capital,
            thesis: `Rango lateral entre ${icPutShort.strike} y ${icCallShort.strike} (±1σ implícito: ±${ch.impliedMove1SD})`,
            edgeNote: `V2TX ${macro.v2tx} (${macro.curveState}) | VRP ${ch.vrpPts ?? "?"} pts`
          }));
        }
      }
    }

    // 4. Put Broken-Wing Butterfly (+1 Put ~0.35Δ / -2 Puts ~0.23Δ / +1 Put ala rota 2x ancho)
    const bwbTop = nearestBy(validPuts.filter(p => p.delta <= -0.30 && p.delta >= -0.42), -0.35, p => p.delta);
    if (bwbTop) {
      const narrow = underlying.code === "OESX" ? 50 : 200;
      const bwbMid = putByStrike.get(bwbTop.strike - narrow) || nearestBy(validPuts.filter(p => p.strike < bwbTop.strike), bwbTop.strike - narrow, p => p.strike);
      if (bwbMid) {
        const realNarrow = bwbTop.strike - bwbMid.strike;
        const bwbBot = putByStrike.get(bwbMid.strike - realNarrow * 2) || nearestBy(validPuts.filter(p => p.strike < bwbMid.strike - realNarrow), bwbMid.strike - realNarrow * 2, p => p.strike);
        if (bwbBot && (bwbMid.strike - bwbBot.strike) > realNarrow) {
          const realBroken = bwbMid.strike - bwbBot.strike;
          const netCredit = (2 * bwbMid.dSettle) - bwbTop.dSettle - bwbBot.dSettle;
          candidates.push(evaluateCandidate({
            underlying,
            chain: ch,
            type: "Put Broken-Wing Butterfly",
            category: "BWB",
            legsDesc: `+1 ${bwbTop.strike}P / -2 ${bwbMid.strike}P / +1 ${bwbBot.strike}P`,
            legsCount: 4,
            widthPts: realBroken - realNarrow,
            narrowPts: realNarrow,
            netPricePts: netCredit,
            deltaShortAbs: Math.abs(bwbMid.delta),
            minOI: Math.min(bwbTop.openInterest, bwbMid.openInterest, bwbBot.openInterest),
            netDelta: bwbTop.delta - 2 * bwbMid.delta + bwbBot.delta,
            netThetaEur: bwbTop.theta - 2 * bwbMid.theta + bwbBot.theta,
            netVegaEur: bwbTop.vega - 2 * bwbMid.vega + bwbBot.vega,
            macro,
            capital,
            thesis: `Alcista/Lateral con 0 riesgo arriba (ala rota abajo ${realBroken} vs estrecha ${realNarrow})`,
            edgeNote: `Explota Put Skew (${ch.skew25d ?? "?"} pts) entrando a crédito neto (${round(netCredit, 1)} pts)`
          }));
        }
      }
    }

    // 5. Vertical Debit Spread acorde a tendencia (Call si alcista/lateral, Put si bajista)
    if (underlying.hist.trend === "BAJISTA") {
      const longP = nearestBy(validPuts.filter(p => p.delta <= -0.48 && p.delta >= -0.65), -0.55, p => p.delta);
      if (longP) {
        const seenDeb = new Set();
        for (const dw of debitWidths) {
          const shortP = putByStrike.get(longP.strike - dw) || nearestBy(validPuts.filter(p => p.strike < longP.strike), longP.strike - dw, p => p.strike);
          if (!shortP || shortP.strike >= longP.strike) continue;
          const w = longP.strike - shortP.strike;
          if (seenDeb.has(w)) continue;
          seenDeb.add(w);
          const debit = longP.dSettle - shortP.dSettle;
          if (debit > 0 && debit < w && (debit / w) <= 0.55) {
            candidates.push(evaluateCandidate({
              underlying,
              chain: ch,
              type: "Put Debit Spread",
              category: "DEBIT",
              legsDesc: `+${longP.strike}P / -${shortP.strike}P`,
              legsCount: 2,
              widthPts: w,
              netPricePts: debit,
              deltaShortAbs: Math.abs(shortP.delta),
              minOI: Math.min(longP.openInterest, shortP.openInterest),
              netDelta: longP.delta - shortP.delta,
              netThetaEur: longP.theta - shortP.theta,
              netVegaEur: longP.vega - shortP.vega,
              macro,
              capital,
              thesis: `Bajista direccional (tendencia BAJISTA) con coste y vega contenidos`,
              edgeNote: `Débito ${round((debit / w) * 100, 1)}% del ancho | VRP ${ch.vrpPts ?? "?"} pts`
            }));
          }
        }
      }
    } else {
      const longC = nearestBy(validCalls.filter(c => c.delta >= 0.48 && c.delta <= 0.65), 0.55, c => c.delta);
      if (longC) {
        const seenDeb = new Set();
        for (const dw of debitWidths) {
          const shortC = callByStrike.get(longC.strike + dw) || nearestBy(validCalls.filter(c => c.strike > longC.strike), longC.strike + dw, c => c.strike);
          if (!shortC || shortC.strike <= longC.strike) continue;
          const w = shortC.strike - longC.strike;
          if (seenDeb.has(w)) continue;
          seenDeb.add(w);
          const debit = longC.dSettle - shortC.dSettle;
          if (debit > 0 && debit < w && (debit / w) <= 0.55) {
            candidates.push(evaluateCandidate({
              underlying,
              chain: ch,
              type: "Call Debit Spread",
              category: "DEBIT",
              legsDesc: `+${longC.strike}C / -${shortC.strike}C`,
              legsCount: 2,
              widthPts: w,
              netPricePts: debit,
              deltaShortAbs: Math.abs(shortC.delta),
              minOI: Math.min(longC.openInterest, shortC.openInterest),
              netDelta: longC.delta - shortC.delta,
              netThetaEur: longC.theta - shortC.theta,
              netVegaEur: longC.vega - shortC.vega,
              macro,
              capital,
              thesis: `Alcista direccional eficiente en capital (IV ATM ${ch.atmIV}%)`,
              edgeNote: `Débito ${round((debit / w) * 100, 1)}% del ancho | Útil cuando VRP es baja (< 2 pts)`
            }));
          }
        }
      }
    }
  }

  // 6. Calendar ATM entre el 1.er y 2.º vencimiento
  if (chains.length >= 2 && underlying.forwardTerm) {
    const c1 = chains[0];
    const c2 = chains[1];
    const strikeATM = c1.atmStrike;
    const frontCall = c1.calls.find(c => c.strike === strikeATM && c.delta !== null);
    const backCall = c2.calls.find(c => c.strike === strikeATM && c.delta !== null);
    if (frontCall && backCall && backCall.dSettle > frontCall.dSettle) {
      const debit = backCall.dSettle - frontCall.dSettle;
      candidates.push(evaluateCandidate({
        underlying,
        chain: c1,
        type: "Calendar ATM",
        category: "CALENDAR",
        legsDesc: `-${c1.expiry.date} ${strikeATM}C / +${c2.expiry.date} ${strikeATM}C`,
        legsCount: 2,
        widthPts: debit,
        netPricePts: debit,
        deltaShortAbs: Math.abs(frontCall.delta),
        minOI: Math.min(frontCall.openInterest, backCall.openInterest),
        netDelta: backCall.delta - frontCall.delta,
        netThetaEur: backCall.theta - frontCall.theta,
        netVegaEur: backCall.vega - frontCall.vega,
        macro,
        capital,
        thesis: `Lateralidad cerca de ${strikeATM} (${c1.expiry.dte}d / ${c2.expiry.dte}d)`,
        edgeNote: `Vol Forward ${underlying.forwardTerm.forwardVolPct ?? "?"}% | Ratio Vega ${underlying.forwardTerm.vegaRatio}×`,
        forwardInfo: underlying.forwardTerm
      }));
    }
  }

  return candidates;
}
