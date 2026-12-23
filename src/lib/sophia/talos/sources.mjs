/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck -- TALOS v3 engine. Typed entry point: ./load.server.ts
// SOPHIA free-source layer. Every fetch is keyless and read-only.
// Each call reports its own status so blocked sources surface as MISSING instead of being filled in.

import { parseYahooChart } from "./engine.mjs";

const UA = {
  "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  Accept: "application/json, text/html, */*",
};
// Yahoo rate limits the browser-style header above but answers this plain one.
const YAHOO = { "User-Agent": "Mozilla/5.0 SOPHIA-Live-Desk/1.5" };
const cache = new Map();

export function makeTracker() {
  const status = [];
  return {
    status,
    log(source, use, ok, detail) {
      status.push({ source, use, status: ok ? "OK" : "MISSING", detail: detail || "" });
    },
  };
}

async function getText(url, { timeoutMs = 8000, headers = {} } = {}) {
  const res = await fetch(url, { headers: { ...UA, ...headers }, signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  const text = await res.text();
  if (!res.ok) throw new Error("HTTP " + res.status);
  if (res.status !== 200 || !text) throw new Error("HTTP " + res.status + " with an empty or challenge body");
  return text;
}

async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  if (cache.size > 300) cache.clear();
  cache.set(key, { at: Date.now(), value });
  return value;
}

// Runs one source, records the outcome, and returns null on failure.
async function tryFetch(tracker, source, use, fn) {
  try {
    const v = await fn();
    const empty = v == null || (Array.isArray(v) && !v.length);
    tracker.log(source, use, !empty, empty ? "source answered with no data for this symbol" : "");
    return empty ? null : v;
  } catch (err) {
    tracker.log(source, use, false, err?.name === "TimeoutError" ? "timed out" : String(err?.message || err).slice(0, 120));
    return null;
  }
}

export const num = (v) => {
  if (v == null) return null;
  const m = String(v).replace(/[$,%+\s]/g, "");
  if (!m || !/^-?\d*\.?\d+([eE]-?\d+)?$/.test(m)) return null;
  return Number(m);
};
// "1.86T" to a number
export const big = (v) => {
  const m = String(v ?? "").replace(/[$,\s]/g, "").match(/^(-?\d*\.?\d+)([KMBT])?$/i);
  if (!m) return null;
  return Number(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[(m[2] || "").toUpperCase()] || 1);
};
export const decode = (s) => String(s ?? "")
  .replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
  .replace(/\s*[\u2014\u2013]\s*/g, " - ").replace(/\s+/g, " ").trim();

const yahooSym = (s) => s.replace(/\./g, "-");
const usDateToIso = (s) => {
  const m = String(s || "").match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? m[3] + "-" + m[1].padStart(2, "0") + "-" + m[2].padStart(2, "0") : null;
};
const longDateToIso = (s) => {
  const m = String(s || "").match(/([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}), (\d{4})/);
  if (!m) return null;
  const mo = "JanFebMarAprMayJunJulAugSepOctNovDec".indexOf(m[1]) / 3 + 1;
  return mo >= 1 && Number.isInteger(mo) ? m[3] + "-" + String(mo).padStart(2, "0") + "-" + m[2].padStart(2, "0") : null;
};

export async function yahooChart(tracker, symbol, interval, range, use, ttl = 0) {
  return tryFetch(tracker, "Yahoo Finance", use, () => cached(["y", symbol, interval, range].join(":"), ttl, async () => {
    const url = "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(yahooSym(symbol)) + "?interval=" + interval + "&range=" + range;
    return parseYahooChart(JSON.parse(await getText(url, { headers: YAHOO })));
  }));
}

