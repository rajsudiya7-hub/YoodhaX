// Market Data API — Twelve Data provider proxy
// Routes:
//   GET /market-data/symbols
//   GET /market-data/candles?symbol=EUR/USD&timeframe=1m&limit=250
//   GET /market-data/price?symbol=EUR/USD
//   GET /market-data/ws?symbol=EUR/USD  (WebSocket proxy for live prices)
//
// The Twelve Data API key lives only in the TWELVE_DATA_API_KEY edge secret.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const TWELVE_DATA_BASE = "https://api.twelvedata.com";
const TWELVE_DATA_WS = "wss://ws.twelvedata.com/v1/quotes/price";

const CANDLE_CACHE_TTL_MS = 55_000;
const PRICE_CACHE_TTL_MS = 3_000;

const SUPPORTED_SYMBOLS = [
  { symbol: "EUR/USD", label: "EUR/USD", type: "Forex - Major", otc: false },
  { symbol: "GBP/USD", label: "GBP/USD", type: "Forex - Major", otc: false },
  { symbol: "USD/JPY", label: "USD/JPY", type: "Forex - Major", otc: false },
  { symbol: "USD/CHF", label: "USD/CHF", type: "Forex - Major", otc: false },
  { symbol: "USD/CAD", label: "USD/CAD", type: "Forex - Major", otc: false },
  { symbol: "AUD/USD", label: "AUD/USD", type: "Forex - Major", otc: false },
  { symbol: "NZD/USD", label: "NZD/USD", type: "Forex - Major", otc: false },
  { symbol: "EUR/GBP", label: "EUR/GBP", type: "Forex - Major", otc: false },
  { symbol: "XAU/USD", label: "Gold (XAU/USD)", type: "Commodity - Metal", otc: false },
];

const TIMEFRAME_MAP: Record<string, string> = {
  "1m": "1min",
  "5m": "5min",
  "15m": "15min",
  "1h": "1h",
};

interface Candle {
  time: number; // unix seconds of candle open
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface ProviderSymbolsResponse {
  data?: { symbol?: string; instrument_name?: string; instrument_type?: string }[];
}

interface ProviderTimeSeriesResponse {
  status?: string;
  message?: string;
  values?: {
    datetime: string;
    open: string;
    high: string;
    low: string;
    close: string;
    volume?: string;
  }[];
}

interface ProviderPriceResponse {
  status?: string;
  message?: string;
  price?: string;
  symbol?: string;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function errorResponse(message: string, status: number): Response {
  return json({ error: message }, status);
}

function getApiKey(): string | null {
  const key = Deno.env.get("TWELVE_DATA_API_KEY");
  return key && key.length > 0 ? key : null;
}

// Per-instance best-effort cache. Instances are ephemeral; this only smooths
// bursts within one instance lifetime. Correctness never depends on it.
const candleCache = new Map<string, { candles: Candle[]; fetchedAt: number }>();
const priceCache = new Map<string, { price: number; fetchedAt: number }>();

function parseTwelveDataTime(datetime: string): number {
  // "2026-12-05 10:23:00" is exchange/UTC time from Twelve Data for forex
  const iso = datetime.replace(" ", "T") + "Z";
  const ms = Date.parse(iso);
  if (!Number.isNaN(ms)) return Math.floor(ms / 1000);
  // Fall back to local parse
  return Math.floor(new Date(datetime).getTime() / 1000);
}

function normalizeSymbol(input: string | null): string | null {
  if (!input) return null;
  const cleaned = decodeURIComponent(input).trim().toUpperCase().replace(/[^A-Z]/g, "");
  if (cleaned.length < 6) return null;
  // EURUSD -> EUR/USD
  const candidate = `${cleaned.slice(0, 3)}/${cleaned.slice(3)}`;
  const match = SUPPORTED_SYMBOLS.find((s) => s.symbol === candidate);
  return match ? candidate : null;
}

async function fetchCandlesFromProvider(symbol: string, interval: string, limit: number): Promise<Candle[]> {
  const apiKey = getApiKey();
  if (!apiKey) throw new Error("MISSING_API_KEY");

  const url = `${TWELVE_DATA_BASE}/time_series?symbol=${encodeURIComponent(symbol)}&interval=${interval}&outputsize=${limit}&format=JSON&apikey=${apiKey}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`PROVIDER_HTTP_${res.status}`);
  const data: ProviderTimeSeriesResponse = await res.json();

  if (data.status === "error" || data.message) {
    throw new Error(data.message || "PROVIDER_ERROR");
  }
  if (!data.values || !Array.isArray(data.values)) {
    throw new Error("PROVIDER_EMPTY_RESPONSE");
  }

  // Provider returns newest-first; normalize to oldest-first.
  const candles: Candle[] = data.values.map((v) => ({
    time: parseTwelveDataTime(v.datetime),
    open: parseFloat(v.open),
    high: parseFloat(v.high),
    low: parseFloat(v.low),
    close: parseFloat(v.close),
    volume: v.volume ? parseFloat(v.volume) : 0,
  })).reverse();

  return candles.filter((c) => Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close));
}

async function fetchPriceFromProvider(symbol: string): Promise<number> {
  const apiKey = getApiKey();
  if (!apiKey) throw new Error("MISSING_API_KEY");

  const url = `${TWELVE_DATA_BASE}/price?symbol=${encodeURIComponent(symbol)}&format=JSON&apikey=${apiKey}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`PROVIDER_HTTP_${res.status}`);
  const data: ProviderPriceResponse = await res.json();

