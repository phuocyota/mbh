import type { VendingSlot } from '../../entities/vending-machine.entity';
import type { VendingShelfDto } from './dto/vending-machine.dto';

type StoredSlot = Pick<VendingSlot, 'id' | 'code' | 'quantity'>;

const duplicate = (values: string[]) =>
  values.find((value, index) => values.indexOf(value) !== index);

/** Trả về lỗi đầu tiên của sơ đồ khay, hoặc null nếu hợp lệ. */
export function layoutError(
  shelves: VendingShelfDto[],
  stored: StoredSlot[],
): string | null {
  const slots = shelves.flatMap((shelf) => shelf.slots);
  const label = duplicate(shelves.map((shelf) => shelf.label));
  if (label) return `Kệ ${label} bị trùng`;
  const code = duplicate(slots.map((slot) => slot.code));
  if (code) return `Khay ${code} bị trùng`;

  for (const slot of slots) {
    if (slot.quantity > slot.capacity)
      return `Khay ${slot.code}: số lượng vượt sức chứa`;
    if (slot.lowThreshold > slot.capacity)
      return `Khay ${slot.code}: ngưỡng sắp hết vượt sức chứa`;
    if (!slot.productId && slot.quantity > 0)
      return `Khay ${slot.code}: có hàng nhưng chưa chọn sản phẩm`;
  }

  const codes = new Set(slots.map((slot) => slot.code));
  const stocked = stored.find(
    (slot) => slot.quantity > 0 && !codes.has(slot.code),
  );
  return stocked
    ? `Khay ${stocked.code} còn hàng, hãy đưa số lượng về 0 trước khi xóa`
    : null;
}

/** Ghép theo mã khay để giữ nguyên id của khay đã có. */
export function planLayout(shelves: VendingShelfDto[], stored: StoredSlot[]) {
  const ids = new Map(stored.map((slot) => [slot.code, slot.id]));
  const save = shelves
    .flatMap((shelf) =>
      shelf.slots.map((slot) => ({ ...slot, shelf: shelf.label })),
    )
    .map((slot, sortOrder) => ({
      id: ids.get(slot.code),
      shelf: slot.shelf,
      code: slot.code,
      sortOrder,
      productId: slot.productId ?? null,
      quantity: slot.quantity,
      capacity: slot.capacity,
      lowThreshold: slot.lowThreshold,
      active: slot.active,
    }));
  const kept = new Set(save.map((slot) => slot.code));
  const removeIds = stored
    .filter((slot) => !kept.has(slot.code))
    .map((slot) => slot.id);
  return { save, removeIds };
}

export function groupShelves(slots: VendingSlot[]) {
  const shelves = new Map<string, VendingSlot[]>();
  for (const slot of [...slots].sort((a, b) => a.sortOrder - b.sortOrder)) {
    shelves.set(slot.shelf, [...(shelves.get(slot.shelf) ?? []), slot]);
  }
  return [...shelves].map(([label, items]) => ({
    label,
    slots: items.map((slot) => ({
      id: slot.id,
      code: slot.code,
      productId: slot.productId,
      productName: slot.product?.name ?? null,
      quantity: slot.quantity,
      capacity: slot.capacity,
      lowThreshold: slot.lowThreshold,
      active: slot.active,
    })),
  }));
}
