/**
 * Tests for the numeric expression grouping module.
 *
 * All receipts are synthetic: plain text plus bounding boxes in a
 * 1000x1000 coordinate space. No images, no semantic keywords, no new
 * dependencies.
 */
import { groupNumericExpressions } from '@/services/receipt-number-grouping';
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

/** OCR line without usable geometry (zero-size frame -> reading order). */
function bareLine(text: string): OcrLine {
  return { text, frame: frame([0, 0, 0, 0]) };
}

/** Just the expression texts of each row, for readable assertions. */
function rowTexts(rows: { expressions: readonly { text: string }[] }[]) {
  return rows.map((r) => r.expressions.map((e) => e.text));
}

// ---------------------------------------------------------------------------
// Required example: "1 x 39.00" and "39.00" on separate lines
// ---------------------------------------------------------------------------

describe('separate lines stay separate rows', () => {
  it('keeps "1 x 39.00" and "39.00" on different lines in different rows', () => {
    const l1 = line(
      'Milk 1 x 39.00',
      [0, 100, 500, 30],
      [
        { text: 'Milk', frame: [20, 100, 60, 25] },
        { text: '1', frame: [300, 100, 20, 25] },
        { text: 'x', frame: [330, 100, 20, 25] },
        { text: '39.00', frame: [360, 100, 60, 25] },
      ]
    );
    const l2 = line(
      'Juice 39.00',
      [0, 160, 500, 30],
      [
        { text: 'Juice', frame: [20, 160, 60, 25] },
        { text: '39.00', frame: [360, 160, 60, 25] },
      ]
    );

    const rows = groupNumericExpressions([l1, l2], [l1, l2]);

    expect(rows).toHaveLength(2);
    expect(rowTexts(rows)).toEqual([['1 x 39.00'], ['39.00']]);
    // Roles and values preserved from the parser.
    expect(rows[0].expressions[0]).toMatchObject({
      role: 'quantity-times-amount',
      scaledQuantity: 1000,
      minorAmount: 3900,
    });
    expect(rows[1].expressions[0]).toMatchObject({
      role: 'amount',
      minorAmount: 3900,
    });
    // Bounding boxes preserved on each expression.
    expect(rows[0].expressions[0].frame).toBeDefined();
    // Groups ordered top-to-bottom.
    expect(rows[0].frame!.y).toBeLessThan(rows[1].frame!.y);
  });
});

// ---------------------------------------------------------------------------
// Multiple expressions on one line
// ---------------------------------------------------------------------------

describe('multiple expressions on one line', () => {
  it('groups two amounts from one line into one row, left to right', () => {
    const receipt = line(
      'Bread 12.50 39.00',
      [0, 100, 500, 30],
      [
        { text: 'Bread', frame: [20, 100, 80, 25] },
        { text: '12.50', frame: [300, 100, 60, 25] },
        { text: '39.00', frame: [400, 102, 60, 25] },
      ]
    );

    const rows = groupNumericExpressions([receipt], [receipt]);

    expect(rows).toHaveLength(1);
    expect(rowTexts(rows)).toEqual([['12.50', '39.00']]);
    // Reading order within the group is preserved (x order).
    expect(rows[0].expressions[0].frame!.x).toBeLessThan(
      rows[0].expressions[1].frame!.x
    );
    expect(rows[0].expressions.every((e) => e.role === 'amount')).toBe(true);
  });

  it('keeps a multiplication expression and a trailing amount together', () => {
    const receipt = line(
      'Cola 2 x 5.00 10.00',
      [0, 100, 500, 30],
      [
        { text: 'Cola', frame: [20, 100, 60, 25] },
        { text: '2', frame: [300, 100, 20, 25] },
        { text: 'x', frame: [330, 100, 20, 25] },
        { text: '5.00', frame: [360, 100, 50, 25] },
        { text: '10.00', frame: [430, 100, 60, 25] },
      ]
    );

    const rows = groupNumericExpressions([receipt], [receipt]);

    expect(rows).toHaveLength(1);
    expect(rowTexts(rows)).toEqual([['2 x 5.00', '10.00']]);
  });
});

