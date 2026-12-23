// SOPHIA Live Desk v3.0. Read-only and paper only. TALOS is the risk authority.

const state = {
  symbol: "SPY",
  regLen: 30,
  anchorDate: "",
  optView: "both",
  selectedExp: null,
  data: null,
  pollTimer: null,
  countdownTimer: null,
  secondsLeft: 20,
  lastCheckedMs: null,
  notifiedKeys: new Set(),
  overlays: {
    ema9: true, ema20: true, ema50: true, ema200: true,
    sma5: false, sma10: false, sma20: true, sma30: false, sma50: true, sma200: true,
    vwap: true, reg: true, donchian: true,
  },
  dailyChart: null,
  chart4h: null,
};

const SR_STORAGE_KEY = "sophia.sr.levels.v2";
const NOTIF_STORAGE_KEY = "sophia.sr.notif.v2";

function fmtCT(ms) {
  return new Date(ms).toLocaleTimeString("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }) + " CT";
}

function fmtMoney(v, digits = 2) {
  if (v == null || Number.isNaN(Number(v))) return "--";
  return "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function fmtNum(v) {
  if (v == null || Number.isNaN(Number(v))) return "--";
  return Number(v).toLocaleString("en-US");
}

function loadSRLevels() {
  try { return JSON.parse(localStorage.getItem(SR_STORAGE_KEY) || "{}"); } catch { return {}; }
}
function saveSRLevels(map) {
  try { localStorage.setItem(SR_STORAGE_KEY, JSON.stringify(map)); } catch {}
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function fetchDeskData(symbol) {
  const qs = new URLSearchParams({ symbol, regLen: String(state.regLen) });
  if (state.anchorDate) qs.set("anchorDate", state.anchorDate);
  let res;
  try { res = await fetch("/api/sophia-desk?" + qs, { cache: "no-store" }); } catch { return { error: "SOPHIA could not reach the data service. Check your connection and press Refresh Now." }; }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.quote) return { error: json?.error || "The data service answered with HTTP " + res.status + ". Press Refresh Now to try again." };
  state.lastCheckedMs = Date.now();
  return { payload: json };
}

function renderAll(payload) {
  state.data = payload;
  const missing = payload.sources.filter((s) => s.status !== "OK").length;
  document.getElementById("data-source-badge").textContent = payload.meta.source + ". " + (payload.sources.length - missing) + " of " + payload.sources.length + " source checks answered.";

  // Market & Refresh Header
  const msBadge = document.getElementById("market-state-badge");
  msBadge.textContent = payload.meta.marketOpen ? "MARKET OPEN" : "EXTENDED / CLOSED";
  msBadge.className = "pill " + (payload.meta.marketOpen ? "pill-pass" : "pill-neutral");
  document.getElementById("quote-ts").textContent = "Quote: " + payload.meta.asOfCT;
  document.getElementById("checked-ts").textContent = "Checked: " + fmtCT(state.lastCheckedMs || Date.now());

  // Unmissable Red Banner on any 7-Gate Failure
  const redBanner = document.getElementById("gate-red-banner");
  if (payload.sevenGates.failedCount > 0) {
    redBanner.textContent = payload.sevenGates.bannerText;
    redBanner.classList.remove("hidden");
  } else {
    redBanner.classList.add("hidden");
  }

  // Hero
  document.getElementById("hero-symbol").textContent = payload.meta.symbol;
  document.getElementById("hero-name").textContent = payload.meta.name + " · " + payload.meta.exchange;
  document.getElementById("hero-price").textContent = fmtMoney(payload.quote.price);
  const chgEl = document.getElementById("hero-change");
  const sign = payload.quote.change >= 0 ? "+" : "";
  chgEl.textContent = sign + payload.quote.change.toFixed(2) + " (" + sign + payload.quote.changePct.toFixed(2) + "%)";
  chgEl.className = "price-chg " + (payload.quote.change >= 0 ? "up" : "down");
  document.getElementById("hero-range").textContent = "Day H/L: " + fmtMoney(payload.quote.dayHigh) + " / " + fmtMoney(payload.quote.dayLow);
  document.getElementById("hero-vol").textContent = "Vol: " + fmtNum(payload.quote.volume) + " (" + payload.quote.volumeRatio + "x 20D avg)";

  // Earnings Pill
  const ep = document.getElementById("earnings-pill");
  if (payload.earnings?.date) {
    const known = Number.isFinite(payload.earnings.daysToEvent);
    ep.textContent = "Next Earnings: " + (payload.meta.isFund ? "none, this is a fund" : known ? payload.earnings.date + " (" + [payload.earnings.daysToEvent + "d", (payload.earnings.timing || "").toUpperCase()].filter(Boolean).join(" · ") + ")" : "MISSING");
    ep.className = "pill mono " + (payload.earnings.daysToEvent <= 14 ? "pill-fail" : "pill-info");
  } else {
    ep.textContent = "Earnings: " + (payload.earnings?.note || "N/A");
    ep.className = "pill mono pill-neutral";
  }

  // Channel Rule & Squeeze
  document.getElementById("rule-phase").textContent = payload.channels.activeRule.phase;
  document.getElementById("rule-text").textContent = payload.channels.activeRule.ruleText;
  const sqEl = document.getElementById("squeeze-strip");
  sqEl.textContent = "Squeeze / Rail Alert: " + payload.channels.squeeze.alertText;
  sqEl.className = "squeeze-strip mono" + (payload.channels.squeeze.isSqueeze || payload.channels.squeeze.breakoutDirection !== "NONE" ? " hot" : "");

  // Strike Recommendations
  const tb = document.getElementById("trend-badge");
  tb.textContent = payload.strikeRecommendations.trendDirection + " → " + payload.strikeRecommendations.optionSide + "S";
  tb.className = "pill mono " + (payload.strikeRecommendations.trendDirection === "BULLISH" ? "pill-pass" : (payload.strikeRecommendations.trendDirection === "BEARISH" ? "pill-fail" : "pill-caution"));
  const sg = document.getElementById("strikes-grid");
  sg.innerHTML = payload.strikeRecommendations.picks.map(p => `
    <div class="strike-card mono">
      <div class="strike-tier">${p.tier} · ${p.side} (${p.expiration})</div>
      <div class="strike-val">${fmtMoney(p.strike)}</div>
      <div class="strike-sub">Mark: ${p.mark != null ? fmtMoney(p.mark) : "--"} · Δ: ${p.delta != null ? p.delta.toFixed(2) : "--"} · IV: ${p.ivPct != null ? p.ivPct + "%" : "--"}</div>
    </div>
  `).join("");

  // Render Charts, Volume Profile, Wick Bar, 7-Gates, S/R Alerts, Options Chain
  renderCharts(payload);
  renderVolumeProfile(payload.volumeProfile);
  renderWickBar(payload.wickAnalysis.latest, payload.wickAnalysis);
  renderSevenGates(payload.sevenGates);
  renderSRLevelsAndCheckAlerts(payload);
  renderOptionsPanel(payload.options);
  renderRecommendation(payload);
  renderMatrix(payload);
  renderChartLinks(payload);
  renderLenses(payload);
  renderNewsAndEarnings(payload);
  renderSources(payload);
}

function renderCharts(payload) {
  if (typeof LightweightCharts === "undefined") return;
  const dailyEl = document.getElementById("daily-chart");
  const c4hEl = document.getElementById("chart-4h");

  if (state.dailyChart) { state.dailyChart.remove(); state.dailyChart = null; }
  if (state.chart4h) { state.chart4h.remove(); state.chart4h = null; }

  const baseOpts = (el) => ({
    width: el.clientWidth || 800,
    height: el.clientHeight || 390,
    layout: { background: { color: "#0c111b" }, textColor: "#94a3b8", fontFamily: "JetBrains Mono, monospace", fontSize: 11 },
    grid: { vertLines: { color: "#151e2e" }, horzLines: { color: "#151e2e" } },
    crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
    rightPriceScale: { borderColor: "#222d42" },
    timeScale: { borderColor: "#222d42", timeVisible: true },
  });

  // --- DAILY CHART ---
  const chart = LightweightCharts.createChart(dailyEl, baseOpts(dailyEl));
  state.dailyChart = chart;

  const candleSeries = chart.addCandlestickSeries({
    upColor: "#22c55e", downColor: "#ef4444",
    borderUpColor: "#22c55e", borderDownColor: "#ef4444",
    wickUpColor: "#22c55e", wickDownColor: "#ef4444",
  });
  candleSeries.setData(payload.ohlc.map(b => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })));

  // Volume Histogram
  const volSeries = chart.addHistogramSeries({
    priceFormat: { type: "volume" },
    priceScaleId: "",
  });
  volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  volSeries.setData(payload.ohlc.map(b => ({
    time: b.t, value: b.v, color: b.c >= b.o ? "rgba(34,197,94,0.28)" : "rgba(239,68,68,0.28)",
  })));

  // SMAs (5, 10, 20, 30, 50, 200)
  const smaColors = { sma5: "#f472b6", sma10: "#fbbf24", sma20: "#38bdf8", sma30: "#a78bfa", sma50: "#fb923c", sma200: "#e2e8f0" };
  for (const [key, color] of Object.entries(smaColors)) {
    if (!state.overlays[key]) continue;
    const pts = payload.smas.series[key] || [];
    if (!pts.length) continue;
    const s = chart.addLineSeries({ color, lineWidth: key === "sma200" || key === "sma50" ? 2 : 1, priceLineVisible: false, lastValueVisible: false });
    s.setData(pts.map(p => ({ time: p.t, value: p.value })));
  }

  const emaColors = { ema9: "#facc15", ema20: "#2dd4bf", ema50: "#fb7185", ema200: "#c4b5fd" };
  for (const [key, color] of Object.entries(emaColors)) {
    const pts = payload.emas.series[key] || [];
    if (!state.overlays[key] || !pts.length) continue;
    chart.addLineSeries({ color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false }).setData(pts.map((p) => ({ time: p.t, value: p.value })));
  }

  // Depth and height zones: calls enter at depth, puts enter at height.
  const loc = payload.location;
  if (loc && loc !== "MISSING") {
    const line = (price, color, title) => candleSeries.createPriceLine({ price, color, lineWidth: 2, lineStyle: 0, axisLabelVisible: true, title });
    line(loc.bull.entryLimit, "#22c55e", "DEPTH: calls enter below");
    line(loc.bear.entryLimit, "#ef4444", "HEIGHT: puts enter above");
  }

  // Anchored VWAP Channel (±1σ / ±2σ)
  const vwap = payload.channels.anchoredVwapDaily;
  if (state.overlays.vwap && vwap?.points?.length) {
    const addL = (vals, color, style = 0, width = 1) => {
      const s = chart.addLineSeries({ color, lineWidth: width, lineStyle: style, priceLineVisible: false, lastValueVisible: false });
      s.setData(vals);
    };
    addL(vwap.points.map(p => ({ time: p.t, value: p.mid })), "#22d3ee", 0, 2);
    addL(vwap.points.map(p => ({ time: p.t, value: p.upper1 })), "rgba(34,211,238,0.65)", 2, 1);
    addL(vwap.points.map(p => ({ time: p.t, value: p.lower1 })), "rgba(34,211,238,0.65)", 2, 1);
    addL(vwap.points.map(p => ({ time: p.t, value: p.upper2 })), "rgba(34,211,238,0.38)", 1, 1);
    addL(vwap.points.map(p => ({ time: p.t, value: p.lower2 })), "rgba(34,211,238,0.38)", 1, 1);
  }

  // Regression Channel
  const reg = payload.channels.regression;
  if (state.overlays.reg && reg?.points?.length) {
    const addR = (vals, color, style = 2) => {
      const s = chart.addLineSeries({ color, lineWidth: 1, lineStyle: style, priceLineVisible: false, lastValueVisible: false });
      s.setData(vals);
    };
    addR(reg.points.map(p => ({ time: p.t, value: p.mid })), "#c084fc", 0);
    addR(reg.points.map(p => ({ time: p.t, value: p.upper1 })), "rgba(192,132,252,0.55)", 2);
    addR(reg.points.map(p => ({ time: p.t, value: p.lower1 })), "rgba(192,132,252,0.55)", 2);
  }

  // Donchian 20 Channel
  const don = payload.channels.donchian;
  if (state.overlays.donchian && don?.points?.length) {
    const addD = (vals, color) => {
      const s = chart.addLineSeries({ color, lineWidth: 1, lineStyle: 3, priceLineVisible: false, lastValueVisible: false });
      s.setData(vals);
    };
    addD(don.points.map(p => ({ time: p.t, value: p.upper })), "rgba(148,163,184,0.6)");
    addD(don.points.map(p => ({ time: p.t, value: p.lower })), "rgba(148,163,184,0.6)");
  }

  // Price Axis Entry Lines: Strike Recommendations, Max Pain, GEX Walls, User S/R Levels
  for (const p of payload.strikeRecommendations.picks) {
    candleSeries.createPriceLine({
      price: p.entryPriceAxis,
      color: p.tier === "ATM" ? "#38bdf8" : "rgba(56,189,248,0.5)",
      lineWidth: 1,
      lineStyle: 2,
      axisLabelVisible: true,
      title: p.tier + " " + p.side[0] + " $" + p.strike,
    });
  }
  if (payload.options?.maxPain?.strike) {
    candleSeries.createPriceLine({
      price: payload.options.maxPain.strike,
      color: "#f59e0b",
      lineWidth: 1,
      lineStyle: 1,
      axisLabelVisible: true,
      title: "MaxPain $" + payload.options.maxPain.strike,
    });
  }
  if (payload.options?.gex?.callWallStrike) {
    candleSeries.createPriceLine({
      price: payload.options.gex.callWallStrike,
      color: "#4ade80",
      lineWidth: 1,
      lineStyle: 3,
      axisLabelVisible: true,
      title: "GEX CallWall",
    });
  }
  if (payload.options?.gex?.putWallStrike) {
    candleSeries.createPriceLine({
      price: payload.options.gex.putWallStrike,
      color: "#f87171",
      lineWidth: 1,
      lineStyle: 3,
      axisLabelVisible: true,
      title: "GEX PutWall",
    });
  }
  const srList = loadSRLevels()[payload.meta.symbol] || [];
  for (const lv of srList) {
    candleSeries.createPriceLine({
      price: lv.price,
      color: lv.type === "RESISTANCE" ? "#fb7185" : "#34d399",
      lineWidth: 2,
      lineStyle: 0,
      axisLabelVisible: true,
      title: (lv.type === "RESISTANCE" ? "RES " : "SUP ") + "$" + lv.price,
    });
  }

  // Wick Rejection / Absorption Markers on recent candles
  const markers = (payload.wickAnalysis.series || [])
    .filter(w => w.classification !== "NEUTRAL")
    .slice(-16)
    .map(w => ({
      time: w.t,
      position: w.classification === "REJECTION" ? "aboveBar" : "belowBar",
      color: w.classification === "REJECTION" ? "#f87171" : "#4ade80",
      shape: w.classification === "REJECTION" ? "arrowDown" : "arrowUp",
      text: w.classification === "REJECTION" ? "REJ" : "ABS",
    }));
  if (markers.length) candleSeries.setMarkers(markers);

  // Crosshair Hover OHLCV + Wick Readout
  const barByTs = new Map(payload.ohlc.map(b => [b.t, b]));
  const wickByTs = new Map((payload.wickAnalysis.series || []).map(w => [w.t, w]));
  chart.subscribeCrosshairMove(param => {
    if (!param || !param.time) return;
    const b = barByTs.get(param.time);
    if (b) {
      document.getElementById("ohlc-hover-readout").textContent =
        b.date + "  O:" + b.o.toFixed(2) + "  H:" + b.h.toFixed(2) + "  L:" + b.l.toFixed(2) + "  C:" + b.c.toFixed(2) + "  V:" + fmtNum(b.v);
    }
    const w = wickByTs.get(param.time);
    if (w) renderWickBar(w, payload.wickAnalysis);
  });

  chart.timeScale().fitContent();

  // Legend
  const smas = payload.smas.latest;
  document.getElementById("chart-legend").innerHTML = [
    `SMA5: <b>${fmtMoney(smas.sma5)}</b>`,
    `SMA10: <b>${fmtMoney(smas.sma10)}</b>`,
    `SMA20: <b>${fmtMoney(smas.sma20)}</b>`,
    `SMA30: <b>${fmtMoney(smas.sma30)}</b>`,
    `SMA50: <b>${fmtMoney(smas.sma50)}</b>`,
    `SMA200: <b>${fmtMoney(smas.sma200)}</b>`,
    vwap ? `AVWAP (${vwap.anchorDate} low ${fmtMoney(vwap.anchorLow)}): <b>${fmtMoney(vwap.latest.mid)}</b> (±1σ ${fmtMoney(vwap.latest.upper1)}/${fmtMoney(vwap.latest.lower1)})` : "",
    reg ? `Reg(${reg.length}d): slope ${reg.slope >= 0 ? "+" : ""}${reg.slope}/d · R² ${reg.r2}` : "",
    don ? `Donchian(20): ${fmtMoney(don.latest.upper)} / ${fmtMoney(don.latest.lower)}` : "",
  ].filter(Boolean).map(x => `<span>${x}</span>`).join("");

  // --- 4-HOUR ANCHORED VWAP CHART ---
  const c4h = LightweightCharts.createChart(c4hEl, baseOpts(c4hEl));
  state.chart4h = c4h;
  const s4h = c4h.addCandlestickSeries({
    upColor: "#22c55e", downColor: "#ef4444",
    borderUpColor: "#22c55e", borderDownColor: "#ef4444",
    wickUpColor: "#22c55e", wickDownColor: "#ef4444",
  });
  if (payload.ohlc4h?.length) {
    s4h.setData(payload.ohlc4h.map(b => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })));
    const v4 = payload.channels.anchoredVwap4h;
    if (v4?.points?.length) {
      document.getElementById("vwap4h-meta").textContent =
        "4H Anchor: " + v4.anchorDate + " low " + fmtMoney(v4.anchorLow) + " · Mid: " + fmtMoney(v4.latest.mid) + " · ±1σ: " + fmtMoney(v4.latest.upper1) + " / " + fmtMoney(v4.latest.lower1);
      const add4 = (vals, color, style = 0, width = 1) => {
        const l = c4h.addLineSeries({ color, lineWidth: width, lineStyle: style, priceLineVisible: false, lastValueVisible: false });
        l.setData(vals);
      };
      add4(v4.points.map(p => ({ time: p.t, value: p.mid })), "#22d3ee", 0, 2);
      add4(v4.points.map(p => ({ time: p.t, value: p.upper1 })), "rgba(34,211,238,0.65)", 2, 1);
      add4(v4.points.map(p => ({ time: p.t, value: p.lower1 })), "rgba(34,211,238,0.65)", 2, 1);
      add4(v4.points.map(p => ({ time: p.t, value: p.upper2 })), "rgba(34,211,238,0.35)", 1, 1);
      add4(v4.points.map(p => ({ time: p.t, value: p.lower2 })), "rgba(34,211,238,0.35)", 1, 1);
    }
    c4h.timeScale().fitContent();
  }
}

