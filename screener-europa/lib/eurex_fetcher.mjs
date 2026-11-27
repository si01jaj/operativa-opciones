/**
 * eurex_fetcher.mjs — Descarga paralela de datos oficiales EOD de Eurex (OESX, ODAX, FESX, FDAX, FVS),
 * histórico V2TX de STOXX e históricos de contado Yahoo Finance (^STOXX50E, ^GDAXI).
 * Guarda caché local en data/latest_snapshot.json para ejecución --offline.
 */

import fs from "node:fs/promises";
import path from "node:path";

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
};

export const EUREX_PRODUCTS = {
  OESX: { id: "69660", name: "EURO STOXX 50 Index Options", mult: 10, currency: "EUR", yahoo: "^STOXX50E", futKey: "FESX" },
  ODAX: { id: "70044", name: "DAX Index Options", mult: 5, currency: "EUR", yahoo: "^GDAXI", futKey: "FDAX" },
  FESX: { id: "34652", name: "EURO STOXX 50 Index Futures" },
  FDAX: { id: "34642", name: "DAX Index Futures" },
  FVS:  { id: "34702", name: "VSTOXX Futures" }
};

async function fetchJson(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} al consultar ${url}`);
  return res.json();
}

async function fetchText(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} al consultar ${url}`);
  return res.text();
}

/**
 * Convierte "DD-MM-YYYY 12:00" -> "YYYYMMDD"
 */
export function parseTradingDateToYYYYMMDD(tradingDateStr) {
  const part = String(tradingDateStr || "").trim().split(" ")[0];
  const m = part.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!m) throw new Error(`Formato tradingDate inesperado: ${tradingDateStr}`);
  return `${m[3]}${m[2]}${m[1]}`;
}

export function yyyymmddToUtcMs(yyyymmdd) {
  const s = String(yyyymmdd);
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(4, 6)) - 1;
  const d = Number(s.slice(6, 8));
  return Date.UTC(y, m, d);
}

export function diffDaysYYYYMMDD(fromYmd, toYmd) {
  return Math.round((yyyymmddToUtcMs(toYmd) - yyyymmddToUtcMs(fromYmd)) / 86400000);
}

function parseV2txTxt(raw) {
  const rows = [];
  const lines = raw.trim().split(/\r?\n/);
  for (const line of lines) {
    if (!line || line.startsWith("Date;")) continue;
    const parts = line.split(";");
    if (parts.length < 3) continue;
    const val = Number(parts[2]);
    if (Number.isFinite(val) && val > 0) {
      rows.push({ date: parts[0], value: val });
    }
  }
  return rows;
}

function parseYahooCloses(json) {
  const res = json?.chart?.result?.[0];
  if (!res) throw new Error("Respuesta inválida de Yahoo Finance");
  const timestamps = res.timestamp || [];
  const adjOrClose = res.indicators?.quote?.[0]?.close || [];
  const series = [];
  for (let i = 0; i < timestamps.length; i++) {
    const c = adjOrClose[i];
    if (Number.isFinite(c) && c > 0) {
      const dt = new Date(timestamps[i] * 1000).toISOString().slice(0, 10);
      series.push({ date: dt, close: c });
    }
  }
  return {
    symbol: res.meta?.symbol,
    regularMarketPrice: res.meta?.regularMarketPrice ?? series[series.length - 1]?.close ?? null,
    series
  };
}

function selectMonthlyExpiries(overviewRows, busDate) {
  const candidates = [];
  for (const row of overviewRows || []) {
    if (row.contractType !== "M") continue;
    const dte = diffDaysYYYYMMDD(busDate, row.date);
    if (dte >= 18 && dte <= 95) {
      candidates.push({
        date: row.date,
        dte,
        contractType: row.contractType,
        callVolume: Number(row.callVolume || 0),
        putVolume: Number(row.putVolume || 0),
        callOpenInterest: Number(row.callOpenInterest || 0),
        putOpenInterest: Number(row.putOpenInterest || 0),
        totalVolume: Number(row.total || 0)
      });
    }
  }
  candidates.sort((a, b) => a.dte - b.dte);
  return candidates.slice(0, 3);
}

function filterValidOptionRows(rows) {
  return (rows || [])
    .filter(r => Number(r.versionNumber ?? 0) === 0 && Number(r.dSettle) > 0 && Number(r.strike) > 0)
    .map(r => ({
      strike: Number(r.strike),
      dSettle: Number(r.dSettle),
      last: Number(r.last || 0),
      volume: Number(r.volume || 0),
      openInterest: Number(r.openInterest || 0)
    }))
    .sort((a, b) => a.strike - b.strike);
}