// Regular-session 30 minute bars, used for the 4 hour chart when Yahoo is rate limited.
export async function cnbcIntraday(tracker, symbol) {
  return tryFetch(tracker, "CNBC", "4 hour candles backup", () => cached("ci:" + symbol, 120000, async () => {
    const day = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
    const url = "https://ts-api.cnbc.com/harmony/app/bars/" + encodeURIComponent(symbol) + "/30M/" + day(Date.now() - 90 * 86400000) + "000000/" + day(Date.now()) + "235900/adjusted/EST5EDT.json";
    const rows = JSON.parse(await getText(url))?.barData?.priceBars || [];
    const bars = rows.filter((r) => { const hm = r.tradeTime.slice(8, 12); return hm >= "0930" && hm < "1600"; }).map((r) => ({ t: r.tradeTimeinMills / 1000, date: r.tradeTime.slice(0, 4) + "-" + r.tradeTime.slice(4, 6) + "-" + r.tradeTime.slice(6, 8), o: num(r.open), h: num(r.high), l: num(r.low), c: num(r.close), v: r.volume || 0 })).filter((b) => b.o != null && b.h != null && b.l != null && b.c != null);
    return bars.length ? { bars } : null;
  }));
}

export async function monthlyBackup(tracker, symbol, isEtf) {
  return tryFetch(tracker, "StockAnalysis", "5 year monthly tape backup", () => cached("mo:" + symbol, 3600000, async () => {
    const j = JSON.parse(await getText("https://stockanalysis.com/api/symbol/" + (isEtf ? "e" : "s") + "/" + encodeURIComponent(symbol) + "/history?range=5Y&period=Monthly", { timeoutMs: 6000 }));
    return (j.data || []).map((r) => ({ date: r.t, o: r.o, h: r.h, l: r.l, c: r.c })).reverse();
  }));
}

// Index, rate and commodity context in one CNBC call.
const INTERMARKET = [["VIX", ".VIX"], ["10Y yield %", "US10Y"], ["2Y yield %", "US2Y"], ["30Y yield %", "US30Y"], ["Dollar index", ".DXY"], ["Gold", "@GC.1"], ["Oil (WTI)", "@CL.1"], ["Bitcoin", "BTC.CM="]];
export async function intermarket(tracker) {
  const got = await tryFetch(tracker, "CNBC", "intermarket", () => cached("im", 300000, async () => {
    const url = "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=" + encodeURIComponent(INTERMARKET.map((x) => x[1]).join("|")) + "&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json";
    const q = JSON.parse(await getText(url, { timeoutMs: 6000 }))?.FormattedQuoteResult?.FormattedQuote;
    return Array.isArray(q) ? q : null;
  }));
  const rows = INTERMARKET.map(([label, sym]) => { const q = got?.find((x) => x.symbol === sym); return { label, value: num(q?.last) ?? "MISSING", changePct: num(q?.change_pct) ?? "MISSING" }; });
  const [t2, t10] = ["2Y yield %", "10Y yield %"].map((l) => rows.find((r) => r.label === l).value);
  rows.push({ label: "10Y minus 2Y (points)", value: typeof t2 === "number" && typeof t10 === "number" ? +(t10 - t2).toFixed(2) : "MISSING", changePct: "MISSING" });
  return rows;
}

export async function cnbcQuote(tracker, symbol) {
  return tryFetch(tracker, "CNBC", "quote cross-check and fundamentals", async () => {
    const url = "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=" + encodeURIComponent(symbol) + "&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1";
    const q = JSON.parse(await getText(url))?.FormattedQuoteResult?.FormattedQuote?.[0];
    if (!q || num(q.last) == null) return null;
    return {
      name: decode(q.name), price: num(q.last), previousClose: num(q.previous_day_closing), asOf: q.last_time || null,
      volume: num(q.volume), open: num(q.open), high: num(q.high), low: num(q.low), subType: q.subType || null,
      marketCap: big(q.mktcapView), peTtm: num(q.pe), peFwd: num(q.fpe), epsTtm: num(q.eps), epsFwd: num(q.feps),
      revenueTtm: big(q.revenuettm), revenueFwd: big(q.fsales), grossMarginPct: num(q.GROSMGNTTM), netMarginPct: num(q.NETPROFTTM),
      debtToEquityPct: num(q.DEBTEQTYQ), beta: num(q.beta), dividendYieldPct: num(q.dividendyield),
      nextEarnings: usDateToIso(q.EventData?.next_earnings_date), nextEarningsRaw: q.EventData?.next_earnings_date || null,
      announceTime: q.EventData?.announce_time || null, exDividend: usDateToIso(q.EventData?.div_ex_date),
    };
  });
}

