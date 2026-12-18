import { OrderService } from './order.service';

describe('OrderService.createPosOrder', () => {
  const product = { id: 'p1', name: 'Cơm', price: '25000.00', isActive: true };

  const createContext = (products: any[] = [product]) => {
    const orderRepository = {
      findOne: jest.fn().mockResolvedValue({ id: 'order-id', items: [] }),
    };
    const manager = {
      update: jest.fn(),
      save: jest.fn(async (_entity: any, value: any) => ({
        ...value,
        id: 'order-id',
      })),
      create: jest.fn((_entity: any, value: any) => value),
      findOne: jest.fn(),
      getRepository: jest.fn(() => orderRepository),
    };
    const autoDebitExists = jest.fn().mockResolvedValue(false);
    const dataSource = {
      getRepository: () => ({
        find: jest.fn().mockResolvedValue(products),
        exists: autoDebitExists,
      }),
      transaction: jest.fn(async (callback) => callback(manager)),
    };
    const orderItemService = { createManyForOrder: jest.fn() };
    const paymentService = { createSuccessPayment: jest.fn() };
    const walletService = { chargeForOrder: jest.fn() };
    const kitchenService = {
      createTicketInTransaction: jest.fn(),
      createTicketForPaidOrder: jest.fn(),
      orderForLegacyStockExport: jest.fn().mockResolvedValue({ items: [] }),
    };
    const service = new OrderService(
      orderRepository as any,
      {} as any,
      dataSource as any,
      { generateNextOrderNumber: jest.fn().mockResolvedValue(1) } as any,
      orderItemService as any,
      paymentService as any,
      walletService as any,
      {} as any,
      {
        emitOrderCreated: jest.fn(),
        emitOrderPaymentReceived: jest.fn(),
        emitOrderPaid: jest.fn(),
        emitOrderPreparing: jest.fn(),
        emitOrderStatusChanged: jest.fn(),
      } as any,
      {} as any,
      kitchenService as any,
    );
    return {
      service,
      manager,
      orderRepository,
      orderItemService,
      paymentService,
      walletService,
      kitchenService,
      autoDebitExists,
    };
  };
  const dto = (overrides = {}): any => ({
    createdBy: 'user-id',
    customerId: 'customer-id',
    items: [{ productId: 'p1', quantity: 2, unitPrice: 1 }],
    ...overrides,
  });

  it('uses the database price, not the client price', async () => {
    const c = createContext();
    await c.service.createPosOrder(dto());
    expect(c.orderItemService.createManyForOrder).toHaveBeenCalledWith(
      'order-id',
      [expect.objectContaining({ unitPrice: 25000, totalAmount: 50000 })],
      c.manager,
    );
    expect(c.paymentService.createSuccessPayment).not.toHaveBeenCalled();
  });

  it('charges the wallet before recording a wallet payment', async () => {
    const c = createContext();
    await c.service.createPosOrder(
      dto({ payment: { method: 'WALLET', amount: 50000 } }),
    );
    expect(c.walletService.chargeForOrder).toHaveBeenCalledWith(
      'customer-id',
      50000,
      'order-id',
      c.manager,
    );
    expect(c.manager.update).toHaveBeenCalledWith(
      expect.anything(),
      'order-id',
      expect.objectContaining({ paymentStatus: 'PAID' }),
    );
  });

  it('does not mark the order paid when the wallet charge fails', async () => {
    const c = createContext();
    c.walletService.chargeForOrder.mockRejectedValue(new Error('over limit'));
    await expect(
      c.service.createPosOrder(
        dto({ payment: { method: 'WALLET', amount: 50000 } }),
      ),
    ).rejects.toThrow('over limit');
    expect(c.paymentService.createSuccessPayment).not.toHaveBeenCalled();
    expect(c.manager.update).not.toHaveBeenCalled();
  });

  it.each([
    ['no customer', { customerId: undefined }, 50000],
    ['amount above total', {}, 50001],
  ])('rejects a wallet payment with %s', async (_, overrides, amount) => {
    const c = createContext();
    await expect(
      c.service.createPosOrder(
        dto({ ...overrides, payment: { method: 'WALLET', amount } }),
      ),
    ).rejects.toThrow();
    expect(c.manager.save).not.toHaveBeenCalled();
  });

  it('does not charge the wallet for a cash payment', async () => {
    const c = createContext();
    await c.service.createPosOrder(
      dto({ payment: { method: 'CASH', amount: 50000 } }),
    );
    expect(c.walletService.chargeForOrder).not.toHaveBeenCalled();
    expect(c.paymentService.createSuccessPayment).toHaveBeenCalled();
  });

  it('keeps a paid order successful when notifying the kitchen fails', async () => {
    const c = createContext();
    c.kitchenService.createTicketForPaidOrder.mockRejectedValue(
      new Error('socket'),
    );
    await expect(
      c.service.createPosOrder(
        dto({ payment: { method: 'WALLET', amount: 50000 } }),
      ),
    ).resolves.toEqual(expect.objectContaining({ id: 'order-id' }));
  });

  it('refuses cash while an auto debit result is unknown', async () => {
    const c = createContext();
    c.autoDebitExists.mockResolvedValue(true);
    c.orderRepository.findOne.mockResolvedValue({
      id: 'order-id',
      totalAmount: 15000,
      paymentStatus: 'UNPAID',
      status: 3,
    } as any);
    await expect(
      c.service.receiveCashPayment('order-id', { amount: 15000 }),
    ).rejects.toThrow('trích nợ tự động');
    expect(c.paymentService.createSuccessPayment).not.toHaveBeenCalled();
  });

  it('rejects an expected total that differs from the database total', async () => {
    const c = createContext();
    await expect(c.service.createPosOrder(dto(), 1000)).rejects.toThrow();
    expect(c.manager.save).not.toHaveBeenCalled();
  });

  it.each([
    ['unknown', []],
    ['inactive', [{ ...product, isActive: false }]],
  ])('rejects %s products', async (_, products) => {
    const c = createContext(products);
    await expect(c.service.createPosOrder(dto())).rejects.toThrow();
  });

  it('charges the full amount and ignores a couponId in processPayment', async () => {
    const c = createContext();
    c.orderRepository.findOne.mockResolvedValue({
      id: 'order-id',
      totalAmount: 15000,
      items: [],
    } as any);
    await c.service.processPayment('order-id', {
      method: 'WALLET',
      amount: 15000,
      customerId: 'customer-id',
      couponId: 'old-coupon',
    });
    expect(c.walletService.chargeForOrder).toHaveBeenCalledWith(
      'customer-id',
      15000,
      'order-id',
      c.manager,
    );
    expect(c.manager.update.mock.calls[0][2]).not.toHaveProperty('couponId');
  });
});
