import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { createWorker } from "tesseract.js";
import { Loader2, AlertTriangle, TrendingUp, TrendingDown, Shield, Zap, Activity, Layers, Image as ImageIcon, Brain } from "lucide-react";

// ============================================
// TYPES
// ============================================

type Color = "GREEN" | "RED" | "NEUTRAL";
type Signal = "WAIT" | "CALL" | "PUT";
type Outcome = "WIN" | "LOSS";

type Candle = {
  id: number; x: number; width: number; top: number; bottom: number;
  bodyTop: number; bodyBottom: number; closeY: number; color: Color;
  body: number; upper: number; lower: number; upperRatio: number; lowerRatio: number;
  shape: string; timestamp: number;
};

type Memory = {
  key: string; description: string; green: number; red: number; neutral: number;
  wins: number; losses: number; confidence: number; occurrences: number;
  lossStreak: number; reverse: boolean; lastOutcomeCandleId?: number;
};

type AutoPattern = {
  key: string;
  length: number;
  green: number;
  red: number;
  neutral: number;
  wins: number;
  losses: number;
  occurrences: number;
  confidence: number;
  bestOutcome: Signal;
};

type Brain = {
  memories: Memory[];
  trades: Array<{ pattern: string; result: Outcome; price: number }>;
  autoPatterns: AutoPattern[];
  extractedRules: ExtractedRule[];
  winRate: number;
};

type Indicators = { rsi14: number | null };

type SNRLevel = {
  y: number;
  type: "SUPPORT" | "RESISTANCE";
  touches: number;
  price: number | null;
  label: string;
};

type PatternFlags = {
  sequential7: { detected: boolean; prediction: Signal; confidence: number };
  breakdown: { detected: boolean; direction: "CALL" | "PUT"; level: string };
  wickRejection: { detected: boolean; direction: "CALL" | "PUT"; count: number };
  confluence: { score: number; points: string[] };
  trap: { detected: boolean; type: string; direction: "CALL" | "PUT"; score: number; confirmations: string[] };
  autoPrediction: { prediction: Signal; confidence: number; matched: string };
  extractedRule: { detected: boolean; rule: string; direction: "CALL" | "PUT"; confidence: number };
};

// Image-extracted pattern with exact visual metrics
type ExtractedRule = {
  id: string;
  name: string;
  bodyPct: number;
  upperWickPct: number;
  lowerWickPct: number;
  colorFlow: string;
  levelBehavior: "SR_REJECTION" | "FAKE_BREAKOUT" | "EXHAUSTION_SWEEP" | "NONE";
  direction: "CALL" | "PUT";
  trustWeight: number;
  occurrences: number;
  wins: number;
  losses: number;
  source: "IMAGE" | "LIVE_VARIANT";
  createdAt: number;
};

// Metrics extracted from an uploaded chart image
type ImageMetrics = {
  candleCount: number;
  avgBodyPct: number;
  avgUpperWickPct: number;
  avgLowerWickPct: number;
  colorFlow: string;
  levelBehavior: string;
  extractedCandles: Array<{ bodyPct: number; upperWickPct: number; lowerWickPct: number; color: Color }>;
};

// ============================================
// CONSTANTS — OTC Optimized
// ============================================

const DB = "TRADER_YODHA_X_AI";
const STORE = "TRADER_YODHA_X_AI_BRAIN";
const KEY = "TRADER_YODHA_X_AI_BRAIN_STATE";
const MAX_CANDLES = 120;

const WICK_REJECTION_RATIO = 1.5;
const WICK_REJECTION_COUNT = 3;
const TRAP_WICK_MULTIPLIER = 2.5;
const REVERSE_LOSS_STREAK = 2;

const SNR_CLUSTER_PROXIMITY_PX = 10;
const SNR_MAX_LEVELS = 8;
const AUTO_PATTERN_MIN_LENGTH = 2;
const AUTO_PATTERN_MAX_LENGTH = 4;
const AUTO_PATTERN_MIN_OCCURRENCES = 2;

const SCAN_INTERVAL_MS = 250;
const MANUAL_SCAN_ITERATIONS = 15;
const AUTO_SCAN_MAX_ITERATIONS = 60;
const OTC_CANDLE_SECONDS = 60;

const token = (c: Candle) => `${c.color[0]}-${c.shape}`;
const roundNumber = (p: number) => /(?:000|500)$/.test(p.toFixed(5));
const priceText = (p: number | null) => (p == null ? "—" : p.toFixed(5));
const card = "bg-[#0f172a] rounded-xl p-5 border border-slate-800";

// Richer micro-sequence token for auto pattern learning — encodes color, body size, and wick dominance
function microToken(c: Candle): string {
  const sizeCat = c.body > 25 ? "LG" : c.body > 10 ? "MD" : "SM";
  const wickCat = c.upperRatio > 1.5 ? "UW" : c.lowerRatio > 1.5 ? "LW" : "NW";
  return `${c.color[0]}-${sizeCat}-${wickCat}`;
}

// ============================================
// INDICATORS — RSI14 only
// ============================================

function getIndicators(values: number[]): Indicators {
  if (!values.length) return { rsi14: null };
  const recent = values.slice(-15);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < recent.length; i++) {
    const delta = recent[i] - recent[i - 1];
    if (delta >= 0) gain += delta;
    else loss += Math.abs(delta);
  }
  const rsi14 =
    recent.length === 15
      ? loss === 0
        ? 100
        : 100 - 100 / (1 + gain / loss)
      : null;
  return { rsi14 };
}

// ============================================
// SECONDARY CANDLE-CLUSTER SUPPORT & RESISTANCE
// ============================================
// Repeated candle extremes form optional context levels
// ============================================

function calculateSNRLevels(candles: Candle[]): SNRLevel[] {
  // Context only: repeated candle extremes are clustered. These levels never
  // create a trade by themselves because screen pixels are not calibrated OHLC.
  const clusters: Array<{ y: number; type: "SUPPORT" | "RESISTANCE"; touches: number }> = [];
  const recent = candles.slice(-40);
  for (const c of recent) {
    for (const point of [{ y: c.top, type: "RESISTANCE" as const }, { y: c.bottom, type: "SUPPORT" as const }]) {
      const match = clusters.find(v => v.type === point.type && Math.abs(v.y - point.y) <= SNR_CLUSTER_PROXIMITY_PX);
      if (match) { match.y = (match.y * match.touches + point.y) / (match.touches + 1); match.touches++; }
      else clusters.push({ ...point, touches: 1 });
    }
  }
  return clusters.filter(v => v.touches >= 2)
    .sort((a,b) => b.touches-a.touches).slice(0, SNR_MAX_LEVELS)
    .map(v => ({ y: Math.round(v.y), type: v.type, touches: v.touches, price: null, label: `${v.type === "SUPPORT" ? "S" : "R"} (${v.touches}x)` }));
}

// ============================================
// HUMAN-BRAIN AUTO PATTERN GENERATOR & SEQUENCE LEARNER
// Tracks micro-sequences (size, wick, color) and learns what follows
// ============================================

function autoLearn(candles: Candle[], brain: Brain): void {
  for (let len = AUTO_PATTERN_MIN_LENGTH; len <= AUTO_PATTERN_MAX_LENGTH; len++) {
    if (candles.length < len + 1) continue;
    const seq = candles.slice(-(len + 1));
    const key = seq.slice(0, len).map(microToken).join(">");
    const outcome = seq[len];
    let pattern = brain.autoPatterns.find((p) => p.key === key);
    if (!pattern) {
      pattern = { key, length: len, green: 0, red: 0, neutral: 0, wins: 0, losses: 0, occurrences: 0, confidence: 0, bestOutcome: "WAIT" };
      brain.autoPatterns.push(pattern);
    }
    pattern.occurrences++;
    if (outcome.color === "GREEN") pattern.green++;
    else if (outcome.color === "RED") pattern.red++;
    else pattern.neutral++;
    pattern.confidence = pattern.occurrences > 0
      ? (Math.max(pattern.green, pattern.red) / pattern.occurrences) * 100
      : 0;
    pattern.bestOutcome = pattern.green > pattern.red ? "CALL" : pattern.red > pattern.green ? "PUT" : "WAIT";
  }
}

function getAutoPrediction(candles: Candle[], brain: Brain): { prediction: Signal; confidence: number; matched: string } {
  if (candles.length < 3) return { prediction: "WAIT", confidence: 0, matched: "" };
  for (let len = Math.min(AUTO_PATTERN_MAX_LENGTH, candles.length - 1); len >= AUTO_PATTERN_MIN_LENGTH; len--) {
    const seq = candles.slice(-len);
    const key = seq.map(microToken).join(">");
    const pattern = brain.autoPatterns.find((p) => p.key === key && p.occurrences >= AUTO_PATTERN_MIN_OCCURRENCES);
    if (pattern && pattern.bestOutcome !== "WAIT" && pattern.confidence >= 55) {
      return { prediction: pattern.bestOutcome, confidence: pattern.confidence, matched: `${len}-candle micro (${pattern.occurrences}x)` };
    }
  }
  return { prediction: "WAIT", confidence: 0, matched: "" };
}

// ============================================
// ADVANCED OTC PATTERN DETECTORS
// ============================================

