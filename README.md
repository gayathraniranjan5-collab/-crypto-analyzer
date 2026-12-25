# Crypto Analyzer

Android app එකක්: Bybit USDT perpetual (හෝ Binance spot) coins විශ්ලේෂණය කරනවා. සිංහල සහ English.

- **විශ්ලේෂණය**: සජීවී candlestick chart, EMA 20/50/200, Bollinger Bands, RSI, MACD, support/resistance
- **Methods 10**: Classical TA, Wyckoff, Volume Profile, Elliott Wave, Harmonic, Mean Reversion, Quantitative, Derivatives, On-Chain, Sentiment. ඒවා එකතු කරලා −100 සිට +100 දක්වා ලකුණක්, entry / stop-loss / targets, සහ methods 1–7 අතීත candles වල ක්‍රියා කළ හැටි
- **Scanner**: volume එක වැඩිම coins 50 එකපාර scan කරනවා (methods 1–7)

API key හෝ account එකක් ඕන නැහැ. මේක මූල්‍ය උපදෙසක් නොවෙයි.

## Development

Needs Node 22+. The Android build also needs JDK 21 and the Android SDK (platform 36).

```sh
npm install
npm run dev          # run in a browser
npm test             # indicator and signal tests
npm run android:apk  # android/app/build/outputs/apk/debug/app-debug.apk
```

The UI is a TypeScript web app (`src/`) wrapped with [Capacitor](https://capacitorjs.com) (`android/`).

| File | Purpose |
| --- | --- |
| `src/indicators.ts` | EMA, RSI, MACD, Bollinger, ATR, support/resistance |
| `src/methods.ts` | Methods 1–7, calculated from candles |
| `src/external.ts` | Methods 8–10: futures positioning, Coin Metrics, Fear & Greed |
| `src/signals.ts` | Combined score, trade plan, replay over past candles |
| `src/bybit.ts`, `src/binance.ts` | Public market data (REST and WebSocket) |
| `src/scanner.ts` | Multi-coin scan |
| `src/i18n.ts` | Sinhala and English text |

Signals use completed candles only. Method weights are in `WEIGHTS` in `src/signals.ts`.

Not covered, because no free source exists: liquidation history, whale tracking, news and social sentiment. The Coin Metrics community data is licensed for non-commercial use, so check its terms before selling the app.
