/**
 * Associates text-only OCR lines (item names) with nearby numeric row
 * groups using bounding-box geometry and vertical distance only.
 *
 * Input is the detected item section's lines (reading order) plus that
 * section's numeric row groups. A name is a maximal run of consecutive
 * text lines without recognized numeric expressions; it is associated with
 * the nearest row below it when the vertical distance is small enough.
 * Names may span several consecutive lines (Cyrillic or any script).
 *
 * Original text and frames are returned verbatim — nothing is translated,
 * corrected or rewritten, and no price, quantity or total is interpreted
 * here. Uncertain cases (large gaps, competing rows, missing geometry) are
 * reported unassigned rather than guessed.
 */

import { type OcrFrame, type OcrLine } from '@/domain/receipt-parser';
import { extractNumericExpressions } from '@/services/receipt-number-parser';
import { type NumericRow } from '@/services/receipt-number-grouping';

/** A group of consecutive text lines, associated with a row or not. */
export type ItemAssociation = {
  /** The text lines, verbatim, in reading order. */
  readonly lines: readonly OcrLine[];
  /** Index into the input `rows`; null when not confidently associated. */
  readonly rowIndex: number | null;
};

export type ItemAssociationResult = {
  /** Confident associations, ordered by associated row (top to bottom). */
  readonly associated: readonly ItemAssociation[];
  /** Groups without a confident row, in reading order. */
  readonly unassigned: readonly ItemAssociation[];
};

/** Maximum number of positive vertical gaps a multi-line name may bridge. */
const MAX_BRIDGE_GAPS = 2;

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

/** A text line positioned by its valid frame. */
type PlacedLine = {
  readonly line: OcrLine;
  readonly top: number;
  readonly bottom: number;
};

function place(line: OcrLine): PlacedLine | null {
  if (!isValidFrame(line.frame)) return null;
  return {
    line,
    top: line.frame.y,
    bottom: line.frame.y + line.frame.height,
  };
}

/**
 * Associates the text-only lines of the item section with numeric row
 * groups. Only lines present in `sectionLines` are considered; numeric and
 * empty lines are ignored, and text lines whose distance to every row is
 * uncertain stay unassigned. Input lines and rows are never modified.
 */
export function associateItemNamesWithRows(
  sectionLines: OcrLine[],
  rows: readonly NumericRow[]
): ItemAssociationResult {
  const associated: ItemAssociation[] = [];
  const unassigned: { group: ItemAssociation; order: number }[] = [];
  const claimed = new Set<number>();

  // 1. Split the section into maximal runs of consecutive text-only lines
  //    with usable geometry. Runs break on numeric/empty lines, on
  //    geometry-less text lines (which can never be placed and stay
  //    unassigned on their own) and on gaps larger than the preceding
  //    line's height (a far-apart line is not the same name).
  const runs: { lines: PlacedLine[]; order: number }[] = [];
  let current: PlacedLine[] = [];
  let currentOrder = 0;

  for (let i = 0; i < sectionLines.length; i++) {
    const line = sectionLines[i];
    if (extractNumericExpressions(line).length > 0) {
      // Numeric or mixed line: part of a row group, never a name.
      if (current.length > 0) runs.push({ lines: current, order: currentOrder });
      current = [];
      continue;
    }
    if (line.text.trim().length === 0) {
      if (current.length > 0) runs.push({ lines: current, order: currentOrder });
      current = [];
      continue;
    }
    const placed = place(line);
    if (placed === null) {
      if (current.length > 0) runs.push({ lines: current, order: currentOrder });
      current = [];
      unassigned.push({
        group: { lines: [line], rowIndex: null },
        order: i,
      });
      continue;
    }
    if (current.length > 0) {
      const prev = current[current.length - 1];
      const prevHeight = prev.bottom - prev.top;
      if (placed.top - prev.bottom > prevHeight) {
        runs.push({ lines: current, order: currentOrder });
        current = [];
      }
    }
    if (current.length === 0) currentOrder = i;
    current.push(placed);
  }
  if (current.length > 0) runs.push({ lines: current, order: currentOrder });

  // 2. Associate each run with its nearest row below it.
  for (const run of runs) {
    const lines = run.lines;
    const runTop = Math.min(...lines.map((p) => p.top));
    const runBottom = Math.max(...lines.map((p) => p.bottom));
    const maxHeight = Math.max(...lines.map((p) => p.bottom - p.top));

    // Internal gaps must stay within the name's own line height, and a run
    // may bridge at most MAX_BRIDGE_GAPS positive gaps (contiguous runs
    // with fully overlapping frames are unlimited).
    let bridged = 0;
    let plausible = true;
    for (let i = 1; i < lines.length; i++) {
      const gap = Math.max(0, lines[i].top - lines[i - 1].bottom);
      if (gap > maxHeight) {
        plausible = false;
        break;
      }
      if (gap > 0) bridged++;
    }
    if (bridged > MAX_BRIDGE_GAPS) plausible = false;

    let bestRow = -1;
    let bestDistance = Infinity;
    let tie = false;

    if (plausible) {
      for (let index = 0; index < rows.length; index++) {
        if (claimed.has(index)) continue;
        const frame = rows[index].frame;
        // Rows without usable geometry cannot be targeted.
        if (!isValidFrame(frame)) continue;
        // Names sit above their numbers: a row ending above the run is
        // not a candidate.
        if (frame.y + frame.height < runTop) continue;
        const distance = Math.max(0, frame.y - runBottom);
        if (distance > maxHeight) continue;
        if (distance < bestDistance) {
          bestDistance = distance;
          bestRow = index;
          tie = false;
        } else if (distance === bestDistance) {
          // Equally close rows: uncertain, do not guess.
          tie = true;
        }
      }
    }

    if (bestRow === -1 || tie) {
      unassigned.push({
        group: { lines: lines.map((p) => p.line), rowIndex: null },
        order: run.order,
      });
    } else {
      claimed.add(bestRow);
      associated.push({
        lines: lines.map((p) => p.line),
        rowIndex: bestRow,
      });
    }
  }

  associated.sort((a, b) => (a.rowIndex ?? 0) - (b.rowIndex ?? 0));
  unassigned.sort((a, b) => a.order - b.order);

  return {
    associated,
    unassigned: unassigned.map((entry) => entry.group),
  };
}
