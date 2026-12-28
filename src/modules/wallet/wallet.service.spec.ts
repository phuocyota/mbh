import { BadRequestException } from '@nestjs/common';
import { Customer } from '../../entities/customer.entity';
import { Fund } from '../../entities/fund.entity';
import { StockFundReceiptReason } from '../../entities/stock-fund-receipt-reason.entity';
import { Wallet } from '../../entities/wallet.entity';
import { WalletTransaction } from '../../entities/wallet-transaction.entity';
import { WalletService } from './wallet.service';

describe('WalletService credit flows', () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const fundId = '33333333-3333-4333-8333-333333333333';
  const branchId = '66666666-6666-4666-8666-666666666666';

  const createContext = ({
    balance = -30000,
    fundAccountCode = '1111',
  }: {
    balance?: number;
    fundAccountCode?: string;
  } = {}) => {
    const customer = {
      id: customerId,
      customerCode: 'KH001',
      fullName: 'Khách hàng test',
      debtLimit: 50000,
    };
    const wallet = {
      id: '44444444-4444-4444-8444-444444444444',
      customerId,
      balance,
      status: 'ACTIVE',
    };
    const fund = {
      id: fundId,
      branchId,
      accountCode: fundAccountCode,
      status: 'active',
    };
    const savedTransaction = {
      id: '55555555-5555-4555-8555-555555555555',
    };

    const customerRepository = {
      findOne: jest.fn().mockResolvedValue(customer),
      increment: jest.fn().mockResolvedValue(undefined),
    };
    const walletRepository = {
      findOne: jest.fn().mockResolvedValue(wallet),
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => value),
    };
    const walletTransactionRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value) => value),
      save: jest.fn().mockResolvedValue(savedTransaction),
    };
    const fundQueryBuilder = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(fund),
    };
    const fundRepository = {
      findOne: jest.fn().mockResolvedValue(fund),
      createQueryBuilder: jest.fn().mockReturnValue(fundQueryBuilder),
    };
    const reasonRepository = {
      findOne: jest.fn().mockImplementation(({ where }) => {
        if (where.code === 'TNBHTS_BANK') {
          return Promise.resolve({
            code: 'TNBHTS_BANK',
            status: 'active',
            accountingFormula: '{112:-,131:+}',
          });
        }

        if (where.code === 'TNBHTS') {
          return Promise.resolve({
            code: 'TNBHTS',
            status: 'active',
            accountingFormula: '{111:-,131:+}',
          });
        }

        return Promise.resolve({
          code: where.code,
          status: 'active',
          accountingFormula: '{112:-,131:-}',
        });
      }),
    };

    const manager = {
      query: jest.fn().mockResolvedValue([{ branch_id: branchId }]),
      getRepository: jest.fn((entity) => {
        if (entity === Customer) return customerRepository;
        if (entity === Wallet) return walletRepository;
        if (entity === WalletTransaction) return walletTransactionRepository;
        if (entity === Fund) return fundRepository;
        if (entity === StockFundReceiptReason) return reasonRepository;
        throw new Error(`Unexpected repository: ${entity?.name}`);
      }),
    };
    const rootWalletRepository = {
      ...walletRepository,
      manager: {
        ...manager,
        transaction: jest.fn(async (callback) => callback(manager)),
      },
    };
    const financeService = {
      createMoneyVoucher: jest.fn().mockResolvedValue({ id: 'voucher-id' }),
      assertReceiptFund: jest.fn().mockResolvedValue(undefined),
    };
    const socketService = {
      emitCustomerDebtPaid: jest.fn(),
    };

    const service = new WalletService(
      rootWalletRepository as any,
      walletTransactionRepository as any,
      {} as any,
      financeService as any,
      socketService as any,
    );

    return {
      service,
      customer,
      socketService,
      rootWalletRepository,
      manager,
      customerRepository,
      walletRepository,
      walletTransactionRepository,
      fundRepository,
      fundQueryBuilder,
      financeService,
      wallet,
    };
  };

  it.each([
    [0, 50000, 50000, -50000],
    [-45000, 5000, 50000, -50000],
    [10000, 60000, 50000, -50000],
    [10000, 10000, 0, 0],
    [-45000, 5001, 50000, -50001],
    [-65000, 5000, 50000, -70000],
    [0, 1, 0, -1],
    [10000, 60001, 50000, -50001],
    [-50000, 1, 90000, -50001],
  ])(
    'charges balance %s by %s regardless of debtLimit %s',
    async (balance, amount, cap, after) => {
      const context = createContext({ balance });
      context.customer.debtLimit = cap;
      await context.service.chargeForOrder(customerId, amount, 'order-id');
      expect(context.wallet.balance).toBe(after);
      expect(context.customer.debtLimit).toBe(cap);
      expect(context.customerRepository.increment).not.toHaveBeenCalled();
    },
  );

  it('does not charge the wallet over the spending limit', async () => {
    const context = createContext({ balance: 100000 });
    Object.assign(context.customer, { dailySpendingLimit: '50000.00' });
    context.manager.query.mockResolvedValue([
      { today: '40000', month: '40000' },
    ] as any);
    await expect(
      context.service.chargeForOrder(customerId, 10001, 'order-id'),
    ).rejects.toThrow('Vượt hạn mức chi tiêu ngày');
    expect(context.wallet.balance).toBe(100000);
  });

  it.each(['CASH', 'BANK'] as const)(
    'accepts partial repayment of 17000 by %s and allows borrowing past 50000 again',
    async (paymentMethod) => {
      const context = createContext({ balance: -50000 });
      await context.service.clearCustomerDebt(
        customerId,
        17000,
        userId,
        undefined,
        fundId,
        paymentMethod,
      );
      expect(context.wallet.balance).toBe(-33000);
      expect(context.customer.debtLimit).toBe(50000);
      expect(context.financeService.createMoneyVoucher).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 17000 }),
        context.manager,
      );
      await context.service.chargeForOrder(customerId, 17000, 'order-id');
      expect(context.wallet.balance).toBe(-50000);
      await context.service.chargeForOrder(customerId, 1, 'another-order');
      expect(context.wallet.balance).toBe(-50001);
      expect(context.customer.debtLimit).toBe(50000);
    },
  );

  it('accepts 17000 repayment for legacy debt of 65000', async () => {
    const context = createContext({ balance: -65000 });
    await context.service.clearCustomerDebt(
      customerId,
      17000,
      userId,
      undefined,
      fundId,
      'CASH',
    );
    expect(context.wallet.balance).toBe(-48000);
    await context.service.chargeForOrder(customerId, 2000, 'order-id');
    expect(context.wallet.balance).toBe(-50000);
    expect(context.customer.debtLimit).toBe(50000);
  });

  it('does not replenish the cap when refunding debt', async () => {
    const context = createContext({ balance: -65000 });
    await context.service.refundToWallet(
      customerId,
      20000,
      'refund-id',
      'order',
      userId,
    );
    expect(context.wallet.balance).toBe(-45000);
    expect(context.customer.debtLimit).toBe(50000);
    expect(context.customerRepository.increment).not.toHaveBeenCalled();
  });

  it('can buy again after debt is repaid below the fixed cap', async () => {
    const context = createContext({ balance: -65000 });
    await context.service.clearCustomerDebt(
      customerId,
      20000,
      userId,
      undefined,
      fundId,
      'CASH',
    );
    await context.service.chargeForOrder(customerId, 5000, 'new-order');
    expect(context.wallet.balance).toBe(-50000);
    expect(context.customer.debtLimit).toBe(50000);
  });

  it('clears cash debt and creates the receipt in the same transaction', async () => {
    const context = createContext();
    const cashRepaymentSpy = jest.spyOn(context.service, 'repayDebtByCash');

    const result = await context.service.clearCustomerDebt(
      customerId,
      30000,
      userId,
      'Thu hồi công nợ',
      fundId,
      'CASH',
    );

    expect(result.balanceBefore).toBe(-30000);
    expect(context.socketService.emitCustomerDebtPaid).toHaveBeenCalledTimes(1);
    expect(context.socketService.emitCustomerDebtPaid).toHaveBeenCalledWith({
      customerId,
      transactionId: result.transactionId,
    });
    expect(result.balanceAfter).toBe(0);
    expect(context.wallet.balance).toBe(0);
    expect(cashRepaymentSpy).toHaveBeenCalledWith(
      customerId,
      30000,
      userId,
      'Thu hồi công nợ',
      fundId,
    );
    expect(context.customerRepository.increment).not.toHaveBeenCalled();
    expect(context.customer.debtLimit).toBe(50000);
    expect(context.financeService.createMoneyVoucher).toHaveBeenCalledWith(
      expect.objectContaining({
        fundId,
        amount: 30000,
        customerId,
        reasonCode: 'TNBHTS',
      }),
      context.manager,
    );
  });

  it('uses a bank fund when the receipt payment method is BANK', async () => {
    const context = createContext({ fundAccountCode: '1121' });

    await context.service.clearCustomerDebt(
      customerId,
      10000,
      userId,
      undefined,
      undefined,
      'BANK',
    );

    expect(context.financeService.createMoneyVoucher).toHaveBeenCalledWith(
      expect.objectContaining({
        branchId,
        fundId: undefined,
        amount: 10000,
        reasonCode: 'TNBHTS_BANK',
      }),
      context.manager,
    );
  });

  it('delegates a legacy fund hint to FinanceService for formula validation', async () => {
    const context = createContext({ fundAccountCode: '1111' });

    await context.service.clearCustomerDebt(
      customerId,
      10000,
      userId,
      undefined,
      fundId,
      'BANK',
    );

    expect(context.financeService.createMoneyVoucher).toHaveBeenCalledWith(
      expect.objectContaining({
        branchId,
        fundId,
        reasonCode: 'TNBHTS_BANK',
      }),
      context.manager,
    );
  });

  it('rejects a receipt amount greater than the current debt', async () => {
    const context = createContext();

    await expect(
      context.service.clearCustomerDebt(
        customerId,
        30001,
        userId,
        undefined,
        fundId,
        'CASH',
      ),
    ).rejects.toThrow(
      new BadRequestException('Số tiền trả nợ vượt quá công nợ hiện tại'),
    );

    expect(context.financeService.createMoneyVoucher).not.toHaveBeenCalled();
    expect(context.socketService.emitCustomerDebtPaid).not.toHaveBeenCalled();
  });

  it('keeps the existing topup flow independent from debt clearance', async () => {
    const context = createContext({
      balance: -30000,
      fundAccountCode: '1121',
    });

    const result = await context.service.topup(
      customerId,
      50000,
      userId,
      'Nap tien qua MoMo (GD: 123)',
      fundId,
    );

    expect(result.balanceAfter).toBe(20000);
    expect(context.customerRepository.increment).not.toHaveBeenCalled();
    expect(context.customer.debtLimit).toBe(50000);
    expect(context.socketService.emitCustomerDebtPaid).toHaveBeenCalledTimes(1);
    expect(context.financeService.createMoneyVoucher).toHaveBeenCalledTimes(1);
    expect(context.financeService.createMoneyVoucher).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 50000,
        fundId,
        customerId,
      }),
      context.manager,
    );
  });

  it.each([
    [-30000, 'CASH', 'TNBHTS'],
    [0, 'CASH', 'TNBHTS'],
    [10000, 'BANK', 'TNBHTS_BANK'],
  ] as const)(
    'creates exactly one full receipt when topping up balance %s by %s',
    async (balance, method, reasonCode) => {
      const context = createContext({ balance });
      await context.service.topup(
        customerId,
        20000,
        userId,
        undefined,
        undefined,
        method,
      );
      expect(context.financeService.createMoneyVoucher).toHaveBeenCalledTimes(
        1,
      );
      expect(context.financeService.createMoneyVoucher).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'RECEIPT', amount: 20000, reasonCode }),
        context.manager,
      );
    },
  );

  it('credits a gateway transaction only once and checks under the customer lock', async () => {
    const context = createContext({ balance: -30000 });
    const pay = () =>
      context.service.topup(
        customerId,
        20000,
        userId,
        undefined,
        undefined,
        'BANK',
        'MOMO:123',
      );
    await pay();
    expect(context.walletTransactionRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ externalRef: 'MOMO:123' }),
    );
    expect(
      context.customerRepository.findOne.mock.invocationCallOrder[0],
    ).toBeLessThan(
      context.walletTransactionRepository.findOne.mock.invocationCallOrder[0],
    );

    context.walletTransactionRepository.findOne.mockResolvedValue({
      id: 'first',
      walletId: 'w',
      customerId,
      amount: '20000',
      balanceBefore: '-30000',
      balanceAfter: '-10000',
    });
    const repeated = await pay();
    expect(repeated.transactionId).toBe('first');
    expect(context.wallet.balance).toBe(-10000);
    expect(context.financeService.createMoneyVoucher).toHaveBeenCalledTimes(1);
    expect(context.socketService.emitCustomerDebtPaid).toHaveBeenCalledTimes(1);
  });

  it('rejects a gateway topup up front when branch or fund is missing', async () => {
    const context = createContext();
    await context.service.assertCanTopupByBank(customerId);
    expect(context.financeService.assertReceiptFund).toHaveBeenCalledWith(
      branchId,
      'TNBHTS_BANK',
    );
    context.financeService.assertReceiptFund.mockRejectedValueOnce(
      new BadRequestException('no fund'),
    );
    await expect(
      context.service.assertCanTopupByBank(customerId),
    ).rejects.toThrow('no fund');
    context.manager.query.mockResolvedValueOnce([{ branch_id: null }]);
    await expect(
      context.service.assertCanTopupByBank(customerId),
    ).rejects.toThrow('chi nhánh');
    await expect(
      context.service.assertCanTopupByBank(undefined as any),
    ).rejects.toThrow('customerId');
  });

  it('does not emit for a topup that does not repay debt', async () => {
    const context = createContext({ balance: 10000 });
    await context.service.topup(customerId, 5000, userId);
    expect(context.socketService.emitCustomerDebtPaid).not.toHaveBeenCalled();
  });

  it.each(['CASH', 'BANK'] as const)(
    'emits only after the %s repayment transaction commits',
    async (paymentMethod) => {
      const context = createContext();
      context.rootWalletRepository.manager.transaction.mockImplementation(
        async (callback) => {
          const result = await callback(context.manager);
          expect(
            context.socketService.emitCustomerDebtPaid,
          ).not.toHaveBeenCalled();
          return result;
        },
      );
      await context.service.clearCustomerDebt(
        customerId,
        10000,
        userId,
        undefined,
        undefined,
        paymentMethod,
      );
      expect(context.socketService.emitCustomerDebtPaid).toHaveBeenCalledTimes(
        1,
      );
    },
  );

  it.each(['repayment', 'topup'])(
    'does not emit if the %s transaction fails to commit',
    async (flow) => {
      const context = createContext();
      context.rootWalletRepository.manager.transaction.mockImplementation(
        async (callback) => {
          await callback(context.manager);
          throw new Error('Commit failed');
        },
      );
      const operation =
        flow === 'topup'
          ? context.service.topup(customerId, 10000, userId)
          : context.service.repayDebtByCash(customerId, 10000, userId);
      await expect(operation).rejects.toThrow('Commit failed');
      expect(context.socketService.emitCustomerDebtPaid).not.toHaveBeenCalled();
    },
  );
});
