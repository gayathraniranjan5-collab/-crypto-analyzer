import type { DerivativesData } from './external';
import type { Candle, Interval, Ticker } from './types';

export interface StreamHandlers {
  onCandle(c: Candle): void;
  /** The connection came back after a gap, so candles may have been missed. */
  onReconnect(): void;
  onStatus(live: boolean): void;
}

export interface Exchange {
  name: string;
  /** Oldest first; the last candle is still forming. */
  fetchCandles(symbol: string, interval: Interval, limit: number): Promise<Candle[]>;
  /** Actively traded coins against USDT, highest 24h volume first. */
  fetchTickers(): Promise<Ticker[]>;
  /** Streams one symbol's candles, reconnecting until the returned function is called. */
  streamCandles(symbol: string, interval: Interval, h: StreamHandlers): () => void;
  /** Futures positioning; rejects when the coin has none. */
  fetchDerivatives(symbol: string): Promise<Omit<DerivativesData, 'priceChange'>>;
}

export const baseOf = (symbol: string) => symbol.replace(/USDT$/, '');

/** The coin itself: cheap coins trade in lots, as 1000PEPE or SHIB1000. */
export const coinOf = (symbol: string) =>
  baseOf(symbol).replace(/^10{2,}(?=[A-Z])/, '').replace(/([A-Z])10{2,}$/, '$1');

/** The same coin's symbol on another exchange, or Bitcoin when it is not listed there. */
export const matchSymbol = (symbol: string, tickers: Ticker[]) =>
  (tickers.find((t) => t.symbol === symbol) ?? tickers.find((t) => coinOf(t.symbol) === coinOf(symbol)))?.symbol ?? 'BTCUSDT';

const NOT_COINS = new Set([
  'USDC', 'FDUSD', 'TUSD', 'USDP', 'DAI', 'USD1', 'USDE', 'USDS', 'PYUSD', 'RLUSD', 'BFUSD', 'XUSD',
  'USTC', 'EUR', 'EURI', 'AEUR', 'GBP', 'TRY', 'BRL',
]);

export const rankTickers = (tickers: Ticker[]) => tickers
  .filter((t) => t.symbol.endsWith('USDT') && !NOT_COINS.has(baseOf(t.symbol)) && t.quoteVolume > 0)
  .sort((a, b) => b.quoteVolume - a.quoteVolume);

interface StreamOptions {
  /** Addresses to try in turn. */
  urls: string[];
  /** Sent once connected. */
  subscribe?: string;
  /** Sent every 20 seconds, for servers that drop quiet clients. */
  ping?: string;
  parse(message: any): Candle | null;
}

export function openStream(o: StreamOptions, h: StreamHandlers): () => void {
  let stopped = false;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let pinger: ReturnType<typeof setInterval> | undefined;
  let failures = 0;
  let wasLive = false;

  const connect = () => {
    const ws = new WebSocket(o.urls[failures % o.urls.length]);
    socket = ws;
    ws.onopen = () => {
      if (stopped) return;
      failures = 0;
      if (o.subscribe) ws.send(o.subscribe);
      if (o.ping) pinger = setInterval(() => ws.send(o.ping!), 20_000);
      h.onStatus(true);
      if (wasLive) h.onReconnect();
      wasLive = true;
    };
    ws.onmessage = (e) => {
      if (stopped) return;
      const candle = o.parse(JSON.parse(e.data as string));
      if (candle) h.onCandle(candle);
    };
    ws.onclose = () => {
      clearInterval(pinger);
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
    clearInterval(pinger);
    socket?.close();
  };
}
