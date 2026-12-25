/**
 * Pure calculation helpers for receipt items.
 *
 * All quantities are scaled integers (see receipt.ts): real value * 1000.
 * All money amounts are integer minor currency units.
 */

import {
  type MinorCurrency,
  type ReceiptItem,
  type ScaledQuantity,
  ONE_QUANTITY,
  QUANTITY_SCALE,
  fromScaledQuantity,
  toScaledQuantity,
} from "./receipt";

/** Minimum quantity step: 0.001 in real units (1 in scaled integers). */
export const MIN_QUANTITY_STEP: ScaledQuantity = 1;

/**
 * Quantity step for an item, in scaled integers.
 *
 * - Whole-number receipt quantities use a step of 1.
 * - Fractional quantities use the smallest decimal precision present
 *   in the receipt quantity (capped at the 0.001 minimum).
 *
 * The step for fractional quantities is the place value of the smallest
 * non-zero digit of the receipt quantity (never below the 0.001 minimum).
 *
 * Examples:
 * - receipt quantity 2.000  -> step 1
 * - receipt quantity 1.500  -> step 0.1
 * - receipt quantity 0.250  -> step 0.01
 * - receipt quantity 0.125  -> step 0.001
 */
export function quantityStepFor(
  receiptQuantity: ScaledQuantity
): ScaledQuantity {
  if (receiptQuantity <= 0) return MIN_QUANTITY_STEP;

  // Whole-number quantities get a step of 1.
  if (receiptQuantity % QUANTITY_SCALE === 0) return ONE_QUANTITY;

  // Fractional quantity: strip trailing zeros; the remaining factor gives
  // the place value of the least significant digit (e.g. 1500 -> 0.1,
  // 250 -> 0.01, 125 -> 0.001).
  let step = 1;
  let remaining = receiptQuantity;
  while (remaining % 10 === 0 && step < QUANTITY_SCALE) {
    step *= 10;
    remaining /= 10;
  }

  return Math.max(step, MIN_QUANTITY_STEP);
}

/**
 * Selects an item: sets payable quantity to 1, or to the full receipt
 * quantity when the receipt quantity is below 1.
 *
 * Returns a new item; the input is not mutated.
 */
export function selectItem(item: ReceiptItem): ReceiptItem {
  const payable = Math.min(ONE_QUANTITY, item.receiptQuantity);
  return { ...item, payableQuantity: payable };
}

/** Deselects an item: payable quantity becomes 0. */
export function deselectItem(item: ReceiptItem): ReceiptItem {
  return { ...item, payableQuantity: 0 };
}

/**
 * Toggles selection. Selecting uses selectItem (1 or full receipt
 * quantity if below 1); deselecting sets payable quantity to 0.
 */
export function toggleItemSelection(item: ReceiptItem): ReceiptItem {
  return item.payableQuantity > 0
    ? deselectItem(item)
    : selectItem(item);
}

/**
 * Changes payable quantity by delta (in scaled integers), snapped to
 * the item's quantity step and clamped to [0, receiptQuantity].
 *
 * - Decreasing below one step deselects the item (payable = 0).
 * - Increasing past receipt quantity clamps to receipt quantity.
 */
export function changePayableQuantity(
  item: ReceiptItem,
  delta: ScaledQuantity
): ReceiptItem {
  const step = quantityStepFor(item.receiptQuantity);
  const next = item.payableQuantity + delta;

  if (next <= 0) return deselectItem(item);
  if (next >= item.receiptQuantity) {
    return { ...item, payableQuantity: item.receiptQuantity };
  }

  // Snap to the nearest multiple of the step, clamped to at least one step.
  const snapped = Math.round(next / step) * step;
  const payable = Math.min(Math.max(snapped, step), item.receiptQuantity);

  return { ...item, payableQuantity: payable };
}

/**
 * Convenience wrapper: increase payable quantity by one step.
 */
export function increasePayableQuantity(item: ReceiptItem): ReceiptItem {
  const step = quantityStepFor(item.receiptQuantity);
  return changePayableQuantity(item, step);
}

/**
 * Convenience wrapper: decrease payable quantity by one step.
 */
export function decreasePayableQuantity(item: ReceiptItem): ReceiptItem {
  const step = quantityStepFor(item.receiptQuantity);
  return changePayableQuantity(item, -step);
}

/**
 * Computes the payable amount for a single item in minor currency units.
 * Uses exact integer arithmetic: unitPriceMinor * payableQuantity / scale.
 */
export function itemPayableMinor(item: ReceiptItem): MinorCurrency {
  return (
    Math.round(
      (item.unitPriceMinor * item.payableQuantity) / QUANTITY_SCALE
    ) as MinorCurrency
  );
}

/**
 * Computes the total payable amount across all selected items,
 * in integer minor currency units. Unselected items contribute 0.
 */
export function calculateTotal(items: readonly ReceiptItem[]): MinorCurrency {
  return items.reduce<MinorCurrency>(
    (sum, item) => sum + itemPayableMinor(item),
    0
  );
}

// Re-exported for convenience when only conversions are needed.
export { toScaledQuantity, fromScaledQuantity };