  if (data.status === "error" || data.message) {
    throw new Error(data.message || "PROVIDER_ERROR");
  }
  const price = parseFloat(data.price ?? "");
  if (!Number.isFinite(price)) throw new Error("PROVIDER_INVALID_PRICE");
  return price;
}

async function handleSymbols(): Promise<Response> {
  return json({
    provider: "Twelve Data",
    symbols: SUPPORTED_SYMBOLS,
    note: "OTC instruments are not included. Quotex OTC prices are broker-specific and require an authorized OTC data source.",
  });
}

async function handleCandles(url: URL): Promise<Response> {
  const symbol = normalizeSymbol(url.searchParams.get("symbol"));
  if (!symbol) return errorResponse("Invalid or unsupported symbol", 400);

  const tfKey = url.searchParams.get("timeframe") || "1m";
  const interval = TIMEFRAME_MAP[tfKey];
  if (!interval) return errorResponse("Invalid timeframe (use 1m, 5m, 15m, 1h)", 400);

  let limit = parseInt(url.searchParams.get("limit") || "250", 10);
  if (!Number.isFinite(limit) || limit < 10) limit = 10;
  if (limit > 5000) limit = 5000;

  const cacheKey = `${symbol}:${tfKey}:${limit}`;
  const cached = candleCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CANDLE_CACHE_TTL_MS) {
    return json({ symbol, timeframe: tfKey, provider: "Twelve Data", fetched_at: new Date(cached.fetchedAt).toISOString(), candles: cached.candles });
  }

  try {
    const candles = await fetchCandlesFromProvider(symbol, interval, limit);
    if (candles.length === 0) {
      return errorResponse("No candle data returned by provider for this symbol/timeframe", 502);
    }
    candleCache.set(cacheKey, { candles, fetchedAt: Date.now() });
    return json({ symbol, timeframe: tfKey, provider: "Twelve Data", fetched_at: new Date().toISOString(), candles });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    if (msg === "MISSING_API_KEY") {
      return errorResponse("Market data provider is not configured (missing API key)", 503);
    }
    return errorResponse(`Provider request failed: ${msg}`, 502);
  }
}

async function handlePrice(url: URL): Promise<Response> {
  const symbol = normalizeSymbol(url.searchParams.get("symbol"));
  if (!symbol) return errorResponse("Invalid or unsupported symbol", 400);

  const cached = priceCache.get(symbol);
  if (cached && Date.now() - cached.fetchedAt < PRICE_CACHE_TTL_MS) {
    return json({ symbol, price: cached.price, provider: "Twelve Data", fetched_at: new Date(cached.fetchedAt).toISOString() });
  }

  try {
    const price = await fetchPriceFromProvider(symbol);
    priceCache.set(symbol, { price, fetchedAt: Date.now() });
    return json({ symbol, price, provider: "Twelve Data", fetched_at: new Date().toISOString() });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    if (msg === "MISSING_API_KEY") {
      return errorResponse("Market data provider is not configured (missing API key)", 503);
    }
    return errorResponse(`Provider request failed: ${msg}`, 502);
  }
}

