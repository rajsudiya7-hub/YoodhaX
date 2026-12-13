// ============================================
// BRAIN ENGINE — shared learning logic (OTC page + AI Brain page)
// Extracted verbatim from the OTC dashboard. Trading calculations unchanged.
// A future advanced engine can replace this file as long as these exports keep
// the same signatures — the OTC page does not need to change.
// ============================================

import type { Brain, Candle, Signal, Outcome, ExtractedRule, ImageMetrics } from "./brainTypes";

// Constants that belong to the learning engine
export const AUTO_PATTERN_MIN_LENGTH = 2;
export const AUTO_PATTERN_MAX_LENGTH = 4;
export const AUTO_PATTERN_MIN_OCCURRENCES = 2;
export const WICK_REJECTION_RATIO = 1.5;
export const WICK_REJECTION_COUNT = 3;
export const TRAP_WICK_MULTIPLIER = 2.5;
export const REVERSE_LOSS_STREAK = 2;

export const token = (c: Candle) => `${c.color[0]}-${c.shape}`;

// Richer micro-sequence token for auto pattern learning — encodes color, body size, and wick dominance
export function microToken(c: Candle): string {
  const sizeCat = c.body > 25 ? "LG" : c.body > 10 ? "MD" : "SM";
  const wickCat = c.upperRatio > 1.5 ? "UW" : c.lowerRatio > 1.5 ? "LW" : "NW";
  return `${c.color[0]}-${sizeCat}-${wickCat}`;
}

// ============================================
// HUMAN-BRAIN AUTO PATTERN GENERATOR & SEQUENCE LEARNER
// Tracks micro-sequences (size, wick, color) and learns what follows
// ============================================

export function autoLearn(candles: Candle[], brain: Brain): void {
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

export function getAutoPrediction(candles: Candle[], brain: Brain): { prediction: Signal; confidence: number; matched: string } {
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

export function detectSequential7(candles: Candle[], brain: Brain): { detected: boolean; prediction: Signal; confidence: number } {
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

export function detectBreakdown(candles: Candle[]): { detected: boolean; direction: "CALL" | "PUT"; level: string } {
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

export function detectWickRejection(candles: Candle[]): { detected: boolean; direction: "CALL" | "PUT"; count: number } {
  if (candles.length < WICK_REJECTION_COUNT) return { detected: false, direction: "CALL", count: 0 };
  const recent = candles.slice(-WICK_REJECTION_COUNT);
  const upper = recent.every(c => c.upperRatio >= WICK_REJECTION_RATIO && c.upper > c.body * WICK_REJECTION_RATIO);
  if (upper) return { detected: true, direction: "PUT", count: WICK_REJECTION_COUNT };
  const lower = recent.every(c => c.lowerRatio >= WICK_REJECTION_RATIO && c.lower > c.body * WICK_REJECTION_RATIO);
  if (lower) return { detected: true, direction: "CALL", count: WICK_REJECTION_COUNT };
  return { detected: false, direction: "CALL", count: 0 };
}

// ============================================
// HUMAN-BRAIN OTC TRAP DETECTION
// ============================================

export function detectTraps(candles: Candle[]): { detected: boolean; type: string; direction: "CALL" | "PUT"; score: number; confirmations: string[] } {
  const none = { detected: false, type: "", direction: "CALL" as const, score: 0, confirmations: [] as string[] };
  if (candles.length < 5) return none;
  const latest = candles.at(-1)!;
  const prior = candles.slice(-9, -1);
  const recentHigh = Math.min(...prior.map(c => c.top)); // screen Y decreases upward
  const recentLow = Math.max(...prior.map(c => c.bottom));
  const avgBody = prior.reduce((sum, c) => sum + c.body, 0) / Math.max(1, prior.length);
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
  const first3 = last4.slice(0, 3);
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

// Pixel-based candle detector shared by the OTC vision pipeline and the image extractor.
// Lives here so both entry points analyze with identical detection logic.
export function detectCandles(data: Uint8ClampedArray, width: number, height: number): Candle[] {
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
    const color:Color = green>red*1.12 ? "GREEN" : red>green*1.12 ? "RED" : "NEUTRAL";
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

// Extract candle metrics from an image's pixel data
export function extractImageMetrics(data: Uint8ClampedArray, width: number, height: number): ImageMetrics {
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

  // Detect a failed move beyond the recent candle range.
  const last3 = found.slice(-3);
  let levelBehavior: ImageMetrics["levelBehavior"] = "NONE";
  if (last3.length >= 3) {
    const latest = last3[2];
    const priorHigh = Math.min(last3[0].top, last3[1].top);
    const priorLow = Math.max(last3[0].bottom, last3[1].bottom);
    const sweptHighAndRejected = latest.top < priorHigh - 3 && latest.bodyTop > priorHigh;
    const sweptLowAndRejected = latest.bottom > priorLow + 3 && latest.bodyBottom < priorLow;
    if (sweptHighAndRejected || sweptLowAndRejected) levelBehavior = "RECENT_EXTREME_SWEEP";
    if (levelBehavior === "NONE") {
      const first2SameColor = last3[0].color === last3[1].color;
      if (first2SameColor && last3[0].color === "GREEN" && latest.lower > latest.body * 2) levelBehavior = "EXHAUSTION_SWEEP";
      if (first2SameColor && last3[0].color === "RED" && latest.upper > latest.body * 2) levelBehavior = "EXHAUSTION_SWEEP";
    }
  }

  return { candleCount: found.length, avgBodyPct, avgUpperWickPct, avgLowerWickPct, colorFlow, levelBehavior, extractedCandles };
}

// Match live candles against extracted image rules
export function detectExtractedRules(candles: Candle[], rules: ExtractedRule[]): { detected: boolean; rule: string; direction: "CALL" | "PUT"; confidence: number } {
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

    // Candle-only behaviour match.
    if (rule.levelBehavior !== "NONE") {
      if (rule.levelBehavior === "RECENT_EXTREME_SWEEP") {
        const priorHigh = Math.min(last3[0].top, last3[1].top);
        const priorLow = Math.max(last3[0].bottom, last3[1].bottom);
        if ((latest.top < priorHigh - 3 && latest.bodyTop > priorHigh) ||
            (latest.bottom > priorLow + 3 && latest.bodyBottom < priorLow)) score += 20;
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
export function generateVariant(rule: ExtractedRule, liveCandles: Candle[], outcome: Outcome): ExtractedRule | null {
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
