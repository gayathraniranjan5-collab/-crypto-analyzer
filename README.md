# Crypto Analyzer

Android app එකක්: Binance spot market එකේ coins (USDT pairs) විශ්ලේෂණය කරනවා. සිංහල සහ English.

- **විශ්ලේෂණය**: සජීවී candlestick chart, EMA 20/50/200, Bollinger Bands, RSI, MACD, support/resistance
- **Signals**: −100 සිට +100 දක්වා ලකුණක්, ඒකට හේතු, entry / stop-loss / targets, සහ ඒ නීති ම අතීත candles වල ක්‍රියා කළ හැටි
- **Scanner**: volume එක වැඩිම coins 50 එකපාර scan කරනවා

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
| `src/signals.ts` | Scoring rules, trade plan, replay over past candles |
| `src/api.ts` | Binance market data (REST and WebSocket) |
| `src/scanner.ts` | Multi-coin scan |
| `src/i18n.ts` | Sinhala and English text |

Signals use completed candles only. Scoring weights are in `scoreAt` in `src/signals.ts`.
