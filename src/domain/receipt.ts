/**
 * Core receipt domain model. Money and quantities use integers to avoid
 * floating-point errors: money in minor units (e.g. cents), quantities as
 * scaled integers with scale 1000 (1.000 kg = 1000).
 */

/** Quantity scale factor. Quantities support 3 decimal places (0.001). */
export const QUANTITY_SCALE = 1000;

/** Quantity 1.000 as a scaled integer. */
export const ONE_QUANTITY: ScaledQuantity = QUANTITY_SCALE;

/**
 * A quantity as a scaled integer: real value * QUANTITY_SCALE.
 * Always an integer; fractional quantities are exact to 3 decimals.
 */
export type ScaledQuantity = number;

/**
 * An amount of money in integer minor currency units (e.g. cents).
 * Always an integer.
 */
export type MinorCurrency = number;

/**
 * A single receipt line: unit price, quantity ordered, and quantity the
 * user chose to pay for (0 = unselected; never exceeds receiptQuantity).
 */
export type ReceiptItem = {
  id: string;
  name: string;
  /**
   * URI of a cached crop of the item's name from the original receipt.
   * When present, the UI shows this image instead of `name` (which holds
   * unusable OCR text). Undefined when the name was recognized.
   */
  nameImageUri?: string;
  unitPriceMinor: MinorCurrency;
  receiptQuantity: ScaledQuantity;
  payableQuantity: ScaledQuantity;
};

/** Converts a real-world quantity (e.g. 1.5) into a scaled integer. */
export function toScaledQuantity(value: number): ScaledQuantity {
  return Math.round(value * QUANTITY_SCALE);
}

/** Converts a scaled integer quantity back into a real-world number. */
export function fromScaledQuantity(value: ScaledQuantity): number {
  return value / QUANTITY_SCALE;
}

/** True when the item is selected (payable quantity > 0). */
export function isItemSelected(item: ReceiptItem): boolean {
  return item.payableQuantity > 0;
}
