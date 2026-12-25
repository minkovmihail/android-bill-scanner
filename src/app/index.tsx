
import { useMemo, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    Image,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from "react-native";

import * as ImagePicker from "expo-image-picker";
import MlkitOcr from "rn-mlkit-ocr";

import {
    type ReceiptItem,
    toScaledQuantity,
} from "@/domain/receipt";
import {
    calculateTotal,
    decreasePayableQuantity,
    increasePayableQuantity,
    toggleItemSelection,
} from "@/domain/calculations";
import { ReceiptItemRow } from "@/components/receipt-item-row";
import { ReceiptTotal } from "@/components/receipt-total";

type OcrLine = {
  text: string;
  frame: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
};

function parseReceipt(blocks: any[]): ReceiptItem[] {
  // 1. Collect all lines and their positions.
  const lines: OcrLine[] = blocks.flatMap((block) =>
    block.lines.map((line: OcrLine) => line)
  );

  if (lines.length === 0) return [];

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
      };

      rows.push(bestRow);
    }

    bestRow.lines.push(line);

    // Update the average vertical position.
    bestRow.centerY =
      bestRow.lines.reduce(
        (sum, item) =>
          sum + item.frame.y + item.frame.height / 2,
        0
      ) / bestRow.lines.length;
  }

  // 5. Sort text inside each row from left to right.
  const visualRows = rows.map((row) =>
    row.lines
      .sort((a, b) => a.frame.x - b.frame.x)
      .map((line) => line.text.trim())
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
  );

  // Debug: inspect reconstructed receipt rows.
  console.log("========== VISUAL RECEIPT ROWS ==========");
  visualRows.forEach((row) => console.log(row));
  console.log("==========================================");


  // 6. Identify product rows.
  const ignoredWords =
    /^(item|price|qty|quantity|total|gross|net|subtotal|vat|tax|service|cash|card|bill|date|time|waiter|discount|payment|amount)\b/i;

  // Normalize OCR decimal formatting.
  // Example: "330 .00" becomes "330.00".
  const normalizeDecimals = (value: string) =>
    value.replace(
      /(\d+)\s*[.,]\s*(\d{2})(?!\d)/g,
      "$1.$2"
    );

  const numberPattern = /\d+[.,]\d{2,3}/g;

  const items: ReceiptItem[] = [];

  visualRows.forEach((originalRow, index) => {
    const row = normalizeDecimals(originalRow);

    if (!row || ignoredWords.test(row)) return;

    const matches = [...row.matchAll(numberPattern)];

    // Expected columns: price, quantity, total.
    if (matches.length < 3) return;

    const firstNumber = matches[0].index!;

    const name = row
      .slice(0, firstNumber)
      .trim()
      .replace(/[-:]+$/, "");

    if (!name || !/[a-zA-Z]/.test(name)) return;
    if (ignoredWords.test(name)) return;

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
    ) return;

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
      console.log("PRICE CORRECTION:", {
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
      console.warn("Skipped item with unconvertible OCR values:", {
        name,
        finalPrice,
        quantity,
      });
      return;
    }

    items.push({
      id: `${index}`,
      name,
      unitPriceMinor,
      receiptQuantity,
      payableQuantity: 0,
    });

  });

  return items;
}