let nasdaqDownUntil = 0;
async function nasdaq(path, timeoutMs = 9000) {
  if (Date.now() < nasdaqDownUntil) throw new Error("skipped, Nasdaq timed out within the last 10 minutes");
  try {
    return JSON.parse(await getText("https://api.nasdaq.com/api/" + path, { timeoutMs })).data;
  } catch (err) {
    if (err?.name === "TimeoutError") nasdaqDownUntil = Date.now() + 600000;
    throw err;
  }
}

export async function nasdaqInfo(tracker, symbol, isEtf) {
  return tryFetch(tracker, "Nasdaq", "live bid/ask", async () => {
    const p = (await nasdaq("quote/" + encodeURIComponent(symbol) + "/info?assetclass=" + (isEtf ? "etf" : "stocks"), 6000))?.primaryData;
    if (!p || num(p.lastSalePrice) == null) return null;
    return { price: num(p.lastSalePrice), bid: num(p.bidPrice), ask: num(p.askPrice), asOf: p.lastTradeTimestamp || null, realTime: !!p.isRealTime };
  });
}

export async function nasdaqHistory(tracker, symbol, isEtf) {
  return tryFetch(tracker, "Nasdaq", "daily candles backup (" + symbol + ")", () => cached("nh:" + symbol, 600000, async () => {
    const to = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 560 * 86400000).toISOString().slice(0, 10);
    const rows = (await nasdaq("quote/" + encodeURIComponent(symbol) + "/historical?assetclass=" + (isEtf ? "etf" : "stocks") + "&fromdate=" + from + "&limit=500&todate=" + to, 6000))?.tradesTable?.rows || [];
    return rows.map((r) => ({ date: usDateToIso(r.date), o: num(r.open), h: num(r.high), l: num(r.low), c: num(r.close), v: num(r.volume) || 0 }))
      .filter((r) => r.date && r.o != null && r.h != null && r.l != null && r.c != null).reverse();
  }));
}

// Daily fund bars with a Nasdaq fallback when Yahoo is rate limited.
export async function fundBars(tracker, symbol, range, use, ttl) {
  return (await yahooChart(tracker, symbol, "1d", range, use, ttl))?.bars || withTime(await nasdaqHistory(tracker, symbol, true));
}
export const withTime = (rows) => rows?.map((h) => ({ ...h, t: Date.parse(h.date + "T14:30:00Z") / 1000 })) || null;

