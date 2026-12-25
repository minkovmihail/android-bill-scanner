import {
  computeNameCropRect,
  findNameCropRect,
  frameExtent,
  groupWordsByX,
  parseReceipt,
  type OcrElement,
} from '@/domain/receipt-parser';

// Silence the parser's row debug output during tests.
beforeAll(() => {
  jest
    .spyOn(console, 'log')
    .mockImplementation(() => {});
});

afterAll(() => {
  jest.restoreAllMocks();
});

/** Builds an OCR word with a frame. */
function word(
  text: string,
  x: number,
  y: number,
  width: number,
  height = 20
): OcrElement {
  return { text, frame: { x, y, width, height } };
}

/**
 * Builds a minimal OCR block with a single line containing the given
 * words.
 */
function block(lines: {
  text: string;
  y: number;
  words: OcrElement[];
}[]) {
  return {
    text: lines.map((l) => l.text).join('\n'),
    frame: {
      x: 0,
      y: lines[0].y,
      width: 1000,
      height: lines.length * 40,
    },
    lines: lines.map((l) => ({
      text: l.text,
      frame: {
        x: Math.min(...l.words.map((w) => w.frame.x)),
        y: l.y,
        width:
          Math.max(...l.words.map((w) => w.frame.x + w.frame.width)) -
          Math.min(...l.words.map((w) => w.frame.x)),
        height: 20,
      },
      elements: l.words,
    })),
  };
}

/**
 * A typical Latin receipt row: name, then unit price, quantity, total.
 * "Coffee 12.50 2.00 25.00"
 */
function latinRow(y: number) {
  const words = [
    word('Coffee', 10, y, 80),
    word('12.50', 300, y, 60),
    word('2.00', 420, y, 50),
    word('25.00', 540, y, 60),
  ];
  return {
    text: words.map((w) => w.text).join(' '),
    y,
    words,
  };
}

