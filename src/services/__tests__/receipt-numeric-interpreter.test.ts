/**
 * Tests for the receipt numeric interpreter.
 *
 * All receipts are synthetic: plain text plus bounding boxes in a
 * 1000x1000 coordinate space. No images, no semantic keywords, no
 * language-specific dictionaries, no new dependencies. Most cases run the
 * real structure parser; single-item receipts (one numeric row) use a
 * direct structure builder because the section detector requires repeated
 * numeric rows.
 */

import {
  parseReceiptStructure,
  type ParsedReceiptStructure,
} from '@/services/receipt-structure-parser';
import { interpretReceiptNumbers } from '@/services/receipt-numeric-interpreter';
import { groupNumericExpressions } from '@/services/receipt-number-grouping';
import { associateItemNamesWithRows } from '@/services/receipt-item-association';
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

/** OCR line without usable geometry (zero-size frame). */
function bareLine(text: string): OcrLine {
  return { text, frame: frame([0, 0, 0, 0]) };
}

/**
 * Builds a ParsedReceiptStructure directly (grouping + name association),
 * bypassing the section detector — needed for receipts with a single
 * numeric row, which the detector never selects as an item section.
 */
function structureOf(lines: OcrLine[]): ParsedReceiptStructure {
  const rows = groupNumericExpressions(lines, lines);
  const association = associateItemNamesWithRows(lines, rows);

  const associated = association.associated
    .filter((g) => g.rowIndex !== null)
    .map((g) => ({ nameLines: g.lines, row: rows[g.rowIndex as number] }));
  const claimed = new Set(
    association.associated
      .map((g) => g.rowIndex)
      .filter((i): i is number => i !== null)
  );

  return {
    section: {
      region: null,
      includedLines: [...lines],
      excludedLines: [],
      alternatives: [],
      confidence: 1,
      diagnostics: {
        hasGeometry: lines.every((l) => l.frame.width > 0),
        hasWords: false,
        numericLineCount: 0,
        adjacentTextCount: 0,
        medianLineGap: 0,
        hasAlignedNumericColumn: false,
        candidateCount: 0,
        ambiguous: false,
      },
    },
    rows,
    associated,
    unassignedNames: association.unassigned,
    unassignedRows: rows.filter((_, i) => !claimed.has(i)),
  };
}

/** Expression texts of a result, for readable assertions. */
function candidateTexts(result: {
  readonly candidates: readonly { readonly expression: { text: string } }[];
}): string[] {
  return result.candidates.map((c) => c.expression.text);
}

// ---------------------------------------------------------------------------
// Layout A: quantity × unit price, no separate total row
// ---------------------------------------------------------------------------

describe('layout A: one item without a separate total row', () => {
  const structure = structureOf([
    line('Молоко', [20, 100, 200, 30]),
    line('1 x 39.00', [600, 140, 250, 30]),
  ]);

  const result = interpretReceiptNumbers(structure);

  it('returns one candidate with quantity and unit price', () => {
    expect(result.candidates).toHaveLength(1);
    const [candidate] = result.candidates;
    expect(candidate.quantity).toBe(1000);
    expect(candidate.unitPriceMinor).toBe(3900);
    expect(Number.isInteger(candidate.quantity)).toBe(true);
    expect(Number.isInteger(candidate.unitPriceMinor)).toBe(true);
  });

  it('marks the line total as absent, not zero', () => {
    expect(result.candidates[0].lineTotal).toBeUndefined();
    expect(result.candidates[0].lineTotal).not.toBe(0);
    expect(result.unassignedAmounts).toEqual([]);
  });

  it('carries the associated name and preserves the expression verbatim', () => {
    const [candidate] = result.candidates;
    expect(candidate.nameLines?.map((l) => l.text)).toEqual(['Молоко']);
    // Same object reference: the parsed expression is reused, not copied.
    expect(candidate.expression).toBe(structure.rows[0].expressions[0]);
    expect(candidate.expression.text).toBe('1 x 39.00');
    expect(candidate.expression.role).toBe('quantity-times-amount');
  });
});

// ---------------------------------------------------------------------------
// Layout B: quantity × unit price with a separate total row
// ---------------------------------------------------------------------------

