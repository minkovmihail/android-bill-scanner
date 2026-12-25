/**
 * Pure receipt OCR parsing logic.
 *
 * Converts the structured output of ML Kit OCR (blocks -> lines -> words,
 * each with pixel frames) into receipt items, and derives crop rectangles
 * for item names that the Latin model could not reliably recognize.
 *
 * All frames and crop rectangles are in EXIF-corrected original-image
 * pixel coordinates — the same coordinate system as the OCR frames — so
 * no scaling or rotation is applied anywhere.
 */

import {
  type ReceiptItem,
  toScaledQuantity,
} from './receipt';

export type OcrFrame = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type OcrElement = {
  text: string;
  frame: OcrFrame;
};

export type OcrLine = {
  text: string;
  frame: OcrFrame;
  elements?: OcrElement[];
};

/** Rectangle of the item name on the original receipt (in pixels). */
export type NameCropRect = OcrFrame;

export type ParsedReceipt = {
  items: ReceiptItem[];
  /**
   * Crop rectangle for each item whose OCR name was unusable, keyed by
   * item id. Coordinates are pixels of the EXIF-corrected original image,
   * the same coordinate system as the OCR frames.
   */
  nameCrops: Map<string, NameCropRect>;
};

/**
 * Merges overlapping/adjacent word frames horizontally. Words in the same
 * visual row can have slightly different y positions, so words whose x
 * ranges overlap or touch are treated as one group.
 */
