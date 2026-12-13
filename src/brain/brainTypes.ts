// ============================================
// BRAIN TYPES — shared between OTC Trading page and AI Brain page
// ============================================

export type Color = "GREEN" | "RED" | "NEUTRAL";
export type Signal = "WAIT" | "CALL" | "PUT";
export type Outcome = "WIN" | "LOSS";

export type Candle = {
  id: number; x: number; width: number; top: number; bottom: number;
  bodyTop: number; bodyBottom: number; closeY: number; color: Color;
  body: number; upper: number; lower: number; upperRatio: number; lowerRatio: number;
  shape: string; timestamp: number;
};

export type Memory = {
  key: string; description: string; green: number; red: number; neutral: number;
  wins: number; losses: number; confidence: number; occurrences: number;
  lossStreak: number; reverse: boolean; lastOutcomeCandleId?: number;
};

export type AutoPattern = {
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

export type ExtractedRule = {
  id: string;
  name: string;
  bodyPct: number;
  upperWickPct: number;
  lowerWickPct: number;
  colorFlow: string;
  levelBehavior: "RECENT_EXTREME_SWEEP" | "EXHAUSTION_SWEEP" | "NONE";
  direction: "CALL" | "PUT";
  trustWeight: number;
  occurrences: number;
  wins: number;
  losses: number;
  source: "IMAGE" | "LIVE_VARIANT";
  createdAt: number;
};

export type TradeRecord = { pattern: string; result: Outcome; price: number };

export type Brain = {
  memories: Memory[];
  trades: TradeRecord[];
  autoPatterns: AutoPattern[];
  extractedRules: ExtractedRule[];
  winRate: number;
};

// Metrics extracted from an uploaded chart image
export type ImageMetrics = {
  candleCount: number;
  avgBodyPct: number;
  avgUpperWickPct: number;
  avgLowerWickPct: number;
  colorFlow: string;
  levelBehavior: string;
  extractedCandles: Array<{ bodyPct: number; upperWickPct: number; lowerWickPct: number; color: Color }>;
};

// Constants that belong to the brain's data model
export const DB = "TRADER_YODHA_X_AI";
export const STORE = "TRADER_YODHA_X_AI_BRAIN";
export const KEY = "TRADER_YODHA_X_AI_BRAIN_STATE";
export const SEED_RULES: ExtractedRule[] = [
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
    id: "seed-fake-breakout-up",
    name: "Failed Sweep above Recent Candle High",
    bodyPct: 50, upperWickPct: 25, lowerWickPct: 10,
    colorFlow: "GREEN→RED→RED",
    levelBehavior: "RECENT_EXTREME_SWEEP",
    direction: "PUT",
    trustWeight: 72,
    occurrences: 0, wins: 0, losses: 0,
    source: "IMAGE",
    createdAt: 0,
  },
  {
    id: "seed-fake-breakout-down",
    name: "Failed Sweep below Recent Candle Low",
    bodyPct: 50, upperWickPct: 10, lowerWickPct: 25,
    colorFlow: "RED→GREEN→GREEN",
    levelBehavior: "RECENT_EXTREME_SWEEP",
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
