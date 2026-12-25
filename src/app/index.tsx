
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
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import MlkitOcr from "rn-mlkit-ocr";

import {
    type ReceiptItem,
} from "@/domain/receipt";
import {
    parseReceipt,
    frameExtent,
    computeNameCropRect,
    type NameCropRect,
} from "@/domain/receipt-parser";
import {
    calculateTotal,
    decreasePayableQuantity,
    increasePayableQuantity,
    toggleItemSelection,
} from "@/domain/calculations";
import { ReceiptItemRow } from "@/components/receipt-item-row";
import { ReceiptTotal } from "@/components/receipt-total";

/**
 * Creates a cached crop of an item name from the original receipt image.
 *
 * `rect` is in EXIF-corrected original-image pixel coordinates — the same
 * coordinate system as the ML Kit frames — so no scaling or rotation is
 * applied.
 *
 * `imageWidth`/`imageHeight` are the dimensions of the EXIF-corrected
 * bitmap; they come from the OCR pipeline context (never from
 * ImagePickerAsset, whose dimensions may be unrotated). Used only to clamp
 * the crop to the image, since the crop module rejects out-of-bounds
 * rects. Returns undefined when the crop cannot be produced; the caller
 * must then handle the item without a name image (never with an invented
 * name).
 */
async function cropItemName(
  imageUri: string,
  rect: NameCropRect,
  imageWidth: number,
  imageHeight: number
): Promise<string | undefined> {
  // Small padding so characters are not cut off at the crop edges.
  const padding = 8;

  const crop = computeNameCropRect(
    rect,
    padding,
    imageWidth,
    imageHeight
  );

  // Nothing left after clamping to the image.
  if (!crop) return undefined;

  // The crop module loads the image with its EXIF orientation applied
  // (same orientation handling as the OCR module), so frames and crop
  // coordinates share the same coordinate system.
  const manipulator = ImageManipulator.manipulate(imageUri);
  manipulator.crop(crop);
  const imageRef = await manipulator.renderAsync();
  const saved = await imageRef.saveAsync({
    compress: 0.9,
    format: SaveFormat.JPEG,
  });
  imageRef.release();
  return saved.uri;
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
      const { items: parsedItems, nameCrops } =
        parseReceipt(result.blocks);

      // Dimensions of the EXIF-corrected image the OCR ran on, used to
      // clamp crop rects. (ImagePickerAsset width/height can be
      // unrotated and inconsistent with the OCR frames.)
      const extent = frameExtent(result.blocks);

      // Generate image crops for items whose OCR name was unusable.
      // Crop failures must not break the receipt workflow: those items
      // simply keep a (possibly empty) name and no image.
      for (const item of parsedItems) {
        const cropRect = nameCrops.get(item.id);
        if (!cropRect) continue;

        try {
          const cropUri = await cropItemName(
            uri,
            cropRect,
            extent.width,
            extent.height
          );
          if (cropUri) {
            item.nameImageUri = cropUri;
          } else {
            console.warn(
              "No name image crop produced for item:",
              item.id
            );
          }
        } catch (error) {
          console.warn(
            "Failed to crop item name image:",
            item.id,
            error
          );
        }
      }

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