// WebSocket proxy: accepts an upgrade, streams Twelve Data quotes for one symbol.
async function handleWebSocket(req: Request, url: URL): Promise<Response> {
  const symbol = normalizeSymbol(url.searchParams.get("symbol"));
  if (!symbol) return errorResponse("Invalid or unsupported symbol", 400);

  const upgrade = req.headers.get("upgrade") || "";
  if (upgrade.toLowerCase() !== "websocket") {
    return errorResponse("Expected WebSocket upgrade", 426);
  }

  const apiKey = getApiKey();
  if (!apiKey) return errorResponse("Market data provider is not configured (missing API key)", 503);

  const { socket: clientSocket, response } = Deno.upgradeWebSocket(req);

  let upstream: WebSocket | null = null;
  let closed = false;

  const connectUpstream = () => {
    upstream = new WebSocket(TWELVE_DATA_WS);

    upstream.onopen = () => {
      upstream?.send(JSON.stringify({
        action: "subscribe",
        params: { symbols: symbol },
        header: { api_key: apiKey },
      }));
    };

    upstream.onmessage = (event) => {
      if (closed || clientSocket.readyState !== WebSocket.OPEN) return;
      try {
        const parsed = JSON.parse(event.data);
        if (parsed.event === "subscribe-status" || parsed.event === "subscribe") {
          if (parsed.status === "error") {
            clientSocket.send(JSON.stringify({ type: "error", message: parsed.message || "Subscription error" }));
            return;
          }
        }
        if (parsed.event === "price" && parsed.symbol === symbol) {
          clientSocket.send(JSON.stringify({
            type: "price",
            symbol,
            price: typeof parsed.price === "number" ? parsed.price : parseFloat(parsed.price),
            timestamp: parsed.timestamp ? new Date(parsed.timestamp).toISOString() : new Date().toISOString(),
            provider: "Twelve Data",
          }));
        }
      } catch {
        // ignore malformed upstream frames
      }
    };

    upstream.onerror = () => {
      if (!closed && clientSocket.readyState === WebSocket.OPEN) {
        clientSocket.send(JSON.stringify({ type: "error", message: "Upstream provider connection error" }));
      }
    };

    upstream.onclose = () => {
      if (!closed && clientSocket.readyState === WebSocket.OPEN) {
        clientSocket.close(1011, "Upstream closed");
      }
    };
  };

  connectUpstream();

  // Reconnect upstream if it drops while the client is still connected
  const reconnectInterval = setInterval(() => {
    if (closed) return;
    if (!upstream || upstream.readyState === WebSocket.CLOSED) connectUpstream();
  }, 10_000);

  clientSocket.onclose = () => {
    closed = true;
    clearInterval(reconnectInterval);
    upstream?.close();
  };
  clientSocket.onerror = () => {
    closed = true;
    clearInterval(reconnectInterval);
    upstream?.close();
  };

  return response;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }
  if (req.method !== "GET") {
    return errorResponse("Method not allowed", 405);
  }

  try {
    const url = new URL(req.url);
    const route = url.pathname.replace(/\/+$/, "").split("/").pop() || "";

    switch (route) {
      case "symbols":
        return await handleSymbols();
      case "candles":
        return await handleCandles(url);
      case "price":
        return await handlePrice(url);
      case "ws":
        return await handleWebSocket(req, url);
      case "market-data":
        return json({
          status: "ok",
          service: "YODDHA X Market Data API",
          provider: "Twelve Data",
          routes: ["symbols", "candles", "price", "ws"],
        });
      default:
        return errorResponse("Unknown route", 404);
    }
  } catch (err) {
    console.error("[market-data] Unhandled error:", err);
    return errorResponse("Internal server error", 500);
  }
});
