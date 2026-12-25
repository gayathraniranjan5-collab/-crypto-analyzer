import type { Candle, Interval, Ticker } from './types';

// Binance's market-data-only hosts come first; the main ones are fallbacks.
const REST = ['https://data-api.binance.vision', 'https://api.binance.com'];
const STREAM = ['wss://data-stream.binance.vision', 'wss://stream.binance.com:9443'];

const TIMEOUT_MS = 12_000;

/** Binance answered, but refused: trying another host would not help. */
class RequestError extends Error {}

async function get<T>(path: string): Promise<T> {
  let failure: unknown;
  for (const host of REST) {
    try {
      const res = await fetch(host + path, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.status === 400 || res.status === 429 || res.status === 418) {
        throw new RequestError(`HTTP ${res.status}`);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as T;
    } catch (e) {
      if (e instanceof RequestError) throw e;
      failure = e;
    }
  }
  throw failure;
}

type RawKline = [number, string, string, string, string, string, ...unknown[]];

export async function fetchCandles(symbol: string, interval: Interval, limit: number): Promise<Candle[]> {
  const rows = await get<RawKline[]>(`/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`);
  return rows.map((r, i) => ({
    time: r[0],
    open: +r[1],
    high: +r[2],
    low: +r[3],
    close: +r[4],
    volume: +r[5],
    // The last row is always the candle that is still forming.
    closed: i < rows.length - 1,
  }));
}

const NOT_COINS = new Set([
  'USDC', 'FDUSD', 'TUSD', 'USDP', 'DAI', 'USD1', 'USDE', 'USDS', 'PYUSD', 'RLUSD', 'BFUSD', 'XUSD',
  'USTC', 'EUR', 'EURI', 'AEUR', 'GBP', 'TRY', 'BRL',
]);

export const baseOf = (symbol: string) => symbol.replace(/USDT$/, '');

interface RawTicker {
  symbol: string;
  lastPrice: string;
  openPrice: string;
  highPrice: string;
  lowPrice: string;
  quoteVolume: string;
}

/** Actively traded coins against USDT, highest 24h volume first. */
export async function fetchTickers(): Promise<Ticker[]> {
  const rows = await get<RawTicker[]>('/api/v3/ticker/24hr?type=MINI');
  return rows
    .filter((r) => r.symbol.endsWith('USDT') && !NOT_COINS.has(baseOf(r.symbol)) && +r.quoteVolume > 0)
    .map((r) => ({
      symbol: r.symbol,
      last: +r.lastPrice,
      open: +r.openPrice,
      high: +r.highPrice,
      low: +r.lowPrice,
      quoteVolume: +r.quoteVolume,
    }))
    .sort((a, b) => b.quoteVolume - a.quoteVolume);
}

export interface StreamHandlers {
  onCandle(c: Candle): void;
  /** The connection came back after a gap, so candles may have been missed. */
  onReconnect(): void;
  onStatus(live: boolean): void;
}

/** Streams one symbol's candles, reconnecting until the returned function is called. */
export function streamCandles(symbol: string, interval: Interval, h: StreamHandlers): () => void {
  let stopped = false;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let wasLive = false;

  const connect = () => {
    const host = STREAM[failures % STREAM.length];
    const ws = new WebSocket(`${host}/ws/${symbol.toLowerCase()}@kline_${interval}`);
    socket = ws;
    ws.onopen = () => {
      if (stopped) return;
      failures = 0;
      h.onStatus(true);
      if (wasLive) h.onReconnect();
      wasLive = true;
    };
    ws.onmessage = (e) => {
      if (stopped) return;
      const k = JSON.parse(e.data as string).k;
      if (!k) return;
      h.onCandle({ time: k.t, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v, closed: k.x });
    };
    ws.onclose = () => {
      if (stopped) return;
      h.onStatus(false);
      failures++;
      retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** failures));
    };
  };
  connect();

  return () => {
    stopped = true;
    clearTimeout(retry);
    socket?.close();
  };
}
