/**
 * Tests for the receipt numeric expression parser.
 *
 * Covers all required examples, both with and without geometry. Tests are
 * synthetic: plain text plus bounding boxes in a 1000x1000 coordinate space.
 */

import {
  extractNumericExpressions,
  type NumericExpression,
} from '@/services/receipt-number-parser';
import { type OcrLine } from '@/domain/receipt-parser';

/** [x, y, w, h] shorthand. */
type FrameSpec = [number, number, number, number];

function frame(spec: FrameSpec): OcrLine['frame'] {
  return { x: spec[0], y: spec[1], width: spec[2], height: spec[3] };
}

/** OCR line with optional word elements and geometry. */
function line(
  text: string,
  frameSpec: FrameSpec,
  elements?: { text: string; frame: FrameSpec }[]
): OcrLine {
  return {
    text,
    frame: frame(frameSpec),
    ...(elements
      ? {
          elements: elements.map((e) => ({
            text: e.text,
            frame: frame(e.frame),
          })),
        }
      : {}),
  };
}

/** OCR line without geometry (missing frame -> reading-order fallback). */
function bareLine(text: string): OcrLine {
  return { text, frame: frame([0, 0, 0, 0]) };
}

/** Extracts just the recognized expression roles and normalized values. */
function summarize(exprs: NumericExpression[]): {
  role: NumericExpression['role'];
  text: string;
  minor?: number;
  scaled?: number;
}[] {
  return exprs.map((e) => ({
    role: e.role,
    text: e.text,
    minor: e.minorAmount,
    scaled: e.scaledQuantity,
  }));
}

// ---------------------------------------------------------------------------
// Example 1-2: plain decimal amounts (dot and comma separators)
// ---------------------------------------------------------------------------

describe('examples 1-2: plain decimal amounts', () => {
  it('recognizes 39.00 as an amount (3900 minor units)', () => {
    const exprs = extractNumericExpressions(bareLine('39.00'));
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      text: '39.00',
      role: 'amount',
      minorAmount: 3900,
    });
  });

  it('recognizes 39,00 as an amount (3900 minor units)', () => {
    const exprs = extractNumericExpressions(bareLine('39,00'));
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      text: '39,00',
      role: 'amount',
      minorAmount: 3900,
    });
  });
});

// ---------------------------------------------------------------------------
// Example 3-4: multiplication expressions (quantity x unit price)
// ---------------------------------------------------------------------------

describe('examples 3-4: multiplication expressions', () => {
  it('recognizes 1 x 39.00 as quantity 1 and unit price 3900', () => {
    const exprs = extractNumericExpressions(bareLine('1 x 39.00'));
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      text: '1 x 39.00',
      role: 'quantity-times-amount',
      scaledQuantity: 1000,
      minorAmount: 3900,
    });
    expect(exprs[0].multiplicand).toMatchObject({
      text: '1',
      role: 'quantity',
      scaledQuantity: 1000,
    });
    expect(exprs[0].multiplier).toMatchObject({
      text: '39.00',
      role: 'amount',
      minorAmount: 3900,
    });
  });

  it('recognizes 2 x 30.00 as quantity 2 and unit price 3000', () => {
    const exprs = extractNumericExpressions(bareLine('2 x 30.00'));
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      text: '2 x 30.00',
      role: 'quantity-times-amount',
      scaledQuantity: 2000,
      minorAmount: 3000,
    });
  });

  it('works with geometry (separate elements)', () => {
    const l = line('1 x 39.00', [650, 140, 250, 30], [
      { text: '1', frame: [650, 140, 20, 30] },
      { text: 'x', frame: [680, 140, 20, 30] },
      { text: '39.00', frame: [720, 140, 80, 30] },
    ]);
    const exprs = extractNumericExpressions(l);
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      role: 'quantity-times-amount',
      scaledQuantity: 1000,
      minorAmount: 3900,
    });
    expect(exprs[0].frame).toEqual({ x: 650, y: 140, width: 150, height: 30 });
  });
});

// ---------------------------------------------------------------------------
// Example 5-7: grouped amounts (thousands separators)
// ---------------------------------------------------------------------------

describe('examples 5-7: grouped amounts', () => {
  it('recognizes 1.234,50 as 123450 minor units', () => {
    const exprs = extractNumericExpressions(bareLine('1.234,50'));
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      text: '1.234,50',
      role: 'amount',
      minorAmount: 123450,
    });
  });

  it('recognizes 1,234.50 as 123450 minor units', () => {
    const exprs = extractNumericExpressions(bareLine('1,234.50'));
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      text: '1,234.50',
      role: 'amount',
      minorAmount: 123450,
    });
  });

  it('recognizes 1 234.50 as 123450 minor units', () => {
    const exprs = extractNumericExpressions(bareLine('1 234.50'));
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      text: '1 234.50',
      role: 'amount',
      minorAmount: 123450,
    });
  });
});

