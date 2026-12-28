jest.mock('../orders/order.service', () => ({ OrderService: class {} }));
jest.mock('../orders/auto-debit-payment.service', () => ({
  AutoDebitPaymentService: class {},
}));
jest.mock('../products/product.service', () => ({ ProductService: class {} }));
jest.mock('../customer/customer.service', () => ({
  CustomerService: class {},
}));

import { CartService } from './cart.service';
import { Cart, Customer, WalletTransaction } from '../../entities';
import { PAYMENT_METHOD } from '../../common/constant/constant';

describe('CartService authenticated branch', () => {
  const branchId = '44444444-4444-4444-8444-444444444444';
  const oldBranchId = '11111111-1111-4111-8111-111111111111';
  const createContext = (existing = true) => {
    const cart = {
      id: 'cart-id',
      customerId: 'customer-id',
      branchId: oldBranchId,
      totalAmount: 15000,
      items: [
        {
          id: 'item-id',
          productId: 'product-id',
          productName: 'Món',
          unitPrice: 15000,
          quantity: 1,
        },
      ],
    };
    const customer: any = { id: 'customer-id' };
    let storedItems: any[] = [...cart.items];
    let charged = false;
    let queue: Promise<unknown> = Promise.resolve();
    const manager: any = {
      // Giao dịch chạy tuần tự, giống khoá pessimistic_write trên dòng giỏ.
      transaction: jest.fn((run) => {
        const result = queue.then(() => run(manager));
        queue = result.catch(() => undefined);
        return result;
      }),
      findOne: jest.fn(async (entity) => {
        if (entity === Cart) return { ...cart };
        return entity === Customer ? customer : null;
      }),
      query: jest.fn().mockResolvedValue([{ today: '40000', month: '40000' }]),
      find: jest.fn(async () => [...storedItems]),
      delete: jest.fn(async () => {
        storedItems = [];
      }),
      update: jest.fn(),
      exists: jest.fn(
        async (entity) => entity === WalletTransaction && charged,
      ),
    };
    const cartItemRepository = {
      insert: jest.fn(async (items) => {
        storedItems.push(...items);
      }),
      find: jest.fn(async () => [...storedItems]),
    };
    const cartRepository = {
      manager,
      update: jest.fn(),
      findOne: jest.fn().mockResolvedValue(existing ? cart : null),
      create: jest.fn((value) => ({ id: cart.id, ...value })),
      save: jest.fn(async (value) => value),
    };
    const customerService = {
      findByUserId: jest.fn().mockResolvedValue({ id: cart.customerId }),
    };
    const orderService = {
      createOrder: jest.fn(async (value) => ({ id: 'order-id', ...value })),
      updateStatus: jest.fn().mockResolvedValue({ id: 'order-id', branchId }),
      processPayment: jest.fn(async () => {
        charged = true;
        return { id: 'payment-id' };
      }),
    };
    const autoDebitPaymentService = {
      payOrder: jest.fn().mockResolvedValue(null),
    };
    const service = new CartService(
      cartRepository as any,
      cartItemRepository as any,
      {} as any,
      customerService as any,
      orderService as any,
      autoDebitPaymentService as any,
    );
    return {
      service,
      cart,
      customer,
      autoDebitPaymentService,
      cartRepository,
      customerService,
      orderService,
      getStoredItems: () => storedItems,
    };
  };

  it('creates authenticated carts in the token branch', async () => {
    const c = createContext(false);
    const cart = await c.service.getOrCreateCart(
      undefined,
      undefined,
      branchId,
      'user-id',
    );
    expect(cart.branchId).toBe(branchId);
    expect(c.cartRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ branchId }),
    );
  });

  it('repairs the branch on an existing customer cart', async () => {
    const c = createContext();
    await c.service.getMyCart('user-id', branchId);
    expect(c.cart.branchId).toBe(branchId);
    expect(c.cartRepository.save).toHaveBeenCalledWith(c.cart);
  });

  it('uses the token branch for checkout even when the body and cart specify another branch', async () => {
    const c = createContext();
    await c.service.completeCart(
      'user-id',
      { branchId: oldBranchId, paymentMethod: PAYMENT_METHOD.CASH },
      'STUDENT',
      branchId,
    );
    expect(c.orderService.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ branchId }),
    );
  });

  it('charges the full cart total by wallet without any coupon', async () => {
    const c = createContext();
    await c.service.completeCart('user-id', {}, 'STUDENT', branchId);
    expect(c.orderService.processPayment).toHaveBeenCalledWith('order-id', {
      method: PAYMENT_METHOD.WALLET,
      amount: 15000,
      customerId: 'customer-id',
      createdBy: 'user-id',
    });
  });

  it('keeps the cart and creates no order when over the spending limit', async () => {
    const c = createContext();
    c.customer.dailySpendingLimit = '50000.00';
    await expect(
      c.service.completeCart('user-id', {}, 'STUDENT', branchId),
    ).rejects.toThrow('Vượt hạn mức chi tiêu ngày');
    expect(c.orderService.createOrder).not.toHaveBeenCalled();
    expect(c.getStoredItems()).toEqual(c.cart.items);
  });

  it('does not apply the spending limit to cash orders', async () => {
    const c = createContext();
    c.customer.dailySpendingLimit = '50000.00';
    await c.service.completeCart(
      'user-id',
      { paymentMethod: PAYMENT_METHOD.CASH },
      'STUDENT',
      branchId,
    );
    expect(c.orderService.createOrder).toHaveBeenCalled();
  });

  it('debits the linked account instead of the wallet', async () => {
    const c = createContext();
    c.autoDebitPaymentService.payOrder.mockResolvedValue({
      id: 'order-id',
      autoDebit: { status: 'PENDING' },
    });
    const result = await c.service.completeCart(
      'user-id',
      {},
      'STUDENT',
      branchId,
    );
    expect(result.nextAction).toBe('WAITING_FOR_AUTO_DEBIT');
    expect(c.orderService.processPayment).not.toHaveBeenCalled();
    expect(c.getStoredItems()).toEqual([]);
  });

  it('charges the wallet once when checkout is submitted twice at the same time', async () => {
    const c = createContext();
    const checkout = () =>
      c.service.completeCart('user-id', {}, 'STUDENT', branchId);
    const results = await Promise.allSettled([checkout(), checkout()]);
    expect(results.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(c.orderService.createOrder).toHaveBeenCalledTimes(1);
    expect(c.orderService.processPayment).toHaveBeenCalledTimes(1);
  });

  it('does not charge again on retry when a step after the charge failed', async () => {
    const c = createContext();
    c.orderService.updateStatus.mockRejectedValueOnce(new Error('kitchen'));
    const checkout = () =>
      c.service.completeCart('user-id', {}, 'STUDENT', branchId);
    await expect(checkout()).rejects.toThrow('kitchen');
    await expect(checkout()).rejects.toThrow('Cart is empty');
    expect(c.orderService.processPayment).toHaveBeenCalledTimes(1);
  });

  it.each(['createOrder', 'processPayment'] as const)(
    'restores the cart when %s fails before the wallet is charged',
    async (step) => {
      const c = createContext();
      c.orderService[step].mockRejectedValueOnce(new Error('failed'));
      await expect(
        c.service.completeCart('user-id', {}, 'STUDENT', branchId),
      ).rejects.toThrow('failed');
      expect(c.getStoredItems()).toEqual(c.cart.items);
      expect(c.cartRepository.update).toHaveBeenCalledWith(
        'cart-id',
        expect.objectContaining({ itemCount: 1 }),
      );
    },
  );

  it.each([undefined, null, ''])(
    'rejects missing token branch %s before accessing or writing data',
    async (missing) => {
      const c = createContext();
      await expect(
        c.service.completeCart(
          'user-id',
          { branchId: oldBranchId, paymentMethod: PAYMENT_METHOD.CASH },
          'STUDENT',
          missing as any,
        ),
      ).rejects.toThrow('Branch ID is required in authentication token');
      expect(c.customerService.findByUserId).not.toHaveBeenCalled();
      expect(c.cartRepository.save).not.toHaveBeenCalled();
      expect(c.orderService.createOrder).not.toHaveBeenCalled();
    },
  );

  it('preserves anonymous draft cart creation without a token branch', async () => {
    const c = createContext(false);
    await c.service.getOrCreateCart(undefined, 'session-id');
    expect(c.cartRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'session-id' }),
    );
  });
});