function renderVolumeProfile(vp) {
  if (!vp) return;
  document.getElementById("vp-poc-label").textContent = "POC: " + fmtMoney(vp.poc);
  document.getElementById("vp-footer").textContent = "VAH: " + fmtMoney(vp.vah) + " · VAL: " + fmtMoney(vp.val);
  const maxV = vp.maxBinVolume || 1;
  document.getElementById("vp-bars").innerHTML = vp.bins.map(b => {
    const pct = Math.max(2, Math.round((b.volume / maxV) * 100));
    const isPoc = b.priceMid === vp.poc;
    return `<div class="vp-row ${isPoc ? "poc" : ""}">
      <span>${b.priceMid.toFixed(1)}</span>
      <div class="vp-track"><div class="vp-fill" style="width:${pct}%"></div></div>
    </div>`;
  }).join("");
}

function renderWickBar(w, summary) {
  if (!w) return;
  const cls = w.classification === "REJECTION" ? "wick-tag-rej" : (w.classification === "ABSORPTION" ? "wick-tag-abs" : "");
  document.getElementById("wick-bar").innerHTML = `
    <span><b>WICK ANALYSIS (${w.date}):</b></span>
    <span>Upper Wick: <b>${fmtMoney(w.upperWickDollar)}</b> (${w.upperWickPct}% of range)</span>
    <span>Lower Wick: <b>${fmtMoney(w.lowerWickDollar)}</b> (${w.lowerWickPct}% of range)</span>
    <span>Signal: <span class="${cls}">${w.classification}</span></span>
    <span>Consecutive Rejections @ Resistance (${fmtMoney(summary.activeResistance)}): <b>${summary.consecutiveRejectionCount}</b></span>
    <span>10D Rejections: <b>${summary.recentRejections10d}</b> · 10D Absorptions: <b>${summary.recentAbsorptions10d}</b></span>
  `;
}

