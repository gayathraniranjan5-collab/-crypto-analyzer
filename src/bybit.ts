import { openStream, rankTickers } from './exchange';
import type { Exchange } from './exchange';
import { getFrom } from './http';
import type { Interval } from './types';

// USDT perpetual futures ("linear"), from Bybit's public V5 API. No account is involved.
const REST = ['https://api.bybit.com', 'https://api.bytick.com'];
const STREAM = ['wss://stream.bybit.com/v5/public/linear'];
const INTERVAL: Record<Interval, string> = { '15m': '15', '1h': '60', '4h': '240', '1d': 'D' };

async function get<T>(path: string): Promise<T[]> {
  const body = await getFrom<{ retCode: number; retMsg: string; result: { list: T[] } }>(REST, `/v5/market/${path}`);
  if (body.retCode !== 0) throw new Error(`Bybit ${body.retCode}: ${body.retMsg}`);
  return body.result.list;
}

interface RawTicker {
  symbol: string;
  lastPrice: string;
  prevPrice24h: string;
  highPrice24h: string;
  lowPrice24h: string;
  turnover24h: string;
  markPrice: string;
  indexPrice: string;
  fundingRate: string;
  fundingIntervalHour?: string;
}

interface RawKline {
  start: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  confirm: boolean;
}

export const bybit: Exchange = {
  name: 'Bybit Futures',

  async fetchCandles(symbol, interval, limit) {
    const rows = await get<string[]>(`kline?category=linear&symbol=${symbol}&interval=${INTERVAL[interval]}&limit=${limit}`);
    return rows
      .map(([time, open, high, low, close, volume]) => ({
        time: +time, open: +open, high: +high, low: +low, close: +close, volume: +volume, closed: true,
      }))
      .sort((a, b) => a.time - b.time) // Bybit sends the newest candle first.
      .map((c, i, all) => ({ ...c, closed: i < all.length - 1 }));
  },

  async fetchTickers() {
    const rows = await get<RawTicker>('tickers?category=linear');
    return rankTickers(rows.map((r) => ({
      symbol: r.symbol,
      last: +r.lastPrice,
      open: +r.prevPrice24h,
      high: +r.highPrice24h,
      low: +r.lowPrice24h,
      quoteVolume: +r.turnover24h,
    })));
  },

  streamCandles(symbol, interval, h) {
    const topic = `kline.${INTERVAL[interval]}.${symbol}`;
    return openStream({
      urls: STREAM,
      subscribe: JSON.stringify({ op: 'subscribe', args: [topic] }),
      ping: JSON.stringify({ op: 'ping' }),
      parse(m: { topic?: string; data?: RawKline[] }) {
        const k = m.topic === topic ? m.data?.at(-1) : undefined;
        return k ? {
          time: k.start, open: +k.open, high: +k.high, low: +k.low, close: +k.close, volume: +k.volume, closed: k.confirm,
        } : null;
      },
    }, h);
  },

  async fetchDerivatives(symbol) {
    const q = `category=linear&symbol=${symbol}`;
    const [[ticker], oi, ratio] = await Promise.all([
      get<RawTicker>(`tickers?${q}`),
      get<{ openInterest: string; timestamp: string }>(`open-interest?${q}&intervalTime=1h&limit=25`),
      get<{ buyRatio: string; sellRatio: string; timestamp: string }>(`account-ratio?${q}&period=1h&limit=1`),
    ]);
    oi.sort((a, b) => +a.timestamp - +b.timestamp);
    return {
      // Some coins pay funding every 1 or 4 hours; compare them all on an 8-hour basis.
      funding: (+ticker.fundingRate * 8) / (+(ticker.fundingIntervalHour ?? 8) || 8),
      mark: +ticker.markPrice,
      index: +ticker.indexPrice,
      oiChange: (+oi.at(-1)!.openInterest / +oi[0].openInterest - 1) * 100,
      longShort: +ratio[0].buyRatio / +ratio[0].sellRatio,
    };
  },
};
