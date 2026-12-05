// ==========================================
// YODDHA X — 1-MINUTE AI ENGINE v2 (LIVE DATA)
// Indicators computed from real market candles only.
// Storage uses a NEW versioned key; legacy pattern memory is untouched.
// ==========================================

import type { MarketCandle } from "./market-data-client";

export type SignalType = "CALL" | "PUT" | "WAIT";

export interface EngineIndicatorSnapshot {
  ema20: number | null;
  ema50: number | null;
  ema170: number | null;
  ema200: number | null;
  rsi14: number | null;
  support: number | null;
  resistance: number | null;
  trend: "BULLISH" | "BEARISH" | "NEUTRAL";
  trendStrength: number; // 0-100
  bodyPercent: number; // last candle body / range
  upperWickPercent: number;
  lowerWickPercent: number;
  breakout: "UP" | "DOWN" | null;
  reversal: "BULLISH" | "BEARISH" | null;
}

export interface EngineSignal {
  signal: SignalType;
  confidence: number; // 0-100
  reasons: string[];
  candleTime: number; // unix seconds of the analyzed (closed) candle
  price: number;
  snapshot: EngineIndicatorSnapshot;
  analyzedAt: number;
}

export interface EngineState {
  lastAnalyzedCandleTime: number | null;
  lastSignal: EngineSignal | null;
}

// ---------- Versioned storage (separate from legacy "yoddha-pattern-library") ----------

const ENGINE_STORAGE_KEY = "yoddhax-live-engine-v2";

export function loadEngineState(): EngineState {
  try {
    const raw = localStorage.getItem(ENGINE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as EngineState;
      if (typeof parsed.lastAnalyzedCandleTime === "number" || parsed.lastAnalyzedCandleTime === null) {
        return parsed;
      }
    }
  } catch {
    // fall through to empty state
  }
  return { lastAnalyzedCandleTime: null, lastSignal: null };
}

