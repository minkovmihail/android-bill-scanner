/**
 * Pure calculation helpers for receipt items. Quantities are scaled
 * integers (value * 1000, see receipt.ts); money is integer minor units.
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
 * Quantity step (in scaled integers) for an item:
 * - Whole-number quantities -> step 1.
 * - Fractional quantities -> place value of the least significant digit,
 *   e.g. 1.500 -> 0.1, 0.250 -> 0.01, 0.125 -> 0.001 (min 0.001).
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
 * Selects an item: payable = 1, or the full receipt quantity when it is
 * below 1. Returns a new item; does not mutate the input.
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
 * Changes payable quantity by delta (scaled integers), snapped to the
 * item's step and clamped to [0, receiptQuantity]. Going below one step
 * deselects; exceeding the receipt quantity clamps to it.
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
