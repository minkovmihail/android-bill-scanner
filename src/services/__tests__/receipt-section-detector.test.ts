/**
 * Tests for the receipt item-section detector.
 *
 * All receipts are synthetic: plain text plus bounding boxes in a
 * 1000x1000 coordinate space. No real receipt images, no semantic
 * keywords, no Latin-script assumptions (Cyrillic examples included).
 */
import {
  detectItemSection,
  classifyLineKind,
  isNumericToken,
  tokenize,
} from '@/services/receipt-section-detector';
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

function texts(lines: OcrLine[]): string[] {
  return lines.map((l) => l.text);
}

// ---------------------------------------------------------------------------
// Example A: conventional tabular receipt
// ---------------------------------------------------------------------------

describe('example A: conventional tabular receipt', () => {
  const lines: OcrLine[] = [
    line('Store name', [100, 20, 300, 30]),
    line('Address', [100, 60, 400, 25]),
    line('Date', [100, 95, 250, 25]),
    line('ITEM QTY PRICE', [100, 160, 800, 30], [
      { text: 'ITEM', frame: [100, 160, 60, 30] },
      { text: 'QTY', frame: [400, 160, 60, 30] },
      { text: 'PRICE', frame: [700, 160, 60, 30] },
    ]),
    line('Coffee 2 7.00', [100, 200, 800, 30], [
      { text: 'Coffee', frame: [100, 200, 80, 30] },
      { text: '2', frame: [400, 200, 30, 30] },
      { text: '7.00', frame: [700, 200, 60, 30] },
    ]),
    line('Tea 1 2.00', [100, 240, 800, 30], [
      { text: 'Tea', frame: [100, 240, 50, 30] },
      { text: '1', frame: [400, 240, 30, 30] },
      { text: '2.00', frame: [700, 240, 60, 30] },
    ]),
    line('Sandwich 1 5.50', [100, 280, 800, 30], [
      { text: 'Sandwich', frame: [100, 280, 100, 30] },
      { text: '1', frame: [400, 280, 30, 30] },
      { text: '5.50', frame: [700, 280, 60, 30] },
    ]),
    line('Payment details', [100, 400, 500, 30]),
    line('Card', [100, 440, 300, 30]),
    line('127.00', [700, 500, 150, 30], [
      { text: '127.00', frame: [700, 500, 150, 30] },
    ]),
  ];

  const result = detectItemSection(lines);

  it('selects the three item rows', () => {
    expect(result.region).not.toBeNull();
    expect(texts(result.includedLines)).toEqual([
      'Coffee 2 7.00',
      'Tea 1 2.00',
      'Sandwich 1 5.50',
    ]);
  });

  it('excludes the column header and the total', () => {
    expect(texts(result.excludedLines)).toContain('ITEM QTY PRICE');
    expect(texts(result.excludedLines)).toContain('127.00');
    expect(texts(result.excludedLines)).toContain('Store name');
    expect(texts(result.excludedLines)).toContain('Payment details');
  });

  it('bounds the region to the item rows', () => {
    expect(result.region?.startIndex).toBe(4);
    expect(result.region?.endIndex).toBe(6);
  });

  it('reports geometry and an aligned numeric column', () => {
    expect(result.diagnostics.hasGeometry).toBe(true);
    expect(result.diagnostics.hasAlignedNumericColumn).toBe(true);
  });

  it('confidently and unambiguously picks one region', () => {
    expect(result.diagnostics.candidateCount).toBe(1);
    expect(result.diagnostics.ambiguous).toBe(false);
    expect(result.alternatives).toHaveLength(0);
    expect(result.confidence).toBeGreaterThan(0.5);
  });
});

// ---------------------------------------------------------------------------
// Example B: Cyrillic names and numbers on separate lines
// ---------------------------------------------------------------------------

