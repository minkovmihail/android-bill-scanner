/**
 * Tests for the item-name association module.
 *
 * All receipts are synthetic: plain text plus bounding boxes in a
 * 1000x1000 coordinate space. Numeric rows are built with the real
 * number parser/grouping modules where possible, but only geometry and
 * structure matter here. No images, no semantic keywords, no language-
 * specific dictionaries, no new dependencies.
 */
import { associateItemNamesWithRows } from '@/services/receipt-item-association';
import { groupNumericExpressions } from '@/services/receipt-number-grouping';
import { extractNumericExpressions } from '@/services/receipt-number-parser';
import { type OcrLine } from '@/domain/receipt-parser';
import { type NumericRow } from '@/services/receipt-number-grouping';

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

/** Real numeric rows for a set of lines, via the grouping module. */
function rowsFor(lines: OcrLine[]): NumericRow[] {
  return groupNumericExpressions(lines, lines);
}

/** Texts of the lines in each association, for readable assertions. */
function texts(groups: readonly { lines: readonly OcrLine[] }[]): string[][] {
  return groups.map((g) => g.lines.map((l) => l.text));
}

// ---------------------------------------------------------------------------
// Required example: Cyrillic name above "1 x 39.00" and "39.00"
// ---------------------------------------------------------------------------

describe('Cyrillic name above quantity and amount rows', () => {
  it('associates the name with the nearest row below it', () => {
    const name = line('Молоко', [20, 100, 200, 30]);
    const qty = line('1 x 39.00', [0, 140, 400, 30]);
    const total = line('39.00', [0, 180, 400, 30]);

    const section = [name, qty, total];
    const rows = rowsFor(section);

    const result = associateItemNamesWithRows(section, rows);

    expect(result.associated).toHaveLength(1);
    expect(result.unassigned).toHaveLength(0);
    // Original Cyrillic text preserved verbatim.
    expect(result.associated[0].lines.map((l) => l.text)).toEqual(['Молоко']);
    expect(result.associated[0].lines[0].frame).toEqual(frame([20, 100, 200, 30]));
    // Nearest row is the "1 x 39.00" row (topmost below the name).
    expect(result.associated[0].rowIndex).toBe(rows.findIndex((r) =>
      r.expressions.some((e) => e.text === '1 x 39.00')
    ));
  });
});

// ---------------------------------------------------------------------------
// Name spanning multiple consecutive text lines
// ---------------------------------------------------------------------------

describe('multi-line names', () => {
  it('keeps two consecutive text lines together as one name', () => {
    const first = line('Молоко', [20, 100, 200, 30]);
    const second = line('полужирное', [20, 132, 260, 30]);
    const qty = line('1 x 39.00', [0, 170, 400, 30]);
    const total = line('39.00', [0, 210, 400, 30]);

    const section = [first, second, qty, total];
    const rows = rowsFor(section);
    const result = associateItemNamesWithRows(section, rows);

    expect(result.associated).toHaveLength(1);
    expect(result.unassigned).toHaveLength(0);
    expect(result.associated[0].lines.map((l) => l.text)).toEqual([
      'Молоко',
      'полужирное',
    ]);
    // Frames preserved per line, not merged or altered.
    expect(result.associated[0].lines[1].frame).toEqual(frame([20, 132, 260, 30]));
    expect(result.associated[0].rowIndex).toBe(0);
  });

  it('associates one name with each of its row groups when names repeat', () => {
    const name1 = line('Хлеб', [20, 100, 150, 30]);
    const row1 = line('2 x 5.00', [0, 140, 400, 30]);
    const name2 = line('Сок', [20, 220, 150, 30]);
    const row2 = line('3 x 7.00', [0, 260, 400, 30]);

    const section = [name1, row1, name2, row2];
    const rows = rowsFor(section);
    const result = associateItemNamesWithRows(section, rows);

    expect(result.associated).toHaveLength(2);
    expect(texts(result.associated)).toEqual([['Хлеб'], ['Сок']]);
    // Ordered top-to-bottom, each claimed by its own row.
    expect(result.associated[0].rowIndex).toBeLessThan(result.associated[1].rowIndex!);
  });
});

// ---------------------------------------------------------------------------
// Several consecutive items
// ---------------------------------------------------------------------------

describe('several consecutive items', () => {
  it('associates each name with the correct row among many', () => {
    const lines = [
      line('Молоко', [20, 100, 200, 30]),
      line('1 x 39.00', [0, 140, 400, 30]),
      line('39.00', [0, 180, 400, 30]),
      line('Хлеб', [20, 260, 150, 30]),
      line('2 x 5.00', [0, 300, 400, 30]),
      line('10.00', [0, 340, 400, 30]),
    ];
    const rows = rowsFor(lines);
    const result = associateItemNamesWithRows(lines, rows);

    expect(result.associated).toHaveLength(2);
    expect(result.unassigned).toHaveLength(0);
    expect(result.associated.map((a) => a.lines[0].text)).toEqual([
      'Молоко',
      'Хлеб',
    ]);
    // Each name sits nearest to its own row, not the other item's.
    for (const assoc of result.associated) {
      const nameBottom = assoc.lines[0].frame.y + assoc.lines[0].frame.height;
      const row = rows[assoc.rowIndex!];
      expect(row.frame!.y).toBeGreaterThanOrEqual(nameBottom);
    }
  });
});

