/**
 * Interprets the numeric rows of a parsed receipt structure into candidate
 * item-level numeric data.
 *
 * Reuses the numeric values and roles produced by the number parser;
 * nothing is re-parsed, re-grouped or corrected. Money stays integer minor
 * units, quantities stay scaled integers; ambiguous expressions keep their
 * role. A standalone amount row is attached as an item's line total only
 * when geometry and row order support it; otherwise it stays unassigned.
 * No totals, taxes or replacement unit prices are computed.
 */

import {
  type MinorCurrency,
  type ScaledQuantity,
} from '@/domain/receipt';
import { type OcrFrame } from '@/domain/receipt-parser';
import { type NumericExpression } from '@/services/receipt-number-parser';
import { type NumericRow } from '@/services/receipt-number-grouping';
import {
  type ParsedReceiptStructure,
} from '@/services/receipt-structure-parser';

/** A separate amount row assigned as an item's line total. */
export type TotalRowAssociation = {
  /** The amount expression, verbatim. */
  readonly expression: NumericExpression;
  readonly minorAmount: MinorCurrency;
};

/**
 * A candidate item: one quantity × unit price expression with optional
 * assigned line total and optional associated name lines. The line total
 * is absent (undefined) when the receipt has no separate total row for
 * the item — never zero.
 */
export type NumericItemCandidate = {
  readonly expression: NumericExpression;
  readonly quantity: ScaledQuantity;
  readonly unitPriceMinor: MinorCurrency;
  readonly lineTotal?: TotalRowAssociation;
  /** Associated name lines, verbatim, when the structure matched a name. */
  readonly nameLines?: readonly { readonly text: string }[];
  /** Index into the input rows, for traceability. */
  readonly rowIndex: number;
};

/** An amount row that could not be confidently assigned to an item. */
export type UnassignedAmount = {
  readonly expression: NumericExpression;
  readonly minorAmount: MinorCurrency;
  /** Index into the input rows, for traceability. */
  readonly rowIndex: number;
};

/** An expression whose role stays ambiguous, with its row index. */
export type AmbiguousExpression = {
  readonly expression: NumericExpression;
  readonly rowIndex: number;
};

/** One input row as it was read, before any interpretation. */
export type NumericRowInterpretation = {
  /** The original row object, verbatim. */
  readonly row: NumericRow;
  /** Quantity × unit price expressions on this row. */
  readonly items: readonly NumericExpression[];
  /** Standalone amount expressions on this row. */
  readonly amounts: readonly NumericExpression[];
  /** Expressions keeping an ambiguous (or lone-quantity) role. */
  readonly ambiguous: readonly NumericExpression[];
  /** True when the row's frame is missing or unusable. */
  readonly geometryMissing: boolean;
};

export type InterpretedReceipt = {
  /** Confident quantity × unit price candidates, top to bottom. */
  readonly candidates: readonly NumericItemCandidate[];
  /** Amount rows without a confident assignment, top to bottom. */
  readonly unassignedAmounts: readonly UnassignedAmount[];
  /** Expressions that stay ambiguous, top to bottom. */
  readonly ambiguous: readonly AmbiguousExpression[];
  /** Every input row interpreted, in reading order. */
  readonly rows: readonly NumericRowInterpretation[];
};

/** Maximum vertical gap between an item row and its separate total row. */
const MAX_TOTAL_GAP_FACTOR = 1.5;
/** Maximum downward overshoot of the item row's own height. */
const MAX_TOTAL_OVERLAP_FACTOR = 0.5;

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

/**
 * Decides whether `next` (the row below) looks like the separate total row
 * of `prev` (the row above): directly below it, within a small vertical
 * band and horizontally overlapping (a total sits in the item's amount
 * column). Row order must already be top to bottom.
 */
function totalRowsAdjacent(prev: NumericRow, next: NumericRow): boolean {
  const prevFrame = prev.frame;
  const nextFrame = next.frame;
  if (!isValidFrame(prevFrame) || !isValidFrame(nextFrame)) return false;

  const gap = nextFrame.y - (prevFrame.y + prevFrame.height);
  if (gap < -prevFrame.height * MAX_TOTAL_OVERLAP_FACTOR) return false;
  if (gap > prevFrame.height * MAX_TOTAL_GAP_FACTOR) return false;

  // Horizontal overlap: the total shares the item's amount column.
  const overlap =
    Math.min(prevFrame.x + prevFrame.width, nextFrame.x + nextFrame.width) -
    Math.max(prevFrame.x, nextFrame.x);
  return overlap > 0;
}

