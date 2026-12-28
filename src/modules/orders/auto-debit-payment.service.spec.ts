import { AutoDebitPaymentService } from './auto-debit-payment.service';

describe('AutoDebitPaymentService', () => {
  const createContext = (linked = true) => {
    const order: any = {
      id: 'order-id',
      orderCode: 'ORD1',
      totalAmount: 25000,
      status: 3,
      paymentStatus: 'UNPAID',
    };
    let row: any = null;
    const customer: any = { id: 'customer-id' };
    const manager: any = {
      findOne: jest.fn(async () => customer),
      query: jest.fn().mockResolvedValue([{ today: '30000', month: '30000' }]),
      create: (_entity: any, value: any) => value,
      save: jest.fn(async (_entity: any, value: any) => {
        row = { id: 'tx-id', appliedAt: null, checkedAt: null, ...value };
        return { ...row };
      }),
      update: jest.fn(async (entity: any, where: any, value: any) => {
        if (entity.name === 'Order') {
          Object.assign(order, value);
          return { affected: 1 };
        }
        if (where.status && where.status !== row.status) return { affected: 0 };
        Object.assign(row, value);
        return { affected: 1 };
      }),
      findOneOrFail: jest.fn(async (entity: any) =>
        entity.name === 'Order' ? order : { ...row },
      ),
      transaction: jest.fn((run: any) => run(manager)),
    };
    const transactions: any = {
      manager,
      findOne: jest.fn(async () => (row ? { ...row } : null)),
      findOneByOrFail: jest.fn(async () => ({ ...row })),
      find: jest.fn(async () => [{ ...row }]),
      update: jest.fn(async (_id: any, value: any) =>
        Object.assign(row, value),
      ),
    };
    const gateway = {
      newReferenceId: () => 'REF_1',
      send: jest.fn().mockResolvedValue({ errorCode: '66' }),
      queryTransaction: jest
        .fn()
        .mockResolvedValue({ errorCode: '00', amount: 25000 }),
      decrypt: jest.fn(),
    };
    const orderService: any = {
      updateStatus: jest.fn().mockResolvedValue(order),
      getOrderWithItems: jest.fn(async () => ({ ...order })),
      getInitialPaymentDto: (dto: any) => dto.payment ?? null,
      createPosOrder: jest.fn().mockResolvedValue(order),
      processPayment: jest.fn(async (_id: any, _dto: any, before: any) => {
        await before(manager);
        order.paymentStatus = 'PAID';
      }),
    };
    const service = new AutoDebitPaymentService(
      transactions,
      {
        findActive: jest.fn().mockResolvedValue(
          linked
            ? {
                id: 'account-id',
                sourceName: 'A',
                bankCode: '970422',
                contractId: 'KD1',
              }
            : null,
        ),
        decryptSourceNumber: () => '0123456789',
      } as any,
      gateway as any,
      orderService,
      { emitOrderUpdated: jest.fn() } as any,
    );
    return {
      service,
      order,
      customer,
      gateway,
      orderService,
      getRow: () => row,
    };
  };
  const pay = (c: any) => c.service.payOrder('order-id', 'customer', 'user');

  it('leaves customers without a linked account to the wallet', async () => {
    const c = createContext(false);
    expect(await pay(c)).toBeNull();
    expect(c.gateway.send).not.toHaveBeenCalled();
  });

  it('marks the order paid after the final status is confirmed', async () => {
    const c = createContext();
    const result = await pay(c);
    expect(result.autoDebit.status).toBe('SUCCESS');
    expect(c.order.paymentStatus).toBe('PAID');
    expect(c.gateway.send).toHaveBeenCalledWith(
      '6010',
      'REF_1',
      expect.objectContaining({ amount: 25000, sourceNumber: '0123456789' }),
    );
  });

  it('keeps a timed-out debit pending and never sends it again', async () => {
    const c = createContext();
    c.gateway.send.mockRejectedValue(new Error('timeout'));
    const result = await pay(c);
    expect(result.autoDebit.status).toBe('PENDING');
    expect(c.order.paymentStatus).toBe('UNPAID');

    await c.service.reconcile();
    expect(c.getRow().status).toBe('SUCCESS');
    expect(c.order.paymentStatus).toBe('PAID');
    expect(c.gateway.send).toHaveBeenCalledTimes(1);
  });

  it('does not debit an order over the spending limit', async () => {
    const c = createContext();
    c.customer.dailySpendingLimit = '50000.00';
    await expect(pay(c)).rejects.toThrow('Vượt hạn mức chi tiêu ngày');
    expect(c.getRow()).toBeNull();
    expect(c.gateway.send).not.toHaveBeenCalled();
  });

  it('does not create a POS order over the spending limit', async () => {
    const c = createContext();
    c.customer.dailySpendingLimit = '50000.00';
    await expect(
      c.service.createPosOrder({
        customerId: 'customer',
        createdBy: 'user',
        payment: { method: 'WALLET', amount: 25000 },
      } as any),
    ).rejects.toThrow('Vượt hạn mức chi tiêu ngày');
    expect(c.orderService.createPosOrder).not.toHaveBeenCalled();
  });

  it('applies a repeated callback once', async () => {
    const c = createContext();
    await pay(c);
    const body = { reference_id: 'REF_1', data: 'x' };
    expect((await c.service.processNotify(body)).errorCode).toBe('00');
    expect(c.orderService.processPayment).toHaveBeenCalledTimes(1);
  });

  it('does not trust a callback that 6011 does not confirm', async () => {
    const c = createContext();
    c.gateway.queryTransaction.mockResolvedValue(null);
    await pay(c);
    const result = await c.service.processNotify({
      reference_id: 'REF_1',
      data: 'x',
    });
    expect(result.errorCode).toBe('99');
    expect(c.order.paymentStatus).toBe('UNPAID');
  });

  it('does not accept a different amount', async () => {
    const c = createContext();
    c.gateway.queryTransaction.mockResolvedValue({
      errorCode: '00',
      amount: 1,
    });
    expect((await pay(c)).autoDebit.status).toBe('PENDING');
    expect(c.order.paymentStatus).toBe('UNPAID');
  });

  it('lets the cashier collect cash after a rejected debit', async () => {
    const c = createContext();
    c.gateway.send.mockResolvedValue({ errorCode: '27' });
    expect((await pay(c)).autoDebit.status).toBe('FAILED');
    expect(c.order.paymentMethod).toBe('CASH');
    expect(c.orderService.processPayment).not.toHaveBeenCalled();
  });

  it('retries recording the order when money was taken but recording failed', async () => {
    const c = createContext();
    c.orderService.processPayment.mockRejectedValueOnce(new Error('stock'));
    expect((await pay(c)).autoDebit.status).toBe('PENDING');
    expect(c.getRow()).toMatchObject({ status: 'SUCCESS', appliedAt: null });

    await c.service.reconcile();
    expect(c.order.paymentStatus).toBe('PAID');
    expect(c.gateway.send).toHaveBeenCalledTimes(1);
  });

  it('creates a POS order unpaid and checks the total before debiting', async () => {
    const c = createContext();
    await c.service.createPosOrder({
      customerId: 'customer',
      createdBy: 'user',
      payment: { method: 'WALLET', amount: 25000 },
    });
    expect(c.orderService.createPosOrder).toHaveBeenCalledWith(
      expect.objectContaining({ payment: undefined }),
      25000,
    );
    expect(c.order.paymentStatus).toBe('PAID');
  });
});
