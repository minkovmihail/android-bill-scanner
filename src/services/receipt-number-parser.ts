/**
 * Recognizes and normalizes numeric expressions in OCR text: amounts,
 * quantities, multiplication expressions and ambiguous numbers.
 *
 * Numeric-structure-only: no semantic keywords, no language-specific
 * dictionaries, no Latin-script assumption (digits are matched directly).
 *
 * Money and quantities stay integers: money in minor units (1250 = 12.50),
 * quantities as scaled integers (1500 = 1.5, QUANTITY_SCALE = 1000).
 *
 * This module never groups lines into items or associates numbers with
 * names — each recognized expression stands on its own.
 */

import {
  type MinorCurrency,
  type ScaledQuantity,
  QUANTITY_SCALE,
} from '@/domain/receipt';
import { type OcrFrame, type OcrLine } from '@/domain/receipt-parser';

/** What a recognized expression looks like on the receipt. */
export type NumericRole =
  | 'amount'
  | 'quantity'
  | 'quantity-times-amount'
  | 'ambiguous';

/** A recognized numeric expression. */
export type NumericExpression = {
  /** Verbatim matched text, exactly as OCR produced it. */
  readonly text: string;
  /** Role inferred from numeric structure and neighboring elements only. */
  readonly role: NumericRole;
  /**
   * Normalized value in integer minor units (1250 = 12.50). Set for
   * amounts; also set for ambiguous expressions when the digits are
   * readable, so callers can inspect without re-parsing.
   */
  readonly minorAmount?: MinorCurrency;
  /** Quantity as scaled integer (x1000) for quantity-ish roles. */
  readonly scaledQuantity?: ScaledQuantity;
  /** Left operand of a multiplication, when role is quantity-times-amount. */
  readonly multiplicand?: NumericExpression;
  /** Right operand (unit-price candidate) of a multiplication. */
  readonly multiplier?: NumericExpression;
  /** Bounding box in pixels when geometry is available. */
  readonly frame?: OcrFrame;
};

/** One token of OCR text, with optional geometry. */
type ScanToken = { text: string; frame?: OcrFrame };

// ---------------------------------------------------------------------------
// Numeric patterns
// ---------------------------------------------------------------------------

/** Plain decimal group: "12.34" / "9,50" -> minor units, or undefined. */
const DECIMAL_RE = /^(\d+)[.,](\d+)$/;

/** Plain integer group (no separator). */
const INTEGER_RE = /^\d+$/;

/** The multiplication sign as OCR commonly renders it. */
const MULTIPLY_RE = /^[xX×✕✖*]$/;

/**
 * A decimal fragment ("39" + ".00" or "123" + ",50"): a separator optionally
 * followed by digits, for split-amount detection across OCR elements.
 */
const DECIMAL_FRAGMENT_RE = /^[.,]\d*$/;

/** Digits followed by a letter (e.g. "7UP"): a brand word, never an amount. */
const DIGITS_LETTER_RE = /\d[A-Za-z]/;

/**
 * Thousands-grouped amount: "1.234,50", "1,234.50" or "1 234.50" (space as
 * thousands separator). Returns minor units; undefined when grouping is
 * malformed, mixed, or repeats the thousands character as the decimal one.
 */
function groupedMinor(raw: string): MinorCurrency | undefined {
  const m = raw.match(/^(\d{1,3})((?:[.,\s]\d{3})+)(?:([.,])(\d{1,2}))?$/);
  if (!m) return undefined;

  const groups = m[2];
  const thousandsSep = groups[0];
  // All thousands separators must be the same character.
  for (let i = 0; i < groups.length; i += 4) {
    if (groups[i] !== thousandsSep) return undefined;
  }
  // The decimal separator must differ from the thousands separator.
  if (m[3] && m[3] === thousandsSep) return undefined;

  const integerPart =
    m[1] + groups.replace(/[.,\s]/g, '').replace(/^0+(?=\d)/, '');
  const fraction = m[4];
  const minor =
    fraction !== undefined
      ? Number(integerPart) * 100 + Number(fraction.padEnd(2, '0'))
      : Number(integerPart) * 100;
  return Number.isSafeInteger(minor) ? minor : undefined;
}

