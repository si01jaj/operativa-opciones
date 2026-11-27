/**
 * black76.mjs — Funciones puras de valoración Black-76, volatilidad implícita,
 * paridad Put-Call, volatilidad forward y estadísticas históricas.
 * Cero dependencias externas.
 */

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);

export function normPdf(x) {
  return INV_SQRT_2PI * Math.exp(-0.5 * x * x);
}

/**
 * Aproximación de Abramowitz & Stegun 7.1.26 para la CDF normal estándar.
 */
export function normCdf(x) {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly =
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t);
  const erf = 1 - poly * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

/**
 * Precio teórico Black-76 para opciones europeas sobre futuros/forward.
 */
export function black76Price(isCall, F, K, T, r, sigma) {
  if (T <= 0 || sigma <= 0 || F <= 0 || K <= 0) {
    const df = Math.exp(-r * Math.max(0, T));
    return df * Math.max(0, isCall ? F - K : K - F);
  }
  const sqrtT = Math.sqrt(T);
  const volSqrtT = sigma * sqrtT;
  const d1 = (Math.log(F / K) + 0.5 * sigma * sigma * T) / volSqrtT;
  const d2 = d1 - volSqrtT;
  const df = Math.exp(-r * T);
  if (isCall) {
    return df * (F * normCdf(d1) - K * normCdf(d2));
  }
  return df * (K * normCdf(-d2) - F * normCdf(-d1));
}

/**
 * Greeks Black-76:
 * - delta: descontada por e^{-rT}
 * - gamma: sensibilidad de delta por 1 punto de F
 * - theta: decaimiento diario (/365)
 * - vega: cambio de precio por +1 punto porcentual de IV (+0.01 en sigma)
 */
export function black76Greeks(isCall, F, K, T, r, sigma) {
  if (T <= 0 || sigma <= 0 || F <= 0 || K <= 0) {
    const price = black76Price(isCall, F, K, T, r, sigma);
    return { price, delta: 0, gamma: 0, theta: 0, vega: 0 };
  }
  const sqrtT = Math.sqrt(T);
  const volSqrtT = sigma * sqrtT;
  const d1 = (Math.log(F / K) + 0.5 * sigma * sigma * T) / volSqrtT;
  const d2 = d1 - volSqrtT;
  const df = Math.exp(-r * T);
  const nd1 = normPdf(d1);

  const price = isCall
    ? df * (F * normCdf(d1) - K * normCdf(d2))
    : df * (K * normCdf(-d2) - F * normCdf(-d1));

  const delta = isCall ? df * normCdf(d1) : -df * normCdf(-d1);
  const gamma = (df * nd1) / (F * volSqrtT);
  const vegaRaw = df * F * nd1 * sqrtT;
  const vega = vegaRaw / 100; // por +1% IV

  const thetaAnnual =
    -(df * F * nd1 * sigma) / (2 * sqrtT) +
    r * price;
  const theta = thetaAnnual / 365;

  return { price, delta, gamma, theta, vega };
}

/**
 * Solver híbrido Newton-Raphson + Bisección para IV Black-76 en [0.005, 3.0].
 * Devuelve null si el precio viola el valor intrínseco descontado o no converge.
 */
export function impliedVolBlack76(isCall, price, F, K, T, r) {
  if (!(price > 0) || !(F > 0) || !(K > 0) || !(T > 0)) return null;
  const df = Math.exp(-r * T);
  const intrinsic = df * Math.max(0, isCall ? F - K : K - F);
  if (price <= intrinsic + 1e-6) return null;

  let lo = 0.005;
  let hi = 3.0;
  const pLo = black76Price(isCall, F, K, T, r, lo);
  const pHi = black76Price(isCall, F, K, T, r, hi);
  if (price < pLo || price > pHi) return null;

  let sigma = Math.min(Math.max(0.20, lo), hi);
  for (let i = 0; i < 60; i++) {
    const p = black76Price(isCall, F, K, T, r, sigma);
    const diff = p - price;
    if (Math.abs(diff) < 1e-6) return sigma;

    if (diff > 0) {
      hi = Math.min(hi, sigma);
    } else {
      lo = Math.max(lo, sigma);
    }

    const sqrtT = Math.sqrt(T);
    const volSqrtT = sigma * sqrtT;
    const d1 = (Math.log(F / K) + 0.5 * sigma * sigma * T) / volSqrtT;
    const vegaRaw = df * F * normPdf(d1) * sqrtT;

    let next;
    if (vegaRaw > 1e-8) {
      next = sigma - diff / vegaRaw;
    } else {
      next = 0.5 * (lo + hi);
    }

    if (!(next > lo && next < hi)) {
      next = 0.5 * (lo + hi);
    }
    if (Math.abs(hi - lo) < 1e-6) return next;
    sigma = next;
  }
  return 0.5 * (lo + hi);
}

