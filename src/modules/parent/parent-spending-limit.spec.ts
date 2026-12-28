import * as bcrypt from 'bcrypt';
import { ParentService } from './parent.service';

describe('ParentService spending limit', () => {
  const createContext = async () => {
    const customer: any = {
      id: 'customer-id',
      dailySpendingLimit: null,
      monthlySpendingLimit: null,
    };
    const customers = {
      findOne: jest.fn().mockResolvedValue(customer),
      update: jest.fn(async (_id: string, value: any) =>
        Object.assign(customer, value),
      ),
      manager: {
        query: jest
          .fn()
          .mockResolvedValue([{ today: '15000', month: '40000' }]),
      },
    };
    const users = {
      findOne: jest
        .fn()
        .mockResolvedValue({ passwordHash: await bcrypt.hash('secret', 4) }),
    };
    const unused = {} as any;
    const service = new ParentService(
      customers as any,
      unused,
      unused,
      unused,
      unused,
      unused,
      users as any,
    );
    return { service, customers };
  };
  const dto = { dailyLimit: 50000, monthlyLimit: null };

  it('saves the limits when the password is correct', async () => {
    const c = await createContext();
    await expect(
      c.service.updateSpendingLimit('user-id', { ...dto, password: 'secret' }),
    ).resolves.toEqual({
      dailyLimit: 50000,
      monthlyLimit: null,
      spentToday: 15000,
      spentThisMonth: 40000,
    });
  });

  it('changes nothing when the password is wrong', async () => {
    const c = await createContext();
    await expect(
      c.service.updateSpendingLimit('user-id', { ...dto, password: 'no' }),
    ).rejects.toThrow('Mật khẩu không đúng');
    expect(c.customers.update).not.toHaveBeenCalled();
  });
});
