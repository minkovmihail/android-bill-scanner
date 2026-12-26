/**
 * Tests for the receipt structure orchestration module.
 *
 * All receipts are synthetic: plain text plus bounding boxes in a
 * 1000x1000 coordinate space. No images, no semantic keywords, no language-
 * specific dictionaries, no new dependencies. The pipeline reuses the real
 * section detector, number grouping and name association modules.
 */

import { parseReceiptStructure } from '@/services/receipt-structure-parser';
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

function texts(lines: readonly OcrLine[]): string[] {
  return lines.map((l) => l.text);
}

/** Expression texts of each row, for readable assertions. */
function rowTexts(
  rows: readonly {
    readonly expressions: readonly { readonly text: string }[];
  }[]
): string[][] {
  return rows.map((r) => r.expressions.map((e) => e.text));
}

// ---------------------------------------------------------------------------
// Simple one-item receipt
// ---------------------------------------------------------------------------

describe('simple one-item receipt', () => {
  // The lone text row above the numeric rows sits at the item rhythm and
  // clear of the numeric column, so the detector now claims it as the item
  // name; the store header stays outside.
  const lines: OcrLine[] = [
    line('Магазин', [100, 60, 300, 30]),
    line('Молоко', [20, 100, 200, 30]),
    line('1 x 39.00', [600, 140, 250, 30]),
    line('39.00', [700, 180, 150, 30]),
  ];

  it('groups the numeric rows and includes the item name', () => {
    const result = parseReceiptStructure(lines);

    expect(result.section.region).not.toBeNull();
    expect(texts(result.section.includedLines)).toEqual([
      'Молоко',
      '1 x 39.00',
      '39.00',
    ]);
    expect(rowTexts(result.rows)).toEqual([['1 x 39.00'], ['39.00']]);
    // Values and roles preserved verbatim.
    expect(result.rows[0].expressions[0]).toMatchObject({
      role: 'quantity-times-amount',
      scaledQuantity: 1000,
      minorAmount: 3900,
    });
    expect(result.rows[1].expressions[0]).toMatchObject({
      role: 'amount',
      minorAmount: 3900,
    });
  });

  it('associates the name with its row and keeps the header outside', () => {
    const result = parseReceiptStructure(lines);

    expect(result.associated).toHaveLength(1);
    expect(texts(result.associated[0].nameLines)).toEqual(['Молоко']);
    expect(result.associated[0].row.expressions[0].text).toBe('1 x 39.00');
    expect(result.unassignedNames).toHaveLength(0);
    // The store header stayed outside the section.
    expect(texts(result.section.excludedLines)).toContain('Магазин');
    expect(texts(result.section.excludedLines)).not.toContain('Молоко');
    // The standalone amount row has no name pointing at it.
    expect(rowTexts(result.unassignedRows)).toEqual([['39.00']]);
  });

  it('returns the same line objects verbatim', () => {
    const qty = line('1 x 39.00', [600, 140, 250, 30]);
    const amount = line('39.00', [700, 180, 150, 30]);
    const withHeader = [
      line('Магазин', [100, 60, 300, 30]),
      qty,
      amount,
    ];

    const result = parseReceiptStructure(withHeader);

    // Same object references, not copies.
    expect(result.section.includedLines[0]).toBe(qty);
    expect(result.section.includedLines[1]).toBe(amount);
    expect(result.rows[0].expressions[0].text).toBe('1 x 39.00');
  });
});

// ---------------------------------------------------------------------------
// Several items with Cyrillic names
// ---------------------------------------------------------------------------