describe('layout B: one item with a separate total row', () => {
  const structure = parseReceiptStructure([
    line('Продукт А', [20, 100, 200, 30]),
    line('2 x 30.00', [600, 140, 250, 30]),
    line('60.00', [700, 180, 150, 30]),
  ]);

  const result = interpretReceiptNumbers(structure);

  it('assigns the separate amount row as the line total', () => {
    expect(result.candidates).toHaveLength(1);
    const [candidate] = result.candidates;
    expect(candidate.quantity).toBe(2000);
    expect(candidate.unitPriceMinor).toBe(3000);
    expect(candidate.lineTotal?.minorAmount).toBe(6000);
    expect(Number.isInteger(candidate.lineTotal?.minorAmount)).toBe(true);
    // The original expression object is the assigned total.
    expect(candidate.lineTotal?.expression).toBe(
      structure.rows[1].expressions[0]
    );
    expect(result.unassignedAmounts).toEqual([]);
  });

  it('associates the item name', () => {
    expect(result.candidates[0].nameLines?.map((l) => l.text)).toEqual([
      'Продукт А',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Several consecutive items with mixed layouts
// ---------------------------------------------------------------------------

describe('several consecutive items with mixed layouts', () => {
  const structure = parseReceiptStructure([
    line('Магазин Продукти', [100, 20, 500, 30]),
    line('Лазаня Болонезе', [100, 100, 450, 30]),
    line('1 x 39.00', [650, 140, 250, 30]),
    line('39.00', [700, 180, 150, 30]),
    line('Супа Младо телешко', [100, 240, 450, 30]),
    line('2 x 30.00', [650, 280, 250, 30]),
    line('60.00', [700, 320, 150, 30]),
    line('Грeяно бяло вино', [100, 380, 450, 30]),
    line('1 x 15.00', [650, 420, 250, 30]),
  ]);

  const result = interpretReceiptNumbers(structure);

  it('interprets every item row in reading order', () => {
    expect(candidateTexts(result)).toEqual([
      '1 x 39.00',
      '2 x 30.00',
      '1 x 15.00',
    ]);
    expect(result.candidates.map((c) => c.quantity)).toEqual([
      1000,
      2000,
      1000,
    ]);
    expect(result.candidates.map((c) => c.unitPriceMinor)).toEqual([
      3900,
      3000,
      1500,
    ]);
  });

  it('assigns totals only to the items that have them', () => {
    expect(result.candidates[0].lineTotal?.minorAmount).toBe(3900);
    expect(result.candidates[1].lineTotal?.minorAmount).toBe(6000);
    // The third item has no separate total row: absent, not zero.
    expect(result.candidates[2].lineTotal).toBeUndefined();
    expect(result.unassignedAmounts).toEqual([]);
  });

  it('matches each name to its own item', () => {
    expect(result.candidates.map((c) => c.nameLines?.[0]?.text)).toEqual([
      'Лазаня Болонезе',
      'Супа Младо телешко',
      'Грeяно бяло вино',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Discrepancy between quantity × unit price and the printed total
// ---------------------------------------------------------------------------

describe('discrepancy between quantity × unit price and the printed total', () => {
  const structure = parseReceiptStructure([
    line('Продукт А', [20, 100, 200, 30]),
    line('2 x 30.00', [600, 140, 250, 30]),
    line('61.00', [700, 180, 150, 30]),
  ]);

  const result = interpretReceiptNumbers(structure);

  it('preserves both values without correcting anything', () => {
    const [candidate] = result.candidates;
    // 2 × 30.00 = 60.00, but the receipt prints 61.00: both stay.
    expect(candidate.quantity).toBe(2000);
    expect(candidate.unitPriceMinor).toBe(3000);
    expect(candidate.lineTotal?.minorAmount).toBe(6100);
    // No replacement unit price was calculated.
    expect(candidate.unitPriceMinor).not.toBe(3050);
    expect(result.unassignedAmounts).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Ambiguous numeric values
// ---------------------------------------------------------------------------

describe('ambiguous numeric values', () => {
  const structure = parseReceiptStructure([
    line('Продукт А', [20, 100, 200, 30]),
    line('0.75', [700, 140, 150, 30]),
    line('Продукт Б', [20, 200, 200, 30]),
    line('2,5', [700, 240, 150, 30]),
    line('Продукт В', [20, 300, 200, 30]),
    line('5,50', [700, 340, 150, 30]),
  ]);

  const result = interpretReceiptNumbers(structure);

  it('keeps ambiguous values ambiguous without forcing price or quantity', () => {
    expect(result.candidates).toEqual([]);
    expect(result.ambiguous.map((a) => a.expression.text)).toEqual([
      '0.75',
      '2,5',
    ]);
    for (const entry of result.ambiguous) {
      expect(entry.expression.role).toBe('ambiguous');
      expect(entry.expression.scaledQuantity).toBeUndefined();
    }
  });

  it('leaves an amount row with no item above unassigned', () => {
    // "5,50" is a real amount, but there is no item row above it to own it.
    expect(result.unassignedAmounts.map((u) => u.expression.text)).toEqual([
      '5,50',
    ]);
    expect(result.unassignedAmounts[0].minorAmount).toBe(550);
  });
});

// ---------------------------------------------------------------------------
// Extra amount row that cannot be confidently assigned
// ---------------------------------------------------------------------------

describe('extra amount row that cannot be confidently assigned', () => {
  const structure = parseReceiptStructure([
    line('Продукт А', [20, 100, 200, 30]),
    line('1 x 39.00', [600, 140, 250, 30]),
    line('39.00', [700, 180, 150, 30]),
    line('Продукт Б', [20, 240, 200, 30]),
    line('2 x 30.00', [600, 280, 250, 30]),
    line('60.00', [700, 320, 150, 30]),
    line('12.50', [700, 360, 150, 30]),
  ]);

  const result = interpretReceiptNumbers(structure);

  it('assigns the two confident totals and leaves the extra unassigned', () => {
    expect(candidateTexts(result)).toEqual(['1 x 39.00', '2 x 30.00']);
    expect(result.candidates[0].lineTotal?.minorAmount).toBe(3900);
    expect(result.candidates[1].lineTotal?.minorAmount).toBe(6000);
    // The extra row sits below an already-assigned total: no guessing.
    expect(result.unassignedAmounts.map((u) => u.expression.text)).toEqual([
      '12.50',
    ]);
    expect(result.unassignedAmounts[0].minorAmount).toBe(1250);
  });
});

// ---------------------------------------------------------------------------
// Missing geometry
// ---------------------------------------------------------------------------

describe('missing geometry', () => {
  const structure = structureOf([
    bareLine('Продукт А'),
    bareLine('1 x 39.00'),
    bareLine('39.00'),
  ]);

  const result = interpretReceiptNumbers(structure);

  it('reports the geometry gap honestly', () => {
    expect(result.rows.every((r) => r.geometryMissing)).toBe(true);
  });

  it('interprets the item but refuses to assign the total without geometry', () => {
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].quantity).toBe(1000);
    expect(result.candidates[0].unitPriceMinor).toBe(3900);
    // Without frames the pairing cannot be confirmed: no guessed total.
    expect(result.candidates[0].lineTotal).toBeUndefined();
    expect(result.unassignedAmounts.map((u) => u.expression.text)).toEqual([
      '39.00',
    ]);
  });
});

// ---------------------------------------------------------------------------
// No associated item names
// ---------------------------------------------------------------------------

describe('no associated item names', () => {
  const structure = parseReceiptStructure([
    line('1 x 39.00', [650, 100, 250, 30]),
    line('39.00', [700, 140, 150, 30]),
    line('2 x 5.00', [650, 200, 250, 30]),
    line('10.00', [700, 240, 150, 30]),
  ]);

  const result = interpretReceiptNumbers(structure);

  it('interprets numeric rows without requiring names', () => {
    expect(candidateTexts(result)).toEqual(['1 x 39.00', '2 x 5.00']);
    for (const candidate of result.candidates) {
      expect(candidate.nameLines).toBeUndefined();
    }
    expect(result.candidates[0].lineTotal?.minorAmount).toBe(3900);
    expect(result.candidates[1].lineTotal?.minorAmount).toBe(1000);
    expect(result.unassignedAmounts).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Empty structure
// ---------------------------------------------------------------------------

describe('empty structure', () => {
  it('returns empty results without crashing', () => {
    const result = interpretReceiptNumbers(parseReceiptStructure([]));

    expect(result.candidates).toEqual([]);
    expect(result.unassignedAmounts).toEqual([]);
    expect(result.ambiguous).toEqual([]);
    expect(result.rows).toEqual([]);
  });
});