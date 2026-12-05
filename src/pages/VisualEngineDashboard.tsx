import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/lib/auth-context";
import {
  fetchSymbols,
  fetchCandles,
  fetchPrice,
  connectLivePriceFeed,
  MarketDataError,
  type MarketSymbol,
  type MarketCandle,
  type LivePriceEvent,
} from "@/lib/market-data-client";
import {
  loadEngineState,
  saveEngineState,
  generateEngineSignal,
  secondsUntilNextMinuteClose,
  type EngineSignal,
} from "@/lib/ai-engine-v2";
import {
  loadPatternsFromStorage,
  loadPatternsFromSupabase,
  getLearningStats,
  getTopPatterns,
  type PatternSequence,
  type LearningStats,
} from "@/lib/pattern-brain";
import {
  Brain,
  TrendingUp,
  TrendingDown,
  Minus,
  Activity,
  Database,
  Wifi,
  WifiOff,
  Shield,
  Target,
  AlertTriangle,
  BarChart3,
  Clock,
  Zap,
  RefreshCw,
  Eye,
} from "lucide-react";

function YoddhaLogo({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="50" cy="50" r="48" fill="url(#goldGradientVisual)" stroke="#FFD700" strokeWidth="2" />
      <path d="M50 15 L65 35 L85 40 L70 55 L75 80 L50 70 L25 80 L30 55 L15 40 L35 35 Z" fill="#1a1a2e" stroke="#FFD700" strokeWidth="1.5" />
      <circle cx="38" cy="45" r="5" fill="#00ff88">
        <animate attributeName="opacity" values="1;0.5;1" dur="2s" repeatCount="indefinite" />
      </circle>
      <circle cx="62" cy="45" r="5" fill="#00ff88">
        <animate attributeName="opacity" values="1;0.5;1" dur="2s" repeatCount="indefinite" />
      </circle>
      <path d="M35 60 Q50 70 65 60" stroke="#FFD700" strokeWidth="2" fill="none" />
      <path d="M50 20 L50 10 M40 18 L35 10 M60 18 L65 10" stroke="#FFD700" strokeWidth="2" />
      <defs>
        <linearGradient id="goldGradientVisual" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFD700" />
          <stop offset="50%" stopColor="#FFA500" />
          <stop offset="100%" stopColor="#FFD700" />
        </linearGradient>
      </defs>
    </svg>
  );
}

// ==========================================
// MINI CANDLE CHART (real candles)
// ==========================================