export async function nasdaqAnalyst(tracker, symbol) {
  return tryFetch(tracker, "Nasdaq / Zacks", "analyst targets, earnings date, EPS estimates, short interest", () => cached("na:" + symbol, 1800000, async () => {
    const s = encodeURIComponent(symbol);
    const settle = await Promise.allSettled([
      nasdaq("analyst/" + s + "/targetprice", 6000), nasdaq("analyst/" + s + "/earnings-date", 6000),
      nasdaq("company/" + s + "/earnings-surprise", 6000), nasdaq("quote/" + s + "/short-interest?assetClass=stocks", 6000),
      nasdaq("analyst/" + s + "/earnings-forecast", 6000),
    ]);
    const [t, d, sp, si, fc] = settle.map((x) => (x.status === "fulfilled" ? x.value : null));
    if (settle.every((x) => x.status === "rejected")) throw settle[0].reason;
    const o = t?.consensusOverview;
    const text = d?.reportText || "";
    const q = fc?.quarterlyForecast?.rows?.[0];
    const out = {
      target: o && num(o.priceTarget) != null ? { low: num(o.lowPriceTarget), mean: num(o.priceTarget), high: num(o.highPriceTarget), buy: o.buy, hold: o.hold, sell: o.sell } : null,
      earningsDate: longDateToIso(d?.announcement), epsForecast: num((text.match(/consensus EPS forecast for the quarter is \$?(-?[\d.]+\d)/) || [])[1]),
      epsYearAgo: num((text.match(/same quarter last year was \$?(-?[\d.]+\d)/) || [])[1]),
      surprises: (sp?.earningsSurpriseTable?.rows || []).slice(0, 4).map((r) => ({ quarter: r.fiscalQtrEnd, reported: usDateToIso(r.dateReported), eps: num(r.eps), consensus: num(r.consensusForecast), surprisePct: num(r.percentageSurprise) })),
      shortInterest: si?.shortInterestTable?.rows?.[0] ? { settlement: usDateToIso(si.shortInterestTable.rows[0].settlementDate), shares: num(si.shortInterestTable.rows[0].interest), daysToCover: num(si.shortInterestTable.rows[0].daysToCover) } : null,
      epsRange: q ? { quarter: q.fiscalEnd, consensus: num(q.consensusEPSForecast), high: num(q.highEPSForecast), low: num(q.lowEPSForecast), estimates: num(q.noOfEstimates) } : null,
    };
    return out.target || out.earningsDate || out.surprises.length || out.shortInterest || out.epsRange ? out : null;
  }));
}