function renderSevenGates(sg) {
  const pill = document.getElementById("gates-summary-pill");
  pill.textContent = sg.overallStatus + " (" + sg.passCount + "P / " + sg.cautionCount + " FLAG / " + sg.failedCount + "F)";
  pill.className = "pill mono " + (sg.failedCount > 0 ? "pill-fail" : (sg.cautionCount > 0 ? "pill-caution" : "pill-pass"));

  document.getElementById("seven-gates-list").innerHTML = sg.gates.map(g => {
    const pCls = g.status === "PASS" ? "pill-pass" : (g.status === "FLAG" ? "pill-caution" : "pill-fail");
    return `<div class="gate-row ${g.status === "FAIL" ? "fail" : ""}">
      <div class="gate-name">G${g.id} ${esc(g.name)}</div>
      <div><span class="pill mono ${pCls}">${g.status}</span></div>
      <div>
        <div class="gate-val">${esc(g.actualValue)}</div>
        <div class="gate-thr">Rule: ${esc(g.threshold)}. ${esc(g.detail)}</div>
      </div>
    </div>`;
  }).join("");
}

function renderSRLevelsAndCheckAlerts(payload) {
  const sym = payload.meta.symbol;
  const price = payload.quote.price;
  const map = loadSRLevels();
  const list = map[sym] || [];
  const triggered = [];

  for (const lv of list) {
    const hit = (lv.type === "RESISTANCE" && price >= lv.price) || (lv.type === "SUPPORT" && price <= lv.price);
    if (hit) {
      triggered.push(lv);
      const nKey = sym + ":" + lv.type + ":" + lv.price;
      if (localStorage.getItem(NOTIF_STORAGE_KEY) === "1" && !state.notifiedKeys.has(nKey) && "Notification" in window && Notification.permission === "granted") {
        state.notifiedKeys.add(nKey);
        new Notification("SOPHIA Alert: " + sym + " hit " + lv.type + " $" + lv.price, {
          body: "Live price " + fmtMoney(price) + (lv.note ? ": " + lv.note : ""),
        });
      }
    }
  }

  const banner = document.getElementById("sr-alert-banner");
  if (triggered.length) {
    banner.textContent = "PRICE LEVEL ALERT (" + sym + " @ " + fmtMoney(price) + "): " +
      triggered.map(t => t.type + " " + fmtMoney(t.price) + (t.note ? " (" + t.note + ")" : "")).join(" · ");
    banner.classList.remove("hidden");
  } else {
    banner.classList.add("hidden");
  }

  const listEl = document.getElementById("sr-levels-list");
  if (!list.length) {
    listEl.innerHTML = '<div style="color:var(--muted)">No S/R levels marked for ' + esc(sym) + '. Add a price above to enable auto-alerts.</div>';
    return;
  }
  listEl.innerHTML = list.map((lv, idx) => {
    const hit = (lv.type === "RESISTANCE" && price >= lv.price) || (lv.type === "SUPPORT" && price <= lv.price);
    const dist = (((lv.price - price) / price) * 100).toFixed(2);
    return `<div class="sr-item ${hit ? "triggered" : ""}">
      <span><b>${lv.type}</b> ${fmtMoney(lv.price)} (${dist >= 0 ? "+" : ""}${dist}%) ${lv.note ? "· " + esc(lv.note) : ""} ${hit ? "TAGGED" : ""}</span>
      <button type="button" class="btn-xs" data-del-sr="${idx}">Remove</button>
    </div>`;
  }).join("");
}