describe('several items with Cyrillic names', () => {
  const lines: OcrLine[] = [
    line('Магазин Продукти', [100, 20, 500, 30]),
    line('Лазаня Болонезе', [100, 100, 450, 30]),
    line('1 x 39.00', [650, 140, 250, 30]),
    line('39.00', [700, 180, 150, 30]),
    line('Супа Младо телешко', [100, 240, 450, 30]),
    line('2 x 30.00', [650, 280, 250, 30]),
    line('60.00', [700, 320, 150, 30]),
    line('Грeяно бяло вино', [100, 380, 450, 30]),
    line('1 x 15.00', [650, 420, 250, 30]),
    line('15.00', [700, 460, 150, 30]),
    line('127.00', [100, 560, 300, 30]),
    line('Спа вам', [100, 600, 400, 30]),
  ];

  it('associates each Cyrillic name with its quantity row', () => {
    const result = parseReceiptStructure(lines);

    expect(result.associated).toHaveLength(3);
    expect(result.associated.map((a) => texts(a.nameLines))).toEqual([
      ['Лазаня Болонезе'],
      ['Супа Младо телешко'],
      ['Грeяно бяло вино'],
    ]);
    // Names attach to their item's quantity row, in reading order.
    expect(result.associated.map((a) => a.row.expressions[0].text)).toEqual([
      '1 x 39.00',
      '2 x 30.00',
      '1 x 15.00',
    ]);
    // The standalone amount rows have no name pointing at them.
    expect(rowTexts(result.unassignedRows)).toEqual([
      ['39.00'],
      ['60.00'],
      ['15.00'],
    ]);
    // Cyrillic text verbatim.
    expect(result.associated[0].nameLines[0].text).toBe('Лазаня Болонезе');
    expect(result.unassignedNames).toHaveLength(0);
  });

  it('keeps header, total and footer outside the section', () => {
    const result = parseReceiptStructure(lines);

    expect(texts(result.section.excludedLines)).toContain('Магазин Продукти');
    expect(texts(result.section.excludedLines)).toContain('127.00');
    expect(texts(result.section.excludedLines)).toContain('Спа вам');
    expect(result.section.region?.startIndex).toBe(1);
    expect(result.section.region?.endIndex).toBe(9);
    // The excluded total never became a row.
    expect(
      result.rows.flatMap((r) => r.expressions.map((e) => e.text))
    ).not.toContain('127.00');
  });
});

// ---------------------------------------------------------------------------
// Name spanning two lines
// ---------------------------------------------------------------------------

