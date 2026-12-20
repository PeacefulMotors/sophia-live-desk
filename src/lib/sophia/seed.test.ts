import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSeed } from "./seed.parse.ts";

test("TradingView export, sections and exchange prefixes", () => {
  assert.deepEqual(parseSeed("###Tech,NASDAQ:AAPL,NASDAQ:NVDA,###Etf,AMEX:SPY,NYSE:BRK.B"), ["AAPL", "NVDA", "SPY", "BRK.B"]);
});
test("FinViz CSV uses the Ticker column", () => {
  const csv = 'No.,Ticker,Company,Sector\n1,AMD,"Advanced Micro Devices, Inc.",Technology\n2,TSLA,Tesla,Consumer\n';
  assert.deepEqual(parseSeed(csv), ["AMD", "TSLA"]);
});
test("Barchart CSV uses Symbol and skips the footer", () => {
  const csv = 'Symbol,Name,Last\nIQ,iQIYI,2.1\n"LAES",SEALSQ,3.3\nDownloaded from Barchart.com as of 12-20-2026\n';
  assert.deepEqual(parseSeed(csv), ["IQ", "LAES"]);
});
test("plain list: dedupes and drops junk", () => {
  assert.deepEqual(parseSeed("spy qqq, spy; $$$ 123 TOOLONGTICKER IWM"), ["SPY", "QQQ", "IWM"]);
});