/**
 * Parses a single numeric token into minor units, or undefined when it is
 * malformed, unsafe, or carries more precision than minor units.
 */
function parseTokenMinor(raw: string): MinorCurrency | undefined {
  const grouped = groupedMinor(raw);
  if (grouped !== undefined) return grouped;

  const decimal = raw.match(DECIMAL_RE);
  if (decimal) {
    const fraction = decimal[2];
    if (fraction.length > 4) return undefined;
    const intPart = decimal[1].replace(/^0+(?=\d)/, '');
    const minor = Number(intPart) * 100 + Number(fraction.padEnd(2, '0'));
    return Number.isSafeInteger(minor) ? minor : undefined;
  }

  if (INTEGER_RE.test(raw)) {
    const minor = Number(raw.replace(/^0+(?=\d)/, '')) * 100;
    return Number.isSafeInteger(minor) ? minor : undefined;
  }

  return undefined;
}

/** Real value of a token as a scaled quantity integer, when unambiguous. */
function parseTokenScaled(raw: string): ScaledQuantity | undefined {
  if (raw.includes(' ')) return undefined; // spaces only separate thousands
  const decimal = raw.match(DECIMAL_RE);
  if (decimal) {
    // Exactly 3 fraction digits read as a quantity ("1.000" = 1000) only
    // when the token is not thousands-grouped; "1,000" is one thousand.
    if (groupedMinor(raw) === undefined) {
      const value =
        Number(decimal[1]) * QUANTITY_SCALE +
        Number(decimal[2].padEnd(3, '0'));
      return Number.isSafeInteger(value) ? value : undefined;
    }
    return undefined;
  }
  if (INTEGER_RE.test(raw)) {
    const value = Number(raw.replace(/^0+(?=\d)/, '')) * QUANTITY_SCALE;
    return Number.isSafeInteger(value) ? value : undefined;
  }
  return undefined;
}

/**
 * Classifies a standalone token using structure only:
 * - grouped digits / two separators -> amount ("1.234,50", "1,234.50");
 * - 2-digit fraction with a non-zero integer part -> amount (price layout);
 * - plain integer -> quantity candidate (a trailing "2" of "Product 2" is
 *   never read as a price);
 * - everything else ("0.75", "1.000", "2,5") -> ambiguous; the reading
 *   depends on context this module must not guess.
 *
 * Returns undefined when the token has no digits at all (pure text).
 */
function classifyStandalone(raw: string): NumericRole | undefined {
  if (!/\d/.test(raw)) return undefined; // pure text, skip

  const separators = raw.split(/[.,]/).length - 1;
  if (separators >= 2) return 'amount';
  if (groupedMinor(raw) !== undefined) return 'amount';

  const decimal = raw.match(DECIMAL_RE);
  if (decimal) {
    if (decimal[2].length === 2 && !/^0*$/.test(decimal[1])) return 'amount';
    return 'ambiguous';
  }

  if (INTEGER_RE.test(raw)) return 'quantity';
  return 'ambiguous';
}

/** Turns a verified token into its expression, or undefined if malformed. */
function makeExpression(
  raw: string,
  role: NumericRole,
  frame?: OcrFrame
): NumericExpression | undefined {
  const base = { text: raw, role, ...(frame ? { frame } : {}) };

  if (role === 'amount') {
    const minor = parseTokenMinor(raw);
    return minor === undefined ? undefined : { ...base, minorAmount: minor };
  }
  if (role === 'quantity') {
    const scaled = parseTokenScaled(raw);
    return scaled === undefined
      ? undefined
      : { ...base, scaledQuantity: scaled };
  }
  if (role === 'ambiguous') {
    const minor = parseTokenMinor(raw);
    return { ...base, ...(minor !== undefined ? { minorAmount: minor } : {}) };
  }
  return base;
}

// ---------------------------------------------------------------------------
// Geometry helpers (optional; everything falls back to reading order)
// ---------------------------------------------------------------------------

/** Vertical overlap of two frames, in pixels. */
function verticalOverlap(a: OcrFrame, b: OcrFrame): number {
  return Math.max(
    0,
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  );
}

/**
 * Same-row test: frames overlap vertically by at least 40% of the smaller
 * element's height. Tokens without frames (plain text) count as one row.
 */