describe('name spanning two lines', () => {
  it('keeps both lines in one name group', () => {
    const lines = [
      line('Молоко', [20, 100, 200, 30]),
      line('1 x 39.00', [600, 140, 250, 30]),
      line('39.00', [700, 180, 150, 30]),
      line('Хляб', [20, 240, 150, 30]),
      line('цельнозлак', [20, 272, 220, 30]),
      line('2 x 5.00', [600, 310, 250, 30]),
      line('10.00', [700, 350, 150, 30]),
    ];

    const result = parseReceiptStructure(lines);

    expect(result.associated).toHaveLength(2);
    expect(texts(result.associated[0].nameLines)).toEqual(['Молоко']);
    expect(texts(result.associated[1].nameLines)).toEqual([
      'Хляб',
      'цельнозлак',
    ]);
    // Frames preserved per line, not merged.
    expect(result.associated[1].nameLines[1].frame).toEqual(
      frame([20, 272, 220, 30])
    );
    expect(result.associated[1].row.expressions[0].text).toBe('2 x 5.00');
    expect(result.unassignedNames).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Ambiguous numeric value
// ---------------------------------------------------------------------------

describe('ambiguous numeric value', () => {
  it('keeps the ambiguous role without forcing price or quantity', () => {
    const lines = [
      line('Магазин', [100, 20, 300, 30]),
      line('Продукт А', [20, 100, 200, 30]),
      line('0.75', [700, 140, 150, 30]),
      line('Продукт Б', [20, 200, 200, 30]),
      line('2,5', [700, 240, 150, 30]),
      line('Продукт В', [20, 300, 200, 30]),
      line('5,50', [700, 340, 150, 30]),
      line('Край', [100, 500, 300, 30]),
    ];

    const result = parseReceiptStructure(lines);

    // Values preserved verbatim with their original ambiguous roles.
    const ambiguous = result.rows
      .flatMap((r) => r.expressions)
      .filter((e) => e.role === 'ambiguous');
    expect(ambiguous.map((e) => e.text)).toEqual(['0.75', '2,5']);
    // Readable decimals keep their minor amount for later inspection,
    // but no quantity is forced onto them.
    expect(ambiguous[0].minorAmount).toBe(75);
    expect(ambiguous[1].minorAmount).toBe(250);
    for (const expr of ambiguous) {
      expect(expr.scaledQuantity).toBeUndefined();
    }
    // "5,50" is an unambiguous amount and stays one.
    expect(
      result.rows
        .flatMap((r) => r.expressions)
        .find((e) => e.text === '5,50')
    ).toMatchObject({ role: 'amount', minorAmount: 550 });
  });
});

// ---------------------------------------------------------------------------
// Section with no extractable item names
// ---------------------------------------------------------------------------

describe('section with no extractable item names', () => {
  it('reports numeric rows but no associated names', () => {
    const lines = [
      line('Магазин', [100, 20, 300, 30]),
      line('1 x 39.00', [650, 100, 250, 30]),
      line('39.00', [700, 140, 150, 30]),
      line('2 x 5.00', [650, 200, 250, 30]),
      line('10.00', [700, 240, 150, 30]),
      line('Край', [100, 400, 300, 30]),
    ];

    const result = parseReceiptStructure(lines);

    // The section is detected, but contains only numeric lines.
    expect(result.section.region).not.toBeNull();
    expect(texts(result.section.includedLines)).toEqual([
      '1 x 39.00',
      '39.00',
      '2 x 5.00',
      '10.00',
    ]);
    expect(result.associated).toHaveLength(0);
    expect(result.unassignedNames).toHaveLength(0);
    // All rows exist and remain unassigned.
    expect(result.rows).toHaveLength(4);
    expect(result.unassignedRows).toEqual(result.rows);
  });
});

// ---------------------------------------------------------------------------
// Empty input
// ---------------------------------------------------------------------------

describe('empty input', () => {
  it('returns an empty structure without crashing', () => {
    const result = parseReceiptStructure([]);

    expect(result.section.region).toBeNull();
    expect(result.rows).toEqual([]);
    expect(result.associated).toEqual([]);
    expect(result.unassignedNames).toEqual([]);
    expect(result.unassignedRows).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Missing geometry
// ---------------------------------------------------------------------------

describe('missing geometry', () => {
  it('falls back to reading order and reports low confidence', () => {
    const lines = [
      bareLine('Магазин'),
      bareLine('Продукт А'),
      bareLine('12.00'),
      bareLine('Продукт Б'),
      bareLine('18.00'),
      bareLine('Продукт В'),
      bareLine('25.00'),
      bareLine('Край'),
    ];

    const result = parseReceiptStructure(lines);

    // The pipeline does not crash; geometry is honestly reported.
    expect(result.section.diagnostics.hasGeometry).toBe(false);
    expect(result.section.confidence).toBeLessThan(0.5);
    expect(result.section.region?.frame).toBeUndefined();
    // Reading-order rows, values preserved.
    expect(rowTexts(result.rows)).toEqual([['12.00'], ['18.00'], ['25.00']]);
    // Names without geometry cannot be placed, so they stay unassigned.
    expect(result.unassignedNames.map((u) => texts(u.lines))).toEqual([
      ['Продукт А'],
      ['Продукт Б'],
      ['Продукт В'],
    ]);
    expect(result.associated).toHaveLength(0);
    expect(result.unassignedRows).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// Lines outside the detected item section
// ---------------------------------------------------------------------------

describe('lines outside the detected item section', () => {
  it('never associates or rows lines outside the section', () => {
    const lines = [
      line('Магазин Продукти', [0, 20, 500, 30]),
      line('Молоко', [20, 100, 200, 30]),
      line('1 x 39.00', [600, 140, 250, 30]),
      line('39.00', [700, 180, 150, 30]),
      line('Хлеб', [20, 240, 150, 30]),
      line('2 x 5.00', [600, 280, 250, 30]),
      line('10.00', [700, 320, 150, 30]),
      line('Итого', [100, 400, 300, 30]),
      line('49.00', [700, 400, 150, 30]),
      line('Спа вам', [100, 500, 300, 30]),
    ];

    const result = parseReceiptStructure(lines);

    // Only section lines produced rows and associations.
    expect(texts(result.section.includedLines)).toEqual([
      'Молоко',
      '1 x 39.00',
      '39.00',
      'Хлеб',
      '2 x 5.00',
      '10.00',
    ]);
    expect(result.associated.map((a) => texts(a.nameLines))).toEqual([
      ['Молоко'],
      ['Хлеб'],
    ]);
    const allRowTexts = result.rows.flatMap((r) =>
      r.expressions.map((e) => e.text)
    );
    expect(allRowTexts).toEqual(['1 x 39.00', '39.00', '2 x 5.00', '10.00']);
    expect(allRowTexts).not.toContain('49.00');
    // Header and footer stayed excluded.
    expect(texts(result.section.excludedLines)).toContain('Магазин Продукти');
    expect(texts(result.section.excludedLines)).toContain('Итого');
    expect(texts(result.section.excludedLines)).toContain('Спа вам');
  });
});