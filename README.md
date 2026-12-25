# Receipt Scanner

Android app that scans restaurant receipts via OCR and lets you select the items you want to pay for, with a live total.

Built with Expo SDK 58, React Native 0.88, React 19, and TypeScript. OCR uses Google ML Kit via `rn-mlkit-ocr`.

## Features

- Take a photo of a receipt or pick one from the gallery
- On-device OCR extracts text and geometry (no network calls)
- Spatial parser reconstructs receipt rows and extracts item names, quantities, and prices
- Items whose names OCR couldn't read fall back to an image crop of the name from the original receipt
- Tap items to select/deselect; selected items show ± quantity controls
- Fractional quantities supported (3-decimal precision, e.g. 0.25 kg)
- Live total updates instantly as you select or adjust quantities
- Money stored as integer minor units; quantities as scaled integers — no floating-point errors

## Getting started

### Prerequisites

- Node.js 20+
- npm (no bun/pnpm/yarn — the project uses `package-lock.json`)
- Android device or emulator (the app uses native ML Kit modules; Expo Go is **not** sufficient)

### Install and run

```bash
npm install
npm run android   # or: npx expo run:android
```

The app uses native modules (`rn-mlkit-ocr`, `expo-image-picker`, `expo-dev-client`), so you need a development build — not Expo Go.

### Verify changes

```bash
npm test              # Jest (jest-expo preset) — domain unit tests
npx expo lint         # ESLint (first run installs eslint-config-expo)
npx tsc --noEmit      # TypeScript type-check
```

No CI exists yet.

## Project structure

```
src/
  app/              # Expo Router routes (file-based)
    index.tsx       # Main screen: camera, OCR, item list, total
    explore.tsx     # Placeholder second tab
    _layout.tsx     # Root layout (theme, tabs, splash)
  components/       # Reusable UI components
    receipt-item-row.tsx   # Selectable receipt item with ± controls
    receipt-total.tsx      # Total display
    app-tabs.tsx           # Native tab bar
    themed-text.tsx        # Themed text primitive
    animated-icon.tsx      # Animated splash overlay
    themed-view.tsx        # Themed view primitive
  constants/
    theme.ts        # Colors, spacing, fonts
  domain/
    receipt.ts      # ReceiptItem type, scaled-integer quantity helpers
    calculations.ts # Pure functions: selection, quantity step, total
    receipt-parser.ts # Pure OCR parsing: column grouping, row → item, name crops
    __tests__/      # Jest tests for calculations and receipt-parser
  hooks/            # Theme/color-scheme hooks
assets/             # Images, icons
android/            # Generated (CNG) — do not hand-edit
app.json            # Native config: plugins, permissions, icons
```

## Domain model

- **Money**: integer minor currency units (cents). `1250` = 12.50.
- **Quantities**: scaled integers with scale 1000 (3 decimal places). `1500` = 1.5, `250` = 0.25.
- **ReceiptItem**: `{ id, name, nameImageUri?, unitPriceMinor, receiptQuantity, payableQuantity }`.
  - `payableQuantity` 0 = unselected; > 0 = selected. Never exceeds `receiptQuantity`.
  - `nameImageUri` is set when the OCR name was unusable; the UI shows the cropped name image instead of the text.
- All calculations and parsing are pure functions in `src/domain/` — no mutable total state.

## Architecture

- **Expo Router** file-based routing: every file in `src/app/` is a route.
- **OCR flow**: image → `recognizeText(uri)` (rn-mlkit-ocr) → spatial row reconstruction → parser → domain items → React state → UI.
- **State**: single `items: ReceiptItem[]` in the screen; total derived via `useMemo(() => calculateTotal(items), [items])`.
- **No state management library, no persistence, no backend.**

## Testing

- Jest with the `jest-expo` preset; tests live in `src/domain/__tests__/`.
- Pure domain logic (calculations, receipt parser) is covered; UI/native modules are not tested.
- Add tests next to the code they cover: `__tests__/<name>.test.ts`.

## Known limitations

- The parser expects at least 3 numbers per row (price, qty, total). Receipts without a visible quantity column won't parse.
- No currency symbol in display (plain 2-decimal numbers).
- No CI.
- App name/slug is still the default `test`; Android package is `com.anonymous.test`.

## License

See LICENSE file.