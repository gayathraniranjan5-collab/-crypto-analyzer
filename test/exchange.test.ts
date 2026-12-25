import { afterEach, describe, expect, it, vi } from 'vitest';
import { bybit } from '../src/bybit';
import { coinOf, matchSymbol, rankTickers } from '../src/exchange';

/** Answers requests by path, in the shape documented for Bybit's V5 API. */
function mockBybit(lists: Record<string, unknown[]>, retCode = 0) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url);
    const name = new URL(url).pathname.split('/').at(-1)!;
    return new Response(JSON.stringify({ retCode, retMsg: '', result: { list: lists[name] } }), {
      headers: { 'content-type': 'application/json' },
    });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const ticker = (symbol: string, turnover24h: string, extra = {}) => ({
  symbol, turnover24h, lastPrice: '110', prevPrice24h: '100', highPrice24h: '120', lowPrice24h: '90',
  markPrice: '101', indexPrice: '100', fundingRate: '0.0001', fundingIntervalHour: '8', ...extra,
});

describe('bybit', () => {
  it('puts candles in time order and marks the newest as forming', async () => {
    const calls = mockBybit({ kline: [
      ['2000', '2', '4', '1', '3', '50', '100'],
      ['1000', '1', '3', '0.5', '2', '40', '80'],
    ] });
    const candles = await bybit.fetchCandles('BTCUSDT', '4h', 2);
    expect(calls[0]).toContain('category=linear&symbol=BTCUSDT&interval=240&limit=2');
    expect(candles).toEqual([
      { time: 1000, open: 1, high: 3, low: 0.5, close: 2, volume: 40, closed: true },
      { time: 2000, open: 2, high: 4, low: 1, close: 3, volume: 50, closed: false },
    ]);
  });

  it('lists USDT perpetuals only, by turnover', async () => {
    mockBybit({ tickers: [ticker('ETHUSDT', '5'), ticker('BTCUSDT', '9'), ticker('BTCUSDT-26MAR27', '7'), ticker('BTCPERP', '8'), ticker('USDCUSDT', '9')] });
    expect((await bybit.fetchTickers()).map((t) => t.symbol)).toEqual(['BTCUSDT', 'ETHUSDT']);
  });

  it('normalises derivatives data', async () => {
    mockBybit({
      tickers: [ticker('BTCUSDT', '9', { fundingRate: '0.0002', fundingIntervalHour: '4' })],
      'open-interest': [{ openInterest: '110', timestamp: '2' }, { openInterest: '100', timestamp: '1' }],
      'account-ratio': [{ buyRatio: '0.6', sellRatio: '0.4', timestamp: '2' }],
    });
    const d = await bybit.fetchDerivatives('BTCUSDT');
    expect(d.funding).toBeCloseTo(0.0004);
    expect(d.oiChange).toBeCloseTo(10);
    expect(d.longShort).toBeCloseTo(1.5);
  });

  it('rejects when Bybit reports an error', async () => {
    mockBybit({ kline: [] }, 10001);
    await expect(bybit.fetchCandles('NOPEUSDT', '1h', 5)).rejects.toThrow('10001');
  });
});

describe('symbols', () => {
  const list = rankTickers(['BTCUSDT', '1000PEPEUSDT', 'SHIB1000USDT', '1INCHUSDT']
    .map((symbol) => ({ symbol, last: 1, open: 1, high: 1, low: 1, quoteVolume: 1 })));

  it('finds the same coin on another exchange', () => {
    expect(matchSymbol('PEPEUSDT', list)).toBe('1000PEPEUSDT');
    expect(matchSymbol('SHIBUSDT', list)).toBe('SHIB1000USDT');
    expect(matchSymbol('1INCHUSDT', list)).toBe('1INCHUSDT');
    expect(matchSymbol('GONEUSDT', list)).toBe('BTCUSDT');
    expect(coinOf('1INCHUSDT')).toBe('1INCH');
  });
});