function detectSequential7(candles: Candle[], brain: Brain): { detected: boolean; prediction: Signal; confidence: number } {
  if (candles.length < 7) return { detected: false, prediction: "WAIT", confidence: 0 };
  const seq = candles.slice(-7);
  const prior = seq.slice(0, 6);
  const latest = seq[6];
  const key = prior.map(token).join(">");
  const memory = brain.memories.find(m => m.key === key);
  // Historical outcomes take precedence only after repeat observations.
  if (memory && memory.occurrences >= 3 && memory.confidence >= 58) {
    const prediction: Signal = memory.green > memory.red ? "CALL" : memory.red > memory.green ? "PUT" : "WAIT";
    if (prediction !== "WAIT") return { detected: true, prediction, confidence: memory.confidence };
  }
  // Contrarian bias is only allowed when a directional run is followed by
  // an opposite close or a meaningful wick rejection. A run alone is not a trap.
  const greens = prior.filter(c => c.color === "GREEN").length;
  const reds = prior.filter(c => c.color === "RED").length;
  if (greens >= 4 && (latest.color === "RED" || latest.upperRatio >= 1.4))
    return { detected: true, prediction: "PUT", confidence: 62 };
  if (reds >= 4 && (latest.color === "GREEN" || latest.lowerRatio >= 1.4))
    return { detected: true, prediction: "CALL", confidence: 62 };
  return { detected: false, prediction: "WAIT", confidence: 0 };
}

function detectBreakdown(candles: Candle[]): { detected: boolean; direction: "CALL" | "PUT"; level: string } {
  if (candles.length < 4) return { detected: false, direction: "CALL", level: "" };
  const last = candles.slice(-4);
  const prior = last.slice(0, 3);
  const runDown = prior.filter(c => c.color === "RED").length >= 2;
  const runUp = prior.filter(c => c.color === "GREEN").length >= 2;
  const latest = last[3];
  if (runDown && latest.color === "GREEN" && latest.lowerRatio >= 1.2)
    return { detected: true, direction: "CALL", level: "Down-move rejection / possible bear-trap reversal" };
  if (runUp && latest.color === "RED" && latest.upperRatio >= 1.2)
    return { detected: true, direction: "PUT", level: "Up-move rejection / possible bull-trap reversal" };
  return { detected: false, direction: "CALL", level: "" };
}

function detectWickRejection(candles: Candle[]): { detected: boolean; direction: "CALL" | "PUT"; count: number } {
  if (candles.length < WICK_REJECTION_COUNT) return { detected: false, direction: "CALL", count: 0 };
  const recent = candles.slice(-WICK_REJECTION_COUNT);
  const upper = recent.every(c => c.upperRatio >= WICK_REJECTION_RATIO && c.upper > c.body * WICK_REJECTION_RATIO);
  if (upper) return { detected: true, direction: "PUT", count: WICK_REJECTION_COUNT };
  const lower = recent.every(c => c.lowerRatio >= WICK_REJECTION_RATIO && c.lower > c.body * WICK_REJECTION_RATIO);
  if (lower) return { detected: true, direction: "CALL", count: WICK_REJECTION_COUNT };
  return { detected: false, direction: "CALL", count: 0 };
}

function detectConfluence(candles: Candle[], price: number | null, isRound: boolean): { score: number; points: string[] } {
  const latest = candles.at(-1);
  if (!latest) return { score: 0, points: [] };
  const points: string[] = [];
  if (isRound && price) points.push("OCR round-number context");
  const prior = candles.slice(-12, -1);
  const nearTop = prior.filter(c => Math.abs(c.top - latest.top) <= SNR_CLUSTER_PROXIMITY_PX).length;
  const nearBottom = prior.filter(c => Math.abs(c.bottom - latest.bottom) <= SNR_CLUSTER_PROXIMITY_PX).length;
  if (nearTop >= 2) points.push("Repeated upper-area reaction (secondary S/R)");
  if (nearBottom >= 2) points.push("Repeated lower-area reaction (secondary S/R)");
  return { score: points.length, points };
}

// ============================================
// HUMAN-BRAIN OTC TRAP DETECTION
// ============================================

function detectTraps(candles: Candle[]): { detected: boolean; type: string; direction: "CALL" | "PUT"; score: number; confirmations: string[] } {
  const none = { detected: false, type: "", direction: "CALL" as const, score: 0, confirmations: [] as string[] };
  if (candles.length < 5) return none;
  const latest = candles.at(-1)!;
  const prior = candles.slice(-9, -1);
  const recentHigh = Math.min(...prior.map(c => c.top)); // screen Y decreases upward
  const recentLow = Math.max(...prior.map(c => c.bottom));
  const avgBody = prior.reduce((sum,c) => sum + c.body, 0) / Math.max(1, prior.length);
  const greenRun = prior.slice(-4).filter(c => c.color === "GREEN").length;
  const redRun = prior.slice(-4).filter(c => c.color === "RED").length;
  const range = Math.max(1, latest.bottom - latest.top);
  const bodyPct = latest.body / range;
  const upperPct = latest.upper / range;
  const lowerPct = latest.lower / range;

  // Failed breakout: wick moves above the recent high, body/close returns below it.
  if (latest.top < recentHigh - 2 && latest.bodyTop > recentHigh) {
    const confirmations = ["Latest candle pushed above the recent candle-high zone", "Candle body returned below the swept zone"];
    let score = 58;
    if (latest.color === "RED") { score += 12; confirmations.push("Bearish close after sweep"); }
    if (latest.upper > Math.max(2, latest.body * 1.4)) { score += 12; confirmations.push("Large upper rejection wick"); }
    if (greenRun >= 2) { score += 8; confirmations.push("Prior upward candle run"); }
    if (latest.body < avgBody * 0.9) { score += 5; confirmations.push("Weak body relative to recent candles"); }
    if (score >= 68) return { detected: true, type: "Possible Bull Trap / Failed Upside Break", direction: "PUT", score: Math.min(92, score), confirmations };
  }

  // Failed breakdown: wick moves below recent lows, body returns above the zone.
  if (latest.bottom > recentLow + 2 && latest.bodyBottom < recentLow) {
    const confirmations = ["Latest candle pushed below the recent candle-low zone", "Candle body returned above the swept zone"];
    let score = 58;
    if (latest.color === "GREEN") { score += 12; confirmations.push("Bullish close after sweep"); }
    if (latest.lower > Math.max(2, latest.body * 1.4)) { score += 12; confirmations.push("Large lower rejection wick"); }
    if (redRun >= 2) { score += 8; confirmations.push("Prior downward candle run"); }
    if (latest.body < avgBody * 0.9) { score += 5; confirmations.push("Weak body relative to recent candles"); }
    if (score >= 68) return { detected: true, type: "Possible Bear Trap / Failed Downside Break", direction: "CALL", score: Math.min(92, score), confirmations };
  }

  // Exhaustion reversal is weaker than a sweep and needs both a run and rejection.
  const last4 = candles.slice(-4);
  const first3 = last4.slice(0,3);
  if (first3.length === 3 && first3.every(c => c.color === "GREEN") && latest.color === "RED" && upperPct >= 0.38 && latest.upper > latest.body * TRAP_WICK_MULTIPLIER && bodyPct < 0.55)
    return { detected: true, type: "Possible upside exhaustion (not a confirmed liquidity trap)", direction: "PUT", score: 68, confirmations: ["Three prior green candles", "Opposite red candle", "Upper wick is large relative to full range", "Small/medium rejection body"] };
  if (first3.length === 3 && first3.every(c => c.color === "RED") && latest.color === "GREEN" && lowerPct >= 0.38 && latest.lower > latest.body * TRAP_WICK_MULTIPLIER && bodyPct < 0.55)
    return { detected: true, type: "Possible downside exhaustion (not a confirmed liquidity trap)", direction: "CALL", score: 68, confirmations: ["Three prior red candles", "Opposite green candle", "Lower wick is large relative to full range", "Small/medium rejection body"] };
  return none;
}

// ============================================
// IMAGE PATTERN EXTRACTOR — Auto-Learning from chart screenshots
// Analyzes uploaded candle chart images and converts visual rules into programmatic detectors
// ============================================