describe('CartService item updates', () => {
  const createContext = (initialNote = 'Ghi chú cũ') => {
    const cartItem = {
      id: '22222222-2222-4222-8222-222222222222',
      cartId: '11111111-1111-4111-8111-111111111111',
      unitPrice: 15000,
      quantity: 1,
      subtotal: 15000,
      note: initialNote,
    };
    const cartRepository = {
      update: jest.fn().mockResolvedValue(undefined),
    };
    const cartItemRepository = {
      findOne: jest.fn().mockResolvedValue(cartItem),
      find: jest.fn().mockResolvedValue([cartItem]),
      save: jest.fn(async (value) => value),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const service = new CartService(
      cartRepository as any,
      cartItemRepository as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    return { service, cartItem, cartItemRepository, cartRepository };
  };

  it('updates quantity and note together', async () => {
    const context = createContext();

    const result = await context.service.updateItemQuantity(
      context.cartItem.cartId,
      context.cartItem.id,
      2,
      'Không cay',
    );

    expect(result.quantity).toBe(2);
    expect(result.subtotal).toBe(30000);
    expect(result.note).toBe('Không cay');
    expect(context.cartItemRepository.save).toHaveBeenCalledWith(
      context.cartItem,
    );
    expect(context.cartRepository.update).toHaveBeenCalledWith(
      context.cartItem.cartId,
      {
        totalAmount: 30000,
        itemCount: 2,
      },
    );
  });

  it('keeps the existing note when note is omitted', async () => {
    const context = createContext();

    await context.service.updateItemQuantity(
      context.cartItem.cartId,
      context.cartItem.id,
      3,
    );

    expect(context.cartItem.note).toBe('Ghi chú cũ');
  });

  it('clears the note when an empty string is provided', async () => {
    const context = createContext();

    await context.service.updateItemQuantity(
      context.cartItem.cartId,
      context.cartItem.id,
      1,
      '',
    );

    expect(context.cartItem.note).toBe('');
  });
});
