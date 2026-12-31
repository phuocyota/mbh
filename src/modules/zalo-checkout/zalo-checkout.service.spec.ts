import * as crypto from 'crypto';
import { ZaloCheckoutService } from './zalo-checkout.service';

const KEY = 'test-key';
const hmac = (data: string) =>
  crypto.createHmac('sha256', KEY).update(data).digest('hex');

const cashOrder = {
  id: 'order-id',
  orderCode: 'ORD1',
  totalAmount: '30000.00',
  paymentMethod: 'CASH',
  paymentStatus: 'UNPAID',
  status: 3,
  zaloOrderId: null as string | null,
  zaloReportedAt: null as Date | null,
  items: [
    {
      productId: 'p1',
      productName: 'Bánh mì',
      quantity: 2,
      totalAmount: '30000.00',
    },
  ],
};

function createContext(order = cashOrder) {
  const env: Record<string, string> = {
    ZALO_MINI_APP_ID: '123',
    ZALO_CHECKOUT_PRIVATE_KEY: KEY,
  };
  const orders = {
    find: jest.fn().mockResolvedValue([{ id: 'order-id', zaloOrderId: 'z1' }]),
    exists: jest.fn().mockResolvedValue(false),
    update: jest.fn(),
  };
  const orderService = {
    assertOwnedByUser: jest.fn(),
    getOrderWithItems: jest.fn().mockResolvedValue(order),
    findOrderByIdOrThrow: jest.fn().mockResolvedValue(order),
  };
  const service = new ZaloCheckoutService(
    { get: (name: string) => env[name] } as any,
    orders as any,
    orderService as any,
  );
  return { service, orders, orderService };
}

describe('ZaloCheckoutService', () => {
  const fetchMock = jest.spyOn(global, 'fetch');
  const reply = (body: unknown) =>
    fetchMock.mockResolvedValue({ json: () => Promise.resolve(body) } as any);

  beforeEach(() => fetchMock.mockReset());
  afterAll(() => fetchMock.mockRestore());

  it('signs createOrder params as documented', async () => {
    const { mac, ...params } = await createContext().service.createCodParams(
      'order-id',
      'user-id',
    );
    // Cách tạo mac chép từ tài liệu createOrder.
    const data = Object.keys(params)
      .sort()
      .map((key) => {
        const value = (params as any)[key];
        return `${key}=${typeof value === 'object' ? JSON.stringify(value) : value}`;
      })
      .join('&');
    expect(mac).toBe(hmac(data));
    expect(params.amount).toBe(30000);
    expect(JSON.parse(params.method)).toEqual({ id: 'COD', isCustom: false });
  });

  it.each([
    { paymentStatus: 'PAID' },
    { paymentMethod: 'MOMO' },
    { status: 0 },
  ])('refuses params for an order not waiting for cash: %o', async (change) => {
    const c = createContext({ ...cashOrder, ...change });
    await expect(
      c.service.createCodParams('order-id', 'user-id'),
    ).rejects.toThrow('chờ thu tiền mặt');
  });

  it("does not link another customer's order", async () => {
    const c = createContext();
    c.orderService.assertOwnedByUser.mockRejectedValue(new Error('not owner'));
    await expect(c.service.linkOrder('order-id', 'u', 'z1')).rejects.toThrow();
    expect(c.orders.update).not.toHaveBeenCalled();
  });

  it('links a Zalo order once', async () => {
    const c = createContext();
    await c.service.linkOrder('order-id', 'u', 'z1');
    expect(c.orders.update).toHaveBeenCalledWith('order-id', {
      zaloOrderId: 'z1',
    });
    c.orders.exists.mockResolvedValue(true);
    await expect(c.service.linkOrder('order-id', 'u', 'z2')).rejects.toThrow();
  });

  it('accepts only correctly signed notifications', () => {
    const { service } = createContext();
    const data = { appId: '123', orderId: 'z1', method: 'COD' };
    const mac = hmac('appId=123&orderId=z1&method=COD');
    expect(service.processNotify({ data, mac }).returnCode).toBe(1);
    expect(service.processNotify({ data, mac: 'x' }).returnCode).toBe(-1);
    expect(service.processNotify(undefined).returnCode).toBe(-1);
  });

  it('reports collected orders to Zalo', async () => {
    const c = createContext();
    reply({ err: 0, msg: 'ok' });
    await c.service.reportCollectedOrders();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://payment-mini.zalo.me/api/transaction/123/cod-callback-payment',
    );
    expect(JSON.parse(init!.body as string)).toEqual({
      appId: '123',
      orderId: 'z1',
      resultCode: 1,
      mac: hmac(`appId=123&orderId=z1&resultCode=1&privateKey=${KEY}`),
    });
    expect(c.orders.update).toHaveBeenCalledWith('order-id', {
      zaloReportedAt: expect.any(Date),
    });
  });

  it.each([
    ['0', 1],
    ['1', 0],
  ])('scans on PM2 instance %s: %i timer', (instance, timers) => {
    process.env.NODE_APP_INSTANCE = instance;
    const spy = jest.spyOn(global, 'setInterval');
    const { service } = createContext();
    service.onModuleInit();
    expect(spy).toHaveBeenCalledTimes(timers);
    service.onModuleDestroy();
    spy.mockRestore();
    delete process.env.NODE_APP_INSTANCE;
  });

  it('keeps the order for retry when Zalo fails', async () => {
    const c = createContext();
    reply({ err: -2101, msg: 'invalid mac' });
    await c.service.reportCollectedOrders();
    fetchMock.mockRejectedValue(new Error('timeout'));
    await c.service.reportCollectedOrders();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(c.orders.update).not.toHaveBeenCalled();
  });
});