export function groupWordsByX(words: OcrElement[]): OcrElement[][] {
  const sorted = [...words].sort((a, b) => a.frame.x - b.frame.x);
  const groups: OcrElement[][] = [];
  let current: OcrElement[] = [];
  let groupRight = -Infinity;

  for (const word of sorted) {
    if (
      current.length > 0 &&
      word.frame.x > groupRight + 1 // no overlap/touch: new column
    ) {
      groups.push(current);
      current = [];
      groupRight = -Infinity;
    }
    current.push(word);
    groupRight = Math.max(groupRight, word.frame.x + word.frame.width);
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

/**
 * Splits the words of one visual receipt row into name-column words and
 * numeric-column words. Numeric words are those whose text contains a
 * price/quantity/total-style number. Returns null when the split is
 * ambiguous (no numeric words), so no crop can be derived.
 */
export function findNameCropRect(
  words: OcrElement[]
): NameCropRect | null {
  const groups = groupWordsByX(words);
  if (groups.length === 0) return null;

  // Find the first (leftmost) group that contains a numeric token.
  let boundaryGroupIndex = -1;
  for (let i = 0; i < groups.length; i++) {
    const isNumeric = groups[i].some((word) =>
      /\d+[.,]?\d*/.test(word.text)
    );
    if (isNumeric) {
      boundaryGroupIndex = i;
      break;
    }
  }

  // No numeric column found: cannot bound the name.
  if (boundaryGroupIndex === -1) return null;

  // The name area is everything left of the first numeric word.
  const nameWords = groups.slice(0, boundaryGroupIndex).flat();
  if (nameWords.length === 0) return null;

  const x0 = Math.min(...nameWords.map((w) => w.frame.x));
  const x1 = Math.max(
    ...nameWords.map((w) => w.frame.x + w.frame.width)
  );
  const y0 = Math.min(...nameWords.map((w) => w.frame.y));
  const y1 = Math.max(
    ...nameWords.map((w) => w.frame.y + w.frame.height)
  );

  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Computes the final crop rectangle (with padding) for an item name,
 * clamped to the decoded image dimensions. The crop module rejects
 * out-of-bounds rectangles, so clamping is mandatory.
 *
 * `imageWidth`/`imageHeight` must be the dimensions of the EXIF-corrected
 * bitmap (never ImagePickerAsset dimensions, which may be unrotated).
 * Returns undefined when nothing remains after clamping.
 */
export function computeNameCropRect(
  rect: NameCropRect,
  padding: number,
  imageWidth: number,
  imageHeight: number
): { originX: number; originY: number; width: number; height: number } | undefined {
  const originX = Math.max(0, Math.round(rect.x) - padding);
  const originY = Math.max(0, Math.round(rect.y) - padding);
  const right = Math.min(
    imageWidth,
    Math.round(rect.x + rect.width) + padding
  );
  const bottom = Math.min(
    imageHeight,
    Math.round(rect.y + rect.height) + padding
  );

  const width = right - originX;
  const height = bottom - originY;

  if (width < 1 || height < 1) return undefined;

  return { originX, originY, width, height };
}

/**
 * Extent of all OCR frames in pixel coordinates. This describes the area
 * of the EXIF-corrected image the OCR ran on; used to clamp crop
 * rectangles. Frames never exceed the bitmap, so this is a conservative
 * bound.
 */
export function frameExtent(
  blocks: { frame: OcrFrame; lines: { frame: OcrFrame }[] }[]
): { width: number; height: number } {
  let right = 0;
  let bottom = 0;

  const visit = (frame: OcrFrame) => {
    right = Math.max(right, frame.x + frame.width);
    bottom = Math.max(bottom, frame.y + frame.height);
  };

  for (const block of blocks) {
    visit(block.frame);
    for (const line of block.lines) visit(line.frame);
  }

  return { width: right, height: bottom };
}

/**
 * Converts structured OCR output into receipt items.
 *
 * Rows whose extracted name contains no Latin letters (unusable by the
 * Latin model) are kept — their numeric values are still valid — and a
 * name crop rectangle is recorded in `nameCrops` so the caller can show
 * an image instead of incorrect OCR text.
 */
export function parseReceipt(blocks: any[]): ParsedReceipt {
  // 1. Collect all lines and their positions.
  const lines: OcrLine[] = blocks.flatMap((block) =>
    block.lines.map((line: OcrLine) => line)
  );

  if (lines.length === 0)
    return { items: [], nameCrops: new Map() };

  // 2. Estimate typical text line height.
  const heights = lines
    .map((line) => line.frame.height)
    .sort((a, b) => a - b);

  const medianHeight = heights[Math.floor(heights.length / 2)];

  // Lines within this vertical distance are considered
  // part of the same visual receipt row.
  const tolerance = Math.max(8, medianHeight * 0.65);

  // 3. Sort by vertical position.
  const sorted = [...lines].sort(
    (a, b) => a.frame.y + a.frame.height / 2 -
              (b.frame.y + b.frame.height / 2)
  );

  // 4. Group lines into visual rows.
  const rows: {
    centerY: number;
    lines: OcrLine[];
    words: OcrElement[];
  }[] = [];

  for (const line of sorted) {
    const centerY = line.frame.y + line.frame.height / 2;

    // Find an existing row close to this line.
    let bestRow = rows.find(
      (row) => Math.abs(row.centerY - centerY) <= tolerance
    );

    if (!bestRow) {
      bestRow = {
        centerY,
        lines: [],
        words: [],
      };

      rows.push(bestRow);
    }

    bestRow.lines.push(line);

    // Retain word-level geometry for crop extraction.
    if (line.elements && line.elements.length > 0) {
      bestRow.words.push(...line.elements);
    }

    // Update the average vertical position.
    bestRow.centerY =
      bestRow.lines.reduce(
        (sum, item) =>
          sum + item.frame.y + item.frame.height / 2,
        0
      ) / bestRow.lines.length;
  }

  // 5. Sort text inside each row from left to right.
  const visualRows = rows.map((row) => ({
    text: row.lines
      .sort((a, b) => a.frame.x - b.frame.x)
      .map((line) => line.text.trim())
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim(),
    words: row.words,
  }));

  // Debug: inspect reconstructed receipt rows.
  console.log('========== VISUAL RECEIPT ROWS ==========');
  visualRows.forEach((row) => console.log(row.text));
  console.log('==========================================');

  // 6. Identify product rows.
  const ignoredWords =
    /^(item|price|qty|quantity|total|gross|net|subtotal|vat|tax|service|cash|card|bill|date|time|waiter|discount|payment|amount)\b/i;

  // Normalize OCR decimal formatting.
  // Example: "330 .00" becomes "330.00".
  const normalizeDecimals = (value: string) =>
    value.replace(
      /(\d+)\s*[.,]\s*(\d{2})(?!\d)/g,
      '$1.$2'
    );

  const numberPattern = /\d+[.,]\d{2,3}/g;

  const items: ReceiptItem[] = [];
  const nameCrops = new Map<string, NameCropRect>();

  visualRows.forEach((visualRow, index) => {
    const originalRow = visualRow.text;

    const row = normalizeDecimals(originalRow);

    if (!row || ignoredWords.test(row)) return;

    const matches = [...row.matchAll(numberPattern)];

    // Expected columns: price, quantity, total.
    if (matches.length < 3) return;

    const firstNumber = matches[0].index!;

    const name = row
      .slice(0, firstNumber)
      .trim()
      .replace(/[-:]+$/, '');

    // A name that contains no Latin letters cannot be reliably
    // recognized by the Latin model. Keep the row (its numeric values
    // are still valid) and fall back to an image crop of the name.
    const nameUnusable = !/[a-zA-Z]/.test(name);

    if (!nameUnusable && ignoredWords.test(name)) return;

    const numbers = matches.map((match) => match[0]);

    const ocrPrice = Number(
      numbers[numbers.length - 3]
    );

    const quantity = Number(
      numbers[numbers.length - 2]
    );

    const total = Number(
      numbers[numbers.length - 1]
    );

    if (
      !Number.isFinite(ocrPrice) ||
      !Number.isFinite(quantity) ||
      !Number.isFinite(total) ||
      quantity <= 0
    )
      return;

    // Calculate expected unit price using the line total.
    const calculatedPrice = total / quantity;

    // Detect inconsistencies.
    const priceMismatch =
      Math.abs(ocrPrice * quantity - total) > 0.02;

    // Use the calculated price if OCR values disagree.
    const finalPrice = priceMismatch
      ? calculatedPrice
      : ocrPrice;

    if (priceMismatch) {
      console.log('PRICE CORRECTION:', {
        name,
        originalOCRPrice: ocrPrice,
        quantity,
        total,
        correctedPrice: finalPrice,
      });
    }

    // Convert to the domain model. Prices are rounded to integer minor
    // currency units (equivalent to the previous toFixed(2) behavior);
    // quantities become scaled integers (3 decimal places).
    const unitPriceMinor = Math.round(finalPrice * 100);
    const receiptQuantity = toScaledQuantity(quantity);

    // Handle unsafe conversions explicitly instead of inventing values.
    if (
      !Number.isSafeInteger(unitPriceMinor) ||
      unitPriceMinor < 0 ||
      !Number.isSafeInteger(receiptQuantity) ||
      receiptQuantity <= 0
    ) {
      console.warn('Skipped item with unconvertible OCR values:', {
        name,
        finalPrice,
        quantity,
      });
      return;
    }

    const itemId = `${index}`;

    items.push({
      id: itemId,
      name,
      unitPriceMinor,
      receiptQuantity,
      payableQuantity: 0,
    });

    if (nameUnusable) {
      // Record where the name sits on the receipt so the UI can show
      // an image crop instead of unreliable OCR text.
      const cropRect = findNameCropRect(visualRow.words);
      if (cropRect) {
        nameCrops.set(itemId, cropRect);
      } else {
        console.warn(
          'Item name is not readable and no crop could be derived:',
          { name, row: originalRow }
        );
      }
    }
  });

  return { items, nameCrops };
}