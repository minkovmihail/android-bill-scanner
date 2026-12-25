import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import {
  type ReceiptItem,
  isItemSelected,
} from '@/domain/receipt';
import { itemPayableMinor } from '@/domain/calculations';
import { Spacing } from '@/constants/theme';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';

/**
 * Formats a money amount in integer minor currency units for display.
 * The project has no currency-formatting convention yet; this matches the
 * existing screen's `toFixed(2)` style.
 */
export function formatMinorCurrency(minor: number): string {
  return (minor / 100).toFixed(2);
}

/**
 * Formats a scaled-integer quantity for display, dropping trailing zeros:
 * 1000 -> "1", 1500 -> "1.5", 250 -> "0.25", 125 -> "0.125".
 *
 * Input is already scaled (real value * 1000); do not scale again.
 */
export function formatQuantity(quantity: number): string {
  const sign = quantity < 0 ? '-' : '';
  const abs = Math.abs(Math.round(quantity));
  const whole = Math.floor(abs / 1000);
  const fraction = abs % 1000;
  if (fraction === 0) return `${sign}${whole}`;
  const fractionText = String(fraction).padStart(3, '0').replace(/0+$/, '');
  return `${sign}${whole}.${fractionText}`;
}

type QuantityControlsProps = {
  item: ReceiptItem;
  onIncrease: () => void;
  onDecrease: () => void;
};

function QuantityControls({ item, onIncrease, onDecrease }: QuantityControlsProps) {
  const theme = useTheme();
  const atMax = item.payableQuantity >= item.receiptQuantity;

  return (
    <View style={styles.quantityControls}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`Decrease quantity of ${item.name}`}
        hitSlop={8}
        style={[styles.quantityButton, { borderColor: theme.backgroundSelected }]}
        onPress={onDecrease}>
        <Text style={[styles.quantityButtonText, { color: theme.text }]}>−</Text>
      </TouchableOpacity>

      <ThemedText style={styles.quantityValue} themeColor="text">
        {formatQuantity(item.payableQuantity)}
      </ThemedText>

      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`Increase quantity of ${item.name}`}
        accessibilityState={{ disabled: atMax }}
        disabled={atMax}
        hitSlop={8}
        style={[
          styles.quantityButton,
          { borderColor: theme.backgroundSelected },
          atMax && styles.quantityButtonDisabled,
        ]}
        onPress={onIncrease}>
        <Text
          style={[
            styles.quantityButtonText,
            { color: atMax ? theme.textSecondary : theme.text },
          ]}>
          +
        </Text>
      </TouchableOpacity>
    </View>
  );
}

export type ReceiptItemRowProps = {
  item: ReceiptItem;
  onPress: (item: ReceiptItem) => void;
  onIncreaseQuantity: (item: ReceiptItem) => void;
  onDecreaseQuantity: (item: ReceiptItem) => void;
};

export function ReceiptItemRow({
  item,
  onPress,
  onIncreaseQuantity,
  onDecreaseQuantity,
}: ReceiptItemRowProps) {
  const theme = useTheme();
  const selected = isItemSelected(item);

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={[
        styles.row,
        {
          backgroundColor: selected
            ? theme.backgroundSelected
            : theme.backgroundElement,
        },
      ]}
      onPress={() => onPress(item)}>
      <View style={styles.itemInfo}>
        {item.nameImageUri ? (
          <Image
            source={{ uri: item.nameImageUri }}
            style={styles.itemNameImage}
            resizeMode="contain"
            accessible={true}
            accessibilityLabel="Item name shown as receipt image"
          />
        ) : (
          <ThemedText numberOfLines={2} ellipsizeMode="tail" style={styles.itemName}>
            {item.name}
          </ThemedText>
        )}
        <ThemedText themeColor="textSecondary" style={styles.itemPrice}>
          {formatMinorCurrency(item.unitPriceMinor)}
          {' × '}
          {formatQuantity(item.receiptQuantity)}
          {isItemSelected(item) && (
            <ThemedText themeColor="textSecondary">
              {' '}
              ({formatMinorCurrency(itemPayableMinor(item))})
            </ThemedText>
          )}
        </ThemedText>
      </View>

      {selected ? (
        <QuantityControls
          item={item}
          onIncrease={() => onIncreaseQuantity(item)}
          onDecrease={() => onDecreaseQuantity(item)}
        />
      ) : (
        <View
          style={[
            styles.selectionIndicator,
            { borderColor: theme.textSecondary },
          ]}
        />
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: 10,
    gap: Spacing.two,
  },
  itemInfo: {
    flex: 1,
    minWidth: 0,
  },
  itemName: {
    fontWeight: '600',
  },
  itemNameImage: {
    width: '100%',
    height: 40,
  },
  itemPrice: {
    marginTop: Spacing.half,
    fontSize: 13,
  },
  quantityControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  quantityButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quantityButtonDisabled: {
    opacity: 0.4,
  },
  quantityButtonText: {
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '600',
    marginTop: -2,
  },
  quantityValue: {
    minWidth: 48,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  selectionIndicator: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
  },
});