function renderOptionsPanel(opt) {
  document.getElementById("options-source-badge").textContent =
    (opt.source || "N/A") + (opt.pulledAtCT ? " · Pulled " + opt.pulledAtCT : "");

  const crush = document.getElementById("iv-crush-banner");
  if (opt.ivMetrics?.ivCrushRisk) {
    crush.textContent = "" + opt.ivMetrics.ivCrushReason;
    crush.classList.remove("hidden");
  } else {
    crush.classList.add("hidden");
  }

  const iv = opt.ivMetrics || {};
  const mp = opt.maxPain;
  const gex = opt.gex;
  document.getElementById("options-metrics-grid").innerHTML = [
    { lbl: "ATM IV (Nearest)", val: iv.atmIvPct != null ? iv.atmIvPct + "%" : "N/A", sub: "HV20: " + (iv.hv20Pct != null ? iv.hv20Pct + "%" : "--") },
    { lbl: "IV Rank", val: "MISSING", sub: "Proxy vs realized range: " + (iv.ivRankProxy ?? "MISSING") },
    { lbl: "Max Pain (" + (mp?.expiration || "--") + ")", val: mp ? fmtMoney(mp.strike) : "N/A", sub: mp ? (mp.distancePct >= 0 ? "+" : "") + mp.distancePct + "% vs spot" : "No chain" },
    { lbl: "Net Gamma (GEX)", val: gex ? (gex.netGexDollars >= 0 ? "+$" : "-$") + fmtNum(Math.abs(gex.netGexDollars)) : "N/A", sub: gex ? gex.regime.split(" ")[0] + " GAMMA" : "No chain" },
    { lbl: "GEX Call / Put Wall", val: gex ? fmtMoney(gex.callWallStrike, 0) + " / " + fmtMoney(gex.putWallStrike, 0) : "N/A", sub: "Zero-Γ Flip: " + (gex?.zeroGammaStrike ? fmtMoney(gex.zeroGammaStrike, 0) : "N/A") },
    { lbl: "Nearest DTE", val: opt.nearestDte != null ? opt.nearestDte + "d" : "N/A", sub: iv.ivCrushRisk ? "IV CRUSH ELEVATED" : "Normal" },
  ].map(m => `<div class="metric-card"><div class="metric-lbl">${m.lbl}</div><div class="metric-val">${m.val}</div><div class="metric-sub">${m.sub}</div></div>`).join("");

  const expSel = document.getElementById("opt-exp-select");
  if (!opt.available || !opt.expirations?.length) {
    expSel.innerHTML = "<option>No chain</option>";
    document.getElementById("options-thead").innerHTML = "";
    document.getElementById("options-tbody").innerHTML = '<tr><td colspan="12" style="color:var(--muted);padding:12px;">MISSING: no free source returned a usable option chain for this ticker.</td></tr>';
    return;
  }

  if (!state.selectedExp || !opt.expirations.includes(state.selectedExp)) {
    state.selectedExp = opt.expirations[0];
  }
  expSel.innerHTML = opt.expirations.map(e => `<option value="${e}" ${e === state.selectedExp ? "selected" : ""}>${e}</option>`).join("");
  renderOptionsTable(opt);
}

