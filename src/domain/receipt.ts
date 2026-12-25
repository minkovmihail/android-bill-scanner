/**
 * Core receipt domain model.
 *
 * Money and quantities use integer representations to avoid
 * floating-point errors:
 *
 * - Money is stored in integer minor currency units (e.g. cents).
 * - Quantities are stored as scaled integers with a scale of 1000,
 *   i.e. 1.000 kg is represented as 1000.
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
 * A single line of a receipt as parsed/selected by the app.
 *
 * - `unitPriceMinor` is the price of one unit in minor currency units.
 * - `receiptQuantity` is what the receipt says was ordered.
 * - `payableQuantity` is what the user chose to pay for.
 *   0 means unselected; > 0 means selected. Never exceeds
 *   `receiptQuantity`.
 */
export type ReceiptItem = {
  id: string;
  name: string;
  /**
   * URI of a cached image crop of the item's name on the original
   * receipt. When present, the UI displays this image instead of `name`
   * (which contains unusable OCR text and may be empty). Undefined for
   * items whose name was reliably recognized.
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