export async function fetchMarketSnapshot(baseDir, { includeDax = false } = {}) {
  const basePromises = [
    fetchJson(`https://www.eurex.com/api/v1/overallstatistics/${EUREX_PRODUCTS.OESX.id}`),
    fetchJson(`https://www.eurex.com/api/v1/overallstatistics/${EUREX_PRODUCTS.FESX.id}`),
    fetchJson(`https://www.eurex.com/api/v1/overallstatistics/${EUREX_PRODUCTS.FVS.id}`),
    fetchText("https://www.stoxx.com/document/Indices/Current/HistoricalData/h_v2tx.txt"),
    fetchJson("https://query1.finance.yahoo.com/v8/finance/chart/%5ESTOXX50E?range=6mo&interval=1d")
  ];

  const daxPromises = includeDax
    ? [
        fetchJson(`https://www.eurex.com/api/v1/overallstatistics/${EUREX_PRODUCTS.ODAX.id}`),
        fetchJson(`https://www.eurex.com/api/v1/overallstatistics/${EUREX_PRODUCTS.FDAX.id}`),
        fetchJson("https://query1.finance.yahoo.com/v8/finance/chart/%5EGDAXI?range=6mo&interval=1d")
      ]
    : [];

  const [oesxOv, fesxOv, fvsOv, v2txTxt, yahooSx5e, odaxOv, fdaxOv, yahooDax] = await Promise.all([
    ...basePromises,
    ...daxPromises
  ]);

  const busDateRaw = oesxOv?.header?.tradingDates?.[0];
  const busDate = parseTradingDateToYYYYMMDD(busDateRaw);

  const oesxExpiries = selectMonthlyExpiries(oesxOv.dataRows, busDate);
  const odaxExpiries = includeDax && odaxOv ? selectMonthlyExpiries(odaxOv.dataRows, busDate) : [];

  if (oesxExpiries.length === 0 && odaxExpiries.length === 0) {
    throw new Error(`No se encontraron vencimientos mensuales entre 18 y 95 DTE respecto a ${busDate}`);
  }

  const detailJobs = [
    ...oesxExpiries.map(exp => ({ key: "OESX", id: EUREX_PRODUCTS.OESX.id, exp })),
    ...odaxExpiries.map(exp => ({ key: "ODAX", id: EUREX_PRODUCTS.ODAX.id, exp }))
  ];

  const detailResults = await Promise.all(
    detailJobs.map(async job => {
      const url = `https://www.eurex.com/api/v1/overallstatistics/${job.id}?filtertype=detail&productdate=${job.exp.date}&busdate=${busDate}&contracttype=${job.exp.contractType}`;
      const det = await fetchJson(url);
      return {
        key: job.key,
        expiry: job.exp,
        calls: filterValidOptionRows(det.dataRowsCall),
        puts: filterValidOptionRows(det.dataRowsPut)
      };
    })
  );

  const normalizeFutures = rows =>
    (rows || [])
      .filter(r => Number(r.dSettle) > 0)
      .map(r => ({
        date: String(r.date),
        dte: diffDaysYYYYMMDD(busDate, r.date),
        dSettle: Number(r.dSettle),
        last: Number(r.last || 0),
        volume: Number(r.volume || 0),
        openInt: Number(r.openInt || 0)
      }))
      .filter(r => r.dte >= 0)
      .sort((a, b) => a.dte - b.dte);

  const underlyings = {
    OESX: {
      code: "OESX",
      name: EUREX_PRODUCTS.OESX.name,
      mult: EUREX_PRODUCTS.OESX.mult,
      spotClose: Number(oesxOv.header?.underlyingClosingPrice || 0),
      totalVolume: Number(oesxOv.header?.volume || 0),
      totalOI: Number(oesxOv.header?.openInterest || 0),
      putCallRatio: Number(oesxOv.header?.putCallRatio || 0),
      futures: normalizeFutures(fesxOv.dataRows),
      yahoo: parseYahooCloses(yahooSx5e),
      chains: detailResults.filter(x => x.key === "OESX").map(x => ({ expiry: x.expiry, calls: x.calls, puts: x.puts }))
    }
  };

  if (includeDax && odaxOv && fdaxOv && yahooDax) {
    underlyings.ODAX = {
      code: "ODAX",
      name: EUREX_PRODUCTS.ODAX.name,
      mult: EUREX_PRODUCTS.ODAX.mult,
      spotClose: Number(odaxOv.header?.underlyingClosingPrice || 0),
      totalVolume: Number(odaxOv.header?.volume || 0),
      totalOI: Number(odaxOv.header?.openInterest || 0),
      putCallRatio: Number(odaxOv.header?.putCallRatio || 0),
      futures: normalizeFutures(fdaxOv.dataRows),
      yahoo: parseYahooCloses(yahooDax),
      chains: detailResults.filter(x => x.key === "ODAX").map(x => ({ expiry: x.expiry, calls: x.calls, puts: x.puts }))
    };
  }

  const snapshot = {
    fetchedAt: new Date().toISOString(),
    busDate,
    busDateLabel: busDateRaw,
    includeDax,
    v2txHistory: parseV2txTxt(v2txTxt).slice(-260),
    fvsFutures: normalizeFutures(fvsOv.dataRows),
    underlyings
  };

  const dataDir = path.join(baseDir, "data");
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(path.join(dataDir, "latest_snapshot.json"), JSON.stringify(snapshot, null, 2), "utf8");
  return snapshot;
}

export async function loadCachedSnapshot(baseDir) {
  const filePath = path.join(baseDir, "data", "latest_snapshot.json");
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw);
}
