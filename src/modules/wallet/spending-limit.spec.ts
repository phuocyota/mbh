import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UpdateSpendingLimitDto } from '../parent/dto/spending-limit.dto';
import { assertWithinSpendingLimit } from './spending-limit';

describe('assertWithinSpendingLimit', () => {
  const check = (
    daily: string | null,
    monthly: string | null,
    amount: number,
    spent = { today: '30000', month: '900000' },
  ) => {
    const manager = { query: jest.fn().mockResolvedValue([spent]) };
    const customer = {
      id: 'customer-id',
      dailySpendingLimit: daily,
      monthlySpendingLimit: monthly,
    };
    return {
      manager,
      result: assertWithinSpendingLimit(
        manager as any,
        customer as any,
        amount,
      ),
    };
  };

  it('does not query when no limit is set', async () => {
    const c = check(null, null, 1_000_000);
    await expect(c.result).resolves.toBeUndefined();
    expect(c.manager.query).not.toHaveBeenCalled();
  });

  it('allows spending exactly up to the limit', async () => {
    await expect(
      check('50000.00', '920000.00', 20000).result,
    ).resolves.toBeUndefined();
  });

  it('rejects an order over the daily limit', async () => {
    await expect(check('50000.00', null, 20001).result).rejects.toThrow(
      'Vượt hạn mức chi tiêu ngày: còn 20.000đ',
    );
  });

  it('rejects an order over the monthly limit', async () => {
    await expect(check(null, '910000.00', 20000).result).rejects.toThrow(
      'Vượt hạn mức chi tiêu tháng: còn 10.000đ',
    );
  });

  it('treats zero as blocked, not unlimited', async () => {
    await expect(
      check('0.00', null, 1, { today: '0', month: '0' }).result,
    ).rejects.toThrow('còn 0đ');
  });
});

describe('UpdateSpendingLimitDto', () => {
  const errors = (body: object) =>
    validateSync(
      plainToInstance(UpdateSpendingLimitDto, body, {
        enableImplicitConversion: true,
      }),
    ).map((error) => error.property);

  it('accepts numbers and null', () => {
    expect(
      errors({ dailyLimit: 50000, monthlyLimit: null, password: 'x' }),
    ).toEqual([]);
  });

  it('rejects missing, negative and fractional limits', () => {
    expect(errors({ dailyLimit: -1, password: 'x' })).toEqual([
      'dailyLimit',
      'monthlyLimit',
    ]);
    expect(
      errors({ dailyLimit: 1.5, monthlyLimit: null, password: 'x' }),
    ).toEqual(['dailyLimit']);
  });
});