function sameRow(a: ScanToken, b: ScanToken): boolean {
  if (!a.frame || !b.frame) return true;
  const shorter = Math.min(a.frame.height, b.frame.height);
  return verticalOverlap(a.frame, b.frame) >= shorter * 0.4;
}

/** Union bounding box of two frames. */
function mergeFrames(a: OcrFrame, b: OcrFrame): OcrFrame {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.width, b.x + b.width);
  const y1 = Math.max(a.y + a.height, b.y + b.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

// ---------------------------------------------------------------------------
// Multi-token patterns
// ---------------------------------------------------------------------------

/**
 * Detects "qty x unit price" in consecutive tokens ("1 x 39.00"). The left
 * side must be an integer quantity; the right side a plain amount (up to 2
 * fraction digits, not grouped). Works with or without geometry.
 */
function tryMultiplication(
  tokens: ScanToken[],
  start: number
): { expression: NumericExpression; next: number } | undefined {
  if (start + 2 >= tokens.length) return undefined;

  const left = tokens[start];
  const sign = tokens[start + 1];
  const right = tokens[start + 2];

  if (!sameRow(left, sign) || !sameRow(sign, right)) return undefined;

  const leftRaw = left.text.trim();
  const signRaw = sign.text.trim();
  const rightRaw = right.text.trim();

  if (!INTEGER_RE.test(leftRaw)) return undefined;
  if (!MULTIPLY_RE.test(signRaw)) return undefined;
  if (DIGITS_LETTER_RE.test(rightRaw)) return undefined;

  const decimal = rightRaw.match(DECIMAL_RE);
  const isPlainAmount =
    (decimal !== null && decimal[2].length <= 2) ||
    (!rightRaw.includes(' ') &&
      !rightRaw.includes('.') &&
      !rightRaw.includes(',') &&
      groupedMinor(rightRaw) === undefined &&
      INTEGER_RE.test(rightRaw));
  if (!isPlainAmount) return undefined;

  const quantity = makeExpression(leftRaw, 'quantity', left.frame);
  const price = makeExpression(rightRaw, 'amount', right.frame);
  if (!quantity || !price) return undefined;

  const frame =
    left.frame && right.frame ? mergeFrames(left.frame, right.frame) : undefined;

  return {
    expression: {
      text: `${leftRaw} ${signRaw} ${rightRaw}`,
      role: 'quantity-times-amount',
      scaledQuantity: quantity.scaledQuantity,
      minorAmount: price.minorAmount,
      multiplicand: quantity,
      multiplier: price,
      ...(frame ? { frame } : {}),
    },
    next: start + 3,
  };
}

/**
 * Joins a split amount ("39" + ".00" or "39 .00"). With geometry the decimal
 * fragment must sit on the same row, directly right of the integer, with a
 * small gap and no large jump to the following token. Without geometry (plain
 * text) the join is only safe when the fragment ends the sequence.
 */
function trySplitAmount(
  tokens: ScanToken[],
  start: number
): { expression: NumericExpression; next: number } | undefined {
  if (start + 1 >= tokens.length) return undefined;

  const left = tokens[start];
  const sep = tokens[start + 1];
  const leftRaw = left.text.trim();
  const sepRaw = sep.text.trim();

  if (!INTEGER_RE.test(leftRaw)) return undefined;
  if (!DECIMAL_FRAGMENT_RE.test(sepRaw)) return undefined;
  if (!sameRow(left, sep)) return undefined;

  const geometry =
    left.frame && sep.frame
      ? (() => {
          const gap = sep.frame.x - (left.frame.x + left.frame.width);
          // Adjacent on the row: separator right of the integer, small gap.
          if (gap < 0 || gap > left.frame.height * 0.5) return false;
          const next = tokens[start + 2];
          // A following token far to the right starts another column.
          if (
            next?.frame &&
            sameRow(sep, next) &&
            next.frame.x - (sep.frame.x + sep.frame.width) >
              sep.frame.height * 0.5
          ) {
            return false;
          }
          return true;
        })()
      : start + 2 === tokens.length; // plain text: safe only at the end

  if (!geometry) return undefined;

  const frame =
    left.frame && sep.frame ? mergeFrames(left.frame, sep.frame) : undefined;
  const expression = makeExpression(
    `${leftRaw}${sepRaw}`,
    'amount',
    frame
  );
  return expression ? { expression, next: start + 2 } : undefined;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Number of tokens starting a space-separated thousands group at `i`, or 0.
 * Shape: 1-3 digits, then one or more 3-digit groups ("1 234", "1 234 567"),
 * with at most one trailing decimal part ("1 234.50", "1 234 567,89").
 * Ambiguous pairs like "2" + "15.00" do NOT match (the 3-digit group
 * requirement), so multiplication operands are never silently merged.
 */
function startsSpaceThousands(tokens: ScanToken[], i: number): number {
  if (!/^\d{1,3}$/.test(tokens[i].text)) return 0;
  if (i + 1 >= tokens.length) return 0;

  // Second token: a 3-digit group, optionally with a decimal part.
  const first = tokens[i + 1].text.match(/^(\d{3})(?:([.,])(\d{1,2}))?$/);
  if (!first) return 0;
  let end = i + 1;

  // Further tokens: more 3-digit groups (decimal part already consumed).
  while (end + 1 < tokens.length) {
    const next = tokens[end + 1].text;
    if (/^\d{3}$/.test(next) || /^\d{3}[.,]\d{1,2}$/.test(next)) {
      end += 1;
    } else {
      break;
    }
  }

  return end - i + 1;
}

/** Scans a token sequence for numeric expressions, in reading order. */
function scanTokens(tokens: ScanToken[]): NumericExpression[] {
  const results: NumericExpression[] = [];
  let i = 0;

  while (i < tokens.length) {
    const multiplication = tryMultiplication(tokens, i);
    if (multiplication) {
      results.push(multiplication.expression);
      i = multiplication.next;
      continue;
    }

    const split = trySplitAmount(tokens, i);
    if (split) {
      results.push(split.expression);
      i = split.next;
      continue;
    }

    // Space-separated thousands: join the group into one amount token.
    const grouped = startsSpaceThousands(tokens, i);
    if (grouped > 1) {
      const originalText = tokens
        .slice(i, i + grouped)
        .map((t) => t.text.trim())
        .join(' ');
      const compactText = originalText.replace(/ /g, '');
      const frame =
        tokens[i].frame && tokens[i + grouped - 1].frame
          ? mergeFrames(tokens[i].frame!, tokens[i + grouped - 1].frame!)
          : undefined;
      const expression = makeExpression(compactText, 'amount', frame);
      if (expression) {
        // Keep the original spacing in the text field for display.
        results.push({ ...expression, text: originalText });
      }
      i += grouped;
      continue;
    }

    // A token glued to letters ("7UP") is a word, not a number. An orphan
    // decimal fragment (".00" with no integer part) carries no value.
    const raw = tokens[i].text.trim();
    if (
      raw.length > 0 &&
      !DIGITS_LETTER_RE.test(raw) &&
      !DECIMAL_FRAGMENT_RE.test(raw)
    ) {
      const role = classifyStandalone(raw);
      if (role !== undefined) {
        const expression = makeExpression(raw, role, tokens[i].frame);
        if (expression) results.push(expression);
      }
    }
    i += 1;
  }

  return results;
}

/**
 * Extracts every recognizable numeric expression from OCR text.
 *
 * Accepts one OCR line or a sequence of lines (reading order). When lines
 * carry word-level `elements`, expressions are recognized across element
 * boundaries (split amounts, "1 x 39.00") using row geometry when present;
 * otherwise each line is tokenized by whitespace. Results appear in reading
 * order; input lines are never modified.
 */
export function extractNumericExpressions(
  lines: OcrLine | OcrLine[]
): NumericExpression[] {
  const lineList = Array.isArray(lines) ? lines : [lines];
  const results: NumericExpression[] = [];

  for (const line of lineList) {
    const elements = line.elements ?? [];

    if (elements.length > 0) {
      results.push(
        ...scanTokens(
          elements.map((e) => ({ text: e.text, frame: e.frame }))
        )
      );
      continue;
    }

    const tokens = line.text
      .trim()
      .split(/\s+/)
      .filter((t) => t.length > 0)
      .map((text) => ({ text }));
    results.push(...scanTokens(tokens));
  }

  return results;
}