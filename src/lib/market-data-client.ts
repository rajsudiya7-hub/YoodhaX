// ==========================================
// LIVE MARKET DATA CLIENT (Twelve Data via Supabase Edge Function)
// Real candles only — no simulation, no fallbacks.
// ==========================================

export interface MarketCandle {
  time: number; // unix seconds (candle open time)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketSymbol {
  symbol: string;
  label: string;
  type: string;
  otc: boolean;
}

export interface MarketDataResponse {
  symbol: string;
  timeframe: string;
  provider: string;
  fetched_at: string;
  candles: MarketCandle[];
}

export type ConnectionStatus = "connecting" | "connected" | "error";

// Same Supabase project the rest of the app talks to. Env overrides win when present.
const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ||
  "https://yuentgokdyxnooqktqzs.supabase.co";
const ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inl1ZW50Z29rZHl4bm9vcWt0cXpzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk3NjgwOTEsImV4cCI6MjA5NTM0NDA5MX0.pRlYBpx1pYeo9jrTjeOhXmhtIeFgBHYgoloms8McgP4";

const EDGE_BASE = `${SUPABASE_URL}/functions/v1/market-data`;



export class MarketDataError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "MarketDataError";
  }
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${EDGE_BASE}${path}`, { headers: authHeaders() });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    throw new MarketDataError("Market data returned an invalid response", res.status);
  }
  if (!res.ok) {
    const msg = (body as { error?: string })?.error || `Request failed (${res.status})`;
    throw new MarketDataError(msg, res.status);
  }
  return body as T;
}

// ---------- Symbols ----------

export async function fetchSymbols(): Promise<MarketSymbol[]> {
  const data = await getJson<{ symbols: MarketSymbol[] }>("/symbols");
  if (!data || !Array.isArray(data.symbols)) {
    throw new MarketDataError("Symbol list has unexpected shape", 502);
  }
  return data.symbols;
}

// ---------- Candles ----------

export async function fetchCandles(symbol: string, timeframe = "1m", limit = 250): Promise<MarketDataResponse> {
  const q = new URLSearchParams({ symbol, timeframe, limit: String(limit) });
  const data = await getJson<MarketDataResponse>(`/candles?${q.toString()}`);
  if (!data || !Array.isArray(data.candles)) {
    throw new MarketDataError("Candle data has unexpected shape", 502);
  }
  return data;
}

// ---------- Price ----------

export async function fetchPrice(symbol: string): Promise<{ symbol: string; price: number; fetched_at: string }> {
  const q = new URLSearchParams({ symbol });
  const data = await getJson<{ symbol: string; price: number; fetched_at: string }>(`/price?${q.toString()}`);
  if (!data || typeof data.price !== "number" || !Number.isFinite(data.price)) {
    throw new MarketDataError("Price data has unexpected shape", 502);
  }
  return data;
}

// ---------- WebSocket live prices ----------

export interface LivePriceEvent {
  symbol: string;
  price: number;
  timestamp: string;
  provider: string;
}

export function connectLivePriceFeed(
  symbol: string,
  onPrice: (event: LivePriceEvent) => void,
  onStatus: (status: "connected" | "error" | "closed") => void,
): () => void {
  const wsBase = EDGE_BASE.replace(/^http/, "ws");
  let ws: WebSocket | null = null;
  let closedByCaller = false;
  let retryTimer: number | null = null;

  const connect = () => {
    if (closedByCaller) return;
    try {
      ws = new WebSocket(`${wsBase}/ws?symbol=${encodeURIComponent(symbol)}`);
    } catch {
      onStatus("error");
      return;
    }

    ws.onopen = () => onStatus("connected");
    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data);
        if (parsed.type === "price" && typeof parsed.price === "number") {
          onPrice({
            symbol: parsed.symbol,
            price: parsed.price,
            timestamp: parsed.timestamp,
            provider: parsed.provider || "Twelve Data",
          });
        } else if (parsed.type === "error") {
          onStatus("error");
        }
      } catch {
        // ignore malformed frames
      }
    };
    ws.onerror = () => onStatus("error");
    ws.onclose = () => {
      onStatus("closed");
      if (!closedByCaller) {
        retryTimer = window.setTimeout(connect, 5000);
      }
    };
  };

  connect();

  return () => {
    closedByCaller = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    ws?.close();
  };
}
