/**
 * What the kitchen needs when an order changes. Changed lines are cancelled first, then reissued at the new quantity;
 * unchanged dishes travel as "ALREADY SENT" context only when at least one dish for that station actually changed.
 */
export interface KitchenLine {
  itemId: string;
  name: string;
  qty: number;
  sizeId?: string;
  sizeName?: string;
  addonIds?: string[];
  addons?: { name: string }[];
  note?: string;
}

/** The same dish when it is the same item, size, add-ons and note. */
export const kitchenLineKey = (item: KitchenLine) => [
  item.itemId,
  item.sizeId ?? item.sizeName ?? '',
  (item.addonIds?.length ? [...item.addonIds] : (item.addons ?? []).map(addon => addon.name)).sort().join(','),
  item.note ?? '',
].join('|');

export default function kitchenChanges<T extends KitchenLine>(before: readonly T[], after: readonly T[]): T[] {
  const count = (items: readonly T[]) => {
    const lines = new Map<string, { item: T; qty: number }>();
    // JSON cloning turns Mongoose subdocuments into plain objects and also avoids mutating either input array.
    for (const item of JSON.parse(JSON.stringify(items)) as T[]) {
      const key = kitchenLineKey(item);
      const line = lines.get(key);
      if (line) line.qty += item.qty;
      else lines.set(key, { item, qty: item.qty });
    }
    return lines;
  };

  const was = count(before);
  const now = count(after);
  const cancelled: T[] = [];
  const added: T[] = [];
  const sent: T[] = [];

  // Stop the old quantity before asking the kitchen to make the new quantity.
  for (const [key, { item, qty }] of was) {
    if ((now.get(key)?.qty ?? 0) !== qty) cancelled.push({ ...item, qty, name: 'CANCEL ' + item.name });
  }
  for (const [key, { item, qty }] of now) {
    if ((was.get(key)?.qty ?? 0) !== qty) added.push({ ...item, qty, name: 'NEW ' + item.name });
    else sent.push({ ...item, qty, name: 'ALREADY SENT ' + item.name });
  }

  return [...cancelled, ...added, ...sent];
}
