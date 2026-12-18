import { createHmac } from 'crypto';
import { MomoService } from './momo.service';

describe('MomoService wallet topup', () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const config: Record<string, string> = {
    MOMO_ENDPOINT: 'http://momo.test',
    MOMO_PARTNER_CODE: 'P',
    MOMO_ACCESS_KEY: 'A',
    MOMO_SECRET_KEY: 'S',
    MOMO_RETURN_URL: 'http://return.test',
    MOMO_NOTIFY_URL: 'http://notify.test',
  };
  const createContext = () => {
    const walletService = {
      topup: jest.fn().mockResolvedValue({}),
      assertCanTopupByBank: jest.fn().mockResolvedValue(undefined),
    };
    const service = new MomoService(
      { get: (key: string) => config[key] } as any,
      {} as any,
      walletService as any,
    );
    return { service, walletService };
  };
  const ipn = (overrides = {}): any => {
    const d: any = {
      partnerCode: 'P',
      orderId: `TOPUP-${customerId}-1700000000000`,
      requestId: 'REQ',
      amount: 20000,
      orderInfo: 'Nap tien vao vi',
      orderType: 'momo_wallet',
      transId: 123,
      resultCode: 0,
      message: 'Successful.',
      payType: 'qr',
      responseTime: 1,
      extraData: Buffer.from(JSON.stringify({ createdBy: userId })).toString(
        'base64url',
      ),
      ...overrides,
    };
    const raw = `accessKey=A&amount=${d.amount}&extraData=${d.extraData}&message=${d.message}&orderId=${d.orderId}&orderInfo=${d.orderInfo}&orderType=${d.orderType}&partnerCode=P&payType=${d.payType}&requestId=${d.requestId}&responseTime=${d.responseTime}&resultCode=${d.resultCode}&transId=${d.transId}`;
    d.signature = createHmac('sha256', 'S').update(raw).digest('hex');
    return d;
  };

  it('credits by bank with the MoMo transaction as idempotency key', async () => {
    const { service, walletService } = createContext();
    await service.processIpn(ipn());
    expect(walletService.topup).toHaveBeenCalledWith(
      customerId,
      20000,
      userId,
      'Nap tien qua MoMo (GD: 123)',
      undefined,
      'BANK',
      'MOMO:123',
    );
  });

  it('does not credit tampered or failed payments', async () => {
    const { service, walletService } = createContext();
    await expect(
      service.processIpn({ ...ipn(), amount: 99999 }),
    ).rejects.toThrow('Invalid signature');
    await service.processIpn(ipn({ resultCode: 1006 }));
    expect(walletService.topup).not.toHaveBeenCalled();
  });

  it('does not create a payment link when the wallet cannot be credited', async () => {
    const { service, walletService } = createContext();
    const sendRequest = jest.spyOn(service as any, 'sendRequest');
    walletService.assertCanTopupByBank.mockRejectedValue(new Error('no fund'));
    await expect(
      service.createTopupPayment(customerId, 20000, userId),
    ).rejects.toThrow('no fund');
    expect(sendRequest).not.toHaveBeenCalled();
  });
});
