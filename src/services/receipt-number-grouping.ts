/**
 * Groups recognized numeric expressions into visual rows of a receipt.
 *
 * Takes the full OCR lines plus the lines detected as the item section,
 * runs the numeric parser on the section lines and clusters expressions
 * into rows by bounding-box proximity. Groups are returned top-to-bottom;
 * expressions keep their original text, role, value and frame.
 *
 * No item association, no unit-price/quantity/total decisions: a row is
 * purely a visual grouping of numbers that sat on the same line.
 */

import { type OcrFrame, type OcrLine } from '@/domain/receipt-parser';
import {
  extractNumericExpressions,
  type NumericExpression,
} from '@/services/receipt-number-parser';

/** A visual row of numeric expressions from the receipt. */
export type NumericRow = {
  /** Expressions on this row, in reading order (left to right). */
  readonly expressions: readonly NumericExpression[];
  /** Union bounding box of the row, when geometry is available. */
  readonly frame?: OcrFrame;
};

/** A frame is usable when it is complete, finite and non-empty. */
function isValidFrame(frame?: OcrFrame): frame is OcrFrame {
  return (
    frame !== undefined &&
    Number.isFinite(frame.x) &&
    Number.isFinite(frame.y) &&
    Number.isFinite(frame.width) &&
    Number.isFinite(frame.height) &&
    frame.width > 0 &&
    frame.height > 0
  );
}

/** Vertical overlap of two frames, in pixels. */
function verticalOverlap(a: OcrFrame, b: OcrFrame): number {
  return Math.max(
    0,
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  );
}

/**
 * Same-row test: frames overlap vertically by at least 40% of the smaller
 * element's height (same heuristic as the numeric parser).
 */
function sameRow(a: OcrFrame, row: OcrFrame): boolean {
  const shorter = Math.min(a.height, row.height);
  return verticalOverlap(a, row) >= shorter * 0.4;
}

/** Union bounding box of two frames. */
function mergeFrames(a: OcrFrame, b: OcrFrame): OcrFrame {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.width, b.x + b.width);
  const y1 = Math.max(a.y + a.height, b.y + b.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** An expression positioned by a valid frame, with its extraction index. */
type PlacedExpression = {
  readonly expression: NumericExpression;
  readonly frame: OcrFrame;
  readonly order: number;
};

/**
 * Groups numeric expressions of the item section into visual rows.
 *
 * Only lines present in `sectionLines` (by identity) are scanned; every
 * other line is ignored. Expressions with usable geometry are clustered
 * into rows and returned top-to-bottom; expressions and lines without
 * usable geometry fall back to reading order, one row per such line,
 * appended after the positioned rows. Input lines are never modified.
 */
export function groupNumericExpressions(
  lines: OcrLine[],
  sectionLines: OcrLine[]
): NumericRow[] {
  const section = new Set(sectionLines);

  const placed: PlacedExpression[] = [];
  /** Expressions of lines with no usable geometry at all, per line. */
  const unplaced: NumericExpression[][] = [];

  let order = 0;
  for (const line of lines) {
    if (!section.has(line)) continue;

    const expressions = extractNumericExpressions(line);
    if (expressions.length === 0) continue;

    const lineFrame = isValidFrame(line.frame) ? line.frame : undefined;
    const bare: NumericExpression[] = [];

    for (const expression of expressions) {
      // Position by the expression's own frame, else the line's frame.
      const frame = isValidFrame(expression.frame)
        ? expression.frame
        : lineFrame;
      if (frame) {
        placed.push({ expression, frame, order: order++ });
      } else {
        bare.push(expression);
      }
    }
    if (bare.length > 0) unplaced.push(bare);
  }

  // Cluster positioned expressions into rows, top to bottom.
  const rows: { frame: OcrFrame; items: PlacedExpression[] }[] = [];
  const sorted = [...placed].sort(
    (a, b) =>
      a.frame.y - b.frame.y || a.frame.x - b.frame.x || a.order - b.order
  );
  for (const item of sorted) {
    const row = rows.find((r) => sameRow(item.frame, r.frame));
    if (row) {
      row.items.push(item);
      row.frame = mergeFrames(row.frame, item.frame);
    } else {
      rows.push({ frame: item.frame, items: [item] });
    }
  }
  rows.sort((a, b) => a.frame.y - b.frame.y);

  const result: NumericRow[] = rows.map((row) => ({
    // Reading order within the row: left to right.
    expressions: row.items
      .sort(
        (a, b) => a.frame.x - b.frame.x || a.order - b.order
      )
      .map((item) => item.expression),
    frame: row.frame,
  }));

  // Geometry-less lines keep reading order, one row per line.
  for (const bare of unplaced) {
    result.push({ expressions: bare });
  }

  return result;
}