function renderOptionsTable(opt) {
  const spot = state.data.quote.price;
  const rows = opt.contracts.filter(c => c.expiration === state.selectedExp);
  const strikes = Array.from(new Set(rows.map(r => r.strike))).sort((a, b) => a - b);
  let atmStrike = strikes[0];
  for (const s of strikes) if (Math.abs(s - spot) < Math.abs(atmStrike - spot)) atmStrike = s;

  const thead = document.getElementById("options-thead");
  const tbody = document.getElementById("options-tbody");

  if (state.optView === "both") {
    thead.innerHTML = `<tr>
      <th class="num">C Bid</th><th class="num">C Ask</th><th class="num">C Mark</th><th class="num">C Vol</th><th class="num">C OI</th><th class="num">C IV</th><th class="num">C Δ</th>
      <th class="strike-col">STRIKE</th>
      <th class="num">P Δ</th><th class="num">P IV</th><th class="num">P OI</th><th class="num">P Vol</th><th class="num">P Mark</th><th class="num">P Bid</th><th class="num">P Ask</th>
    </tr>`;
    const byKey = new Map(rows.map(r => [r.strike + ":" + r.type, r]));
    tbody.innerHTML = strikes.map(s => {
      const c = byKey.get(s + ":call") || {};
      const p = byKey.get(s + ":put") || {};
      const f = (v, d = 2) => v != null ? Number(v).toFixed(d) : "--";
      return `<tr class="${s === atmStrike ? "atm-row" : ""}">
        <td class="num">${f(c.bid)}</td><td class="num">${f(c.ask)}</td><td class="num">${f(c.mark)}</td>
        <td class="num">${fmtNum(c.volume)}</td><td class="num">${fmtNum(c.openInterest)}</td>
        <td class="num">${c.iv != null ? (c.iv * 100).toFixed(1) + "%" : "--"}</td><td class="num">${f(c.delta)}</td>
        <td class="strike-col">${fmtMoney(s)}</td>
        <td class="num">${f(p.delta)}</td><td class="num">${p.iv != null ? (p.iv * 100).toFixed(1) + "%" : "--"}</td>
        <td class="num">${fmtNum(p.openInterest)}</td><td class="num">${fmtNum(p.volume)}</td>
        <td class="num">${f(p.mark)}</td><td class="num">${f(p.bid)}</td><td class="num">${f(p.ask)}</td>
      </tr>`;
    }).join("");
  } else {
    const side = state.optView;
    thead.innerHTML = `<tr><th>Strike</th><th class="num">Bid</th><th class="num">Ask</th><th class="num">Mark</th><th class="num">Volume</th><th class="num">Open Int</th><th class="num">IV %</th><th class="num">Delta</th><th class="num">Gamma</th></tr>`;
    const filtered = rows.filter(r => r.type === side).sort((a, b) => a.strike - b.strike);
    tbody.innerHTML = filtered.map(r => `<tr class="${r.strike === atmStrike ? "atm-row" : ""}">
      <td class="strike-col">${fmtMoney(r.strike)}</td>
      <td class="num">${r.bid != null ? r.bid.toFixed(2) : "--"}</td>
      <td class="num">${r.ask != null ? r.ask.toFixed(2) : "--"}</td>
      <td class="num">${r.mark != null ? r.mark.toFixed(2) : "--"}</td>
      <td class="num">${fmtNum(r.volume)}</td>
      <td class="num">${fmtNum(r.openInterest)}</td>
      <td class="num">${r.iv != null ? (r.iv * 100).toFixed(1) + "%" : "--"}</td>
      <td class="num">${r.delta != null ? r.delta.toFixed(3) : "--"}</td>
      <td class="num">${r.gamma != null ? r.gamma.toFixed(4) : "--"}</td>
    </tr>`).join("");
  }
}

async function loadSymbol(sym) {
  const symbol = sym.trim().toUpperCase() || "SPY", token = (state.loadToken = (state.loadToken || 0) + 1);
  if (symbol !== state.symbol) state.selectedExp = null;
  state.symbol = symbol;
  document.getElementById("ticker-input").value = symbol;
  document.querySelectorAll(".qt").forEach((b) => b.classList.toggle("active", b.dataset.sym === symbol));
  document.getElementById("data-source-badge").textContent = "Loading " + symbol;
  const res = await fetchDeskData(symbol);
  if (token !== state.loadToken) return; // a newer ticker was typed
  const err = document.getElementById("load-error"), stale = state.data && state.data.meta.symbol !== symbol;
  err.classList.toggle("hidden", !res.error);
  document.body.classList.toggle("no-data", !!res.error && (stale || !state.data));
  if (res.error) {
    err.textContent = symbol + ": " + res.error + (state.data && !stale ? " The numbers below are from " + fmtCT(state.lastCheckedMs) + "." : "");
    document.getElementById("data-source-badge").textContent = "Not loaded";
    resetPolling(60);
    return;
  }
  renderAll(res.payload);
  history.replaceState(null, "", "?symbol=" + encodeURIComponent(symbol));
  resetPolling(res.payload.meta.pollIntervalSec || 60);
}

function resetPolling(intervalSec) {
  if (state.pollTimer) clearInterval(state.pollTimer);
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  state.secondsLeft = intervalSec;
  document.getElementById("refresh-countdown").textContent = "Next: " + state.secondsLeft + "s";
  state.countdownTimer = setInterval(() => {
    state.secondsLeft = Math.max(0, state.secondsLeft - 1);
    document.getElementById("refresh-countdown").textContent = "Next: " + state.secondsLeft + "s";
  }, 1000);
  state.pollTimer = setInterval(() => {
    if (document.visibilityState === "visible") {
      loadSymbol(state.symbol);
    }
  }, intervalSec * 1000);
}

// Immediate re-fetch when tab becomes visible again (fixes background-tab stale timestamp bug!)
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    loadSymbol(state.symbol);
  }
});

