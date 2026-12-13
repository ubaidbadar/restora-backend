import { describe, expect, it } from 'bun:test';
import type { IOrderItem } from '../src/models/order';
import kitchenChanges from '../src/utils/kitchen_changes';

const item = (itemId: string, name: string, qty: number, sizeId?: string): IOrderItem => ({
  itemId,
  name,
  qty,
  price: 0,
  ...(sizeId ? { sizeId } : {}),
});

describe('kitchenChanges', () => {
  it('marks additions, quantity changes, removals and unchanged dishes for context', () => {
    const before = [
      item('karahi', 'Chicken Karahi', 1, 'half'),
      item('naan', 'Roghni Naan', 2),
      item('drink', 'Soft Drink', 2),
    ];
    const after = [
      item('karahi', 'Chicken Karahi', 1, 'half'),
      item('naan', 'Roghni Naan', 3),
      item('mint', 'Mint Margarita', 1),
    ];

    expect(kitchenChanges(before, after).map(line => [line.name, line.qty])).toEqual([
      ['CANCEL Roghni Naan', 2],
      ['CANCEL Soft Drink', 2],
      ['NEW Roghni Naan', 3],
      ['NEW Mint Margarita', 1],
      ['ALREADY SENT Chicken Karahi', 1],
    ]);
  });

  it('marks every line as already sent when the order itself did not change', () => {
    const before = [item('karahi', 'Chicken Karahi', 1), item('naan', 'Roghni Naan', 2)];
    expect(kitchenChanges(before, before).map(line => line.name)).toEqual([
      'ALREADY SENT Chicken Karahi',
      'ALREADY SENT Roghni Naan',
    ]);
  });

  it('cuts the old line and reissues the new quantity instead of printing a net difference', () => {
    const changes = kitchenChanges([item('naan', 'Roghni Naan', 2)], [item('naan', 'Roghni Naan', 3)]);
    expect(changes.map(line => [line.name, line.qty])).toEqual([
      ['CANCEL Roghni Naan', 2],
      ['NEW Roghni Naan', 3],
    ]);
  });
});