export function saveEngineState(state: EngineState): void {
  try {
    localStorage.setItem(ENGINE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // storage full or unavailable — engine keeps working in-memory
  }
}

// ---------- Indicators ----------

export function calculateEMA(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  // Seed with SMA of the first `period` values
  let ema = values.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

export function calculateRSI(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const change = closes[i] - closes[i - 1];
    if (change > 0) avgGain += change;
    else avgLoss -= change;
  }
  avgGain /= period;
  avgLoss /= period;

  // Wilder smoothing over the remainder
  for (let i = period + 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
  }

  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

// Support / resistance from recent swing highs and lows
export function calculateSupportResistance(candles: MarketCandle[], lookback = 60): { support: number | null; resistance: number | null } {
  const recent = candles.slice(-lookback);
  if (recent.length < 5) return { support: null, resistance: null };

  const highs = recent.map((c) => c.high);
  const lows = recent.map((c) => c.low);

  // Swing points: local extremes with 2-candle shoulders
  const swingHighs: number[] = [];
  const swingLows: number[] = [];
  for (let i = 2; i < recent.length - 2; i++) {
    if (recent[i].high > recent[i - 1].high && recent[i].high > recent[i - 2].high && recent[i].high > recent[i + 1].high && recent[i].high > recent[i + 2].high) {
      swingHighs.push(recent[i].high);
    }
    if (recent[i].low < recent[i - 1].low && recent[i].low < recent[i - 2].low && recent[i].low < recent[i + 1].low && recent[i].low < recent[i + 2].low) {
      swingLows.push(recent[i].low);
    }
  }

  const resistance = swingHighs.length > 0 ? Math.max(...swingHighs.slice(-5)) : Math.max(...highs);
  const support = swingLows.length > 0 ? Math.min(...swingLows.slice(-5)) : Math.min(...lows);

  return { support, resistance };
}

export function analyzeCandles(candles: MarketCandle[]): EngineIndicatorSnapshot {
  const closes = candles.map((c) => c.close);
  const last = candles[candles.length - 1];

  const ema20 = calculateEMA(closes, 20);
  const ema50 = calculateEMA(closes, 50);
  const ema170 = calculateEMA(closes, 170);
  const ema200 = calculateEMA(closes, 200);
  const rsi14 = calculateRSI(closes, 14);
  const { support, resistance } = calculateSupportResistance(candles);

  const range = last.high - last.low;
  const body = Math.abs(last.close - last.open);
  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const bodyPercent = range > 0 ? (body / range) * 100 : 0;
  const upperWickPercent = range > 0 ? (upperWick / range) * 100 : 0;
  const lowerWickPercent = range > 0 ? (lowerWick / range) * 100 : 0;

  // Trend confirmation from EMA stack
  let trend: EngineIndicatorSnapshot["trend"] = "NEUTRAL";
  let trendStrength = 0;
  if (ema20 !== null && ema50 !== null) {
    const bullishStack = ema20 > ema50 && (ema170 === null || ema20 > ema170) && (ema200 === null || ema50 > ema200);
    const bearishStack = ema20 < ema50 && (ema170 === null || ema20 < ema170) && (ema200 === null || ema50 < ema200);
    if (bullishStack) {
      trend = "BULLISH";
      trendStrength = Math.min(100, Math.abs(ema20 - ema50) / (last.close / 1000 || 1) * 100 + 40);
    } else if (bearishStack) {
      trend = "BEARISH";
      trendStrength = Math.min(100, Math.abs(ema20 - ema50) / (last.close / 1000 || 1) * 100 + 40);
    }
  }

  // Breakout: close beyond latest support/resistance
  let breakout: EngineIndicatorSnapshot["breakout"] = null;
  if (resistance !== null && last.close > resistance && last.open <= resistance) breakout = "UP";
  if (support !== null && last.close < support && last.open >= support) breakout = "DOWN";

  // Reversal: rejection wicks against candle direction
  let reversal: EngineIndicatorSnapshot["reversal"] = null;
  if (range > 0) {
    if (lowerWickPercent > 55 && upperWickPercent < 25) reversal = "BULLISH";
    else if (upperWickPercent > 55 && lowerWickPercent < 25) reversal = "BEARISH";
  }

  return {
    ema20, ema50, ema170, ema200, rsi14, support, resistance,
    trend, trendStrength, bodyPercent, upperWickPercent, lowerWickPercent,
    breakout, reversal,
  };
}

// ---------- Signal generation (closed candles only) ----------

const MIN_CANDLES = 30; // meaningful EMA20/50 + RSI
const FULL_CANDLES = 200; // EMA200 available

export function generateEngineSignal(candles: MarketCandle[], candleTime: number): EngineSignal | null {
  // Only analyze the candle that just closed: everything strictly before `candleTime` open.
  const closed = candles.filter((c) => c.time < candleTime);
  if (closed.length < MIN_CANDLES) return null;

  const snapshot = analyzeCandles(closed);
  const last = closed[closed.length - 1];
  const reasons: string[] = [];
  let score = 0; // positive = CALL pressure, negative = PUT pressure

  const prev = closed.length >= 2 ? closed[closed.length - 2] : null;

  // EMA trend
  if (snapshot.trend === "BULLISH") {
    score += 2;
    reasons.push("EMA stack bullish (20>50" + (snapshot.ema200 !== null ? ">200" : "") + ")");
  } else if (snapshot.trend === "BEARISH") {
    score -= 2;
    reasons.push("EMA stack bearish (20<50" + (snapshot.ema200 !== null ? "<200" : "") + ")");
  }

  // Fast/slow cross on last candle
  if (snapshot.ema20 !== null && snapshot.ema50 !== null && prev && closed.length >= 2) {
    const prevCloses = closed.slice(0, -1).map((c) => c.close);
    const prevEma20 = calculateEMA(prevCloses, 20);
    const prevEma50 = calculateEMA(prevCloses, 50);
    if (prevEma20 !== null && prevEma50 !== null) {
      const crossedUp = prevEma20 <= prevEma50 && snapshot.ema20 > snapshot.ema50;
      const crossedDown = prevEma20 >= prevEma50 && snapshot.ema20 < snapshot.ema50;
      if (crossedUp) {
        score += 2;
        reasons.push("EMA 20/50 bullish cross");
      } else if (crossedDown) {
        score -= 2;
        reasons.push("EMA 20/50 bearish cross");
      }
    }
  }

  // RSI
  if (snapshot.rsi14 !== null) {
    if (snapshot.rsi14 < 30) {
      score += 1.5;
      reasons.push(`RSI oversold (${snapshot.rsi14.toFixed(1)})`);
    } else if (snapshot.rsi14 > 70) {
      score -= 1.5;
      reasons.push(`RSI overbought (${snapshot.rsi14.toFixed(1)})`);
    } else if (snapshot.rsi14 > 55) {
      score += 0.5;
      reasons.push(`RSI bullish (${snapshot.rsi14.toFixed(1)})`);
    } else if (snapshot.rsi14 < 45) {
      score -= 0.5;
      reasons.push(`RSI bearish (${snapshot.rsi14.toFixed(1)})`);
    } else {
      reasons.push(`RSI neutral (${snapshot.rsi14.toFixed(1)})`);
    }
  }

  // Breakout
  if (snapshot.breakout === "UP") {
    score += 2;
    reasons.push("Resistance breakout confirmed");
  } else if (snapshot.breakout === "DOWN") {
    score -= 2;
    reasons.push("Support breakdown confirmed");
  }

  // Reversal (wicks)
  if (snapshot.reversal === "BULLISH") {
    score += 1.5;
    reasons.push("Long lower wick — bullish rejection");
  } else if (snapshot.reversal === "BEARISH") {
    score -= 1.5;
    reasons.push("Long upper wick — bearish rejection");
  }

  // Body strength: strong body in candle direction
  if (snapshot.bodyPercent > 70) {
    const green = last.close > last.open;
    score += green ? 1 : -1;
    reasons.push(`${green ? "Bullish" : "Bearish"} marubozu body (${snapshot.bodyPercent.toFixed(0)}%)`);
  }

  const signal: SignalType = score >= 2 ? "CALL" : score <= -2 ? "PUT" : "WAIT";
  const confidence = signal === "WAIT"
    ? 0
    : Math.min(95, Math.round(50 + Math.abs(score) * 9 + snapshot.trendStrength * 0.1));

  return {
    signal,
    confidence,
    reasons,
    candleTime,
    price: last.close,
    snapshot,
    analyzedAt: Date.now(),
  };
}

// ---------- Candle-close synchronization ----------

export function secondsUntilNextMinuteClose(now: number = Date.now()): number {
  const ms = 60_000;
  return Math.ceil((Math.floor(now / ms) * ms + ms - now) / 1000);
}