// Wire UI events
document.getElementById("ticker-form").addEventListener("submit", e => {
  e.preventDefault();
  state.anchorDate = "";
  document.getElementById("anchor-date-input").value = "";
  loadSymbol(document.getElementById("ticker-input").value);
});
document.getElementById("quick-tickers").addEventListener("click", e => {
  const btn = e.target.closest("button[data-sym]");
  if (!btn) return;
  state.anchorDate = "";
  document.getElementById("anchor-date-input").value = "";
  loadSymbol(btn.dataset.sym);
});
document.getElementById("btn-refresh").addEventListener("click", () => loadSymbol(state.symbol));
document.querySelectorAll("input[data-overlay]").forEach(inp => {
  inp.addEventListener("change", () => {
    state.overlays[inp.dataset.overlay] = inp.checked;
    if (state.data) renderCharts(state.data);
  });
});
document.getElementById("reg-len-select").addEventListener("change", e => {
  state.regLen = Number(e.target.value);
  loadSymbol(state.symbol);
});
document.getElementById("btn-anchor-apply").addEventListener("click", () => {
  state.anchorDate = document.getElementById("anchor-date-input").value || "";
  loadSymbol(state.symbol);
});
document.getElementById("btn-anchor-reset").addEventListener("click", () => {
  state.anchorDate = "";
  document.getElementById("anchor-date-input").value = "";
  loadSymbol(state.symbol);
});
document.getElementById("opt-exp-select").addEventListener("change", e => {
  state.selectedExp = e.target.value;
  if (state.data?.options) renderOptionsTable(state.data.options);
});
document.querySelectorAll("button[data-optview]").forEach(btn => {
  btn.addEventListener("click", () => {
    state.optView = btn.dataset.optview;
    document.querySelectorAll("button[data-optview]").forEach(b => b.classList.toggle("active", b === btn));
    if (state.data?.options) renderOptionsTable(state.data.options);
  });
});
document.getElementById("sr-form").addEventListener("submit", e => {
  e.preventDefault();
  const type = document.getElementById("sr-type").value;
  const price = parseFloat(document.getElementById("sr-price").value);
  const note = document.getElementById("sr-note").value.trim();
  if (Number.isNaN(price) || price <= 0) return;
  const map = loadSRLevels();
  map[state.symbol] = map[state.symbol] || [];
  map[state.symbol].push({ type, price, note });
  saveSRLevels(map);
  document.getElementById("sr-price").value = "";
  document.getElementById("sr-note").value = "";
  if (state.data) {
    renderSRLevelsAndCheckAlerts(state.data);
    renderCharts(state.data);
  }
});
document.getElementById("sr-levels-list").addEventListener("click", e => {
  const btn = e.target.closest("button[data-del-sr]");
  if (!btn) return;
  const idx = Number(btn.dataset.delSr);
  const map = loadSRLevels();
  if (map[state.symbol]) {
    map[state.symbol].splice(idx, 1);
    saveSRLevels(map);
    if (state.data) {
      renderSRLevelsAndCheckAlerts(state.data);
      renderCharts(state.data);
    }
  }
});
const notifToggle = document.getElementById("notif-toggle");
notifToggle.checked = localStorage.getItem(NOTIF_STORAGE_KEY) === "1";
notifToggle.addEventListener("change", async () => {
  if (notifToggle.checked) {
    if ("Notification" in window && Notification.permission === "default") {
      await Notification.requestPermission();
    }
    localStorage.setItem(NOTIF_STORAGE_KEY, "1");
  } else {
    localStorage.setItem(NOTIF_STORAGE_KEY, "0");
  }
});

// ---------- v3 panels ----------
const $ = (id) => document.getElementById(id);
const M = "MISSING";
const dol = (v) => (typeof v === "number" ? (v < 0 ? "-" : "") + fmtMoney(Math.abs(v)) : esc(v ?? M));
const show = (v, suffix = "") => (v == null || v === M ? '<span class="missing">MISSING</span>' : esc(v) + suffix);
const verdictClass = (v) => (v === "PAPER CANDIDATE" ? "pill-pass" : v === "NO TRADE" ? "pill-fail" : "pill-caution");
const legText = (l) => (l.type === "SHARES" ? l.action + " " + l.quantity + " shares at " + fmtMoney(l.price) : l.action + " " + l.strike + " " + l.type + " " + l.expiration + " (" + l.bid + " / " + l.ask + ")");
const per = (v) => (typeof v === "number" ? " (" + v + ")" : "");

function moneyRows(s) {
  const credit = s.entryKind === "CREDIT";
  return [
    [credit ? "You collect" : "Cost", dol(s.entryDollars) + per(s.entryPerShare)],
    [credit ? "If filled now, collect" : "If filled now, cost", dol(s.fillNowDollars)],
    ["Target profit", "+" + dol(s.targetProfit) + per(s.targetPerShare)], ["Stop loss", "-" + dol(s.stopLoss) + per(s.stopPerShare)],
    ["Max loss", "-" + dol(s.maxLoss)], ["Max gain", s.maxGain === "UNLIMITED" ? "No cap" : "+" + dol(s.maxGain)],
    ["Breakeven stock price", dol(s.breakeven)], ["Reward to risk", s.riskReward === M ? M : s.riskReward + " to 1"],
    ["Exit by", esc(s.exitBy.label) + ", " + esc(s.exitBy.why)],
  ].map(([k, v]) => "<dt>" + k + "</dt><dd>" + v + "</dd>").join("");
}

function renderRecommendation(p) {
  const r = p.recommendation, loc = p.location, t = r.ticket;
  $("rec-verdict").textContent = r.verdict;
  $("rec-verdict").className = "pill mono " + verdictClass(r.verdict);
  $("rec-bias").textContent = "Evidence: " + r.bias.direction + " (" + r.bias.score + " of " + r.bias.maxScore + ")";
  $("rec-reason").textContent = r.reason + ".";
  $("range-box").innerHTML = loc === M ? "" : '<div class="range-head"><b>Range position ' + loc.rangePositionPct + '%</b><span>' + esc(loc.basis) + '</span></div><div class="range-track" role="img" aria-label="Range position ' + loc.rangePositionPct + ' percent"><i style="left:' + Math.min(100, Math.max(0, loc.rangePositionPct)) + '%"></i></div><div class="range-ends mono"><span>DEPTH ' + fmtMoney(loc.rangeLow) + "</span><span>HEIGHT " + fmtMoney(loc.rangeHigh) + '</span></div><div class="two-col-grid">' +
    [loc.bull, loc.bear].map((s) => '<div class="zone-card"><b>' + esc(s.side) + '</b> <span class="pill mono ' + (s.inZone ? "pill-pass" : "pill-caution") + '">' + esc(s.flag) + "</span><p>Enter " + fmtMoney(s.entryZone.low) + " to " + fmtMoney(s.entryZone.high) + ". Exit " + fmtMoney(s.exitZone.low) + " to " + fmtMoney(s.exitZone.high) + ". Wrong on a daily close past " + fmtMoney(s.stop) + ".</p><p class=\"fine\">Levels in the entry zone: " + (s.levels.map((l) => esc(l.source) + " " + fmtMoney(l.price)).join(", ") || "none found") + "</p></div>").join("") + "</div>";
  $("rec-ticket").innerHTML = !t ? '<p class="fine">No ticket. The matrix below shows what each strategy would cost.</p>' : '<div class="ticket"><div><b>' + esc(t.name) + "</b> (playbook " + esc(t.playbook) + ")<br>" + t.legs.map((l) => esc(legText(l))).join("<br>") + "<p>Trigger: " + esc(t.entryTrigger) + ". Limit " + (t.id === "fractional_shares" ? fmtMoney(t.entryPerShare) + " a share" : dol(t.entryDollars) + per(t.entryPerShare)) + ".</p><p>Invalidation: " + esc(t.invalidation.rule) + ".</p><p>" + esc(t.explain) + "</p>" + (t.requote ? '<p class="fine">' + esc(t.requote) + "</p>" : "") + '</div><dl class="money">' + moneyRows(t) + "</dl></div>";
  const li = (c) => "<li><b>" + esc(c.topic) + ".</b> " + esc(c.text) + "</li>";
  $("rec-for").innerHTML = r.supportingClauses.map(li).join("");
  $("rec-against").innerHTML = r.counterRisks.map(li).join("");
  $("rec-card").textContent = "Execution score " + (r.executionScore.points === M ? M : r.executionScore.points + " of " + r.executionScore.outOf) + ", real quote " + r.executionScore.realQuote + ". " + r.executionScore.note + " " + r.cardStatus;
}

