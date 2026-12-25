Android bill/receipt scanner app: Expo SDK 58 + React Native 0.88 + React 19, TypeScript strict. OCR via `rn-mlkit-ocr` (Android-only ML Kit) and image picking via `expo-image-picker`; main screen is `src/app/index.tsx`.

## Toolchain

- npm only (`package-lock.json`, no bun/pnpm/yarn). Use `npx` for everything.
- Add deps with `npx expo install <pkg>` — never `npm install <pkg>` (resolves SDK-compatible versions).
- Verify before done: `npx expo lint` then `npx tsc --noEmit`. No test suite and no CI exist.
- This is SDK 58; don't trust memorized Expo/RN APIs. Check versioned docs at https://docs.expo.dev/versions/ and https://docs.expo.dev/llms.txt.

## Architecture

- Expo Router file-based routing: every file in `src/app/` is a route; `_layout.tsx` defines navigators. Keep components/hooks/utils in `src/components`, `src/hooks`, `src/constants`.
- Path aliases: `@/*` → `src/*`, `@/assets/*` → `assets/*`.
- `app.json` is the single source of truth for native config (plugins, permissions, icons). Experiments enabled: `typedRoutes`, `reactCompiler`.
- `android/` exists locally but is generated (CNG) and gitignored — never hand-edit it. Change native behavior via `app.json` plugins/config, then re-prebuild.

## Domain model

- Money: integer minor currency units (cents). `1250` = 12.50.
- Quantities: scaled integers with scale 1000 (3 decimal places). `1500` = 1.5, `250` = 0.25.
- `ReceiptItem`: `{ id, name, unitPriceMinor, receiptQuantity, payableQuantity }`. `payableQuantity` 0 = unselected; > 0 = selected. Never exceeds `receiptQuantity`.
- All calculations are pure functions in `src/domain/calculations.ts` — no mutable total state. The screen derives total via `useMemo(() => calculateTotal(items), [items])`.

## Native build gotchas

- The app uses native modules (`rn-mlkit-ocr`, `expo-image-picker`, `expo-dev-client`): Expo Go is **not** enough. Run `npm run android` / `npm run ios` for a dev build, or build in cloud with EAS.
- After changing `rn-mlkit-ocr` plugin options in `app.json` (e.g. `ocrModels`, currently `latin` bundled), you must rebuild the dev/native app — JS reload alone won't pick it up.
- Android package is currently the default `com.anonymous.test`; app name/slug is `test`. If you change `app.json` name/slug/package, rebuild required.

## Code comments

- Keep code comments short and to the point — no more than 4 lines. The `/**` and `*/` markers of JSDoc blocks don't count toward the limit. No multi-paragraph commentary; prefer a concise one-liner unless extra context is essential.

## Asking questions

- Ask the user a clarifying question or present a decision whenever anything is ambiguous — at any time, not just at the end.
- Do not assume intent, conventions, or tradeoffs. If two reasonable approaches exist, ask which one to take.
- Do not loop on reasoning or silently try alternative interpretations: when stuck between options or unsure about a requirement, stop and ask instead of guessing or retrying.
