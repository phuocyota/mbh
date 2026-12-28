import { AutoDebitAccountService } from './auto-debit-account.service';
import { ZALOPAY_REDIRECT_URL } from './dto/auto-debit.dto';

describe('AutoDebitAccountService ZaloPay', () => {
  const pending = () => ({
    id: 'acc-1',
    customerId: 'cus-1',
    contractId: 'KD1',
    bankCode: 'ZALOPAY',
    sourceNumberLast4: '0001',
    sourceName: 'NGUYEN VAN A',
    status: 'PENDING_OTP',
    epayRequestId: 'req-1',
    sourceId: null as string | null,
  });
  const dto = {
    bankCode: 'ZALOPAY',
    cardType: '0',
    sourceNumber: '0900000001',
    sourceName: 'NGUYEN VAN A',
    nationalId: '001099000001',
    phoneNumber: '0900000001',
    acceptTerms: true,
  };

  function setup(result: Record<string, unknown>, found: any[] = []) {
    const accounts = {
      findOne: jest.fn(),
      create: jest.fn((value) => value),
      save: jest.fn((value) => Promise.resolve({ id: 'acc-1', ...value })),
      update: jest.fn(),
    };
    found.forEach((row) => accounts.findOne.mockResolvedValueOnce(row));
    const gateway = {
      newReferenceId: () => 'ref-1',
      send: jest.fn().mockResolvedValue(result),
    };
    const service = new AutoDebitAccountService(
      accounts as any,
      {} as any,
      { findByUserId: () => Promise.resolve({ id: 'cus-1' }) } as any,
      gateway as any,
      { get: () => Buffer.alloc(32, 1).toString('base64') } as any,
    );
    return { service, accounts, gateway };
  }

  it('returns the ZaloPay links instead of asking for an OTP', async () => {
    // Phản hồi thật của sandbox EPAY ngày 28/12/2026.
    const { service, gateway } = setup(
      {
        errorCode: '00',
        requestId: 'req-1',
        otp_confirm: true,
        otp_expired: true,
        try_times: 0,
        confirmLink: 'https://zalopay.test/a',
        confirm_deepLink: 'https://go.zalopay.test/b',
      },
      [null],
    );

    await expect(service.register('user-1', dto)).resolves.toMatchObject({
      status: 'PENDING_OTP',
      otpRequired: false,
      otpExpiresInSeconds: null,
      otpTryTimes: null,
      confirmLink: 'https://zalopay.test/a',
      confirmDeepLink: 'https://go.zalopay.test/b',
    });
    expect(gateway.send.mock.calls[0][2]).toMatchObject({
      bank_cd: 'ZALOPAY',
      redirect_url: ZALOPAY_REDIRECT_URL,
    });
  });

  it('still asks for an OTP with a bank and sends no redirect_url', async () => {
    const { service, gateway } = setup(
      {
        errorCode: '00',
        requestId: 'req-1',
        otp_confirm: true,
        otp_expired: '120',
        try_times: '3',
      },
      [null],
    );

    await expect(
      service.register('user-1', { ...dto, bankCode: '970422' }),
    ).resolves.toMatchObject({
      otpRequired: true,
      otpExpiresInSeconds: 120,
      otpTryTimes: 3,
      confirmLink: null,
    });
    expect(gateway.send.mock.calls[0][2]).not.toHaveProperty('redirect_url');
  });

  it('keeps waiting while the customer has not confirmed', async () => {
    const { service, accounts } = setup({ errorCode: '99' }, [pending()]);

    await expect(
      service.checkZaloPay('user-1', 'acc-1'),
    ).resolves.toMatchObject({ status: 'PENDING_OTP' });
    expect(accounts.save).not.toHaveBeenCalled();
    expect(accounts.update).not.toHaveBeenCalled();
  });

  it('activates once ZaloPay confirms', async () => {
    const { service, accounts } = setup(
      { errorCode: '00', sourceId: 'src-1' },
      [pending()],
    );

    await expect(
      service.checkZaloPay('user-1', 'acc-1'),
    ).resolves.toMatchObject({ status: 'ACTIVE' });
    expect(accounts.save).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: 'src-1', epayRequestId: null }),
    );
  });

  it('fails the link when EPAY rejects it', async () => {
    const { service, accounts } = setup(
      { errorCode: '11', errorDesc: 'That bai' },
      [pending()],
    );

    await expect(service.checkZaloPay('user-1', 'acc-1')).rejects.toThrow(
      'EPAY 11: That bai',
    );
    expect(accounts.update).toHaveBeenCalledWith(
      { id: 'acc-1', status: 'PENDING_OTP' },
      { status: 'FAILED' },
    );
  });

  it('recovers a link confirmed after the page was closed', async () => {
    const { service } = setup({ errorCode: '00', sourceId: 'src-1' }, [
      null,
      pending(),
    ]);

    await expect(service.getMine('user-1')).resolves.toMatchObject({
      status: 'ACTIVE',
      bankCode: 'ZALOPAY',
    });
  });

  it('reports no linked account while still pending or EPAY is down', async () => {
    const waiting = setup({ errorCode: '99' }, [null, pending()]);
    await expect(waiting.service.getMine('user-1')).resolves.toBeNull();

    const down = setup({ errorCode: '99' }, [null, pending()]);
    down.gateway.send.mockRejectedValue(new Error('timeout'));
    await expect(down.service.getMine('user-1')).resolves.toBeNull();
  });
});