// ---------------------------------------------------------------------------
// Different vertical gaps between rows
// ---------------------------------------------------------------------------

describe('vertical gaps between rows', () => {
  it('separates rows of differing vertical gaps', () => {
    const tight = line('Tea 5.00', [0, 100, 500, 30]); // gap 30 to next
    const medium = line('Egg 7.00', [0, 160, 500, 30]); // gap 200 to next
    const far = line('Jam 9.00', [0, 390, 500, 30]);

    const rows = groupNumericExpressions(
      [tight, medium, far],
      [tight, medium, far]
    );

    expect(rowTexts(rows)).toEqual([['5.00'], ['7.00'], ['9.00']]);
    const ys = rows.map((r) => r.frame!.y);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
  });

  it('merges slightly offset frames of one visual row', () => {
    const a = line('Salt 1.20', [0, 100, 300, 30]);
    const b = line('', [300, 108, 200, 30], [
      { text: '2.50', frame: [320, 108, 60, 25] },
    ]);

    const rows = groupNumericExpressions([a, b], [a, b]);

    // Overlapping frames: one row with both expressions, left to right.
    expect(rows).toHaveLength(1);
    expect(rowTexts(rows)).toEqual([['1.20', '2.50']]);
  });
});

// ---------------------------------------------------------------------------
// Ambiguous values are kept as-is
// ---------------------------------------------------------------------------

describe('ambiguous values', () => {
  it('keeps "0.75" with role ambiguous and never guesses a role', () => {
    const receipt = line('Sugar 0.75', [0, 100, 500, 30]);

    const rows = groupNumericExpressions([receipt], [receipt]);

    expect(rows).toHaveLength(1);
    expect(rowTexts(rows)).toEqual([['0.75']]);
    expect(rows[0].expressions[0].role).toBe('ambiguous');
    // Value still inspectable without re-parsing.
    expect(rows[0].expressions[0].minorAmount).toBe(75);
  });
});

// ---------------------------------------------------------------------------
// Lines outside the item section are ignored
// ---------------------------------------------------------------------------

describe('item-section filtering', () => {
  it('ignores numeric expressions outside the detected section', () => {
    const header = line('Store 12345', [0, 20, 500, 30]);
    const footer = line('Total 99.00', [0, 800, 500, 30]);
    const item1 = line('Milk 39.00', [0, 100, 500, 30]);
    const item2 = line('Bread 12.50', [0, 160, 500, 30]);

    const rows = groupNumericExpressions(
      [header, item1, item2, footer],
      [item1, item2]
    );

    expect(rowTexts(rows)).toEqual([['39.00'], ['12.50']]);
  });

  it('returns no rows when the section is empty', () => {
    const header = line('Store 12345', [0, 20, 500, 30]);
    expect(groupNumericExpressions([header], [])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Missing geometry handled safely
// ---------------------------------------------------------------------------

describe('missing geometry', () => {
  it('falls back to reading order without crashing', () => {
    const l1 = bareLine('Milk 39.00');
    const l2 = bareLine('Bread 12.50');

    const rows = groupNumericExpressions([l1, l2], [l1, l2]);

    expect(rowTexts(rows)).toEqual([['39.00'], ['12.50']]);
    expect(rows.every((r) => r.frame === undefined)).toBe(true);
  });

  it('mixes geometry and non-geometry lines safely', () => {
    const withGeometry = line('Cola 5.00', [0, 100, 500, 30]);
    const withoutGeometry = bareLine('Tea 7.00');

    const rows = groupNumericExpressions(
      [withGeometry, withoutGeometry],
      [withGeometry, withoutGeometry]
    );

    // Positioned row first (top-to-bottom), then the reading-order row.
    expect(rowTexts(rows)).toEqual([['5.00'], ['7.00']]);
  });

  it('handles empty input', () => {
    expect(groupNumericExpressions([], [])).toEqual([]);
  });
});
