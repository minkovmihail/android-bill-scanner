/**
 * Orchestrates the receipt structure pipeline: item-section detection →
 * numeric grouping → name association. Original OCR text, frames and
 * parsed numeric values are preserved verbatim; ambiguous numbers keep
 * their role. No prices, quantities or totals are computed here — that
 * belongs to a later extraction stage.
 */

import { type OcrLine } from '@/domain/receipt-parser';
import {
  detectItemSection,
  type ItemSection,
} from '@/services/receipt-section-detector';
import {
  groupNumericExpressions,
  type NumericRow,
} from '@/services/receipt-number-grouping';
import {
  associateItemNamesWithRows,
  type ItemAssociation,
} from '@/services/receipt-item-association';

/** A name group confidently associated with one numeric row. */
export type AssociatedItem = {
  /** The name lines, verbatim, in reading order. */
  readonly nameLines: readonly OcrLine[];
  /** The numeric row the name belongs to. */
  readonly row: NumericRow;
};

/** The full structure of a receipt, ready for the extraction stage. */
export type ParsedReceiptStructure = {
  /** Section detection: region, included/excluded lines, confidence, diagnostics. */
  readonly section: ItemSection;
  /** Every numeric row of the item section, top to bottom. */
  readonly rows: readonly NumericRow[];
  /** Name groups confidently matched to their row. */
  readonly associated: readonly AssociatedItem[];
  /** Name groups with no confident row, in reading order. */
  readonly unassignedNames: readonly ItemAssociation[];
  /** Numeric rows with no associated name, top to bottom. */
  readonly unassignedRows: readonly NumericRow[];
};

/**
 * Runs the structure pipeline over OCR lines: detects the item section,
 * groups its numeric expressions into rows and associates name lines with
 * rows. Lines outside the section stay in `section.excludedLines`. Input
 * lines, frames and numeric values are returned verbatim; ambiguous numbers
 * keep their role. Nothing is priced, summed or interpreted.
 */
export function parseReceiptStructure(
  lines: OcrLine[]
): ParsedReceiptStructure {
  const section = detectItemSection(lines);
  const rows = groupNumericExpressions(lines, section.includedLines);
  const association = associateItemNamesWithRows(
    section.includedLines,
    rows
  );

  const associated: AssociatedItem[] = [];
  const claimed = new Set<number>();
  for (const group of association.associated) {
    // Defensive: associated groups always carry a row index.
    if (group.rowIndex === null) continue;
    claimed.add(group.rowIndex);
    associated.push({ nameLines: group.lines, row: rows[group.rowIndex] });
  }

  const unassignedRows = rows.filter((_, index) => !claimed.has(index));

  return {
    section,
    rows,
    associated,
    unassignedNames: association.unassigned,
    unassignedRows,
  };
}