// Extract candle metrics from an image's pixel data
function extractImageMetrics(data: Uint8ClampedArray, width: number, height: number): ImageMetrics {
  const found = detectCandles(data, width, height);
  if (found.length === 0) {
    return { candleCount: 0, avgBodyPct: 0, avgUpperWickPct: 0, avgLowerWickPct: 0, colorFlow: "UNKNOWN", levelBehavior: "NONE", extractedCandles: [] };
  }

  const extractedCandles = found.map((c) => {
    const total = Math.max(1, c.bottom - c.top);
    return {
      bodyPct: (c.body / total) * 100,
      upperWickPct: (c.upper / total) * 100,
      lowerWickPct: (c.lower / total) * 100,
      color: c.color,
    };
  });

  const avgBodyPct = extractedCandles.reduce((s, c) => s + c.bodyPct, 0) / extractedCandles.length;
  const avgUpperWickPct = extractedCandles.reduce((s, c) => s + c.upperWickPct, 0) / extractedCandles.length;
  const avgLowerWickPct = extractedCandles.reduce((s, c) => s + c.lowerWickPct, 0) / extractedCandles.length;

  // Build color flow string: e.g., "GREEN→GREEN→RED"
  const colorFlow = found.slice(-6).map((c) => c.color).join("→");

  // Detect level behavior from last 3 candles
  const last3 = found.slice(-3);
  let levelBehavior: ImageMetrics["levelBehavior"] = "NONE";

  // Check for S/R Rejection: long wick on latest candle touching a recent extreme
  if (last3.length >= 2) {
    const latest = last3[last3.length - 1];
    const prevHigh = Math.min(...last3.slice(0, -1).map((c) => c.top));
    const prevLow = Math.max(...last3.slice(0, -1).map((c) => c.bottom));

    // Upper wick rejection at resistance
    if (latest.upperRatio > 1.5 && latest.top < prevHigh + 5) {
      levelBehavior = "SR_REJECTION";
    }
    // Lower wick rejection at support
    if (latest.lowerRatio > 1.5 && latest.bottom > prevLow - 5) {
      levelBehavior = "SR_REJECTION";
    }
  }

  // Check for Fake Breakout: candle broke a level but closed back inside
  if (last3.length >= 3 && levelBehavior === "NONE") {
    const latest = last3[2];
    const range1 = last3[0];
    if (latest.top < range1.top - 3 && latest.closeY > range1.top) {
      levelBehavior = "FAKE_BREAKOUT";
    }
    if (latest.bottom > range1.bottom + 3 && latest.closeY < range1.bottom) {
      levelBehavior = "FAKE_BREAKOUT";
    }
  }

  // Check for Exhaustion Sweep: 3+ same-color candles then long wick reversal
  if (last3.length >= 3 && levelBehavior === "NONE") {
    const first2SameColor = last3[0].color === last3[1].color;
    const latest = last3[2];
    if (first2SameColor) {
      if (last3[0].color === "GREEN" && latest.lower > latest.body * 2) {
        levelBehavior = "EXHAUSTION_SWEEP";
      }
      if (last3[0].color === "RED" && latest.upper > latest.body * 2) {
        levelBehavior = "EXHAUSTION_SWEEP";
      }
    }
  }

  return { candleCount: found.length, avgBodyPct, avgUpperWickPct, avgLowerWickPct, colorFlow, levelBehavior, extractedCandles };
}

// Seeded default rules extracted from common OTC chart patterns (high trust baseline)
const SEED_RULES: ExtractedRule[] = [
  {
    id: "seed-engulfing-red",
    name: "Engulfing Red after Greens",
    bodyPct: 65, upperWickPct: 10, lowerWickPct: 10,
    colorFlow: "GREEN→GREEN→RED",
    levelBehavior: "NONE",
    direction: "PUT",
    trustWeight: 70,
    occurrences: 0, wins: 0, losses: 0,
    source: "IMAGE",
    createdAt: 0,
  },
  {
    id: "seed-engulfing-green",
    name: "Engulfing Green after Reds",
    bodyPct: 65, upperWickPct: 10, lowerWickPct: 10,
    colorFlow: "RED→RED→GREEN",
    levelBehavior: "NONE",
    direction: "CALL",
    trustWeight: 70,
    occurrences: 0, wins: 0, losses: 0,
    source: "IMAGE",
    createdAt: 0,
  },
  {
    id: "seed-sr-rejection-bull",
    name: "Support Rejection (Lower Wick)",
    bodyPct: 35, upperWickPct: 15, lowerWickPct: 50,
    colorFlow: "RED→RED→GREEN",
    levelBehavior: "SR_REJECTION",
    direction: "CALL",
    trustWeight: 75,
    occurrences: 0, wins: 0, losses: 0,
    source: "IMAGE",
    createdAt: 0,
  },
  {
    id: "seed-sr-rejection-bear",
    name: "Resistance Rejection (Upper Wick)",
    bodyPct: 35, upperWickPct: 50, lowerWickPct: 15,
    colorFlow: "GREEN→GREEN→RED",
    levelBehavior: "SR_REJECTION",
    direction: "PUT",
    trustWeight: 75,
    occurrences: 0, wins: 0, losses: 0,
    source: "IMAGE",
    createdAt: 0,
  },
  {
    id: "seed-fake-breakout-up",
    name: "Fake Breakout above Resistance",
    bodyPct: 50, upperWickPct: 25, lowerWickPct: 10,
    colorFlow: "GREEN→RED→RED",
    levelBehavior: "FAKE_BREAKOUT",
    direction: "PUT",
    trustWeight: 72,
    occurrences: 0, wins: 0, losses: 0,
    source: "IMAGE",
    createdAt: 0,
  },
  {
    id: "seed-fake-breakout-down",
    name: "Fake Breakout below Support",
    bodyPct: 50, upperWickPct: 10, lowerWickPct: 25,
    colorFlow: "RED→GREEN→GREEN",
    levelBehavior: "FAKE_BREAKOUT",
    direction: "CALL",
    trustWeight: 72,
    occurrences: 0, wins: 0, losses: 0,
    source: "IMAGE",
    createdAt: 0,
  },
  {
    id: "seed-exhaustion-bull",
    name: "Exhaustion Sweep (Bullish Reversal)",
    bodyPct: 30, upperWickPct: 15, lowerWickPct: 55,
    colorFlow: "RED→RED→GREEN",
    levelBehavior: "EXHAUSTION_SWEEP",
    direction: "CALL",
    trustWeight: 68,
    occurrences: 0, wins: 0, losses: 0,
    source: "IMAGE",
    createdAt: 0,
  },
  {
    id: "seed-exhaustion-bear",
    name: "Exhaustion Sweep (Bearish Reversal)",
    bodyPct: 30, upperWickPct: 55, lowerWickPct: 15,
    colorFlow: "GREEN→GREEN→RED",
    levelBehavior: "EXHAUSTION_SWEEP",
    direction: "PUT",
    trustWeight: 68,
    occurrences: 0, wins: 0, losses: 0,
    source: "IMAGE",
    createdAt: 0,
  },
];

// Match live candles against extracted image rules
function detectExtractedRules(candles: Candle[], rules: ExtractedRule[]): { detected: boolean; rule: string; direction: "CALL" | "PUT"; confidence: number } {
  if (candles.length < 3 || rules.length === 0) return { detected: false, rule: "", direction: "CALL", confidence: 0 };

  const last3 = candles.slice(-3);
  const latest = last3[2];
  const total = Math.max(1, latest.bottom - latest.top);
  const liveBodyPct = (latest.body / total) * 100;
  const liveUpperPct = (latest.upper / total) * 100;
  const liveLowerPct = (latest.lower / total) * 100;
  const liveColorFlow = last3.map((c) => c.color).join("→");

  let bestMatch: ExtractedRule | null = null;
  let bestScore = 0;

  for (const rule of rules) {
    let score = 0;

    // Color flow match (weighted heavily)
    if (rule.colorFlow === liveColorFlow) score += 40;
    else if (rule.colorFlow.endsWith(latest.color)) score += 15;

    // Body percentage proximity (±15% tolerance)
    const bodyDiff = Math.abs(rule.bodyPct - liveBodyPct);
    if (bodyDiff < 15) score += (15 - bodyDiff);

    // Upper wick proximity (±15% tolerance)
    const upperDiff = Math.abs(rule.upperWickPct - liveUpperPct);
    if (upperDiff < 15) score += (15 - upperDiff) * 0.5;

    // Lower wick proximity (±15% tolerance)
    const lowerDiff = Math.abs(rule.lowerWickPct - liveLowerPct);
    if (lowerDiff < 15) score += (15 - lowerDiff) * 0.5;

    // Level behavior match
    if (rule.levelBehavior !== "NONE") {
      if (rule.levelBehavior === "SR_REJECTION") {
        if (rule.direction === "CALL" && latest.lowerRatio > 1.5) score += 20;
        if (rule.direction === "PUT" && latest.upperRatio > 1.5) score += 20;
      }
      if (rule.levelBehavior === "FAKE_BREAKOUT") {
        const priorRange = last3[0];
        if ((latest.top < priorRange.top - 3 && latest.bodyTop > priorRange.top) ||
            (latest.bottom > priorRange.bottom + 3 && latest.bodyBottom < priorRange.bottom)) score += 20;
      }
      if (rule.levelBehavior === "EXHAUSTION_SWEEP") {
        const first2 = last3.slice(0, 2);
        if (rule.direction === "CALL" && first2.every((c) => c.color === "RED") && latest.lower > latest.body * 2) score += 20;
        if (rule.direction === "PUT" && first2.every((c) => c.color === "GREEN") && latest.upper > latest.body * 2) score += 20;
      }
    }

    // Factor in trust weight
    score = (score * rule.trustWeight) / 100;

    if (score > bestScore) {
      bestScore = score;
      bestMatch = rule;
    }
  }

  if (bestMatch && bestScore >= 35) {
    return { detected: true, rule: bestMatch.name, direction: bestMatch.direction, confidence: Math.min(bestScore, 95) };
  }
  return { detected: false, rule: "", direction: "CALL", confidence: 0 };
}

