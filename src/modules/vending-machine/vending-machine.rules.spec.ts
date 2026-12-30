import { VendingSlot } from '../../entities/vending-machine.entity';
import { groupShelves, layoutError, planLayout } from './vending-machine.rules';

const slot = (code: string, patch = {}) => ({
  code,
  productId: 'p1',
  quantity: 5,
  capacity: 10,
  lowThreshold: 2,
  active: true,
  ...patch,
});
const shelf = (label: string, ...slots: ReturnType<typeof slot>[]) => ({
  label,
  slots,
});

describe('vending layout', () => {
  it('accepts a valid layout', () => {
    expect(
      layoutError([shelf('A', slot('A01')), shelf('B', slot('B01'))], []),
    ).toBeNull();
  });

  it.each([
    [[shelf('A', slot('A01')), shelf('A', slot('A02'))], 'Kệ A bị trùng'],
    [[shelf('A', slot('A01')), shelf('B', slot('A01'))], 'Khay A01 bị trùng'],
    [[shelf('A', slot('A01', { quantity: 11 }))], 'số lượng vượt sức chứa'],
    [[shelf('A', slot('A01', { lowThreshold: 11 }))], 'ngưỡng sắp hết'],
    [[shelf('A', slot('A01', { productId: null }))], 'chưa chọn sản phẩm'],
  ])('rejects an invalid layout %#', (shelves, message) => {
    expect(layoutError(shelves, [])).toContain(message);
  });

  it('only removes slots that are empty', () => {
    const shelves = [shelf('A', slot('A01'))];
    expect(layoutError(shelves, [{ id: '2', code: 'A02', quantity: 1 }])).toBe(
      'Khay A02 còn hàng, hãy đưa số lượng về 0 trước khi xóa',
    );
    expect(
      layoutError(shelves, [{ id: '2', code: 'A02', quantity: 0 }]),
    ).toBeNull();
  });

  it('keeps ids by slot code, inserts new slots and removes missing ones', () => {
    const plan = planLayout(
      [shelf('B', slot('A01')), shelf('A', slot('A03'))],
      [
        { id: '1', code: 'A01', quantity: 5 },
        { id: '2', code: 'A02', quantity: 0 },
      ],
    );
    expect(plan.removeIds).toEqual(['2']);
    expect(
      plan.save.map(({ id, shelf, code, sortOrder }) => [
        id,
        shelf,
        code,
        sortOrder,
      ]),
    ).toEqual([
      ['1', 'B', 'A01', 0],
      [undefined, 'A', 'A03', 1],
    ]);
  });

  it('groups stored slots by shelf in saved order', () => {
    const stored = [
      { shelf: 'A', code: 'A02', sortOrder: 2 },
      { shelf: 'B', code: 'B01', sortOrder: 0 },
      { shelf: 'A', code: 'A01', sortOrder: 1 },
    ] as VendingSlot[];
    expect(
      groupShelves(stored).map((s) => [s.label, s.slots.map((x) => x.code)]),
    ).toEqual([
      ['B', ['B01']],
      ['A', ['A01', 'A02']],
    ]);
  });
});
