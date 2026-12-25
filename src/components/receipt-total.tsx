import { StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { formatMinorCurrency } from '@/components/receipt-item-row';

export type ReceiptTotalProps = {
  /** Total payable amount in integer minor currency units (e.g. cents). */
  totalMinor: number;
};

/**
 * Displays the payable total. The total is always derived from the
 * selected items via `calculateTotal`; this component holds no state.
 */
export function ReceiptTotal({ totalMinor }: ReceiptTotalProps) {
  const theme = useTheme();

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.backgroundElement,
          borderTopColor: theme.backgroundSelected,
        },
      ]}>
      <ThemedText themeColor="textSecondary" style={styles.label}>
        Total
      </ThemedText>
      <ThemedText style={styles.amount}>
        {formatMinorCurrency(totalMinor)}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    borderRadius: 10,
    borderTopWidth: 1,
  },
  label: {
    fontSize: 16,
    fontWeight: '600',
  },
  amount: {
    fontSize: 22,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