/** True when the row holds exactly one quantity × unit price expression. */
function isItemRow(row: NumericRow): boolean {
  return (
    row.expressions.length === 1 &&
    row.expressions[0]?.role === 'quantity-times-amount'
  );
}

/**
 * Interprets the numeric rows of a parsed receipt structure.
 *
 * Quantity × unit price expressions become candidates carrying their
 * already-parsed integer minor units and scaled quantities; ambiguous
 * expressions keep their role and are reported as such. A standalone
 * amount row directly below an item row becomes that item's line total
 * only when geometry supports the pairing; otherwise it stays unassigned.
 * Discrepancies between quantity × unit price and a printed total are
 * preserved as-is — never corrected, never replaced. Input rows and
 * expressions are returned verbatim.
 */
export function interpretReceiptNumbers(
  structure: ParsedReceiptStructure
): InterpretedReceipt {
  const rows = structure.rows;

  // Map original row objects to their reading-order index, then attach
  // the structure parser's name associations to the item rows they match.
  const indexByRow = new Map<NumericRow, number>();
  rows.forEach((row, index) => indexByRow.set(row, index));
  const namesByRowIndex = new Map<number, readonly { text: string }[]>();
  for (const item of structure.associated) {
    const index = indexByRow.get(item.row);
    if (index !== undefined) namesByRowIndex.set(index, item.nameLines);
  }

  const rowsOut: NumericRowInterpretation[] = [];
  const ambiguous: AmbiguousExpression[] = [];
  // Internal mutable candidates; finalized into readonly candidates below.
  type MutableCandidate = NumericItemCandidate & {
    lineTotal?: TotalRowAssociation;
  };
  const candidates: MutableCandidate[] = [];
  const unassignedAmounts: UnassignedAmount[] = [];
  // Index of the row whose candidate the previous row's totals may join.
  let lastItemRowIndex: number | null = null;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const items: NumericExpression[] = [];
    const amounts: NumericExpression[] = [];
    const rowAmbiguous: NumericExpression[] = [];

    for (const expression of row.expressions) {
      if (expression.role === 'quantity-times-amount') {
        items.push(expression);
      } else if (expression.role === 'amount') {
        amounts.push(expression);
      } else {
        // 'quantity' and 'ambiguous' roles stay ambiguous: a lone quantity
        // is never forced into a price.
        rowAmbiguous.push(expression);
        ambiguous.push({ expression, rowIndex: i });
      }
    }

    rowsOut.push({
      row,
      items,
      amounts,
      ambiguous: rowAmbiguous,
      geometryMissing: !isValidFrame(row.frame),
    });

    // A row with exactly one quantity × unit price expression is a
    // candidate item; the line total stays absent until a separate total
    // row is confidently assigned to it.
    if (isItemRow(row)) {
      const expression = row.expressions[0];
      const nameLines = namesByRowIndex.get(i);
      candidates.push({
        expression,
        quantity: expression.scaledQuantity as ScaledQuantity,
        unitPriceMinor: expression.minorAmount as MinorCurrency,
        rowIndex: i,
        ...(nameLines ? { nameLines } : {}),
      });
      lastItemRowIndex = i;
    } else if (amounts.length === 0) {
      // A non-item, non-amount row breaks the item/total pairing.
      lastItemRowIndex = null;
    }

    // Standalone amount rows join the item above them only when that item
    // exists, has no total yet, and geometry supports the pairing.
    for (const amount of amounts) {
      const target =
        lastItemRowIndex !== null &&
        amount.minorAmount !== undefined &&
        totalRowsAdjacent(rows[lastItemRowIndex], row)
          ? candidates[candidates.length - 1]
          : undefined;

      if (
        target === undefined ||
        target.lineTotal !== undefined ||
        amount.minorAmount === undefined
      ) {
        unassignedAmounts.push({
          expression: amount,
          minorAmount: amount.minorAmount as MinorCurrency,
          rowIndex: i,
        });
        continue;
      }
      target.lineTotal = {
        expression: amount,
        minorAmount: amount.minorAmount,
      };
    }
  }

  return { candidates, unassignedAmounts, ambiguous, rows: rowsOut };
}