const cell = (h) => decode(h);
export async function finviz(tracker, symbol) {
  return tryFetch(tracker, "Finviz", "fundamentals, sector, headlines", () => cached("fv:" + symbol, 300000, async () => {
    const html = await getText("https://finviz.com/quote.ashx?t=" + encodeURIComponent(yahooSym(symbol)), { timeoutMs: 9000 });
    const map = {};
    const re = /snapshot-td-label[^>]*>([\s\S]*?)<\/div><\/td><td[^>]*>([\s\S]*?)<\/td>/g;
    for (let m; (m = re.exec(html)); ) {
      const k = cell(m[1]);
      if (!k) continue;
      map[k in map ? k + " #2" : k] = cell(m[2]);
    }
    const catBlock = (html.match(/quote-header_categories"[\s\S]*?<\/div>/) || [""])[0];
    const cats = [...catBlock.matchAll(/f=(sec|industry)_[^>]*>\s*([\s\S]*?)<\/a>/g)].map((m) => ({ kind: m[1], name: cell(m[2]) }));
    const newsBlock = html.slice(Math.max(0, html.indexOf('id="news-table"')));
    const news = [];
    let day = null;
    if (html.includes('id="news-table"')) {
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
      for (const m of newsBlock.matchAll(/<td width="130"[^>]*>([\s\S]*?)<\/td>[\s\S]*?class="tab-link-news" href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<span>\(([\s\S]*?)\)<\/span>/g)) {
        const stamp = cell(m[1]);
        const t = (stamp.match(/\d{1,2}:\d{2}[AP]M/) || [""])[0];
        const d = stamp.match(/([A-Z][a-z]{2})-(\d{2})-(\d{2})/);
        if (/Today/i.test(stamp)) day = today;
        else if (d) day = longDateToIso(d[1] + " " + Number(d[2]) + ", 20" + d[3]);
        const href = decode(m[2]);
        news.push({ title: cell(m[3]), url: href.startsWith("/") ? "https://finviz.com" + href : href, publisher: cell(m[4]), date: day, timeET: t || null, via: "Finviz" });
        if (news.length >= 14) break;
      }
    }
    if (!Object.keys(map).length && !news.length) return null;
    return { map, sector: cats.find((c) => c.kind === "sec")?.name || null, industry: cats.find((c) => c.kind === "industry")?.name || null, news, isFund: "Expense" in map || "AUM" in map };
  }));
}

export async function yahooNews(tracker, symbol) {
  return tryFetch(tracker, "Yahoo Finance", "headlines and sector", () => cached("yn:" + symbol, 300000, async () => {
    const j = JSON.parse(await getText("https://query1.finance.yahoo.com/v1/finance/search?q=" + encodeURIComponent(yahooSym(symbol)) + "&newsCount=10&quotesCount=2", { timeoutMs: 6000, headers: YAHOO }));
    const q = (j.quotes || []).find((x) => x.symbol === yahooSym(symbol)) || {};
    // Yahoo search mixes in unrelated stories, so keep only headlines tagged with this ticker.
    const news = (j.news || []).filter((n) => (n.relatedTickers || []).includes(yahooSym(symbol))).map((n) => {
      const d = new Date(n.providerPublishTime * 1000);
      return { title: decode(n.title), url: n.link, publisher: decode(n.publisher), date: d.toLocaleDateString("en-CA", { timeZone: "America/New_York" }), timeET: d.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" }).replace(" ", ""), via: "Yahoo Finance" };
    });
    if (!news.length && !q.quoteType) return null;
    return { news, sector: q.sector || null, industry: q.industry || null, quoteType: q.quoteType || null };
  }));
}

export async function stockAnalysis(tracker, symbol) {
  return tryFetch(tracker, "StockAnalysis", "fundamentals", () => cached("sa:" + symbol, 1800000, async () => {
    const html = await getText("https://stockanalysis.com/stocks/" + encodeURIComponent(symbol.toLowerCase()) + "/statistics/", { timeoutMs: 9000 });
    const map = {};
    for (const row of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
      const tds = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => cell(x[1]));
      if (tds.length === 2 && tds[0] && !(tds[0] in map)) map[tds[0]] = tds[1];
    }
    return Object.keys(map).length > 10 ? { map, nextEarnings: longDateToIso(map["Earnings Date"]) } : null;
  }));
}

export async function macroCalendar(tracker) {
  return tryFetch(tracker, "ForexFactory calendar", "US macro events this week", () => cached("macro", 3600000, async () => {
    const j = JSON.parse(await getText("https://nfs.faireconomy.media/ff_calendar_thisweek.json", { timeoutMs: 6000 }));
    return j.filter((x) => x.country === "USD" && /High|Medium|Holiday/.test(x.impact)).map((x) => ({ title: decode(x.title), at: new Date(x.date).toISOString(), impact: x.impact, forecast: x.forecast || null, previous: x.previous || null }));
  }));
}

function occExpiry(url) {
  const m = String(url || "").match(/(\d{2})(\d{2})(\d{2})[cp]\d{8}$/i);
  return m ? "20" + m[1] + "-" + m[2] + "-" + m[3] : null;
}

export async function nasdaqChain(symbol, isEtf) {
  const from = new Date(Date.now()).toISOString().slice(0, 10);
  const to = new Date(Date.now() + 75 * 86400000).toISOString().slice(0, 10);
  const d = await nasdaq("quote/" + encodeURIComponent(symbol) + "/option-chain?assetclass=" + (isEtf ? "etf" : "stocks") + "&limit=5000&fromdate=" + from + "&todate=" + to + "&excode=oprac&callput=callput&money=all&type=all", 10000);
  const out = [];
  let groupExp = null;
  for (const r of d?.table?.rows || []) {
    if (r.expirygroup) { groupExp = longDateToIso(r.expirygroup); continue; }
    const strike = num(r.strike), expiration = occExpiry(r.drillDownURL) || groupExp;
    if (strike == null || !expiration) continue;
    for (const [p, type] of [["c", "call"], ["p", "put"]]) {
      out.push({ expiration, strike, type, bid: num(r[p + "_Bid"]), ask: num(r[p + "_Ask"]), last: num(r[p + "_Last"]), volume: num(r[p + "_Volume"]), openInterest: num(r[p + "_Openinterest"]) });
    }
  }
  return out.length ? { source: "Nasdaq option chain (OPRA composite)", quotedAsOf: d.lastTrade || null, contracts: out } : null;
}

export async function yahooChain(symbol) {
  const cred = await cached("ycrumb", 1800000, async () => {
    const a = await fetch("https://fc.yahoo.com/", { headers: YAHOO, signal: AbortSignal.timeout(5000) });
    const cookie = a.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    return { cookie, crumb: await getText("https://query1.finance.yahoo.com/v1/test/getcrumb", { headers: { ...YAHOO, Cookie: cookie }, timeoutMs: 5000 }) };
  });
  const get = async (date) => JSON.parse(await getText("https://query1.finance.yahoo.com/v7/finance/options/" + encodeURIComponent(yahooSym(symbol)) + "?crumb=" + encodeURIComponent(cred.crumb) + (date ? "&date=" + date : ""), { headers: { ...YAHOO, Cookie: cred.cookie } })).optionChain?.result?.[0];
  const first = await get();
  if (!first?.expirationDates?.length) return null;
  const now = Date.now() / 1000;
  const want = first.expirationDates.filter((d) => d > now && d < now + 75 * 86400);
  const target = [...want].sort((a, b) => Math.abs(a - now - 30 * 86400) - Math.abs(b - now - 30 * 86400)).slice(0, 4);
  const res = (await Promise.allSettled(target.map(get))).filter((x) => x.status === "fulfilled").map((x) => x.value);
  const out = [];
  for (const r of res) for (const o of r?.options || []) for (const [k, type] of [["calls", "call"], ["puts", "put"]]) for (const c of o[k] || []) {
    out.push({ expiration: new Date(o.expirationDate * 1000).toISOString().slice(0, 10), strike: c.strike, type, bid: c.bid ?? null, ask: c.ask ?? null, last: c.lastPrice ?? null, volume: c.volume ?? null, openInterest: c.openInterest ?? null });
  }
  return out.length ? { source: "Yahoo Finance option chain", quotedAsOf: null, contracts: out } : null;
}

export async function optionChain(tracker, symbol, isEtf) {
  return cached("oc:" + symbol, 45000, async () => {
    const stamp = (c) => (c ? { ...c, pulledAt: Date.now() } : null);
    return stamp(await tryFetch(tracker, "Yahoo Finance", "option chain", () => yahooChain(symbol)))
      || stamp(await tryFetch(tracker, "Nasdaq", "option chain backup", () => nasdaqChain(symbol, isEtf)));
  });
}

export function freeCharts(symbol, isEtf) {
  const s = encodeURIComponent(symbol);
  const low = encodeURIComponent(symbol.toLowerCase());
  const bc = "https://www.barchart.com/" + (isEtf ? "etfs-funds" : "stocks") + "/quotes/" + s;
  return [
    ["TradingView", "https://www.tradingview.com/chart/?symbol=" + s],
    ["Barchart Overview", bc + "/overview"],
    ["Barchart Opinion", bc + "/opinion"],
    ["Barchart Cheat Sheet", bc + "/cheat-sheet"],
    ["Barchart Options", bc + "/options"],
    ["Finviz", "https://finviz.com/quote.ashx?t=" + encodeURIComponent(yahooSym(symbol))],
    ["Yahoo Finance", "https://finance.yahoo.com/quote/" + encodeURIComponent(yahooSym(symbol))],
    ["StockAnalysis", "https://stockanalysis.com/" + (isEtf ? "etf" : "stocks") + "/" + low + "/"],
    ["CNBC", "https://www.cnbc.com/quotes/" + s],
    ["Investing.com", "https://www.investing.com/search/?q=" + s],
    ["Robinhood", "https://robinhood.com/stocks/" + s],
  ].map(([label, url]) => ({ label, url }));
}
