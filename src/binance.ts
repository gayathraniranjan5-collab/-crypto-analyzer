import { openStream, rankTickers } from './exchange';
import type { Exchange } from './exchange';
import { getFrom, getJson } from './http';

// Market-data-only hosts come first; the main ones are fallbacks.
const REST = ['https://data-api.binance.vision', 'https://api.binance.com'];
const STREAM = ['wss://data-stream.binance.vision', 'wss://stream.binance.com:9443'];
const FUTURES = 'https://fapi.binance.com';

type RawKline = [number, string, string, string, string, string, ...unknown[]];

interface RawTicker {
  symbol: string;
  lastPrice: string;
  openPrice: string;
  highPrice: string;
  lowPrice: string;
  quoteVolume: string;
}

async function futures(symbol: string) {
  const [premium, oi, ls] = await Promise.all([
    getJson<{ markPrice: string; indexPrice: string; lastFundingRate: string }>(`${FUTURES}/fapi/v1/premiumIndex?symbol=${symbol}`),
    getJson<{ sumOpenInterest: string; timestamp: number }[]>(`${FUTURES}/futures/data/openInterestHist?symbol=${symbol}&period=1h&limit=25`),
    getJson<{ longShortRatio: string }[]>(`${FUTURES}/futures/data/globalLongShortAccountRatio?symbol=${symbol}&period=1h&limit=1`),
  ]);
  oi.sort((a, b) => a.timestamp - b.timestamp);
  return {
    funding: +premium.lastFundingRate,
    mark: +premium.markPrice,
    index: +premium.indexPrice,
    oiChange: (+oi.at(-1)!.sumOpenInterest / +oi[0].sumOpenInterest - 1) * 100,
    longShort: +ls[0].longShortRatio,
  };
}

export const binance: Exchange = {
  name: 'Binance Spot',

  async fetchCandles(symbol, interval, limit) {
    const rows = await getFrom<RawKline[]>(REST, `/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`);
    return rows.map((r, i) => ({
      time: r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5], closed: i < rows.length - 1,
    }));
  },

  async fetchTickers() {
    const rows = await getFrom<RawTicker[]>(REST, '/api/v3/ticker/24hr?type=MINI');
    return rankTickers(rows.map((r) => ({
      symbol: r.symbol,
      last: +r.lastPrice,
      open: +r.openPrice,
      high: +r.highPrice,
      low: +r.lowPrice,
      quoteVolume: +r.quoteVolume,
    })));
  },

  streamCandles(symbol, interval, h) {
    return openStream({
      urls: STREAM.map((host) => `${host}/ws/${symbol.toLowerCase()}@kline_${interval}`),
      parse: ({ k }) => (k ? {
        time: k.t, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v, closed: k.x,
      } : null),
    }, h);
  },

  // Very cheap coins trade in lots of 1000 on the futures market (1000PEPEUSDT).
  fetchDerivatives: (symbol) => futures(symbol).catch(() => futures(`1000${symbol}`)),
};