describe('example B: separate name and number lines (Cyrillic)', () => {
  const lines: OcrLine[] = [
    line('Лазаня "Болонезе"', [100, 100, 450, 30]),
    line('1 x 39.00', [650, 140, 250, 30], [
      { text: '1', frame: [650, 140, 20, 30] },
      { text: 'x', frame: [680, 140, 20, 30] },
      { text: '39.00', frame: [720, 140, 80, 30] },
    ]),
    line('39.00', [700, 180, 150, 30], [
      { text: '39.00', frame: [700, 180, 150, 30] },
    ]),
    line('Супа "Младо телешко"', [100, 240, 450, 30]),
    line('2 x 30.00', [650, 280, 250, 30], [
      { text: '2', frame: [650, 280, 20, 30] },
      { text: 'x', frame: [680, 280, 20, 30] },
      { text: '30.00', frame: [720, 280, 80, 30] },
    ]),
    line('60.00', [700, 320, 150, 30], [
      { text: '60.00', frame: [700, 320, 150, 30] },
    ]),
    line('Грeяно бяло вино', [100, 380, 450, 30]),
    line('1 x 15.00', [650, 420, 250, 30], [
      { text: '1', frame: [650, 420, 20, 30] },
      { text: 'x', frame: [680, 420, 20, 30] },
      { text: '15.00', frame: [720, 420, 80, 30] },
    ]),
    line('15.00', [700, 460, 150, 30], [
      { text: '15.00', frame: [700, 460, 150, 30] },
    ]),
    line('127.00', [100, 560, 300, 30], [
      { text: '127.00', frame: [100, 560, 300, 30] },
    ]),
    line('Payment information', [100, 600, 400, 30]),
  ];

  const result = detectItemSection(lines);

  it('selects all three item blocks including their names', () => {
    expect(texts(result.includedLines)).toEqual([
      'Лазаня "Болонезе"',
      '1 x 39.00',
      '39.00',
      'Супа "Младо телешко"',
      '2 x 30.00',
      '60.00',
      'Грeяно бяло вино',
      '1 x 15.00',
      '15.00',
    ]);
  });

  it('excludes the total and the payment footer', () => {
    expect(texts(result.excludedLines)).toContain('127.00');
    expect(texts(result.excludedLines)).toContain('Payment information');
  });

  it('covers the whole item block from the first name to the last amount', () => {
    expect(result.region?.startIndex).toBe(0);
    expect(result.region?.endIndex).toBe(8);
  });

  it('detects an aligned numeric column and is not ambiguous', () => {
    expect(result.diagnostics.hasAlignedNumericColumn).toBe(true);
    expect(result.diagnostics.ambiguous).toBe(false);
    expect(result.confidence).toBeGreaterThan(0.5);
  });
});

// ---------------------------------------------------------------------------
// Example C: no quantity column
// ---------------------------------------------------------------------------

describe('example C: no quantity column', () => {
  const lines: OcrLine[] = [
    line('Coffee 3.50', [100, 100, 300, 30], [
      { text: 'Coffee', frame: [100, 100, 100, 30] },
      { text: '3.50', frame: [700, 100, 80, 30] },
    ]),
    line('Tea 2.00', [100, 140, 300, 30], [
      { text: 'Tea', frame: [100, 140, 50, 30] },
      { text: '2.00', frame: [700, 140, 80, 30] },
    ]),
    line('Sandwich 5.50', [100, 180, 300, 30], [
      { text: 'Sandwich', frame: [100, 180, 110, 30] },
      { text: '5.50', frame: [700, 180, 80, 30] },
    ]),
    line('11.00', [100, 400, 300, 30], [
      { text: '11.00', frame: [100, 400, 300, 30] },
    ]),
  ];

  const result = detectItemSection(lines);

  it('selects the three item rows', () => {
    expect(texts(result.includedLines)).toEqual([
      'Coffee 3.50',
      'Tea 2.00',
      'Sandwich 5.50',
    ]);
  });

  it('excludes the total row', () => {
    expect(texts(result.excludedLines)).toContain('11.00');
  });

  it('is confident and unambiguous', () => {
    expect(result.diagnostics.ambiguous).toBe(false);
    expect(result.confidence).toBeGreaterThan(0.6);
  });
});

// ---------------------------------------------------------------------------
// Example D: large header and footer
// ---------------------------------------------------------------------------

