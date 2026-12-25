import {
  calculateTotal,
  changePayableQuantity,
  decreasePayableQuantity,
  increasePayableQuantity,
  itemPayableMinor,
  quantityStepFor,
  selectItem,
  toggleItemSelection,
} from '@/domain/calculations';
import {
  type ReceiptItem,
} from '@/domain/receipt';

function makeItem(
  overrides: Partial<ReceiptItem> = {}
): ReceiptItem {
  return {
    id: '1',
    name: 'Coffee',
    unitPriceMinor: 1250, // 12.50
    receiptQuantity: 2000, // 2.000
    payableQuantity: 0,
    ...overrides,
  };
}

describe('quantityStepFor', () => {
  it('uses step 1 for whole-number quantities', () => {
    expect(quantityStepFor(1000)).toBe(1000);
    expect(quantityStepFor(2000)).toBe(1000);
  });

  it('uses the place value of the least significant digit', () => {
    expect(quantityStepFor(1500)).toBe(100); // 1.5 -> 0.1
    expect(quantityStepFor(250)).toBe(10); // 0.25 -> 0.01
    expect(quantityStepFor(125)).toBe(1); // 0.125 -> 0.001
  });

  it('never goes below the 0.001 minimum', () => {
    expect(quantityStepFor(0)).toBe(1);
    expect(quantityStepFor(-5)).toBe(1);
  });
});

describe('selectItem / deselectItem / toggleItemSelection', () => {
  it('selects an item with payable quantity 1', () => {
    const item = makeItem();
    expect(selectItem(item).payableQuantity).toBe(1000);
  });

  it('selects the full receipt quantity when below 1', () => {
    const item = makeItem({ receiptQuantity: 500 });
    expect(selectItem(item).payableQuantity).toBe(500);
  });

  it('does not mutate the input item', () => {
    const item = makeItem();
    selectItem(item);
    expect(item.payableQuantity).toBe(0);
  });

  it('toggles selection on and off', () => {
    const item = makeItem();
    const selected = toggleItemSelection(item);
    expect(selected.payableQuantity).toBe(1000);
    expect(toggleItemSelection(selected).payableQuantity).toBe(0);
  });
});

describe('increasePayableQuantity / decreasePayableQuantity', () => {
  it('increases by the quantity step', () => {
    const item = makeItem(); // step 1000
    expect(increasePayableQuantity(item).payableQuantity).toBe(1000);
    expect(increasePayableQuantity(increasePayableQuantity(item)).payableQuantity).toBe(2000);
  });

  it('clamps at the receipt quantity', () => {
    const item = makeItem();
    const full = increasePayableQuantity(
      increasePayableQuantity(item)
    );
    expect(increasePayableQuantity(full).payableQuantity).toBe(2000);
  });

  it('decreases by the quantity step', () => {
    const item = makeItem({ payableQuantity: 2000 });
    expect(decreasePayableQuantity(item).payableQuantity).toBe(1000);
  });

  it('deselects when decreased below one step', () => {
    const item = makeItem({ payableQuantity: 500 }); // below step 1000
    expect(decreasePayableQuantity(item).payableQuantity).toBe(0);
  });

  it('uses fractional steps for fractional quantities', () => {
    const item = makeItem({
      receiptQuantity: 1500, // 1.5, step 100 (0.1)
      payableQuantity: 1000,
    });
    expect(increasePayableQuantity(item).payableQuantity).toBe(1100);
    expect(decreasePayableQuantity(item).payableQuantity).toBe(900);
  });

  it('snaps off-step values to the nearest multiple of the step', () => {
    const item = makeItem({
      receiptQuantity: 1500, // step 100
      payableQuantity: 1050,
    });
    // +100 -> 1150 -> snaps to 1200
    expect(increasePayableQuantity(item).payableQuantity).toBe(1200);
  });
});

describe('changePayableQuantity', () => {
  it('clamps to [0, receiptQuantity]', () => {
    const item = makeItem();
    expect(changePayableQuantity(item, 10_000).payableQuantity).toBe(2000);
    expect(changePayableQuantity(item, -10_000).payableQuantity).toBe(0);
  });
});

describe('itemPayableMinor / calculateTotal', () => {
  it('computes payable amount for a partial quantity', () => {
    // 12.50 x 1.5 = 18.75 -> 1875 minor units
    const item = makeItem({ payableQuantity: 1500 });
    expect(itemPayableMinor(item)).toBe(1875);
  });

  it('unselected items contribute 0', () => {
    expect(itemPayableMinor(makeItem())).toBe(0);
  });

  it('sums totals across selected items only', () => {
    const a = makeItem({ id: 'a', payableQuantity: 1000 }); // 12.50
    const b = makeItem({
      id: 'b',
      unitPriceMinor: 500, // 5.00
      receiptQuantity: 1000,
      payableQuantity: 1000, // 5.00
    });
    const c = makeItem({ id: 'c' }); // unselected

    expect(calculateTotal([a, b, c])).toBe(1750);
    expect(calculateTotal([])).toBe(0);
  });
});