// ---------------------------------------------------------------------------
// Numeric-only section
// ---------------------------------------------------------------------------

describe('numeric-only section', () => {
  it('returns nothing associated when the section has no text lines', () => {
    const lines = [
      line('1 x 39.00', [0, 100, 400, 30]),
      line('39.00', [0, 140, 400, 30]),
      line('2 x 5.00', [0, 200, 400, 30]),
    ];
    const rows = rowsFor(lines);
    const result = associateItemNamesWithRows(lines, rows);

    expect(result.associated).toEqual([]);
    expect(result.unassigned).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Ambiguous gap between a name and a numeric group
// ---------------------------------------------------------------------------

describe('ambiguous geometry', () => {
  it('leaves a name unassigned when the nearest row is too far', () => {
    const name = line('Молоко', [20, 100, 200, 30]);
    const farRow = line('1 x 39.00', [0, 400, 400, 30]);

    const section = [name, farRow];
    const rows = rowsFor(section);
    const result = associateItemNamesWithRows(section, rows);

    expect(result.associated).toHaveLength(0);
    expect(result.unassigned).toHaveLength(1);
    expect(result.unassigned[0].lines.map((l) => l.text)).toEqual(['Молоко']);
    expect(result.unassigned[0].rowIndex).toBeNull();
  });

  it('leaves a name unassigned when two rows are equally close', () => {
    const name = line('Молоко', [20, 200, 200, 30]);
    // Rows equidistant below the name; picking either would be a guess.
    const rowAbove = line('5.00', [0, 140, 400, 30]);
    const rowBelow = line('7.00', [0, 290, 400, 30]);

    const section = [name, rowAbove, rowBelow];
    const rows = rowsFor(section);
    const result = associateItemNamesWithRows(section, rows);

    expect(result.associated).toHaveLength(0);
    expect(result.unassigned).toHaveLength(1);
    expect(result.unassigned[0].rowIndex).toBeNull();
  });

  it('does not associate rows ending above the name', () => {
    const row = line('5.00', [0, 100, 400, 30]);
    const name = line('Молоко', [20, 200, 200, 30]);

    const section = [row, name];
    const rows = rowsFor(section);
    const result = associateItemNamesWithRows(section, rows);

    expect(result.associated).toHaveLength(0);
    expect(result.unassigned).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Text outside the detected section
// ---------------------------------------------------------------------------

describe('lines outside the item section', () => {
  it('only considers lines present in the section input', () => {
    const header = line('Магазин Продукты', [0, 20, 500, 30]);
    const footer = line('Итого к оплате', [0, 900, 500, 30]);
    const name = line('Молоко', [20, 100, 200, 30]);
    const qty = line('1 x 39.00', [0, 140, 400, 30]);

    // Header/footer are never passed in the section, even though the
    // full OCR list contains them.
    const section = [name, qty];
    const rows = groupNumericExpressions(
      [header, name, qty, footer],
      section
    );
    const result = associateItemNamesWithRows(section, rows);

    expect(result.associated).toHaveLength(1);
    expect(result.associated[0].lines.map((l) => l.text)).toEqual(['Молоко']);
    expect(result.unassigned).toHaveLength(0);
  });

  it('never associates a numeric line, even if it looks like text', () => {
    const numeric = line('39.00', [20, 100, 100, 30]);
    const result = associateItemNamesWithRows([numeric], []);

    expect(result.associated).toEqual([]);
    expect(result.unassigned).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Missing or invalid geometry
// ---------------------------------------------------------------------------

describe('missing or invalid geometry', () => {
  it('marks text lines without a valid frame as unassigned', () => {
    const bare = bareLine('Молоко');
    const qty = line('1 x 39.00', [0, 140, 400, 30]);

    const result = associateItemNamesWithRows([bare, qty], rowsFor([qty]));

    expect(result.associated).toHaveLength(0);
    expect(result.unassigned).toHaveLength(1);
    expect(result.unassigned[0].lines).toEqual([bare]);
  });

  it('marks rows without a valid frame as unusable', () => {
    const name = line('Молоко', [20, 100, 200, 30]);
    const rowWithoutFrame: NumericRow = {
      expressions: extractNumericExpressions([line('1 x 39.00', [0, 140, 400, 30])]),
    };

    const result = associateItemNamesWithRows([name], [rowWithoutFrame]);

    expect(result.associated).toHaveLength(0);
    expect(result.unassigned).toHaveLength(1);
  });

  it('handles empty inputs without crashing', () => {
    expect(associateItemNamesWithRows([], [])).toEqual({
      associated: [],
      unassigned: [],
    });
  });

  it('splits a name when the vertical gap exceeds the line height', () => {
    const first = line('Молоко', [20, 100, 200, 30]);
    // Far-below line: too large a gap to belong to the same name.
    const second = line('после разрыва', [20, 300, 200, 30]);
    const row = line('1 x 39.00', [0, 340, 400, 30]);

    const section = [first, second, row];
    const rows = rowsFor(section);
    const result = associateItemNamesWithRows(section, rows);

    // The far-apart first line breaks the name run; the second line is
    // associated with the row, the first stays unassigned.
    expect(result.unassigned).toHaveLength(1);
    expect(result.unassigned[0].lines.map((l) => l.text)).toEqual(['Молоко']);
    expect(result.associated).toHaveLength(1);
    expect(result.associated[0].lines.map((l) => l.text)).toEqual(['после разрыва']);
  });
});