describe('example D: large header and footer', () => {
  const lines: OcrLine[] = [
    line('Large business header', [100, 20, 800, 100]),
    line('Address and contact details', [100, 140, 500, 30]),
    line('Product A', [100, 300, 300, 30], [
      { text: 'Product A', frame: [100, 300, 150, 30] },
      { text: '12.00', frame: [700, 300, 100, 30] },
    ]),
    line('12.00', [700, 300, 150, 30], [
      { text: '12.00', frame: [700, 300, 150, 30] },
    ]),
    line('Product B', [100, 340, 300, 30], [
      { text: 'Product B', frame: [100, 340, 150, 30] },
      { text: '18.00', frame: [700, 340, 100, 30] },
    ]),
    line('18.00', [700, 340, 150, 30], [
      { text: '18.00', frame: [700, 340, 150, 30] },
    ]),
    line('Product C', [100, 380, 300, 30], [
      { text: 'Product C', frame: [100, 380, 150, 30] },
      { text: '25.00', frame: [700, 380, 100, 30] },
    ]),
    line('25.00', [700, 380, 150, 30], [
      { text: '25.00', frame: [700, 380, 150, 30] },
    ]),
    line('Large footer and payment information', [100, 600, 800, 100]),
  ];

  const result = detectItemSection(lines);

  it('selects the six item rows between header and footer', () => {
    expect(texts(result.includedLines)).toEqual([
      'Product A',
      '12.00',
      'Product B',
      '18.00',
      'Product C',
      '25.00',
    ]);
  });

  it('excludes the large header and footer', () => {
    expect(texts(result.excludedLines)).toContain(
      'Large business header'
    );
    expect(texts(result.excludedLines)).toContain(
      'Large footer and payment information'
    );
  });

  it('is confident and unambiguous', () => {
    expect(result.diagnostics.ambiguous).toBe(false);
    expect(result.confidence).toBeGreaterThan(0.6);
  });
});

// ---------------------------------------------------------------------------
// Example E: missing geometry (reading-order fallback)
// ---------------------------------------------------------------------------

describe('example E: missing geometry', () => {
  const lines: OcrLine[] = [
    bareLine('Store name'),
    bareLine('Date'),
    bareLine('Product A'),
    bareLine('12.00'),
    bareLine('Product B'),
    bareLine('18.00'),
    bareLine('Product C'),
    bareLine('25.00'),
    bareLine('Payment information'),
  ];

  const result = detectItemSection(lines);

  it('selects the item rows in reading order', () => {
    expect(texts(result.includedLines)).toEqual([
      'Product A',
      '12.00',
      'Product B',
      '18.00',
      'Product C',
      '25.00',
    ]);
  });

  it('excludes the header and footer lines', () => {
    expect(texts(result.excludedLines)).toContain('Store name');
    expect(texts(result.excludedLines)).toContain('Date');
    expect(texts(result.excludedLines)).toContain('Payment information');
  });

  it('reports missing geometry and low confidence', () => {
    expect(result.diagnostics.hasGeometry).toBe(false);
    expect(result.region?.frame).toBeUndefined();
    expect(result.confidence).toBeLessThan(0.5);
  });
});

// ---------------------------------------------------------------------------
// Example F: noisy OCR with split / inconsistent decimals
// ---------------------------------------------------------------------------