function renderMatrix(p) {
  $("matrix-grid").innerHTML = p.strategyMatrix.map((s) => {
    const top = '<div class="mx-top"><b>' + esc(s.name) + '</b><span class="pill mono pill-neutral">' + esc(s.bias) + "</span></div>";
    if (s.status === M) return '<article class="mx">' + top + '<p class="missing">MISSING</p><p>' + esc(s.reason) + '.</p><p class="fine">' + esc(s.explain) + "</p></article>";
    return '<article class="mx">' + top + '<p><span class="pill mono ' + (s.liveFit === "YES" ? "pill-pass" : "pill-neutral") + '">LIVE FIT ' + s.liveFit + '</span> <span class="pill mono ' + (s.locationReady ? "pill-pass" : "pill-caution") + '">' + esc(s.locationFlag) + '</span></p><p class="mono legs">' + s.legs.map((l) => esc(legText(l))).join("<br>") + "</p>" + (s.requirement ? "<p><b>" + esc(s.requirement) + "</b></p>" : "") + '<dl class="money">' + moneyRows(s) + "</dl><p>" + esc(s.explain) + '</p><p class="fine">' + [s.liveFitReason, s.entryTrigger, s.invalidation.rule + " proves it wrong", s.exitRule.replace(/\.$/, ""), s.breakevenCheck && "Breakeven is " + s.breakevenCheck.replace(/^MARKET/, "flagged: MARKET"), s.quoteQuality !== "OK" && s.quoteQuality, s.earningsRisk && "Earnings " + s.earningsRisk.replace(/^EARNINGS RISK/, "flag, EARNINGS RISK")].filter(Boolean).map(esc).join(". ") + ".</p></article>";
  }).join("");
}

function tvFrame() {
  const box = $("tv-box");
  if (box.classList.contains("hidden") || box.dataset.sym === state.symbol) return;
  box.dataset.sym = state.symbol;
  box.innerHTML = '<iframe title="TradingView chart" loading="lazy" src="https://s.tradingview.com/widgetembed/?symbol=' + encodeURIComponent(state.symbol) + '&interval=D&theme=dark&style=1&timezone=America%2FChicago&studies=%5B%22RSI%40tv-basicstudies%22%2C%22MACD%40tv-basicstudies%22%5D"></iframe>';
}
function renderChartLinks(p) {
  $("chart-links").innerHTML = p.freeCharts.map((l) => '<a href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer">' + esc(l.label) + "</a>").join("");
  tvFrame();
}
$("btn-tv").addEventListener("click", () => {
  const hid = $("tv-box").classList.toggle("hidden");
  $("btn-tv").textContent = hid ? "Show TradingView chart" : "Hide TradingView chart";
  tvFrame();
});