// ---------------------------------------------------------------------------
// Example 8: ambiguous decimal (0.75 must not be assumed a quantity)
// ---------------------------------------------------------------------------

describe('example 8: ambiguous decimal 0.75', () => {
  it('marks 0.75 as ambiguous (not quantity)', () => {
    const exprs = extractNumericExpressions(bareLine('0.75'));
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      text: '0.75',
      role: 'ambiguous',
      minorAmount: 75,
    });
    expect(exprs[0].scaledQuantity).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Example 9: brand word (7UP must not extract 7 as an amount)
// ---------------------------------------------------------------------------

describe('example 9: brand word 7UP', () => {
  it('skips 7UP entirely (digits glued to letters)', () => {
    const exprs = extractNumericExpressions(bareLine('7UP'));
    expect(exprs).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Example 10: product name with trailing number (Product 2)
// ---------------------------------------------------------------------------

describe('example 10: product name with trailing number', () => {
  it('classifies 2 as quantity (not price) in Product 2', () => {
    const exprs = extractNumericExpressions(bareLine('Product 2'));
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      text: '2',
      role: 'quantity',
      scaledQuantity: 2000,
    });
  });
});

// ---------------------------------------------------------------------------
// Example 11: split amount (39 .00) with and without geometry
// ---------------------------------------------------------------------------

describe('example 11: split amount 39 .00', () => {
  it('joins 39 and .00 when geometry supports it (adjacent, same row)', () => {
    const l = line('39 .00', [700, 200, 100, 30], [
      { text: '39', frame: [700, 200, 30, 30] },
      { text: '.00', frame: [735, 200, 35, 30] },
    ]);
    const exprs = extractNumericExpressions(l);
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      text: '39.00',
      role: 'amount',
      minorAmount: 3900,
    });
    expect(exprs[0].frame).toEqual({ x: 700, y: 200, width: 70, height: 30 });
  });

  it('joins 39 and .00 without geometry (reading-order safe)', () => {
    const exprs = extractNumericExpressions(bareLine('39 .00'));
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      text: '39.00',
      role: 'amount',
      minorAmount: 3900,
    });
  });

  it('does not join when geometry shows a large gap', () => {
    const l = line('39 .00', [100, 200, 300, 30], [
      { text: '39', frame: [100, 200, 30, 30] },
      { text: '.00', frame: [350, 200, 35, 30] }, // 220px gap > 30*0.5
    ]);
    const exprs = extractNumericExpressions(l);
    // Two separate tokens: "39" as quantity, ".00" skipped (bare separator)
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({ text: '39', role: 'quantity' });
  });
});

// ---------------------------------------------------------------------------
// Additional edge cases
// ---------------------------------------------------------------------------

describe('edge cases', () => {
  it('returns empty array for empty input', () => {
    expect(extractNumericExpressions(bareLine(''))).toEqual([]);
    expect(extractNumericExpressions([])).toEqual([]);
  });

  it('recognizes multiple expressions in one line', () => {
    const exprs = extractNumericExpressions(bareLine('Item 2 x 15.00 30.00'));
    expect(exprs).toHaveLength(2);
    expect(summarize(exprs)).toEqual([
      { role: 'quantity-times-amount', text: '2 x 15.00', scaled: 2000, minor: 1500 },
      { role: 'amount', text: '30.00', minor: 3000 },
    ]);
  });

  it('handles comma-separated multiplication (2 × 9,50)', () => {
    const exprs = extractNumericExpressions(bareLine('2 × 9,50'));
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      text: '2 × 9,50',
      role: 'quantity-times-amount',
      scaledQuantity: 2000,
      minorAmount: 950,
    });
  });

  it('recognizes integer quantities (12 -> 12000 scaled)', () => {
    const exprs = extractNumericExpressions(bareLine('12'));
    expect(exprs).toHaveLength(1);
    expect(exprs[0]).toMatchObject({
      text: '12',
      role: 'quantity',
      scaledQuantity: 12000,
    });
  });

  it('preserves input order across multiple lines', () => {
    const lines = [bareLine('39.00'), bareLine('2 x 15.00')];
    const exprs = extractNumericExpressions(lines);
    expect(exprs.map((e) => e.text)).toEqual(['39.00', '2 x 15.00']);
  });

  it('does not modify input lines', () => {
    const l = bareLine('12.34');
    const before = { text: l.text, frame: l.frame };
    extractNumericExpressions(l);
    expect(l).toEqual(before);
  });
});