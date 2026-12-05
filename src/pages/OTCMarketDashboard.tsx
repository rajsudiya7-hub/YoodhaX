import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { createWorker } from "tesseract.js";
import { Loader2, AlertTriangle, TrendingUp, TrendingDown, Shield, Zap, Activity, Layers, Image as ImageIcon, Brain } from "lucide-react";

// ============================================
// TYPES
// ============================================

type Color = "GREEN" | "RED" | "NEUTRAL";
type Signal = "WAIT" | "CALL" | "PUT";
type Structure = "HH" | "HL" | "LH" | "LL";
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
  zigzag: Array<{ price: number; type: "HIGH" | "LOW"; occurrences: number }>;
  structure: Array<{ label: Structure; y: number; candleId: number }>;
  autoPatterns: AutoPattern[];
  extractedRules: ExtractedRule[];
  winRate: number;
};

type Indicators = { rsi14: number | null };

type ZigZagPoint = {
  index: number;
  y: number;
  type: "HIGH" | "LOW";
  candleId: number;
  label: Structure;
};

type SNRLevel = {
  y: number;
  type: "SUPPORT" | "RESISTANCE";
  touches: number;
  price: number | null;
  label: string;
};

type PatternFlags = {
  sequential7: { detected: boolean; prediction: Signal; confidence: number };
  breakdown: { detected: boolean; level: string };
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

export default function OTCMarketDashboard() {
  return (
    <main className="min-h-screen bg-[#0d0d1a] flex items-center justify-center p-6 text-center">
      <section className="max-w-md space-y-3">
        <h1 className="text-xl font-semibold text-[#FFD700]">OTC Market Dashboard</h1>
        <p className="text-sm text-gray-300">
          {"The full dashboard component is missing from src/pages/OTCMarketDashboard.tsx. The committed file only contains its type definitions. Restore the complete component to replace this placeholder."}
        </p>
      </section>
    </main>
  );
}