/**
 * Infiere el precio Forward F del vencimiento aplicando paridad Put-Call:
 * F_i = K_i + e^{rT} * (C_i - P_i) sobre los 5 strikes más cercanos a spot.
 */
export function inferForwardFromChain(callsByStrike, putsByStrike, spot, T, r) {
  const candidates = [];
  const erT = Math.exp(r * T);
  for (const [strikeStr, callRow] of callsByStrike.entries()) {
    const putRow = putsByStrike.get(strikeStr);
    if (!putRow) continue;
    const c = Number(callRow.dSettle);
    const p = Number(putRow.dSettle);
    const k = Number(callRow.strike);
    if (c > 0 && p > 0 && k > 0) {
      candidates.push({
        k,
        dist: Math.abs(k - spot),
        f: k + erT * (c - p)
      });
    }
  }
  if (candidates.length === 0) return spot;

  candidates.sort((a, b) => a.dist - b.dist);
  const top5 = candidates.slice(0, 5).map(x => x.f).sort((a, b) => a - b);
  const mid = Math.floor(top5.length / 2);
  if (top5.length % 2 === 1) return top5[mid];
  return 0.5 * (top5[mid - 1] + top5[mid]);
}

/**
 * Volatilidad Forward (%) y ratio de Vega (sqrt(T2/T1)) entre dos vencimientos.
 * iv1 y iv2 se reciben en % (ej. 20.5).
 */
export function calcForwardVol(t1Days, iv1Pct, t2Days, iv2Pct) {
  if (!(t1Days > 0 && t2Days > t1Days && iv1Pct > 0 && iv2Pct > 0)) {
    return null;
  }
  const T1 = t1Days / 365;
  const T2 = t2Days / 365;
  const s1 = iv1Pct / 100;
  const s2 = iv2Pct / 100;
  const var1 = T1 * s1 * s1;
  const var2 = T2 * s2 * s2;
  const diffVar = var2 - var1;
  const vegaRatio = Math.sqrt(t2Days / t1Days);
  if (diffVar <= 0) {
    return { invertedVariance: true, forwardVolPct: null, vegaRatio };
  }
  const forwardVolPct = Math.sqrt(diffVar / (T2 - T1)) * 100;
  return { invertedVariance: false, forwardVolPct, vegaRatio };
}

function realizedVolPct(closes, window) {
  if (closes.length < window + 1) return null;
  const slice = closes.slice(-(window + 1));
  const rets = [];
  for (let i = 1; i < slice.length; i++) {
    if (slice[i] > 0 && slice[i - 1] > 0) {
      rets.push(Math.log(slice[i] / slice[i - 1]));
    }
  }
  if (rets.length < 2) return null;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((acc, x) => acc + (x - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(variance * 252) * 100;
}

function sma(closes, window) {
  if (closes.length < window) return null;
  const slice = closes.slice(-window);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

/**
 * Calcula HV20, HV30, SMA20, SMA50, máximo/mínimo de 20 sesiones y tendencia.
 */
export function calcHistoricalStats(closes) {
  const valid = closes.filter(x => Number.isFinite(x) && x > 0);
  const lastClose = valid[valid.length - 1] ?? null;
  const hv20 = realizedVolPct(valid, 20);
  const hv30 = realizedVolPct(valid, 30);
  const sma20 = sma(valid, 20);
  const sma50 = sma(valid, 50);
  const last20 = valid.slice(-20);
  const high20 = last20.length ? Math.max(...last20) : null;
  const low20 = last20.length ? Math.min(...last20) : null;

  let trend = "LATERAL";
  if (lastClose && sma20 && sma50) {
    const dist20 = (lastClose - sma20) / sma20;
    const dist50 = (lastClose - sma50) / sma50;
    if (lastClose > sma20 && sma20 > sma50 && dist50 > 0.01) {
      trend = "ALCISTA";
    } else if (lastClose < sma20 && sma20 < sma50 && dist50 < -0.01) {
      trend = "BAJISTA";
    } else if (Math.abs(dist20) > 0.018 && lastClose > sma20) {
      trend = "ALCISTA";
    } else if (Math.abs(dist20) > 0.018 && lastClose < sma20) {
      trend = "BAJISTA";
    }
  }

  return { lastClose, hv20, hv30, sma20, sma50, high20, low20, trend };
}