function renderLenses(p) {
  const L = p.lenses, q = L.quantitative, f = L.fundamental, t = L.technical, w = L.wick, c = L.candlestick, wd = L.qualitative.wind;
  const rows = (a) => '<dl class="kv">' + a.map(([k, v]) => "<dt>" + k + "</dt><dd>" + v + "</dd>").join("") + "</dl>";
  const fv = (k) => { const x = f[k].value; return x === M ? show(M) : typeof x === "number" ? fmtNum(x) : esc(x); };
  const tgt = f.analystTarget.value, em = q.expectedMove, cr = t.sma.cross, bb = t.bollinger, mc = t.oscillators.macd, rs = (k) => { const x = t.relativeStrengthVsSpy[k]; return x === M ? show(M) : (x.spreadPct >= 0 ? "+" : "") + x.spreadPct + " pts"; };
  const lv = (a) => a.map((x) => fmtMoney(x.price) + " " + esc(x.source)).join("<br>") || "none";
  const ch = (x) => (x === M ? show(M) : fmtMoney(x.lower1) + " / " + fmtMoney(x.mid) + " / " + fmtMoney(x.upper1));
  const fib = (o) => Object.entries(o).map(([k, v]) => k + "%: " + (typeof v === "number" ? fmtMoney(v) : esc(v))).join("<br>");
  const card = (name, body) => '<article class="lens"><h3>' + name + "</h3>" + body + "</article>";
  $("lens-grid").innerHTML = [
    card("Qualitative", "<p>" + esc(L.qualitative.summary) + "</p>" + rows([["Sector", show(L.qualitative.sector)], ["Industry", show(L.qualitative.industry)], ...wd.layers.map((x) => [esc(x.layer), show(x.status) + '<br><span class="fine">' + esc(x.detail) + "</span>"]), ["Sentiment lane", esc(L.qualitative.sentimentLane)]])),
    card("Quantitative", rows([["Z-score 20 / 50 day", show(q.zScore20) + " / " + show(q.zScore50)], ["Regression", q.regression === M ? show(M) : q.regression.slopePctPerDay + "% a day, R² " + q.regression.r2], ["Realized vol 20 / 60 day", show(q.hv20Pct, "%") + " / " + show(q.hv60Pct, "%")], ["ATM IV", show(q.atmIvPct, "%")], ["IV rank", show(q.ivRank)], ["Expected move", em === M ? show(M) : fmtMoney(em.oneSigmaDollars) + " (" + em.oneSigmaPct + "%) by " + em.expiration + "<br>" + fmtMoney(em.low) + " to " + fmtMoney(em.high)], ["Put/call OI", p.flow.putCall === M ? show(M) : show(p.flow.putCall.putCallOpenInterest)], ["Backtest", esc(q.backtest)], ...p.intermarket.map((x) => [esc(x.label), show(x.value) + (x.changePct === M ? "" : " (" + x.changePct + "%)")])])),
    card("Fundamental", f.isFund ? rows([["Type", "Fund"], ["Category", show(f.fund.category)], ["Assets", show(f.fund.aum)], ["Expense ratio", show(f.fund.expenseRatio)], ["Holdings", show(f.fund.holdings)], ["Flows, 1 month", show(f.fund.flows1m)], ["Flows, year to date", show(f.fund.flowsYtd)], ["Company figures", "Not applicable"]]) : rows([["Market cap", fv("marketCap")], ["P/E trailing / forward", fv("peTrailing") + " / " + fv("peForward")], ["PEG / price to book", fv("pegRatio") + " / " + fv("priceToBook")], ["Revenue growth YoY", fv("revenueGrowthYoY")], ["EPS growth YoY", fv("epsGrowthYoY")], ["Gross / operating / net margin", [fv("grossMargin"), fv("operatingMargin"), fv("profitMargin")].join(" / ")], ["Cash / debt", fv("cash") + " / " + fv("totalDebt")], ["Free cash flow", fv("freeCashFlow")], ["Short, % of float", fv("shortPctFloat")], ["Days to cover", fv("daysToCover")], ["Analyst target", tgt === M ? show(M) : dol(tgt.low) + " / " + dol(tgt.mean) + " / " + dol(tgt.high)]])),
    card("Technical", rows([["Structure", esc(t.trend.label)], ["EMA 9 / 20 / 50 / 200", [9, 20, 50, 200].map((n) => dol(t.emas["ema" + n])).join(" / ")], ["SMA50 vs SMA200", cr === M ? show(M) : esc(cr.state) + "<br>" + esc(cr.coil)], ["RSI(14)", show(t.oscillators.rsi14)], ["MACD histogram", mc === M ? show(M) : mc.histogram + ", " + mc.slope.toLowerCase()], ["ADX / Stoch K", show(t.oscillators.adx14) + " / " + show(t.oscillators.stochasticK)], ["Bollinger", bb === M ? show(M) : fmtMoney(bb.lower) + " to " + fmtMoney(bb.upper) + ", squeeze " + bb.squeeze], ["VWAP daily (low / mid / high)", ch(t.channels.anchoredVwapDaily)], ["VWAP 4 hour", ch(t.channels.anchoredVwap4h)], ["vs SPY 5 / 20 / 63 day", [rs("d5"), rs("d20"), rs("d63")].join(" / ")], ["Support", lv(t.support)], ["Resistance", lv(t.resistance)], ["Fib " + fmtMoney(t.fibonacci.anchorLow.price) + " to " + fmtMoney(t.fibonacci.anchorHigh.price), fib(t.fibonacci.retracements)], ["Fib extensions", fib(t.fibonacci.extensions)]])),
    card("Wick", rows([["Latest bar", esc(w.latest.date) + (w.latest.provisional ? " (not closed)" : "")], ["Upper / lower wick", w.latest.upperWickPct + "% / " + w.latest.lowerWickPct + "%"], ["Close location", show(w.latest.clv)], ["5 day rejections / absorptions", w.counts5d.rejections + " / " + w.counts5d.absorptions], ["20 day rejections / absorptions", w.counts20d.rejections + " / " + w.counts20d.absorptions], ["Sweeps, 20 days", w.sweeps20d.map((x) => esc(x.date + " " + x.event)).join("<br>") || "none"], ["Exhaustion", w.exhaustionFlags.map(esc).join("<br>") || "none"]]) + '<p class="fine">' + esc(w.rule) + "</p>"),
    card("Candlestick", "<p>3 day bias: <b>" + c.netBias3d + "</b></p>" + (c.patterns.length ? '<ul class="clauses">' + c.patterns.slice(0, 12).map((x) => "<li>" + esc(x.date) + " <b>" + esc(x.pattern) + "</b> " + x.bias + (x.provisional ? " (not closed)" : "") + "</li>").join("") + "</ul>" : "<p>No pattern in the last 10 bars.</p>")),
  ].join("");
}

function renderNewsAndEarnings(p) {
  const n = p.lenses.qualitative.headlines, e = p.earnings, m = p.lenses.qualitative.macro;
  $("news-list").innerHTML = n === M ? '<p class="missing">MISSING: no free headline source answered.</p>' : '<ul class="clauses">' + n.map((x) => '<li><a href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer">' + esc(x.title) + '</a><br><span class="fine">' + esc([x.publisher, x.date, x.timeET && x.timeET + " ET"].filter(Boolean).join(", ")) + "</span></li>").join("") + "</ul>";
  const er = e.epsRange, sur = e.lastSurprises;
  $("earnings-box").innerHTML = '<dl class="kv"><dt>Next earnings</dt><dd>' + (p.meta.isFund ? "Fund, none" : show(e.date) + (e.date === M ? "" : ", in " + e.daysToEvent + " days")) + (e.conflict ? "<br>Sources disagree: " + esc(e.source) : "") + "</dd><dt>EPS forecast</dt><dd>" + (p.meta.isFund ? "Not applicable" : dol(e.epsForecast) + (er === M ? "" : " (range " + dol(er.low) + " to " + dol(er.high) + ", " + er.estimates + " estimates)")) + "</dd><dt>EPS a year ago</dt><dd>" + (p.meta.isFund ? "Not applicable" : dol(e.epsYearAgo)) + "</dd><dt>Quarter revenue forecast</dt><dd>" + (p.meta.isFund ? "Not applicable" : show(e.revenueForecastQuarter)) + "</dd></dl>" +
    (sur === M ? "" : "<h3>Last reports</h3><ul class=\"clauses\">" + sur.map((s) => "<li>" + esc(s.quarter) + ": " + dol(s.eps) + " vs " + dol(s.consensus) + " expected (" + s.surprisePct + "%)</li>").join("") + "</ul>") +
    "<h3>US events ahead</h3><p class=\"fine\">" + esc(m.calendarStatus) + '</p><ul class="clauses">' + m.events.map((x) => "<li>" + esc(x.atCT) + " <b>" + esc(x.title) + "</b>" + (x.hard ? " (hard gate)" : "") + "</li>").join("") + "</ul>";
}

function renderSources(p) {
  $("source-list").innerHTML = p.sources.map((s) => '<div><span class="' + (s.status === "OK" ? "" : "missing") + '">' + s.status + "</span> " + esc(s.source + ": " + s.use + (s.detail ? " (" + s.detail + ")" : "")) + "</div>").join("");
}

// Boot
loadSymbol(new URLSearchParams(location.search).get("symbol") || "SPY");