// Generate variant rules from a matched extracted rule + live outcome
function generateVariant(rule: ExtractedRule, liveCandles: Candle[], outcome: Outcome): ExtractedRule | null {
  if (liveCandles.length < 3) return null;
  const last3 = liveCandles.slice(-3);
  const latest = last3[2];
  const total = Math.max(1, latest.bottom - latest.top);

  const variant: ExtractedRule = {
    id: `variant-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: `Variant: ${rule.name} → ${outcome}`,
    bodyPct: Math.round((latest.body / total) * 100),
    upperWickPct: Math.round((latest.upper / total) * 100),
    lowerWickPct: Math.round((latest.lower / total) * 100),
    colorFlow: last3.map((c) => c.color).join("→"),
    levelBehavior: rule.levelBehavior,
    direction: outcome === "WIN" ? rule.direction : rule.direction === "CALL" ? "PUT" : "CALL",
    trustWeight: outcome === "WIN" ? Math.min(rule.trustWeight + 5, 90) : Math.max(rule.trustWeight - 10, 40),
    occurrences: 1,
    wins: outcome === "WIN" ? 1 : 0,
    losses: outcome === "LOSS" ? 1 : 0,
    source: "LIVE_VARIANT",
    createdAt: Date.now(),
  };

  return variant;
}

// ============================================
// CANDLE DETECTION (Pixel-based, OTC optimized for fast micro-trends)
// ============================================

function detectCandles(data: Uint8ClampedArray, width: number, height: number): Candle[] {
  // HSV-like color classification is less brittle than fixed RGB deltas. It
  // still depends on chart theme; the ROI must contain candles, not the price scale.
  const mask = new Uint8Array(width * height);
  const colHits = new Uint16Array(width);
  const pixelColor = (i: number): 1 | 2 | 0 => {
    const r=data[i], g=data[i+1], b=data[i+2];
    const max=Math.max(r,g,b), min=Math.min(r,g,b), delta=max-min;
    if (max < 65 || delta < 28) return 0;
    const sat = max ? delta/max : 0;
    if (sat < 0.22) return 0;
    if (g > r*1.12 && g > b*1.05) return 1;
    if (r > g*1.12 && r > b*1.08) return 2;
    return 0;
  };
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
    const kind=pixelColor((y*width+x)*4);
    if (kind) { mask[y*width+x]=kind; colHits[x]++; }
  }
  // A wick may be only one or two pixels wide. Keep thin columns and bridge
  // tiny gaps caused by anti-aliasing, but never merge distant candles.
  const minColumn=Math.max(1, Math.floor(height*0.004));
  const active=Array.from(colHits, v => v>=minColumn);
  for (let x=1; x<width-1; x++) if (!active[x] && active[x-1] && active[x+1]) active[x]=true;
  const groups:Array<[number,number]>=[];
  let start=-1;
  for (let x=0; x<=width; x++) {
    if (x<width && active[x] && start<0) start=x;
    if ((x===width || !active[x]) && start>=0) {
      const w=x-start;
      if (w>=2 && w<=Math.max(18, width*0.035)) groups.push([start,x-1]);
      start=-1;
    }
  }
  const detected:Candle[]=[];
  for (const [left,right] of groups) {
    let top=height, bottom=-1, green=0, red=0;
    const rowHits=new Uint16Array(height);
    for (let x=left; x<=right; x++) for (let y=0; y<height; y++) {
      const kind=mask[y*width+x];
      if (!kind) continue;
      top=Math.min(top,y); bottom=Math.max(bottom,y); rowHits[y]++;
      if (kind===1) green++; else red++;
    }
    if (bottom<=top || top===height) continue;
    const color:Color=green>red*1.12 ? "GREEN" : red>green*1.12 ? "RED" : "NEUTRAL";
    if (color==="NEUTRAL") continue;
    const groupWidth=right-left+1;
    const bodyThreshold=Math.max(2,Math.ceil(groupWidth*0.5));
    let bodyTop=-1, bodyBottom=-1;
    for (let y=top; y<=bottom; y++) if (rowHits[y]>=bodyThreshold) {
      if (bodyTop<0) bodyTop=y;
      bodyBottom=y;
    }
    // For hollow/outlined candles, row density may be low. Use central dense run
    // if found, otherwise a conservative body estimate rather than fake OHLC.
    if (bodyTop<0 || bodyBottom<bodyTop) {
      const span=bottom-top;
      bodyTop=top+Math.floor(span*0.25);
      bodyBottom=bottom-Math.floor(span*0.25);
    }
    const body=Math.max(1,bodyBottom-bodyTop);
    const upper=Math.max(0,bodyTop-top), lower=Math.max(0,bottom-bodyBottom);
    const total=Math.max(1,bottom-top);
    const bodyPct=body/total;
    const shape=bodyPct<0.12 ? "DOJI" : lower>body*1.5 && lower>upper ? "LOWER_REJECTION"
      : upper>body*1.5 && upper>lower ? "UPPER_REJECTION"
      : bodyPct>=0.68 ? (color==="GREEN"?"BULL_STRONG":"BEAR_STRONG")
      : (color==="GREEN"?"SMALL_BULL":"SMALL_BEAR");
    detected.push({ id:0,x:left,width:groupWidth,top,bottom,bodyTop,bodyBottom,
      closeY:color==="RED"?bodyBottom:bodyTop,color,body,upper,lower,
      upperRatio:upper/body,lowerRatio:lower/body,shape,timestamp:Date.now() });
  }
  // Remove narrow fragments nested inside a wider detected body and sort by X.
  return detected.sort((a,b)=>a.x-b.x).filter((c,i,arr)=>
    !arr.some((other,j)=>j!==i && other.x<=c.x && other.x+other.width>=c.x+c.width && other.width>c.width+2));
}

// ============================================
// MAIN COMPONENT
// ============================================

export default function OTCMarketDashboard() {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [active, setActive] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [signal, setSignal] = useState<Signal>("WAIT");
  const [status, setStatus] = useState("TRADER_YODHA_X_AI OTC Engine Ready. Connect Quotex / ExpertOption OTC screen.");
  const [ocrText, setOcrText] = useState("Searching...");
  const [round, setRound] = useState(false);
  const [countdown, setCountdown] = useState(60);
  const [reversed, setReversed] = useState(false);
  const [scanCount, setScanCount] = useState(0);
  const [snrLevels, setSnrLevels] = useState<SNRLevel[]>([]);
  const [imageUploading, setImageUploading] = useState(false);
  const [imageMetrics, setImageMetrics] = useState<ImageMetrics | null>(null);
  const [extractedRulesList, setExtractedRulesList] = useState<ExtractedRule[]>([]);
  const [analysis, setAnalysis] = useState<{
    candles: Candle[]; price: number; confidence: number; sequence: string[];
    indicators: Indicators; patterns: PatternFlags;
    reversed: boolean; reasons: string[];
  } | null>(null);
  const [stats, setStats] = useState({
    candles: 0, memories: 0, trades: 0, winRate: 0, autoPatterns: 0, extractedRules: 0,
  });
  const [roi, setRoi] = useState({ x: 100, y: 50, width: 500, height: 350 });
  const [locked, setLocked] = useState(false);
  const [moving, setMoving] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [drag, setDrag] = useState({ x: 0, y: 0 });

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const ocrCanvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const workerRef = useRef<any>(null);
  const busy = useRef(false);
  const lastOcr = useRef(0);
  const nextId = useRef(1);
  const candles = useRef<Candle[]>([]);
  const prices = useRef<number[]>([]);
  const lastLearnedCandleId = useRef(0);
  const lastAutoScanAt = useRef(0);
  const pending = useRef<Signal | null>(null);
  const lastSignalMinute = useRef(-1); // stores the 3-minute UTC cycle ID already signalled
  const lastCycleId = useRef(-1);
  const deepScanActive = useRef(false);
  const scanIterations = useRef(0);
  const imageCanvasRef = useRef<HTMLCanvasElement>(null);
  const lastMatchedRule = useRef<ExtractedRule | null>(null);
  const brain = useRef<Brain>({
    memories: [], trades: [], autoPatterns: [], extractedRules: [...SEED_RULES], winRate: 0,
  });

  const updateStats = useCallback(() => {
    setStats({
      candles: candles.current.length,
      memories: brain.current.memories.length,
      trades: brain.current.trades.length,
      winRate: brain.current.winRate,
      autoPatterns: brain.current.autoPatterns.length,
      extractedRules: brain.current.extractedRules.length,
    });
  }, []);

  const openDb = useCallback(() => new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }), []);

  const saveBrain = useCallback(async () => {
    try {
      const db = await openDb();
      db.transaction(STORE, "readwrite").objectStore(STORE).put(brain.current, KEY);
      updateStats();
    } catch (error) { console.error("[TRADER_YODHA_X_AI] IndexedDB save failed", error); }
  }, [openDb, updateStats]);

  useEffect(() => {
    void openDb().then((db) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
      request.onsuccess = () => {
        if (!request.result) return;
        // Explicit migration: old saved ZigZag/structure keys are intentionally ignored.
        brain.current = {
          memories: request.result.memories ?? [],
          trades: request.result.trades ?? [],
          autoPatterns: request.result.autoPatterns ?? [],
          extractedRules: request.result.extractedRules ?? [...SEED_RULES],
          winRate: request.result.winRate ?? 0,
        };
        updateStats();
        setStatus(`TRADER_YODHA_X_AI memory loaded: ${brain.current.trades.length} trades, ${brain.current.autoPatterns.length} auto-patterns.`);
      };
    }).catch((error) => console.error("[TRADER_YODHA_X_AI] IndexedDB load failed", error));
  }, [openDb, updateStats]);

  useEffect(() => {
    let cancelled = false;
    void createWorker("eng").then((worker) => { if (cancelled) void worker.terminate(); else workerRef.current = worker; })
      .catch((error) => console.error("[TRADER_YODHA_X_AI] OCR init failed", error));
    return () => { cancelled = true; if (workerRef.current) void workerRef.current.terminate(); workerRef.current = null; };
  }, []);

  useEffect(() => { if (videoRef.current && stream) videoRef.current.srcObject = stream; }, [stream]);

  const scaledRoi = useCallback(() => {
    const video = videoRef.current; const box = containerRef.current;
    if (!video || !box) return roi;
    const sx = (video.videoWidth || box.clientWidth) / (box.clientWidth || 1);
    const sy = (video.videoHeight || box.clientHeight) / (box.clientHeight || 1);
    return {
      x: Math.max(0, Math.floor(roi.x * sx)), y: Math.max(0, Math.floor(roi.y * sy)),
      width: Math.max(1, Math.floor(roi.width * sx)), height: Math.max(1, Math.floor(roi.height * sy)),
    };
  }, [roi]);

  // Learn only from candles that have left the live edge; prevents repeated
  // updates of one still-forming candle from being counted as many samples.
  const learn = useCallback((closedCandles: Candle[]) => {
    if (closedCandles.length <= 5) return;
    const group = closedCandles.slice(-6);
    const previous = group.slice(0, 5);
    const next = group[5];
    const key = previous.map(token).join(">");
    let memory = brain.current.memories.find((item) => item.key === key);
    if (!memory) {
      memory = { key, description: previous.map(token).join(" → "), green: 0, red: 0, neutral: 0, wins: 0, losses: 0, confidence: 0, occurrences: 0, lossStreak: 0, reverse: false };
      brain.current.memories.push(memory);
    }
    memory.occurrences++;
    if (next.color === "GREEN") memory.green++;
    else if (next.color === "RED") memory.red++;
    else memory.neutral++;
    memory.confidence = (Math.max(memory.green, memory.red) / Math.max(1, memory.green + memory.red + memory.neutral)) * 100;
    autoLearn(closedCandles, brain.current);
  }, []);

  const readPrice = useCallback(async (context: CanvasRenderingContext2D): Promise<number | null> => {
    const worker = workerRef.current; const target = ocrCanvasRef.current;
    if (!worker || !target || Date.now() - lastOcr.current < 1500) return prices.current.at(-1) ?? null;
    const box = scaledRoi(); target.width = box.width; target.height = box.height;
    const targetContext = target.getContext("2d"); if (!targetContext) return null;
    targetContext.drawImage(context.canvas, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
    lastOcr.current = Date.now();
    try {
      const result = await worker.recognize(target);
      const values = result.data.text.match(/\d+\.\d{2,5}/g)?.map(Number).filter((v: number) => v > 0) ?? [];
      const price = values.at(-1);
      if (price) {
        prices.current = [...prices.current, price].slice(-MAX_CANDLES);
        const isRound = roundNumber(price);
        setOcrText(`${price.toFixed(5)}${isRound ? " [ROUND SNR]" : ""}`);
        setRound(isRound);
        return price;
      }
    } catch { /* keep last price */ }
    return prices.current.at(-1) ?? null;
  }, [scaledRoi]);

  // Paint detected candle boxes; no ZigZag or swing-structure overlays.
  const paint = useCallback((found: Candle[], snr: SNRLevel[]) => {
    const canvas=overlayRef.current, video=videoRef.current;
    if (!canvas || !video) return;
    canvas.width=video.videoWidth || canvas.clientWidth;
    canvas.height=video.videoHeight || canvas.clientHeight;
    const ctx=canvas.getContext("2d"); if (!ctx) return;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    const box=scaledRoi(); ctx.save(); ctx.translate(box.x,box.y);
    snr.forEach(level=>{
      ctx.strokeStyle=level.type==="RESISTANCE"?"#f87171":"#4ade80";
      ctx.lineWidth=1; ctx.setLineDash([5,5]); ctx.beginPath();
      ctx.moveTo(0,level.y); ctx.lineTo(box.width,level.y); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle=ctx.strokeStyle; ctx.font="10px monospace"; ctx.fillText(`${level.label} · context`,4,level.y-3);
    });
    found.forEach(c=>{
      ctx.strokeStyle=c.color==="GREEN"?"#84cc16":"#f43f5e";
      ctx.lineWidth=1.5; ctx.strokeRect(c.x,c.bodyTop,c.width,Math.max(2,c.body));
      ctx.beginPath(); ctx.moveTo(c.x+c.width/2,c.top); ctx.lineTo(c.x+c.width/2,c.bottom); ctx.stroke();
      ctx.font="9px monospace"; ctx.fillStyle=ctx.strokeStyle; ctx.fillText(String(c.id),c.x,Math.max(10,c.top-3));
    });
    ctx.restore();
  },[scaledRoi]);

  // Analyze a single frame: detect candles, secondary S/R, learn, paint
  const analyzeFrame = useCallback(async () => {
    if (busy.current || !videoRef.current || !canvasRef.current) return;
    busy.current = true;
    try {
      const video = videoRef.current; const canvas = canvasRef.current;
      canvas.width = video.videoWidth || 800; canvas.height = video.videoHeight || 450;
      const context = canvas.getContext("2d", { willReadFrequently: true }); if (!context) return;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const box = scaledRoi();
      const found = detectCandles(context.getImageData(box.x, box.y, box.width, box.height).data, box.width, box.height);

      found.forEach((candle) => {
        const existing = candles.current.find((item) => Math.abs(item.x - candle.x) < 8);
        if (existing) Object.assign(existing, { ...candle, id: existing.id });
        else candles.current.push({ ...candle, id: nextId.current++ });
      });
      candles.current = candles.current.slice(-MAX_CANDLES);

      // Secondary S/R context only; candle traps remain the primary engine.
      const levels = calculateSNRLevels(candles.current);
      setSnrLevels(levels);

      const latest = candles.current.at(-1);
      if (latest) {
        // A new right-edge candle means the previous right-edge candle is closed.
        if (latest.id !== lastLearnedCandleId.current && candles.current.length >= 7) {
          lastLearnedCandleId.current = latest.id;
          learn(candles.current.slice(0, -1));
          void saveBrain();
          updateStats();
        }
      }

      void readPrice(context);
      paint(found.map(item => candles.current.find(c => c.x === item.x) ?? item), levels);
    } finally { busy.current = false; }
  }, [learn, paint, readPrice, saveBrain, scaledRoi, updateStats]);

  const connect = async () => {
    try {
      const next = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      setStream(next); setActive(true);
      setStatus("TRADER_YODHA_X_AI connected to OTC chart. Reading live candles.");
      next.getVideoTracks()[0]?.addEventListener("ended", () => { setActive(false); setStream(null); });
    } catch { setStatus("Screen capture was cancelled. No market data was fabricated."); }
  };

  const disconnect = () => {
    stream?.getTracks().forEach((track) => track.stop());
    setStream(null); setActive(false); setSignal("WAIT"); pending.current = null;
    deepScanActive.current = false;
  };

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => void analyzeFrame(), 800);
    return () => window.clearInterval(timer);
  }, [active, analyzeFrame]);

  // ============================================
  // FINALIZE ANALYSIS — compute signal from all collected data
  // ============================================

  const finalizeAnalysis = useCallback(() => {
    const recent = candles.current.slice(-5);
    const allCandles = candles.current;
    const price = prices.current.at(-1);

    if (recent.length < 3 || !price) {
      setSignal("WAIT");
      setStatus("Waiting for at least 3 detected candles and a readable live OTC price.");
      deepScanActive.current = false;
      setScanning(false);
      return;
    }

    const latest = recent.at(-1)!;
    const technical = getIndicators(prices.current);
    const memory = recent.length === 5 ? brain.current.memories.find((item) => item.key === recent.map(token).join(">")) ?? null : null;

    const patterns: PatternFlags = {
      sequential7: detectSequential7(allCandles, brain.current),
      breakdown: detectBreakdown(allCandles),
      wickRejection: detectWickRejection(allCandles),
      confluence: detectConfluence(allCandles, price, round),
      trap: detectTraps(allCandles),
      autoPrediction: getAutoPrediction(allCandles, brain.current),
      extractedRule: detectExtractedRules(allCandles, brain.current.extractedRules),
    };

    let call = 0; let put = 0;
    const reasons: string[] = [latest.shape];

    if (latest.lowerRatio > WICK_REJECTION_RATIO) { call += 2; reasons.push("lower-wick rejection"); }
    if (latest.upperRatio > WICK_REJECTION_RATIO) { put += 2; reasons.push("upper-wick rejection"); }
    if (technical.rsi14 != null) {
      if (technical.rsi14 < 35) { call += 2; reasons.push(`RSI14 oversold ${technical.rsi14.toFixed(1)}`); }
      if (technical.rsi14 > 65) { put += 2; reasons.push(`RSI14 overbought ${technical.rsi14.toFixed(1)}`); }
    }

    if (patterns.sequential7.detected && patterns.sequential7.prediction !== "WAIT") {
      if (patterns.sequential7.prediction === "CALL") { call += 3; reasons.push(`7-candle sequential CALL (${patterns.sequential7.confidence.toFixed(0)}%)`); }
      else { put += 3; reasons.push(`7-candle sequential PUT (${patterns.sequential7.confidence.toFixed(0)}%)`); }
    }
    if (patterns.breakdown.detected) {
      if (patterns.breakdown.direction === "CALL") call += 2; else put += 2;
      reasons.push(`Candle-sequence reversal: ${patterns.breakdown.level}`);
    }
    if (patterns.wickRejection.detected) {
      if (patterns.wickRejection.direction === "CALL") { call += 3; reasons.push("3-candle lower wick rejection"); }
      else { put += 3; reasons.push("3-candle upper wick rejection"); }
    }
    // S/R and round-number context are deliberately weak; never trigger alone.
    if (patterns.confluence.score >= 2) reasons.push(`secondary context (${patterns.confluence.points.join(" + ")})`);
    if (patterns.trap.detected) {
      if (patterns.trap.direction === "CALL") { call += 7; reasons.push(`HIGH-PRIORITY TRAP (${patterns.trap.score}/100): ${patterns.trap.type} → CALL`); }
      else { put += 7; reasons.push(`HIGH-PRIORITY TRAP (${patterns.trap.score}/100): ${patterns.trap.type} → PUT`); }
      reasons.push(...patterns.trap.confirmations.map((item) => `Trap check: ${item}`));
    }
    if (patterns.autoPrediction.prediction !== "WAIT") {
      if (patterns.autoPrediction.prediction === "CALL") { call += 2; reasons.push(`auto-pattern ${patterns.autoPrediction.matched} CALL (${patterns.autoPrediction.confidence.toFixed(0)}%)`); }
      else { put += 2; reasons.push(`auto-pattern ${patterns.autoPrediction.matched} PUT (${patterns.autoPrediction.confidence.toFixed(0)}%)`); }
    }
    if (patterns.extractedRule.detected) {
      const matchedRule = brain.current.extractedRules.find((r) => r.name === patterns.extractedRule.rule);
      if (matchedRule) lastMatchedRule.current = matchedRule;
      if (patterns.extractedRule.direction === "CALL") { call += 3; reasons.push(`IMG-RULE: ${patterns.extractedRule.rule} → CALL (${patterns.extractedRule.confidence.toFixed(0)}%)`); }
      else { put += 3; reasons.push(`IMG-RULE: ${patterns.extractedRule.rule} → PUT (${patterns.extractedRule.confidence.toFixed(0)}%)`); }
    }
    if (memory) {
      if (memory.green > memory.red) { call++; reasons.push(`memory ${memory.confidence.toFixed(1)}%`); }
      if (memory.red > memory.green) { put++; reasons.push(`memory ${memory.confidence.toFixed(1)}%`); }
    }

    const total = call + put;
    // On a 1-minute chart, return the stronger directional bias when there is any
    // usable directional evidence. Keep WAIT for no evidence or an exact tie;
    // weak directional reads are explicitly labelled LOW CONFIDENCE in status.
    let nextSignal: Signal = total < 3 || call === put ? "WAIT" : call > put ? "CALL" : "PUT";
    // A confirmed trap is the primary setup. If strong evidence points the other
    // way, stand aside rather than forcing a counter-trap trade.
    if (patterns.trap.detected && patterns.trap.score >= 75) {
      const trapSide = patterns.trap.direction;
      const opposingScore = trapSide === "CALL" ? put : call;
      const alignedScore = trapSide === "CALL" ? call : put;
      nextSignal = opposingScore > alignedScore + 3 ? "WAIT" : trapSide;
    }
    const confidence = total ? (Math.max(call, put) / total) * 100 : 0;
    let signalReversed = false;

    // Generic loss-streak reversal must never flip a confirmed trap setup.
    if (!patterns.trap.detected && memory && (memory.lossStreak >= REVERSE_LOSS_STREAK || memory.reverse) && nextSignal !== "WAIT") {
      nextSignal = nextSignal === "CALL" ? "PUT" : "CALL";
      signalReversed = true;
      reasons.push("** REVERSE LOGIC ACTIVATED ** (pattern loss streak detected — signal flipped)");
    }

    setAnalysis({ candles: recent, price, confidence, sequence: recent.map(token), indicators: technical, patterns, reversed: signalReversed, reasons });
    setReversed(signalReversed);
    pending.current = nextSignal === "WAIT" ? null : nextSignal;

    const trapText = patterns.trap.detected ? ` | TRAP: ${patterns.trap.type}` : "";
    const reverseText = signalReversed ? " | REVERSED" : "";
    const autoText = patterns.autoPrediction.prediction !== "WAIT" ? ` | AUTO: ${patterns.autoPrediction.prediction}` : "";
    const ruleText = patterns.extractedRule.detected ? ` | IMG-RULE: ${patterns.extractedRule.rule}` : "";
    const confidenceLabel = nextSignal !== "WAIT" && confidence < 60 ? "LOW CONFIDENCE" : "CONFIDENCE OK";
    setStatus(`2M UTC-aligned OTC analysis complete: ${nextSignal} | ${confidenceLabel} | ${confidence.toFixed(1)}% evidence balance | price ${price.toFixed(5)}${patterns.trap.detected ? ` | TRAP ${patterns.trap.score}/100` : ""}${trapText}${autoText}${ruleText}${reverseText}`);

    deepScanActive.current = false;
    setScanning(false);
  }, [round]);

  // ============================================
  // DYNAMIC CONTINUOUS OTC TRAP SCAN LOOP
  // Deep analysis is performed during the second minute of each 3-minute cycle.
  // The existing candle/trap analysis logic is unchanged.
  // ============================================

  const runContinuousScan = async (manual: boolean) => {
    // Do not start a new analysis while the one-minute signal window is active.
    if (Math.floor(Date.now() / 60000) % 3 === 2) return;
    if (deepScanActive.current) return;
    deepScanActive.current = true;
    scanIterations.current = 0;
    setScanning(true);
    setScanCount(0);
    setStatus(manual
      ? "MANUAL OTC TRAP SCAN — multi-frame confirmation running..."
      : "AUTO OTC TRAP SCAN — multi-frame confirmation running...");

    const maxIterations = manual ? MANUAL_SCAN_ITERATIONS : AUTO_SCAN_MAX_ITERATIONS;

    for (let i = 0; i < maxIterations; i++) {
      if (!deepScanActive.current) break;

      await analyzeFrame();
      scanIterations.current = i + 1;
      setScanCount(i + 1);

      // Track candle-body size shifts between frames (screen capture has no reliable OTC volume feed).
      const latest = candles.current.at(-1);
      if (latest) {
        const prevCandle = candles.current.at(-2);
        const sizeShift = prevCandle ? Math.abs(latest.body - prevCandle.body) / Math.max(1, prevCandle.body) * 100 : 0;
        setStatus(
          `TRAP SCAN — frame ${i + 1}/${manual ? maxIterations : "until candle transition"} | ` +
          `candles: ${candles.current.length} | OCR: ${prices.current.at(-1)?.toFixed(5) ?? "—"} | ` +
          `candle-body shift: ${sizeShift.toFixed(0)}% | re-checking trap evidence...`
        );
      }

      // Auto scan stops just before the UTC minute boundary.
      if (!manual) {
        const seconds = new Date().getUTCSeconds();
        if (seconds >= 58) break;
      }

      await new Promise((r) => setTimeout(r, SCAN_INTERVAL_MS));
    }

    finalizeAnalysis();
  };

  // ============================================
  // UTC-ALIGNED 2-MINUTE ANALYSIS + 1-MINUTE SIGNAL CYCLE
  // Minute phases 0 and 1: analyze, keep WAIT visible.
  // Minute phase 2: publish the prepared signal at the new UTC candle
  // and keep it visible until the next UTC minute/cycle begins.
  // ============================================
  useEffect(() => {
    const timer = window.setInterval(() => {
      const nowMs = Date.now();
      const utcMinuteId = Math.floor(nowMs / 60000);
      const seconds = Math.floor((nowMs % 60000) / 1000);
      const ms = nowMs % 1000;
      const phase = utcMinuteId % 3; // 0, 1 = analysis; 2 = signal
      const cycleId = Math.floor(utcMinuteId / 3);

      if (phase < 2) {
        const analysisElapsed = phase * 60 + seconds + ms / 1000;
        setCountdown(Math.max(0, Math.ceil(120 - analysisElapsed)));
      } else {
        setCountdown(Math.max(0, Math.ceil(60 - seconds - ms / 1000)));
      }

      // At the start of a new 3-minute UTC cycle, hide the old signal.
      if (lastCycleId.current !== cycleId) {
        lastCycleId.current = cycleId;
        setSignal("WAIT");
        pending.current = null;
        setReversed(false);
        setStatus("2-minute OTC analysis started — WAIT. Signal will appear at the next scheduled UTC candle after analysis.");
      }

      // Publish only at the beginning of the third UTC minute.
      // The signal then remains visible for this full 1-minute candle.
      if (phase === 2 && seconds <= 5 && pending.current && lastSignalMinute.current !== cycleId) {
        const nextSignal = pending.current;
        lastSignalMinute.current = cycleId;
        setSignal(nextSignal);
        setStatus(`TRADER_YODHA_X_AI signal active: ${nextSignal} — new UTC candle started. Signal window: 1 minute.`);
        pending.current = null;
      } else if (phase === 2 && seconds <= 5 && lastSignalMinute.current !== cycleId) {
        // No valid direction was prepared: keep WAIT rather than inventing a trade.
        lastSignalMinute.current = cycleId;
        setSignal("WAIT");
        pending.current = null;
        setStatus("2-minute analysis complete, but no clear setup was prepared. WAIT for the next cycle.");
      }

      // Run the multi-frame trap confirmation near the end of analysis minute 2.
      // This leaves time to finish before the signal candle starts.
      if (active && phase === 1 && seconds >= 42 && seconds <= 44 &&
          !deepScanActive.current && nowMs - lastAutoScanAt.current >= 55000) {
        lastAutoScanAt.current = nowMs;
        void runContinuousScan(false);
      }
    }, 100);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  });

  // Log trade outcome — updates memory, auto patterns, loss streak / reverse tracking
  const logOutcome = (result: Outcome) => {
    if (!analysis || signal === "WAIT") return;
    const key = analysis.sequence.join(">");
    const memory = brain.current.memories.find((item) => item.key === key);
    if (memory) {
      if (result === "WIN") { memory.wins++; memory.lossStreak = 0; memory.reverse = false; }
      else { memory.losses++; memory.lossStreak++; if (memory.lossStreak >= REVERSE_LOSS_STREAK) memory.reverse = true; }
    }
    // Update auto patterns with win/loss
    for (let len = AUTO_PATTERN_MIN_LENGTH; len <= AUTO_PATTERN_MAX_LENGTH; len++) {
      if (analysis.candles.length < len) continue;
      const autoKey = analysis.candles.slice(-len).map(microToken).join(">");
      const ap = brain.current.autoPatterns.find((p) => p.key === autoKey);
      if (ap) { if (result === "WIN") ap.wins++; else ap.losses++; }
    }
    brain.current.trades.push({ pattern: analysis.sequence.join(" → "), result, price: analysis.price });
    brain.current.winRate = (brain.current.trades.filter((t) => t.result === "WIN").length / brain.current.trades.length) * 100;
    void saveBrain();
    setSignal("WAIT"); setReversed(false);
    setStatus(`Outcome logged [${result}]. TRADER_YODHA_X_AI OTC memory updated — loss streaks & auto-patterns tracked.`);
  };

  // ROI handlers
  const mouseDown = (event: MouseEvent) => {
    if (locked || !containerRef.current) return;
    event.stopPropagation();
    const box = containerRef.current.getBoundingClientRect();
    setMoving(true); setDrag({ x: event.clientX - box.left - roi.x, y: event.clientY - box.top - roi.y });
  };
  const resizeDown = (event: MouseEvent) => {
    if (locked) return; event.stopPropagation();
    setResizing(true); setDrag({ x: event.clientX, y: event.clientY });
  };
  const mouseMove = (event: MouseEvent) => {
    if (locked || !containerRef.current || (!moving && !resizing)) return;
    const box = containerRef.current.getBoundingClientRect();
    if (moving) {
      setRoi((old) => ({ ...old, x: Math.max(0, Math.min(box.width - old.width, event.clientX - box.left - drag.x)), y: Math.max(0, Math.min(box.height - old.height, event.clientY - box.top - drag.y)) }));
    } else {
      const dx = event.clientX - drag.x; const dy = event.clientY - drag.y;
      setDrag({ x: event.clientX, y: event.clientY });
      setRoi((old) => ({ ...old, width: Math.max(180, Math.min(box.width - old.x, old.width + dx)), height: Math.max(120, Math.min(box.height - old.y, old.height + dy)) }));
    }
  };

  const latest = analysis?.candles.at(-1);
  const entryWindow = signal !== "WAIT";

  return (
    <div className="min-h-screen bg-[#040814] text-slate-100 font-sans" onMouseMove={mouseMove} onMouseUp={() => { setMoving(false); setResizing(false); }}>
      <header className="border-b border-slate-800 px-6 py-4">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-cyan-400 tracking-wider">TRADER YODHA X AI</h1>
            <p className="text-slate-500 text-sm">Candle-by-Candle Trap Intelligence — 2-Min UTC Analysis + 1-Min Signal</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right mr-2">
              <div className="text-xs text-slate-500">AI Brain</div>
              <div className="text-sm font-mono text-emerald-400">{stats.candles} Candles | {stats.memories} Patterns</div>
              <div className="text-xs font-mono text-slate-400">{stats.trades} Trades | WR: {stats.winRate.toFixed(1)}% | {stats.autoPatterns} Auto</div>
            </div>
            {!active ? (
              <button onClick={() => void connect()} className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg">Connect OTC Screen</button>
            ) : (
              <button onClick={disconnect} className="px-5 py-2.5 bg-red-600 hover:bg-red-500 text-white font-bold rounded-lg">Disconnect</button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* LEFT COLUMN */}
          <div className="space-y-4">
            {/* SCAN CONTROL — with spinner and scan count */}
            <div className={card}>
              <button
                onClick={() => void runContinuousScan(true)}
                disabled={!active || scanning || Math.floor(Date.now() / 60000) % 3 === 2}
                className={`w-full py-4 rounded-xl font-bold text-lg flex items-center justify-center gap-3 ${!active || scanning || Math.floor(Date.now() / 60000) % 3 === 2 ? "bg-slate-700 text-slate-500" : "bg-cyan-600 hover:bg-cyan-500 text-white"}`}
              >
                {scanning && <Loader2 className="w-6 h-6 animate-spin" />}
                {scanning ? `DEEP TRAP SCAN RUNNING — ${scanCount} frames` : "FORCE MANUAL TRAP SCAN"}
              </button>
              <div className="mt-4 flex items-center justify-between text-sm">
                <span className="text-slate-500">{signal === "WAIT" ? "Analysis / Next Signal:" : "Signal expires in:"}</span>
                <span className={`font-mono text-xl ${entryWindow ? "text-emerald-400 font-bold animate-pulse" : "text-amber-400"}`}>
                  {countdown}s {entryWindow && "— SIGNAL ACTIVE"}
                </span>
              </div>
              {scanning && (
                <div className="mt-2 flex items-center gap-2">
                  <Loader2 className="w-3 h-3 animate-spin text-cyan-400" />
                  <span className="text-xs text-cyan-400 font-mono">Checking candle bodies, wicks, failed breaks, exhaustion & sequence behaviour...</span>
                </div>
              )}
            </div>

            {/* OCR TELEMETRY */}
            <div className={card}>
              <h3 className="text-xs font-bold text-slate-400 uppercase mb-3 tracking-wider font-mono">OCR Telemetry</h3>
              <div className="flex justify-between text-xs font-mono">
                <span className="text-slate-500">Price:</span>
                <span className={round ? "text-emerald-400 font-bold" : "text-cyan-400 font-bold"}>{ocrText}</span>
              </div>
              <div className="flex justify-between text-xs font-mono mt-2">
                <span className="text-slate-500">Data source:</span><span>Live OTC screen</span>
              </div>
            </div>

            {/* CANDLE BRAIN */}
            <div className={card}>
              <h3 className="text-xs font-bold text-slate-400 uppercase mb-3 tracking-wider font-mono">Candle Brain</h3>
              <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                {[
                  ["Candles", stats.candles, "text-cyan-400"],
                  ["Patterns", stats.memories, "text-amber-400"],
                  ["Auto Patterns", stats.autoPatterns, "text-fuchsia-400"],
                  ["S/R Levels", snrLevels.length, "text-rose-400"],
                ].map(([label, value, color]) => (
                  <div key={String(label)} className="bg-[#020617] p-3 rounded">
                    <div className="text-slate-500">{label}</div>
                    <div className={`${color} text-lg font-bold`}>{value}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* AUTO S/R LEVELS — NEW */}
            {active && snrLevels.length > 0 && (
              <div className={card}>
                <h3 className="text-xs font-bold text-slate-400 uppercase mb-3 tracking-wider font-mono flex items-center gap-2">
                  <Layers className="w-3 h-3 text-rose-400" />
                  Auto Horizontal S/R Levels
                </h3>
                <div className="space-y-1.5 text-xs font-mono max-h-48 overflow-y-auto">
                  {snrLevels.map((level, i) => (
                    <div key={i} className="flex items-center justify-between px-2 py-1.5 rounded bg-[#020617]">
                      <div className="flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full ${level.type === "RESISTANCE" ? "bg-red-400" : "bg-emerald-400"}`} />
                        <span className={level.type === "RESISTANCE" ? "text-red-400" : "text-emerald-400"}>
                          {level.type === "RESISTANCE" ? "Resistance" : "Support"}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-300">{level.price ? level.price.toFixed(5) : `y:${level.y}`}</span>
                        <span className="text-slate-500 ml-2">({level.touches}x)</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* PATTERN DETECTION */}
            {analysis && (
              <div className={card}>
                <h3 className="text-xs font-bold text-slate-400 uppercase mb-3 tracking-wider font-mono">OTC Pattern Detection</h3>
                <div className="space-y-2 text-xs font-mono">
                  <div className="flex items-center gap-2">
                    {analysis.patterns.sequential7.detected ? (
                      <TrendingUp className={`w-4 h-4 ${analysis.patterns.sequential7.prediction === "CALL" ? "text-emerald-400" : "text-red-400"}`} />
                    ) : <span className="w-4 h-4 inline-block" />}
                    <span className="text-slate-400">7-Candle Sequential:</span>
                    <span className={analysis.patterns.sequential7.detected ? (analysis.patterns.sequential7.prediction === "CALL" ? "text-emerald-400 font-bold" : analysis.patterns.sequential7.prediction === "PUT" ? "text-red-400 font-bold" : "text-slate-400") : "text-slate-600"}>
                      {analysis.patterns.sequential7.detected ? `${analysis.patterns.sequential7.prediction} (${analysis.patterns.sequential7.confidence.toFixed(0)}%)` : "Not triggered"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`w-4 h-4 inline-block rounded-full ${analysis.patterns.breakdown.detected ? "bg-red-500" : "bg-slate-700"}`} />
                    <span className="text-slate-400">Candle Sequence Reversal:</span>
                    <span className={analysis.patterns.breakdown.detected ? "text-red-400 font-bold" : "text-slate-600"}>
                      {analysis.patterns.breakdown.detected ? analysis.patterns.breakdown.level : "None"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {analysis.patterns.wickRejection.detected ? (
                      <TrendingDown className={`w-4 h-4 ${analysis.patterns.wickRejection.direction === "PUT" ? "text-red-400" : "text-emerald-400"}`} />
                    ) : <span className="w-4 h-4 inline-block" />}
                    <span className="text-slate-400">3-Wick Rejection:</span>
                    <span className={analysis.patterns.wickRejection.detected ? (analysis.patterns.wickRejection.direction === "CALL" ? "text-emerald-400 font-bold" : "text-red-400 font-bold") : "text-slate-600"}>
                      {analysis.patterns.wickRejection.detected ? `${analysis.patterns.wickRejection.direction} (${analysis.patterns.wickRejection.count}x)` : "None"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Zap className={`w-4 h-4 ${analysis.patterns.confluence.score >= 2 ? "text-yellow-400" : "text-slate-600"}`} />
                    <span className="text-slate-400">Confluence:</span>
                    <span className={analysis.patterns.confluence.score >= 2 ? "text-yellow-400 font-bold" : "text-slate-600"}>
                      {analysis.patterns.confluence.score >= 2 ? `${analysis.patterns.confluence.score}x — ${analysis.patterns.confluence.points.join(" + ")}` : `${analysis.patterns.confluence.score}x`}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {analysis.patterns.trap.detected ? <AlertTriangle className="w-4 h-4 text-orange-400 animate-pulse" /> : <Shield className="w-4 h-4 text-slate-600" />}
                    <span className="text-slate-400">Trap Detection:</span>
                    <span className={analysis.patterns.trap.detected ? "text-orange-400 font-bold" : "text-slate-600"}>
                      {analysis.patterns.trap.detected ? `${analysis.patterns.trap.type} → ${analysis.patterns.trap.direction} (${analysis.patterns.trap.score}/100)` : "No confirmed trap"}
                    </span>
                  </div>
                  {analysis.patterns.trap.detected && (
                    <div className="ml-6 rounded bg-orange-950/30 border border-orange-800/50 p-2 text-orange-200">
                      <div className="font-bold mb-1">Trap confirmations</div>
                      {analysis.patterns.trap.confirmations.map((item, index) => <div key={index}>• {item}</div>)}
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <Activity className={`w-4 h-4 ${analysis.patterns.autoPrediction.prediction !== "WAIT" ? "text-fuchsia-400" : "text-slate-600"}`} />
                    <span className="text-slate-400">Auto Pattern:</span>
                    <span className={analysis.patterns.autoPrediction.prediction !== "WAIT" ? (analysis.patterns.autoPrediction.prediction === "CALL" ? "text-emerald-400 font-bold" : "text-red-400 font-bold") : "text-slate-600"}>
                      {analysis.patterns.autoPrediction.prediction !== "WAIT" ? `${analysis.patterns.autoPrediction.prediction} (${analysis.patterns.autoPrediction.matched} ${analysis.patterns.autoPrediction.confidence.toFixed(0)}%)` : "No match"}
                    </span>
                  </div>
                  {analysis.reversed && (
                    <div className="mt-2 px-2 py-1.5 bg-orange-900/40 border border-orange-500/50 rounded text-orange-400 font-bold text-center">
                      REVERSE LOGIC ACTIVATED — Signal Flipped
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* LIVE ANALYSIS */}
            {analysis && (
              <div className={card}>
                <h3 className="text-xs font-bold text-slate-400 uppercase mb-3 tracking-wider font-mono">Live Analysis</h3>
                <div className="text-xs text-slate-300 space-y-2 font-mono">
                  <div>Latest: #{latest?.id} {latest?.shape}</div>
                  <div>Price: {priceText(analysis.price)} {round ? "ROUND SNR" : ""}</div>
                  <div>Candle sequence: {analysis.sequence.length} recent candles</div>
                  <div>Sequence: <span className="text-cyan-300 break-all">{analysis.sequence.join(" → ")}</span></div>
                  <div>Evidence: <span className="text-emerald-400">{analysis.confidence.toFixed(1)}%</span></div>
                  <div>RSI14: {analysis.indicators.rsi14 == null ? "—" : analysis.indicators.rsi14.toFixed(1)}</div>
                  <div className="text-slate-400">{analysis.reasons.join(" • ")}</div>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN */}
          <div className="lg:col-span-2 space-y-4">
            <div className={card}>
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold text-slate-400">OTC CHART + CANDLE VISION + SECONDARY S/R CONTEXT</span>
                {active && <button onClick={() => setLocked((v) => !v)} className="px-3 py-1 rounded text-xs font-bold text-cyan-400 bg-cyan-900/60">{locked ? "ROI Locked" : "Drag / Resize ROI"}</button>}
              </div>
              <div ref={containerRef} className="bg-[#020617] rounded-lg aspect-video flex items-center justify-center overflow-hidden border border-slate-900 relative select-none">
                {active ? (
                  <>
                    <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-contain pointer-events-none" />
                    <canvas ref={overlayRef} className="absolute inset-0 pointer-events-none w-full h-full z-10" />
                    <div onMouseDown={mouseDown} style={{ left: roi.x, top: roi.y, width: roi.width, height: roi.height }} className={`absolute border-2 ${locked ? "border-amber-400" : "border-cyan-400 cursor-move"} p-1 z-20`}>
                      <div className="text-[10px] font-mono text-cyan-300 bg-slate-950/80 px-1">AI CANDLE TARGET</div>
                      {!locked && <div onMouseDown={resizeDown} className="w-3.5 h-3.5 bg-cyan-400 absolute bottom-0 right-0 cursor-se-resize" />}
                    </div>
                  </>
                ) : (
                  <div className="text-center">
                    <p className="text-slate-500">Connect OTC chart screen to start TRADER_YODHA_X_AI.</p>
                    <p className="text-xs text-slate-600 mt-2">The AI reads visible candles and price action, then looks for confirmed fake breakouts, liquidity sweeps and rejection patterns. It cannot see actual trader positions.</p>
                  </div>
                )}
              </div>
              <canvas ref={canvasRef} className="hidden" />
              <canvas ref={ocrCanvasRef} className="hidden" />
              <div className="mt-3 px-4 py-2 bg-[#020617] rounded-lg border-l-4 border-cyan-500 flex items-center gap-2">
                {scanning && <Loader2 className="w-4 h-4 animate-spin text-cyan-400 flex-shrink-0" />}
                <p className="text-xs text-slate-400"><strong className="text-cyan-400">Status:</strong> {status}</p>
              </div>
            </div>

            <div className={`${card} p-6`}>
              <div className="flex items-center justify-between mb-4">
                <span className="px-3 py-1 bg-amber-900/50 text-amber-300 text-xs font-bold rounded">TRADER YODHA X — OTC TRAP-FIRST SIGNAL ENGINE</span>
                <span className="text-xs text-slate-500 font-mono flex items-center gap-1"><Activity className="w-3 h-3" />2-Min Analysis · 1-Min Signal</span>
              </div>
              <div className="text-center py-8">
                <div className={`inline-block px-14 py-6 rounded-2xl text-6xl font-black tracking-widest border-4 ${signal === "CALL" ? "bg-emerald-500/10 border-emerald-400 text-emerald-400" : signal === "PUT" ? "bg-red-500/10 border-red-400 text-red-400" : "bg-slate-800 border-slate-700 text-slate-600"}`}>
                  {signal}
                </div>
                {reversed && signal !== "WAIT" && <div className="mt-3 text-orange-400 text-sm font-bold animate-pulse">Signal Reversed via Loss-Streak Logic</div>}
              </div>
              {signal !== "WAIT" && (
                <div className="border-t border-slate-800 pt-4">
                  <p className="text-xs text-slate-400 text-center mb-3">Log outcome to train the live OTC brain:</p>
                  <div className="grid grid-cols-2 gap-3">
                    <button onClick={() => logOutcome("WIN")} className="py-3 bg-emerald-600 text-white font-bold rounded-lg hover:bg-emerald-500">WIN</button>
                    <button onClick={() => logOutcome("LOSS")} className="py-3 bg-red-600 text-white font-bold rounded-lg hover:bg-red-500">LOSS</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