describe('example F: noisy OCR', () => {
  const lines: OcrLine[] = [
    line('Store name', [100, 20, 300, 30]),
    line('123456789', [100, 60, 200, 30], [
      { text: '123456789', frame: [100, 60, 200, 30] },
    ]),
    line('Product A', [100, 180, 350, 30]),
    line('1 x 12 .00', [650, 180, 250, 30], [
      { text: '1', frame: [650, 180, 20, 30] },
      { text: 'x', frame: [680, 180, 20, 30] },
      { text: '12', frame: [710, 180, 30, 30] },
      { text: '.00', frame: [745, 180, 35, 30] },
    ]),
    line('12.00', [700, 220, 150, 30], [
      { text: '12.00', frame: [700, 220, 150, 30] },
    ]),
    line('Product B', [100, 290, 350, 30]),
    line('2 x 9,50', [650, 290, 250, 30], [
      { text: '2', frame: [650, 290, 20, 30] },
      { text: 'x', frame: [680, 290, 20, 30] },
      { text: '9,50', frame: [710, 290, 60, 30] },
    ]),
    line('19,00', [700, 330, 150, 30], [
      { text: '19,00', frame: [700, 330, 150, 30] },
    ]),
    line('Payment reference 123456', [100, 500, 500, 30]),
  ];

  const result = detectItemSection(lines);

  it('selects the two item blocks despite split decimals', () => {
    // The detector treats the receipt as two plausible item blocks
    // (Product A group and Product B group), so ambiguity is expected.
    // The primary region is the first block; the second is an alternative.
    expect(texts(result.includedLines)).toEqual([
      'Product A',
      '1 x 12 .00',
      '12.00',
    ]);
    expect(result.diagnostics.ambiguous).toBe(true);
    expect(result.alternatives).toHaveLength(1);
    expect(texts(result.alternatives[0] && lines.slice(result.alternatives[0].startIndex, result.alternatives[0].endIndex + 1))).toEqual([
      'Product B',
      '2 x 9,50',
      '19,00',
    ]);
  });

  it('excludes the store name, phone number and payment reference', () => {
    expect(texts(result.excludedLines)).toContain('Store name');
    expect(texts(result.excludedLines)).toContain('123456789');
    expect(texts(result.excludedLines)).toContain(
      'Payment reference 123456'
    );
  });

  it('drops the isolated phone number as a candidate', () => {
    // 123456789 sits far above the items and forms its own cluster, which
    // is dropped for having a single numeric row.
    expect(result.diagnostics.candidateCount).toBe(2);
    // The item rows share a numeric column (amounts on the right).
    expect(result.diagnostics.hasAlignedNumericColumn).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------

describe('edge cases', () => {
  it('returns an empty result for no lines', () => {
    const result = detectItemSection([]);
    expect(result.region).toBeNull();
    expect(result.includedLines).toHaveLength(0);
    expect(result.excludedLines).toHaveLength(0);
    expect(result.confidence).toBe(0);
    expect(result.diagnostics).toMatchObject({
      hasGeometry: false,
      hasWords: false,
      candidateCount: 0,
    });
  });

  it('returns null region when nothing is item-like', () => {
    const lines = [
      line('Store name', [100, 20, 300, 30]),
      line('Address', [100, 60, 400, 25]),
      line('Thank you', [100, 600, 300, 30]),
    ];
    const result = detectItemSection(lines);
    expect(result.region).toBeNull();
    expect(result.includedLines).toHaveLength(0);
    expect(texts(result.excludedLines)).toEqual([
      'Store name',
      'Address',
      'Thank you',
    ]);
    expect(result.confidence).toBe(0);
  });

  it('detects nothing for a single numeric row (totals are not items)', () => {
    const lines = [
      line('Store name', [100, 20, 300, 30]),
      line('Total', [100, 60, 300, 30]),
      line('99.99', [700, 60, 150, 30], [
        { text: '99.99', frame: [700, 60, 150, 30] },
      ]),
    ];
    const result = detectItemSection(lines);
    expect(result.region).toBeNull();
    expect(result.diagnostics.candidateCount).toBe(0);
  });

  it('handles a receipt with only two item rows (minimum repetition)', () => {
    const lines = [
      line('Milk 3.00', [100, 100, 300, 30], [
        { text: 'Milk', frame: [100, 100, 60, 30] },
        { text: '3.00', frame: [700, 100, 60, 30] },
      ]),
      line('Bread 2.00', [100, 140, 300, 30], [
        { text: 'Bread', frame: [100, 140, 70, 30] },
        { text: '2.00', frame: [700, 140, 60, 30] },
      ]),
    ];
    const result = detectItemSection(lines);
    expect(texts(result.includedLines)).toEqual(['Milk 3.00', 'Bread 2.00']);
    expect(result.confidence).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Invariants
// ---------------------------------------------------------------------------

describe('invariants', () => {
  const lines: OcrLine[] = [
    line('Store name', [100, 20, 300, 30]),
    line('ITEM QTY PRICE', [100, 160, 800, 30], [
      { text: 'ITEM', frame: [100, 160, 60, 30] },
      { text: 'QTY', frame: [400, 160, 60, 30] },
      { text: 'PRICE', frame: [700, 160, 60, 30] },
    ]),
    line('Coffee 2 7.00', [100, 200, 800, 30], [
      { text: 'Coffee', frame: [100, 200, 80, 30] },
      { text: '2', frame: [400, 200, 30, 30] },
      { text: '7.00', frame: [700, 200, 60, 30] },
    ]),
    line('Tea 1 2.00', [100, 240, 800, 30], [
      { text: 'Tea', frame: [100, 240, 50, 30] },
      { text: '1', frame: [400, 240, 30, 30] },
      { text: '2.00', frame: [700, 240, 60, 30] },
    ]),
    line('127.00', [700, 500, 150, 30], [
      { text: '127.00', frame: [700, 500, 150, 30] },
    ]),
  ];

  it('never modifies or discards the original lines', () => {
    const before = [...lines];
    const result = detectItemSection(lines);

    // Input array untouched.
    expect(lines).toEqual(before);
    expect(lines[2]).toBe(before[2]);

    // Included + excluded cover every line, in reading order, same refs.
    const combined = [...result.includedLines, ...result.excludedLines].sort(
      (a, b) => lines.indexOf(a) - lines.indexOf(b)
    );
    expect(combined).toHaveLength(lines.length);
    expect(combined.map((l) => lines.indexOf(l))).toEqual([
      ...lines.keys(),
    ]);
    // Same object references, not copies.
    for (const includedLine of result.includedLines) {
      expect(lines).toContain(includedLine);
    }
  });

  it('includes lines in reading order', () => {
    const result = detectItemSection(lines);
    const indexes = result.includedLines.map((l) => lines.indexOf(l));
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
  });

  it('region frame encloses every included line', () => {
    const result = detectItemSection(lines);
    expect(result.region?.frame).toBeDefined();
    const f = result.region!.frame!;
    for (const l of result.includedLines) {
      expect(l.frame.x).toBeGreaterThanOrEqual(f.x);
      expect(l.frame.y).toBeGreaterThanOrEqual(f.y);
      expect(l.frame.x + l.frame.width).toBeLessThanOrEqual(
        f.x + f.width
      );
      expect(l.frame.y + l.frame.height).toBeLessThanOrEqual(
        f.y + f.height
      );
    }
  });

  it('confidence stays within [0, 1]', () => {
    const cases: OcrLine[][] = [
      [],
      [bareLine('x')],
      lines,
      [bareLine('a'), bareLine('1'), bareLine('b'), bareLine('2')],
    ];
    for (const c of cases) {
      const r = detectItemSection(c);
      expect(r.confidence).toBeGreaterThanOrEqual(0);
      expect(r.confidence).toBeLessThanOrEqual(1);
    }
  });

  it('diagnostics describe the input', () => {
    const result = detectItemSection(lines);
    expect(result.diagnostics.hasWords).toBe(true);
    expect(result.diagnostics.numericLineCount).toBe(3);
    expect(result.diagnostics.medianLineGap).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Ambiguity
// ---------------------------------------------------------------------------

describe('ambiguity', () => {
  // Two visually distinct item blocks with the same structure and rhythm.
  const lines: OcrLine[] = [
    line('Store name', [100, 20, 300, 30]),
    line('Item A1 1.00', [100, 200, 300, 30], [
      { text: 'Item', frame: [100, 200, 60, 30] },
      { text: 'A1', frame: [100, 200, 60, 30] },
      { text: '1.00', frame: [700, 200, 60, 30] },
    ]),
    line('Item A2 2.00', [100, 240, 300, 30], [
      { text: 'Item', frame: [100, 240, 60, 30] },
      { text: 'A2', frame: [100, 240, 60, 30] },
      { text: '2.00', frame: [700, 240, 60, 30] },
    ]),
    line('Divider', [100, 400, 300, 30]),
    line('Item B1 3.00', [100, 500, 300, 30], [
      { text: 'Item', frame: [100, 500, 60, 30] },
      { text: 'B1', frame: [100, 500, 60, 30] },
      { text: '3.00', frame: [700, 500, 60, 30] },
    ]),
    line('Item B2 4.00', [100, 540, 300, 30], [
      { text: 'Item', frame: [100, 540, 60, 30] },
      { text: 'B2', frame: [100, 540, 60, 30] },
      { text: '4.00', frame: [700, 540, 60, 30] },
    ]),
  ];

  const result = detectItemSection(lines);

  it('flags the competing blocks as ambiguous', () => {
    expect(result.diagnostics.ambiguous).toBe(true);
    expect(result.diagnostics.candidateCount).toBe(2);
    expect(result.alternatives).toHaveLength(1);
  });

  it('lowers confidence when ambiguous', () => {
    expect(result.confidence).toBeLessThan(0.6);
  });

  it('still selects one primary region in reading order', () => {
    expect(result.region).not.toBeNull();
    expect(result.region!.startIndex).toBeLessThan(result.region!.endIndex);
    // The selected region is the first block (higher score by tie-break).
    expect(result.region!.startIndex).toBeLessThan(
      result.alternatives[0].startIndex
    );
  });
});

// ---------------------------------------------------------------------------
// One-item receipts: lone text row above a numeric cluster
// ---------------------------------------------------------------------------

describe('one-item receipt: name above numeric rows', () => {
  const lines: OcrLine[] = [
    line('Store name', [100, 20, 300, 30]),
    line('Organic Coffee Beans', [100, 200, 300, 30]),
    line('1 x 45.00', [600, 240, 300, 30], [
      { text: '1', frame: [600, 240, 20, 30] },
      { text: 'x', frame: [630, 240, 20, 30] },
      { text: '45.00', frame: [660, 240, 80, 30] },
    ]),
    line('45.00', [680, 280, 120, 30], [
      { text: '45.00', frame: [680, 280, 120, 30] },
    ]),
    line('Payment information', [100, 400, 400, 30]),
  ];

  const result = detectItemSection(lines);

  it('includes the item name with its numeric rows', () => {
    expect(texts(result.includedLines)).toEqual([
      'Organic Coffee Beans',
      '1 x 45.00',
      '45.00',
    ]);
  });

  it('excludes the store header and the payment footer', () => {
    expect(texts(result.excludedLines)).toContain('Store name');
    expect(texts(result.excludedLines)).toContain('Payment information');
  });
});

describe('one-item receipt: header above is not the item name', () => {
  const lines: OcrLine[] = [
    line('Store name', [100, 20, 300, 30]),
    line('ITEM QTY PRICE', [100, 160, 800, 30], [
      { text: 'ITEM', frame: [100, 160, 60, 30] },
      { text: 'QTY', frame: [400, 160, 60, 30] },
      { text: 'PRICE', frame: [700, 160, 60, 30] },
    ]),
    line('Organic Coffee Beans', [100, 200, 300, 30]),
    line('1 x 45.00', [600, 240, 300, 30], [
      { text: '1', frame: [600, 240, 20, 30] },
      { text: 'x', frame: [630, 240, 20, 30] },
      { text: '45.00', frame: [660, 240, 80, 30] },
    ]),
    line('45.00', [680, 280, 120, 30], [
      { text: '45.00', frame: [680, 280, 120, 30] },
    ]),
  ];

  const result = detectItemSection(lines);

  it('keeps the column header out of the item region', () => {
    expect(texts(result.includedLines)).toEqual([
      'Organic Coffee Beans',
      '1 x 45.00',
      '45.00',
    ]);
    expect(texts(result.excludedLines)).toContain('ITEM QTY PRICE');
  });
});

describe('one-item receipt: footer below stays excluded', () => {
  const lines: OcrLine[] = [
    line('Store name', [100, 20, 300, 30]),
    line('Organic Coffee Beans', [100, 200, 300, 30]),
    line('1 x 45.00', [600, 240, 300, 30], [
      { text: '1', frame: [600, 240, 20, 30] },
      { text: 'x', frame: [630, 240, 20, 30] },
      { text: '45.00', frame: [660, 240, 80, 30] },
    ]),
    line('45.00', [680, 280, 120, 30], [
      { text: '45.00', frame: [680, 280, 120, 30] },
    ]),
    line('Thank you for your visit', [100, 340, 500, 30]),
  ];

  const result = detectItemSection(lines);

  it('ends the region at the numeric rows', () => {
    expect(texts(result.includedLines)).toEqual([
      'Organic Coffee Beans',
      '1 x 45.00',
      '45.00',
    ]);
    expect(texts(result.excludedLines)).toContain(
      'Thank you for your visit'
    );
  });
});

describe('multi-item receipts are unchanged', () => {
  it('still detects three items with separate name lines', () => {
    const lines: OcrLine[] = [
      line('Лазаня "Болонезе"', [100, 100, 450, 30]),
      line('1 x 39.00', [650, 140, 250, 30], [
        { text: '1', frame: [650, 140, 20, 30] },
        { text: 'x', frame: [680, 140, 20, 30] },
        { text: '39.00', frame: [720, 140, 80, 30] },
      ]),
      line('39.00', [700, 180, 150, 30], [
        { text: '39.00', frame: [700, 180, 150, 30] },
      ]),
      line('Супа "Младо телешко"', [100, 240, 450, 30]),
      line('2 x 30.00', [650, 280, 250, 30], [
        { text: '2', frame: [650, 280, 20, 30] },
        { text: 'x', frame: [680, 280, 20, 30] },
        { text: '30.00', frame: [720, 280, 80, 30] },
      ]),
      line('60.00', [700, 320, 150, 30], [
        { text: '60.00', frame: [700, 320, 150, 30] },
      ]),
      line('Грeяно бяло вино', [100, 380, 450, 30]),
      line('1 x 15.00', [650, 420, 250, 30], [
        { text: '1', frame: [650, 420, 20, 30] },
        { text: 'x', frame: [680, 420, 20, 30] },
        { text: '15.00', frame: [720, 420, 80, 30] },
      ]),
      line('15.00', [700, 460, 150, 30], [
        { text: '15.00', frame: [700, 460, 150, 30] },
      ]),
      line('127.00', [100, 560, 300, 30], [
        { text: '127.00', frame: [100, 560, 300, 30] },
      ]),
      line('Payment information', [100, 600, 400, 30]),
    ];

    const result = detectItemSection(lines);

    expect(texts(result.includedLines)).toEqual([
      'Лазаня "Болонезе"',
      '1 x 39.00',
      '39.00',
      'Супа "Младо телешко"',
      '2 x 30.00',
      '60.00',
      'Грeяно бяло вино',
      '1 x 15.00',
      '15.00',
    ]);
    expect(result.region?.startIndex).toBe(0);
    expect(result.region?.endIndex).toBe(8);
    expect(texts(result.excludedLines)).toContain('127.00');
    expect(texts(result.excludedLines)).toContain('Payment information');
  });
});

describe('ambiguous geometry stays conservative', () => {
  it('drops a lone text row when the rhythm is unproven', () => {
    // Two numeric rows only: a single numeric gap cannot corroborate an
    // item-row rhythm, so the lone text row above them is not claimed as
    // an item name.
    const lines: OcrLine[] = [
      line('Some header text', [100, 100, 300, 30]),
      line('12.00', [700, 200, 100, 30], [
        { text: '12.00', frame: [700, 200, 100, 30] },
      ]),
      line('18.00', [700, 240, 100, 30], [
        { text: '18.00', frame: [700, 240, 100, 30] },
      ]),
    ];

    const result = detectItemSection(lines);

    expect(texts(result.includedLines)).toEqual(['12.00', '18.00']);
    expect(texts(result.excludedLines)).toContain('Some header text');
  });

  it('drops a lone text row separated by a header-sized gap', () => {
    // The text row sits far above the numeric rhythm, like a detached
    // header: not enough geometric evidence to attach it to the cluster.
    const lines: OcrLine[] = [
      line('Store name', [100, 20, 300, 30]),
      line('Detached text row', [100, 60, 300, 30]),
      line('Coffee 1 7.00', [100, 300, 300, 30], [
        { text: 'Coffee', frame: [100, 300, 80, 30] },
        { text: '1', frame: [400, 300, 30, 30] },
        { text: '7.00', frame: [700, 300, 60, 30] },
      ]),
      line('7.00', [700, 340, 100, 30], [
        { text: '7.00', frame: [700, 340, 100, 30] },
      ]),
      line('Tea 1 2.00', [100, 380, 300, 30], [
        { text: 'Tea', frame: [100, 380, 50, 30] },
        { text: '1', frame: [400, 380, 30, 30] },
        { text: '2.00', frame: [700, 380, 60, 30] },
      ]),
    ];

    const result = detectItemSection(lines);

    expect(texts(result.includedLines)).toEqual([
      'Coffee 1 7.00',
      '7.00',
      'Tea 1 2.00',
    ]);
    expect(texts(result.excludedLines)).toContain('Detached text row');
  });
});

// ---------------------------------------------------------------------------
// Tokenization helpers
// ---------------------------------------------------------------------------

describe('token helpers', () => {
  it('tokenize splits on whitespace', () => {
    expect(tokenize('  a  b\tc\n ')).toEqual(['a', 'b', 'c']);
    expect(tokenize('')).toEqual([]);
  });

  it('isNumericToken accepts decimal separators', () => {
    expect(isNumericToken('12.00')).toBe(true);
    expect(isNumericToken('9,50')).toBe(true);
    expect(isNumericToken('123456789')).toBe(true);
    expect(isNumericToken('1.234,56')).toBe(true);
    expect(isNumericToken('.00')).toBe(false);
    expect(isNumericToken('12 x')).toBe(false);
    expect(isNumericToken('Product')).toBe(false);
  });

  it('classifyLineKind counts numeric tokens', () => {
    expect(classifyLineKind('')).toBe('empty');
    expect(classifyLineKind('Store name')).toBe('text');
    expect(classifyLineKind('39.00')).toBe('numeric');
    expect(classifyLineKind('1 x 39.00')).toBe('mixed');
  });

  it('no keyword dependency: identical layouts behave identically', () => {
    // The same layout with Latin text and with Cyrillic text produces the
    // same structural result — the detector never reads the words.
    const latin: OcrLine[] = [
      line('Milk 1.00', [100, 100, 300, 30], [
        { text: 'Milk', frame: [100, 100, 60, 30] },
        { text: '1.00', frame: [700, 100, 60, 30] },
      ]),
      line('Bread 2.00', [100, 140, 300, 30], [
        { text: 'Bread', frame: [100, 140, 70, 30] },
        { text: '2.00', frame: [700, 140, 60, 30] },
      ]),
      line('Cheese 3.00', [100, 180, 300, 30], [
        { text: 'Cheese', frame: [100, 180, 80, 30] },
        { text: '3.00', frame: [700, 180, 60, 30] },
      ]),
    ];
    const cyrillic: OcrLine[] = [
      line('Мляко 1.00', [100, 100, 300, 30], [
        { text: 'Мляко', frame: [100, 100, 60, 30] },
        { text: '1.00', frame: [700, 100, 60, 30] },
      ]),
      line('Хляб 2.00', [100, 140, 300, 30], [
        { text: 'Хляб', frame: [100, 140, 70, 30] },
        { text: '2.00', frame: [700, 140, 60, 30] },
      ]),
      line('Сирене 3.00', [100, 180, 300, 30], [
        { text: 'Сирене', frame: [100, 180, 80, 30] },
        { text: '3.00', frame: [700, 180, 60, 30] },
      ]),
    ];
    const a = detectItemSection(latin);
    const b = detectItemSection(cyrillic);
    expect(a.includedLines.map((l) => l.frame.y)).toEqual(
      b.includedLines.map((l) => l.frame.y)
    );
    expect(a.region).toEqual(b.region);
  });
});