describe('groupWordsByX', () => {
  it('groups words into separate horizontal columns', () => {
    const groups = groupWordsByX([
      word('Coffee', 10, 0, 80),
      word('Latte', 10, 30, 80),
      word('12.50', 300, 0, 60),
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0].map((w) => w.text)).toEqual([
      'Coffee',
      'Latte',
    ]);
    expect(groups[1].map((w) => w.text)).toEqual(['12.50']);
  });

  it('merges touching/overlapping words into one group', () => {
    const groups = groupWordsByX([
      word('Coff', 10, 0, 40),
      word('ee', 50, 0, 40), // starts exactly at previous right edge
      word('Latte', 10, 30, 80), // different y, same column
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(3);
  });

  it('returns groups sorted left to right', () => {
    const groups = groupWordsByX([
      word('9.99', 500, 0, 50),
      word('Coffee', 10, 0, 80),
      word('2.00', 420, 0, 50),
    ]);

    expect(groups.map((g) => g[0].frame.x)).toEqual([10, 420, 500]);
  });

  it('handles an empty word list', () => {
    expect(groupWordsByX([])).toEqual([]);
  });
});

describe('findNameCropRect', () => {
  it('returns the union of word frames left of the numeric column', () => {
    const rect = findNameCropRect([
      word('Coffee', 10, 100, 80),
      word('Beans', 10, 100, 80), // same column, different row fragment
      word('12.50', 300, 100, 60),
      word('25.00', 540, 100, 60),
    ]);

    expect(rect).toEqual({
      x: 10,
      y: 100,
      width: 80, // 10..90
      height: 20,
    });
  });

  it('spans the full vertical range of the name words', () => {
    const rect = findNameCropRect([
      word('Coffee', 10, 100, 80),
      word('Beans', 10, 130, 80),
      word('12.50', 300, 100, 60),
    ]);

    expect(rect).not.toBeNull();
    expect(rect!.y).toBe(100);
    expect(rect!.height).toBe(50); // 100..150
  });

  it('finds the boundary at the first numeric group, skipping non-numeric ones', () => {
    // "Special" (non-numeric) then "12.50": boundary is 12.50, name
    // includes "Special".
    const rect = findNameCropRect([
      word('Special', 10, 0, 90),
      word('12.50', 300, 0, 60),
    ]);

    expect(rect).toEqual({ x: 10, y: 0, width: 90, height: 20 });
  });

  it('returns null when there are no numeric words', () => {
    expect(
      findNameCropRect([
        word('Coffee', 10, 0, 80),
        word('Latte', 10, 30, 80),
      ])
    ).toBeNull();
  });

  it('returns null when the numeric column starts the row (no name words)', () => {
    expect(
      findNameCropRect([
        word('12.50', 300, 0, 60),
        word('2.00', 420, 0, 50),
        word('25.00', 540, 0, 60),
      ])
    ).toBeNull();
  });

  it('returns null for an empty word list', () => {
    expect(findNameCropRect([])).toBeNull();
  });

  it('treats integers as numeric boundary tokens', () => {
    const rect = findNameCropRect([
      word('Soup', 10, 0, 60),
      word('7', 300, 0, 20), // quantity without decimals
      word('4.90', 400, 0, 50),
    ]);

    expect(rect).toEqual({ x: 10, y: 0, width: 60, height: 20 });
  });
});

describe('computeNameCropRect', () => {
  it('adds padding around the rectangle', () => {
    const crop = computeNameCropRect(
      { x: 100, y: 200, width: 80, height: 30 },
      8,
      1000,
      1000
    );

    expect(crop).toEqual({
      originX: 92,
      originY: 192,
      width: 96, // 80 + 2*8
      height: 46, // 30 + 2*8
    });
  });

  it('clamps origin to zero when padding would go negative', () => {
    const crop = computeNameCropRect(
      { x: 2, y: 3, width: 50, height: 20 },
      8,
      1000,
      1000
    );

    expect(crop).toEqual({
      originX: 0,
      originY: 0,
      width: 60, // clamped: 0..58+2 => right = 2+50+8 = 60
      height: 31, // bottom = 3+20+8 = 31
    });
  });

  it('clamps right/bottom to the image dimensions', () => {
    const crop = computeNameCropRect(
      { x: 900, y: 950, width: 80, height: 30 },
      8,
      1000,
      1000
    );

    // right = min(1000, 900+80+8) = 988 -> width = 988 - 892 = 96
    // bottom = min(1000, 950+30+8) = 988 -> height = 988 - 942 = 46
    expect(crop).toEqual({
      originX: 892,
      originY: 942,
      width: 96,
      height: 46,
    });
  });

  it('returns undefined when nothing remains after clamping', () => {
    // Rectangle fully outside the image after clamping.
    expect(
      computeNameCropRect(
        { x: 2000, y: 2000, width: 50, height: 20 },
        8,
        1000,
        1000
      )
    ).toBeUndefined();
  });
});

describe('frameExtent', () => {
  it('computes the max right/bottom across blocks and lines', () => {
    const extent = frameExtent([
      {
        frame: { x: 0, y: 0, width: 500, height: 100 },
        lines: [{ frame: { x: 10, y: 10, width: 100, height: 20 } }],
      },
      {
        frame: { x: 0, y: 100, width: 800, height: 200 },
        lines: [
          { frame: { x: 10, y: 110, width: 600, height: 20 } },
          { frame: { x: 700, y: 250, width: 90, height: 20 } },
        ],
      },
    ]);

    expect(extent).toEqual({ width: 800, height: 300 });
  });

  it('returns zeros for no blocks', () => {
    expect(frameExtent([])).toEqual({ width: 0, height: 0 });
  });
});

describe('parseReceipt', () => {
  it('extracts a Latin item row with correct values', () => {
    const { items, nameCrops } = parseReceipt([
      block([latinRow(100)]),
    ]);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: '0',
      name: 'Coffee',
      unitPriceMinor: 1250,
      receiptQuantity: 2000,
      payableQuantity: 0,
    });
    expect(items[0].nameImageUri).toBeUndefined();
    expect(nameCrops.size).toBe(0);
  });

  it('keeps a row with a non-Latin name and records its crop rect', () => {
    const words = [
      word('Кофе', 10, 100, 80), // Cyrillic: no Latin letters
      word('12.50', 300, 100, 60),
      word('2.00', 420, 100, 50),
      word('25.00', 540, 100, 60),
    ];

    const { items, nameCrops } = parseReceipt([
      block([
        {
          text: words.map((w) => w.text).join(' '),
          y: 100,
          words,
        },
      ]),
    ]);

    expect(items).toHaveLength(1);
    expect(items[0].name).toBe('Кофе');
    expect(items[0].unitPriceMinor).toBe(1250);
    expect(items[0].receiptQuantity).toBe(2000);
    expect(items[0].payableQuantity).toBe(0);
    expect(items[0].nameImageUri).toBeUndefined();

    // The crop rect covers the name words only.
    expect(nameCrops.get('0')).toEqual({
      x: 10,
      y: 100,
      width: 80,
      height: 20,
    });
  });

  it('drops rows with fewer than three numeric columns', () => {
    const words = [
      word('Coffee', 10, 0, 80),
      word('12.50', 300, 0, 60),
    ];

    const { items } = parseReceipt([
      block([{ text: 'Coffee 12.50', y: 0, words }]),
    ]);

    expect(items).toHaveLength(0);
  });

  it('drops header-like rows (ignored words)', () => {
    const words = [
      word('Item', 10, 0, 40),
      word('Price', 200, 0, 50),
      word('Qty', 350, 0, 40),
      word('Total', 500, 0, 50),
    ];

    const { items } = parseReceipt([
      block([{ text: 'Item Price Qty Total', y: 0, words }]),
    ]);

    expect(items).toHaveLength(0);
  });

  it('normalizes split decimals like "330 .00"', () => {
    // Row text "Coffee 12 .50 2.00 25.00": the split "12 .50" is
    // normalized to "12.50", but the string-level name extraction now
    // happens before normalization... verify via full parse.
    const words = [
      word('Coffee', 10, 0, 80),
      word('12', 300, 0, 30),
      word('.50', 335, 0, 35),
      word('2.00', 420, 0, 50),
      word('25.00', 540, 0, 60),
    ];

    const { items } = parseReceipt([
      block([
        {
          text: 'Coffee 12 .50 2.00 25.00',
          y: 0,
          words,
        },
      ]),
    ]);

    expect(items).toHaveLength(1);
    expect(items[0].name).toBe('Coffee');
    // 12.50 * 2.00 == 25.00, no correction needed.
    expect(items[0].unitPriceMinor).toBe(1250);
    expect(items[0].receiptQuantity).toBe(2000);
  });

  it('corrects the unit price when OCR values disagree', () => {
    // Price 12.50 x 2.00 = 25.00 expected, but total says 30.00.
    const words = [
      word('Coffee', 10, 0, 80),
      word('12.50', 300, 0, 60),
      word('2.00', 420, 0, 50),
      word('30.00', 540, 0, 60),
    ];

    const { items } = parseReceipt([
      block([
        { text: 'Coffee 12.50 2.00 30.00', y: 0, words },
      ]),
    ]);

    expect(items).toHaveLength(1);
    // Corrected price: 30.00 / 2.00 = 15.00 -> 1500 minor units.
    expect(items[0].unitPriceMinor).toBe(1500);
    expect(items[0].receiptQuantity).toBe(2000);
  });

  it('drops rows with non-positive quantity', () => {
    const words = [
      word('Coffee', 10, 0, 80),
      word('12.50', 300, 0, 60),
      word('0.00', 420, 0, 50),
      word('0.00', 540, 0, 60),
    ];

    const { items } = parseReceipt([
      block([
        { text: 'Coffee 12.50 0.00 0.00', y: 0, words },
      ]),
    ]);

    expect(items).toHaveLength(0);
  });

  it('parses multiple rows and keeps per-item crop rects', () => {
    const latin = latinRow(100);
    const cyrillicWords = [
      word('Кофе', 10, 200, 80),
      word('9.00', 300, 200, 60),
      word('1.00', 420, 200, 50),
      word('9.00', 540, 200, 60),
    ];
    const cyrillic = {
      text: cyrillicWords.map((w) => w.text).join(' '),
      y: 200,
      words: cyrillicWords,
    };

    const { items, nameCrops } = parseReceipt([
      block([latin, cyrillic]),
    ]);

    expect(items).toHaveLength(2);
    expect(items[0].name).toBe('Coffee');
    expect(items[1].name).toBe('Кофе');
    expect(nameCrops.has(items[0].id)).toBe(false);
    expect(nameCrops.has(items[1].id)).toBe(true);
  });

  it('groups lines into visual rows by vertical proximity', () => {
    // Two OCR lines that belong to the same visual row (e.g. name and
    // price read as separate lines).
    const nameWords = [word('Coffee', 10, 100, 80)];
    const numWords = [
      word('12.50', 300, 100, 60),
      word('2.00', 420, 100, 50),
      word('25.00', 540, 100, 60),
    ];

    const { items } = parseReceipt([
      {
        text: 'Coffee 12.50 2.00 25.00',
        frame: { x: 0, y: 100, width: 700, height: 20 },
        lines: [
          {
            text: 'Coffee',
            frame: { x: 10, y: 100, width: 80, height: 20 },
            elements: nameWords,
          },
          {
            text: '12.50 2.00 25.00',
            frame: { x: 300, y: 100, width: 300, height: 20 },
            elements: numWords,
          },
        ],
      },
    ]);

    expect(items).toHaveLength(1);
    expect(items[0].name).toBe('Coffee');
    expect(items[0].unitPriceMinor).toBe(1250);
  });

  it('handles lines without word elements (no crop derivation)', () => {
    const { items, nameCrops } = parseReceipt([
      {
        text: 'Кофе 12.50 2.00 25.00',
        frame: { x: 0, y: 100, width: 700, height: 20 },
        lines: [
          {
            text: 'Кофе 12.50 2.00 25.00',
            frame: { x: 10, y: 100, width: 600, height: 20 },
            elements: [],
          },
        ],
      },
    ]);

    // Item is kept (numbers valid), name unusable, no crop derivable.
    expect(items).toHaveLength(1);
    expect(items[0].name).toBe('Кофе');
    expect(nameCrops.size).toBe(0);
  });

  it('returns empty results for no blocks', () => {
    const { items, nameCrops } = parseReceipt([]);

    expect(items).toEqual([]);
    expect(nameCrops.size).toBe(0);
  });
});