function LiveCandleChart({ candles }: { candles: MarketCandle[] }) {
  const view = candles.slice(-60);

  if (view.length === 0) {
    return (
      <div className="text-center py-12 text-gray-500 text-sm">
        Waiting for live candle data...
      </div>
    );
  }

  const maxHigh = Math.max(...view.map((c) => c.high));
  const minLow = Math.min(...view.map((c) => c.low));
  const range = maxHigh - minLow || 1;

  return (
    <div>
      <div className="flex items-end gap-[2px] h-44">
        {view.map((candle, i) => {
          const isGreen = candle.close >= candle.open;
          const color = isGreen ? "#00ff88" : "#ef4444";
          const top = ((maxHigh - candle.high) / range) * 100;
          const bottom = ((maxHigh - candle.low) / range) * 100;
          const bodyHigh = ((maxHigh - Math.max(candle.open, candle.close)) / range) * 100;
          const bodyLow = ((maxHigh - Math.min(candle.open, candle.close)) / range) * 100;

          return (
            <div key={candle.time} className="flex-1 relative h-full group">
              <div
                className="absolute left-1/2 -translate-x-1/2 w-[2px]"
                style={{ top: `${top}%`, height: `${Math.max(1, bodyHigh - top)}%`, background: color }}
              />
              <div
                className="absolute left-0 right-0 rounded-[1px]"
                style={{ top: `${bodyHigh}%`, height: `${Math.max(2, bodyLow - bodyHigh)}%`, background: color, opacity: i === view.length - 1 ? 1 : 0.85 }}
              />
              <div
                className="absolute left-1/2 -translate-x-1/2 w-[2px]"
                style={{ top: `${bodyLow}%`, height: `${Math.max(1, bottom - bodyLow)}%`, background: color }}
              />
              <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 opacity-0 group-hover:opacity-100 transition-opacity z-20 pointer-events-none">
                <div className="bg-[#1a1a2e] border border-[#FFD700]/40 rounded-lg p-2 text-xs whitespace-nowrap">
                  <div className="text-gray-400">{new Date(candle.time * 1000).toLocaleTimeString()}</div>
                  <div className="text-white">O {candle.open.toFixed(5)}</div>
                  <div className="text-white">H {candle.high.toFixed(5)}</div>
                  <div className="text-white">L {candle.low.toFixed(5)}</div>
                  <div className="text-white">C {candle.close.toFixed(5)}</div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex justify-between text-xs text-gray-500 mt-2">
        <span>L {minLow.toFixed(5)}</span>
        <span>H {maxHigh.toFixed(5)}</span>
      </div>
    </div>
  );
}

// ==========================================
// MAIN DASHBOARD
// ==========================================

export default function VisualEngineDashboard() {
  const navigate = useNavigate();
  const { user, isLoading } = useAuth();

  const [symbols, setSymbols] = useState<MarketSymbol[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState("EUR/USD");
  const [candles, setCandles] = useState<MarketCandle[]>([]);
  const [livePrice, setLivePrice] = useState<number | null>(null);
  const [priceDirection, setPriceDirection] = useState<"up" | "down" | "neutral">("neutral");
  const [connectionStatus, setConnectionStatus] = useState<"connecting" | "connected" | "error">("connecting");
  const [wsStatus, setWsStatus] = useState<"connecting" | "connected" | "error" | "closed">("connecting");
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  const [lastCandleCloseAt, setLastCandleCloseAt] = useState<number | null>(null);
  const [engineSignal, setEngineSignal] = useState<EngineSignal | null>(null);
  const [countdown, setCountdown] = useState(60);
  const [analysisStatus, setAnalysisStatus] = useState<"idle" | "analyzing" | "waiting">("idle");
  const [error, setError] = useState<string | null>(null);

  const [learningStats, setLearningStats] = useState<LearningStats | null>(null);
  const [topPatterns, setTopPatterns] = useState<PatternSequence[]>([]);

  const lastAnalyzedRef = useRef<number | null>(null);
  const analyzingRef = useRef(false);

  // Load pattern memory (legacy) + new engine state on mount
  useEffect(() => {
    loadPatternsFromStorage();
    loadPatternsFromSupabase(user?.id);
    const stats = getLearningStats();
    setLearningStats(stats);
    setTopPatterns(getTopPatterns(10));

    const engineState = loadEngineState();
    lastAnalyzedRef.current = engineState.lastAnalyzedCandleTime;
    setEngineSignal(engineState.lastSignal);
  }, [user?.id]);

  // Load symbol list
  useEffect(() => {
    fetchSymbols()
      .then((list) => {
        setSymbols(list);
        setError(null);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Failed to load symbols");
        setConnectionStatus("error");
      });
  }, []);

  // Fetch candles + seed price
  const loadCandles = useCallback(async () => {
    try {
      const res = await fetchCandles(selectedSymbol, "1m", 250);
      setCandles(res.candles);
      setLastUpdate(new Date(res.fetched_at));
      setConnectionStatus("connected");
      setError(null);
    } catch (err) {
      const msg = err instanceof MarketDataError ? err.message : "Failed to load candle data";
      setError(msg);
      setConnectionStatus("error");
    }
  }, [selectedSymbol]);

  useEffect(() => {
    setCandles([]);
    setLivePrice(null);
    setEngineSignal(null);
    loadCandles();
    fetchPrice(selectedSymbol)
      .then((p) => {
        setLivePrice(p.price);
        setLastUpdate(new Date(p.fetched_at));
        setConnectionStatus("connected");
      })
      .catch(() => {
        // Price endpoint failure is non-fatal if candles work; error banner shows otherwise
      });
  }, [selectedSymbol, loadCandles]);

  // WebSocket live price feed
  useEffect(() => {
    const disconnect = connectLivePriceFeed(
      selectedSymbol,
      (event: LivePriceEvent) => {
        setLivePrice((prev) => {
          if (prev !== null && event.price !== prev) {
            setPriceDirection(event.price > prev ? "up" : event.price < prev ? "down" : "neutral");
          }
          return event.price;
        });
        setLastUpdate(new Date(event.timestamp));
        setConnectionStatus("connected");
      },
      (status) => {
        if (status === "connected") setWsStatus("connected");
        else if (status === "error") setWsStatus("error");
      },
    );
    return disconnect;
  }, [selectedSymbol]);

  // Candle countdown (1-minute heartbeat)
  useEffect(() => {
    const tick = () => {
      const secs = secondsUntilNextMinuteClose();
      setCountdown(secs);
    };
    tick();
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, []);

  // THE 1-MINUTE ENGINE LOOP: analyze only newly closed candles
  const analyzeOnCandleClose = useCallback(async () => {
    if (analyzingRef.current) return;
    analyzingRef.current = true;
    try {
      setAnalysisStatus("analyzing");
      const res = await fetchCandles(selectedSymbol, "1m", 250);

      // Last closed candle = last candle whose open time is at least 1 minute in the past.
      const nowSec = Math.floor(Date.now() / 1000);
      const closedCandles = res.candles.filter((c) => c.time + 60 <= nowSec);
      if (closedCandles.length === 0) {
        setAnalysisStatus("waiting");
        return;
      }
      const latestClosed = closedCandles[closedCandles.length - 1];

      // Never analyze the same closed candle twice
      if (lastAnalyzedRef.current === latestClosed.time) {
        setAnalysisStatus("waiting");
        return;
      }

      const signal = generateEngineSignal(res.candles, latestClosed.time + 60);
      if (!signal) {
        setAnalysisStatus("waiting");
        return;
      }

      lastAnalyzedRef.current = latestClosed.time;
      saveEngineState({ lastAnalyzedCandleTime: latestClosed.time, lastSignal: signal });
      setEngineSignal(signal);
      setLastCandleCloseAt(latestClosed.time + 60);
      setLastUpdate(new Date(res.fetched_at));
      setConnectionStatus("connected");
      setError(null);

      // Refresh pattern stats (legacy memory untouched, read-only here)
      setLearningStats(getLearningStats());
      setTopPatterns(getTopPatterns(10));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Analysis failed");
      setConnectionStatus("error");
      setAnalysisStatus("idle");
    } finally {
      analyzingRef.current = false;
    }
  }, [selectedSymbol]);

  // Trigger analysis right after each minute boundary
  useEffect(() => {
    if (countdown === 60 || countdown === 59) {
      // Only fire once per boundary and only when we have candle data
      if (candles.length > 0 && analysisStatus !== "analyzing") {
        analyzeOnCandleClose();
      }
    }
  }, [countdown, candles.length, analysisStatus, analyzeOnCandleClose]);

  // Periodic refresh of candles as backup for WS gaps
  useEffect(() => {
    const interval = setInterval(() => {
      loadCandles();
    }, 60_000);
    return () => clearInterval(interval);
  }, [loadCandles]);

  const decision = engineSignal?.signal ?? "WAIT";

  const decisionConfig = {
    CALL: { bg: "bg-[#00ff88]/20", text: "text-[#00ff88]", border: "border-[#00ff88]/60", icon: TrendingUp, label: "CALL" },
    PUT: { bg: "bg-red-500/20", text: "text-red-500", border: "border-red-500/60", icon: TrendingDown, label: "PUT" },
    WAIT: { bg: "bg-yellow-500/20", text: "text-yellow-500", border: "border-yellow-500/60", icon: Minus, label: "WAIT" },
  }[decision];

  const DecisionIcon = decisionConfig.icon;

  const statusColor = connectionStatus === "connected" ? "text-[#00ff88]" : connectionStatus === "error" ? "text-red-500" : "text-yellow-500";

  const indicatorRows = useMemo(() => {
    if (!engineSignal) return [];
    const s = engineSignal.snapshot;
    return [
      { name: "EMA 20", value: s.ema20 },
      { name: "EMA 50", value: s.ema50 },
      { name: "EMA 170", value: s.ema170 },
      { name: "EMA 200", value: s.ema200 },
      { name: "RSI 14", value: s.rsi14 },
      { name: "Support", value: s.support },
      { name: "Resistance", value: s.resistance },
    ].filter((r) => r.value !== null) as { name: string; value: number }[];
  }, [engineSignal]);

  if (isLoading || !user) {
    return (
      <div className="min-h-screen bg-[#0d0d1a] flex items-center justify-center">
        <div className="animate-spin w-8 h-8 border-4 border-[#FFD700] border-t-transparent rounded-full" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0d0d1a] text-white relative overflow-hidden">
      <div className="absolute inset-0 bg-gradient-to-br from-[#1a1a2e]/50 via-transparent to-[#0d0d1a]" />
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-[#FFD700]/5 rounded-full blur-3xl" />
      <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-[#00ff88]/5 rounded-full blur-3xl" />

      {/* HEADER */}
      <header className="relative z-10 border-b border-[#FFD700]/30 bg-[#0d0d1a]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 py-3">
          <div className="flex items-center justify-between mb-3 flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <YoddhaLogo size={48} />
              <div>
                <h1 className="text-2xl font-bold text-[#FFD700]">YODDHA X AI</h1>
                <p className="text-xs text-[#00ff88]">1-Minute AI Engine — Live Market Data</p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              {/* Connection status */}
              <div className={`flex items-center gap-2 px-4 py-2 rounded-xl border ${
                connectionStatus === "connected"
                  ? "bg-[#00ff88]/10 border-[#00ff88]/40"
                  : connectionStatus === "error"
                  ? "bg-red-500/10 border-red-500/50"
                  : "bg-yellow-500/10 border-yellow-500/40"
              }`}>
                {connectionStatus === "connected" ? (
                  <Wifi className="w-5 h-5 text-[#00ff88]" />
                ) : connectionStatus === "error" ? (
                  <WifiOff className="w-5 h-5 text-red-500" />
                ) : (
                  <Activity className="w-5 h-5 text-yellow-500 animate-pulse" />
                )}
                <span className={`text-sm font-bold ${statusColor}`}>
                  {connectionStatus === "error" ? "DATA CONNECTION ERROR" : connectionStatus === "connected" ? "LIVE" : "CONNECTING"}
                </span>
              </div>

              {/* Symbol selector */}
              <select
                value={selectedSymbol}
                onChange={(e) => setSelectedSymbol(e.target.value)}
                className="px-4 py-2 rounded-xl bg-[#1a1a2e] border border-[#FFD700]/40 text-[#FFD700] font-bold focus:outline-none focus:border-[#FFD700]"
              >
                {symbols.length === 0 && <option>Loading...</option>}
                {symbols.map((s) => (
                  <option key={s.symbol} value={s.symbol}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Bottom Row: Navigation + User */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button
                onClick={() => navigate("/dashboard/otc")}
                className="px-4 py-2 rounded-lg bg-[#1a1a2e] border border-[#FFD700]/30 text-[#FFD700]/70 hover:border-[#FFD700] hover:text-[#FFD700] transition-all text-sm"
              >
                OTC Market
              </button>
              <button
                onClick={() => navigate("/yoddhax")}
                className="px-4 py-2 rounded-lg bg-[#1a1a2e] border border-cyan-500/30 text-cyan-400 hover:border-cyan-500 hover:text-cyan-300 transition-all text-sm"
              >
                YODDHA X
              </button>
              <button className="px-4 py-2 rounded-lg bg-[#FFD700]/20 border border-[#FFD700] text-[#FFD700] text-sm font-medium">
                AI Engine
              </button>
            </div>

            <div className="flex items-center gap-4">
              <div className="text-right">
                <p className="text-sm font-medium text-white">{user.name}</p>
                <p className="text-xs text-gray-400">{user.email}</p>
              </div>
              <span className="px-2 py-1 rounded bg-[#00ff88]/20 text-[#00ff88] text-xs border border-[#00ff88]/30 flex items-center gap-1">
                <Shield className="w-3 h-3" />
                PROTECTED
              </span>
            </div>
          </div>
        </div>
      </header>

      <main className="relative z-10 max-w-7xl mx-auto px-4 py-8">
        {/* Error banner */}
        {error && (
          <div className="mb-6 p-4 bg-red-500/20 border border-red-500/50 rounded-xl flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-red-500 shrink-0" />
            <div>
              <p className="text-red-400 font-bold">DATA CONNECTION ERROR</p>
              <p className="text-red-400/80 text-sm">{error}</p>
            </div>
          </div>
        )}

        {/* Status strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4 mb-8">
          <div className="bg-[#1a1a2e]/80 rounded-xl p-4 border border-[#FFD700]/20">
            <div className="flex items-center gap-2 mb-2">
              <BarChart3 className="w-4 h-4 text-[#FFD700]" />
              <span className="text-xs text-gray-400">Symbol</span>
            </div>
            <p className="font-bold text-lg text-[#FFD700]">{selectedSymbol}</p>
          </div>

          <div className="bg-[#1a1a2e]/80 rounded-xl p-4 border border-[#FFD700]/20">
            <div className="flex items-center gap-2 mb-2">
              <Activity className="w-4 h-4 text-[#00ff88]" />
              <span className="text-xs text-gray-400">Live Price</span>
            </div>
            <p className={`font-bold font-mono text-lg transition-colors ${
              priceDirection === "up" ? "text-[#00ff88]" : priceDirection === "down" ? "text-red-500" : "text-white"
            }`}>
              {livePrice !== null ? livePrice.toFixed(5) : "---"}
            </p>
          </div>

          <div className="bg-[#1a1a2e]/80 rounded-xl p-4 border border-[#FFD700]/20">
            <div className="flex items-center gap-2 mb-2">
              <Eye className="w-4 h-4 text-cyan-400" />
              <span className="text-xs text-gray-400">Provider</span>
            </div>
            <p className="font-bold text-lg text-cyan-400">Twelve Data</p>
          </div>

          <div className="bg-[#1a1a2e]/80 rounded-xl p-4 border border-[#FFD700]/20">
            <div className="flex items-center gap-2 mb-2">
              <Clock className="w-4 h-4 text-[#FFD700]" />
              <span className="text-xs text-gray-400">Last Update</span>
            </div>
            <p className="font-bold text-lg text-white">
              {lastUpdate ? lastUpdate.toLocaleTimeString("en-US", { hour12: false }) : "--:--:--"}
            </p>
          </div>

          <div className="bg-[#1a1a2e]/80 rounded-xl p-4 border border-[#FFD700]/20">
            <div className="flex items-center gap-2 mb-2">
              <Clock className="w-4 h-4 text-orange-400" />
              <span className="text-xs text-gray-400">Candle Close In</span>
            </div>
            <p className="font-bold text-lg text-orange-400 font-mono">
              {String(Math.floor(countdown / 60)).padStart(2, "0")}:{String(countdown % 60).padStart(2, "0")}
            </p>
          </div>

          <div className="bg-[#1a1a2e]/80 rounded-xl p-4 border border-[#FFD700]/20">
            <div className="flex items-center gap-2 mb-2">
              <Wifi className="w-4 h-4 text-cyan-400" />
              <span className="text-xs text-gray-400">WebSocket</span>
            </div>
            <p className={`font-bold text-lg ${wsStatus === "connected" ? "text-[#00ff88]" : wsStatus === "error" ? "text-red-500" : "text-yellow-500"}`}>
              {wsStatus.toUpperCase()}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Decision panel */}
          <div className="lg:col-span-1">
            <div className={`bg-[#1a1a2e]/80 backdrop-blur-sm rounded-2xl border-2 p-6 ${
              connectionStatus === "error" ? "border-red-500/60" : decisionConfig.border
            }`}>
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <Target className="w-5 h-5 text-[#FFD700]" />
                  <h2 className="text-lg font-bold text-[#FFD700]">AI Signal</h2>
                </div>
                <span className={`text-xs px-2 py-1 rounded-full border ${
                  analysisStatus === "analyzing"
                    ? "border-cyan-400/50 text-cyan-400"
                    : "border-gray-600 text-gray-400"
                }`}>
                  {analysisStatus === "analyzing" ? "ANALYZING" : "MONITORING"}
                </span>
              </div>

              {connectionStatus === "error" ? (
                <div className="text-center py-10">
                  <WifiOff className="w-16 h-16 mx-auto mb-4 text-red-500 opacity-50" />
                  <p className="text-red-400 font-bold text-lg">DATA CONNECTION ERROR</p>
                  <p className="text-gray-400 text-sm mt-2">No signals while market data is unavailable.</p>
                </div>
              ) : (
                <div className="text-center">
                  <div className={`inline-flex items-center gap-3 px-6 py-4 rounded-xl ${decisionConfig.bg} border ${decisionConfig.border}`}>
                    <DecisionIcon className={`w-8 h-8 ${decisionConfig.text}`} />
                    <span className={`text-3xl font-bold ${decisionConfig.text}`}>{decisionConfig.label}</span>
                  </div>

                  {engineSignal ? (
                    <div className="mt-4 space-y-2">
                      <p className="text-2xl font-mono font-bold text-white">
                        Confidence: {engineSignal.confidence}%
                      </p>
                      <p className="text-xs text-gray-400">
                        Analyzed candle: {new Date((engineSignal.candleTime - 60) * 1000).toLocaleTimeString("en-US", { hour12: false })} → {new Date(engineSignal.candleTime * 1000).toLocaleTimeString("en-US", { hour12: false })}
                      </p>
                      <div className="bg-[#0d0d1a] rounded-xl p-3 mt-3 text-left">
                        <p className="text-xs text-gray-400 mb-2 font-bold uppercase tracking-wide">Why this signal</p>
                        <ul className="space-y-1">
                          {engineSignal.reasons.slice(0, 6).map((reason, i) => (
                            <li key={i} className="text-xs text-gray-300 flex items-start gap-2">
                              <span className="text-[#FFD700] mt-0.5">›</span>
                              {reason}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  ) : (
                    <p className="text-gray-500 text-sm mt-4">
                      Waiting for the next 1-minute candle to close...
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Indicator snapshot */}
            <div className="bg-[#1a1a2e]/80 rounded-2xl border border-[#FFD700]/20 p-6 mt-6">
              <div className="flex items-center gap-2 mb-4">
                <Activity className="w-5 h-5 text-[#FFD700]" />
                <h3 className="font-bold text-[#FFD700]">Indicators (last closed candle)</h3>
              </div>
              {indicatorRows.length > 0 ? (
                <div className="space-y-2">
                  {indicatorRows.map((row) => (
                    <div key={row.name} className="flex justify-between text-sm">
                      <span className="text-gray-400">{row.name}</span>
                      <span className="font-mono text-white">
                        {row.name.startsWith("RSI") ? row.value.toFixed(1) : row.value.toFixed(5)}
                      </span>
                    </div>
                  ))}
                  {engineSignal && (
                    <>
                      <div className="flex justify-between text-sm pt-2 border-t border-white/10">
                        <span className="text-gray-400">Trend</span>
                        <span className={`font-bold ${
                          engineSignal.snapshot.trend === "BULLISH" ? "text-[#00ff88]" : engineSignal.snapshot.trend === "BEARISH" ? "text-red-500" : "text-yellow-500"
                        }`}>
                          {engineSignal.snapshot.trend}
                        </span>
                      </div>
                      <div className="flex justify-between text-sm">
                        <span className="text-gray-400">Body / Wicks</span>
                        <span className="font-mono text-white text-xs">
                          {engineSignal.snapshot.bodyPercent.toFixed(0)}% / {engineSignal.snapshot.upperWickPercent.toFixed(0)}% / {engineSignal.snapshot.lowerWickPercent.toFixed(0)}%
                        </span>
                      </div>
                      {(engineSignal.snapshot.breakout || engineSignal.snapshot.reversal) && (
                        <div className="flex justify-between text-sm">
                          <span className="text-gray-400">Event</span>
                          <span className="text-cyan-400 text-xs font-bold">
                            {engineSignal.snapshot.breakout ? `BREAKOUT ${engineSignal.snapshot.breakout}` : `REVERSAL ${engineSignal.snapshot.reversal}`}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <p className="text-gray-500 text-sm">Waiting for first analysis...</p>
              )}
            </div>
          </div>

          {/* Chart + memory */}
          <div className="lg:col-span-2 space-y-6">
            <div className="bg-[#1a1a2e]/80 backdrop-blur-sm rounded-2xl border border-[#FFD700]/20 p-6">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-5 h-5 text-[#FFD700]" />
                  <h2 className="text-lg font-bold text-[#FFD700]">1-Minute Live Chart</h2>
                </div>
                <div className="flex items-center gap-3">
                  {lastCandleCloseAt && (
                    <span className="text-xs text-gray-400">
                      Last close: {new Date(lastCandleCloseAt * 1000).toLocaleTimeString("en-US", { hour12: false })}
                    </span>
                  )}
                  <button
                    onClick={loadCandles}
                    className="px-3 py-1.5 rounded-lg bg-[#FFD700]/10 border border-[#FFD700]/40 text-[#FFD700] hover:bg-[#FFD700]/20 flex items-center gap-2 text-xs"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Refresh
                  </button>
                </div>
              </div>
              <LiveCandleChart candles={candles} />
              <p className="text-xs text-gray-500 mt-3">{candles.length} real candles loaded</p>
            </div>

            {/* Legacy AI memory (preserved, read-only) */}
            <div className="bg-[#1a1a2e]/80 rounded-2xl border border-[#FFD700]/20 p-6">
              <div className="flex items-center gap-2 mb-4">
                <Brain className="w-5 h-5 text-[#FFD700]" />
                <h3 className="font-bold text-[#FFD700]">Pattern Memory (Legacy — Preserved)</h3>
                <Database className="w-4 h-4 text-cyan-400 ml-auto" />
              </div>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div className="bg-[#0d0d1a] rounded-xl p-3 border border-[#FFD700]/20">
                  <div className="text-xs text-gray-400">Total</div>
                  <div className="text-xl font-bold text-[#FFD700]">{learningStats?.totalPatterns || 0}</div>
                </div>
                <div className="bg-[#0d0d1a] rounded-xl p-3 border border-[#00ff88]/20">
                  <div className="text-xs text-gray-400">WIN</div>
                  <div className="text-xl font-bold text-[#00ff88]">{learningStats?.winPatterns || 0}</div>
                </div>
                <div className="bg-[#0d0d1a] rounded-xl p-3 border border-red-500/20">
                  <div className="text-xs text-gray-400">LOSS</div>
                  <div className="text-xl font-bold text-red-500">{learningStats?.lossPatterns || 0}</div>
                </div>
                <div className="bg-[#0d0d1a] rounded-xl p-3 border border-yellow-500/20">
                  <div className="text-xs text-gray-400">WAIT</div>
                  <div className="text-xl font-bold text-yellow-500">{learningStats?.waitPatterns || 0}</div>
                </div>
                <div className="bg-[#0d0d1a] rounded-xl p-3 border border-cyan-500/20">
                  <div className="text-xs text-gray-400">Avg Conf</div>
                  <div className="text-xl font-bold text-cyan-400">{learningStats?.averageConfidence || 0}%</div>
                </div>
              </div>

              {topPatterns.length > 0 && (
                <div className="mt-4 space-y-1.5 max-h-40 overflow-y-auto">
                  {topPatterns.slice(0, 5).map((p) => (
                    <div key={p.id} className="flex items-center justify-between bg-[#0d0d1a] rounded-lg px-3 py-2 text-xs">
                      <span className="text-gray-300">{p.asset} · {p.hash}</span>
                      <span className={`font-bold ${
                        p.outcome === "WIN" ? "text-[#00ff88]" : p.outcome === "LOSS" ? "text-red-500" : "text-yellow-500"
                      }`}>
                        {p.outcome} {p.confidence}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-xs text-gray-500 mt-3">
                Your original pattern library is untouched. The new live engine stores its own state under a separate versioned key.
              </p>
            </div>
          </div>
        </div>

        <div className="text-center mt-8 flex items-center justify-center gap-2">
          <Zap className="w-4 h-4 text-[#FFD700]" />
          <span className="text-xs text-gray-500">
            Real market data from Twelve Data · Signals generated only from closed 1-minute candles
          </span>
        </div>
      </main>
    </div>
  );
}