export default function App() {
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [recognizedText, setRecognizedText] = useState("");
  const [items, setItems] = useState<ReceiptItem[]>([]);
  const [loading, setLoading] = useState(false);

  // The total is always derived from the current items; it is never
  // stored in state.
  const totalMinor = useMemo(() => calculateTotal(items), [items]);

  function updateItem(updated: ReceiptItem) {
    setItems((current) =>
      current.map((item) => (item.id === updated.id ? updated : item))
    );
  }

  function handleToggle(item: ReceiptItem) {
    updateItem(toggleItemSelection(item));
  }

  function handleIncrease(item: ReceiptItem) {
    updateItem(increasePayableQuantity(item));
  }

  function handleDecrease(item: ReceiptItem) {
    updateItem(decreasePayableQuantity(item));
  }

  async function processImage(uri: string) {
    setImageUri(uri);
    setLoading(true);
    setRecognizedText("");
    setItems([]);

    try {
      // Run Google ML Kit OCR.
      const result = await MlkitOcr.recognizeText(uri);

      setRecognizedText(result.text);

      // Convert OCR text into receipt items.
      const parsedItems = parseReceipt(result.blocks);

      setItems(parsedItems);

      if (parsedItems.length === 0) {
        Alert.alert(
          "No items found",
          "Text was recognized, but no receipt items could be extracted. Check the original OCR text."
        );
      }
    } catch (error) {
      console.error("OCR error:", error);

      Alert.alert(
        "OCR Error",
        "Something went wrong while recognizing the image."
      );
    } finally {
      setLoading(false);
    }
  }

  async function takePicture() {
    const permission =
      await ImagePicker.requestCameraPermissionsAsync();

    if (!permission.granted) {
      Alert.alert(
        "Permission required",
        "Camera permission is needed to take a receipt picture."
      );
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      quality: 1,
    });

    if (!result.canceled && result.assets.length > 0) {
      processImage(result.assets[0].uri);
    }
  }

  async function selectPicture() {
    const result = await ImagePicker.launchImageLibraryAsync({
      quality: 1,
    });

    if (!result.canceled && result.assets.length > 0) {
      processImage(result.assets[0].uri);
    }
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
    >
      <Text style={styles.title}>Restaurant Bill Scanner</Text>

      <Text style={styles.subtitle}>
        Take a picture of a restaurant receipt
        and extract its items using Google ML Kit.
      </Text>

      {/* Image selection buttons */}

      <View style={styles.buttonRow}>
        <TouchableOpacity
          style={styles.primaryButton}
          onPress={takePicture}
        >
          <Text style={styles.buttonText}>
            Take Picture
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.secondaryButton}
          onPress={selectPicture}
        >
          <Text style={styles.buttonText}>
            Gallery
          </Text>
        </TouchableOpacity>
      </View>

      {/* Receipt image */}

      {imageUri && (
        <View style={styles.imageContainer}>
          <Text style={styles.sectionTitle}>
            Receipt Image
          </Text>

          <Image
            source={{ uri: imageUri }}
            style={styles.receiptImage}
            resizeMode="contain"
          />
        </View>
      )}

      {/* OCR loading */}

      {loading && (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#2563eb" />
          <Text style={styles.loadingText}>
            Recognizing text...
          </Text>
        </View>
      )}

      {/* Parsed receipt items */}

      {items.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>
            Recognized Items ({items.length})
          </Text>

          <View style={styles.itemList}>
            {items.map((item) => (
              <ReceiptItemRow
                key={item.id}
                item={item}
                onPress={handleToggle}
                onIncreaseQuantity={handleIncrease}
                onDecreaseQuantity={handleDecrease}
              />
            ))}
          </View>

          <ReceiptTotal totalMinor={totalMinor} />
        </View>
      )}


    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#f8fafc",
  },

  content: {
    padding: 20,
    paddingTop: 60,
    paddingBottom: 50,
  },

  title: {
    fontSize: 26,
    fontWeight: "bold",
    color: "#0f172a",
  },

  subtitle: {
    fontSize: 14,
    color: "#64748b",
    marginTop: 8,
    marginBottom: 24,
    lineHeight: 21,
  },

  buttonRow: {
    flexDirection: "row",
    gap: 12,
  },

  primaryButton: {
    flex: 1,
    backgroundColor: "#2563eb",
    padding: 15,
    borderRadius: 10,
    alignItems: "center",
  },

  secondaryButton: {
    flex: 1,
    backgroundColor: "#475569",
    padding: 15,
    borderRadius: 10,
    alignItems: "center",
  },

  buttonText: {
    color: "#ffffff",
    fontWeight: "600",
  },

  imageContainer: {
    marginTop: 25,
  },

  receiptImage: {
    width: "100%",
    height: 300,
    backgroundColor: "#e2e8f0",
    borderRadius: 10,
    marginTop: 10,
  },

  loadingContainer: {
    alignItems: "center",
    padding: 30,
  },

  loadingText: {
    marginTop: 10,
    color: "#64748b",
  },

  section: {
    marginTop: 30,
  },

  sectionTitle: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#0f172a",
    marginBottom: 12,
  },

  itemList: {
    gap: 8,
  },

  rawTextContainer: {
    backgroundColor: "#e2e8f0",
    padding: 15,
    borderRadius: 8,
  },

  rawText: {
    fontSize: 13,
    color: "#334155",
    lineHeight: 21,
  },
});
