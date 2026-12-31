import {
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { hashSecret, VendingPaymentService } from './vending-payment.service';

describe('VendingPaymentService', () => {
  const machine = {
    id: 'm1',
    code: 'VM001',
    branchId: 'b1',
    status: 'ACTIVE',
    secretHash: hashSecret('right'),
  };
  const dto = { cardId: '001', amount: 10000, requestId: 'r1' };

  const setup = (found: any, previous: any = null) => {
    const customers = { findUserIdByActiveCard: jest.fn() };
    const service = new VendingPaymentService(
      {
        findOne: jest.fn().mockResolvedValue(found),
        manager: { findOneBy: jest.fn().mockResolvedValue(previous) },
      } as any,
      customers as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    return { service, customers };
  };

  it('accepts the right secret', async () => {
    const { service } = setup(machine);
    await expect(service.authenticate('VM001', 'right')).resolves.toBe(machine);
  });

  it.each([
    ['wrong secret', machine, 'wrong'],
    ['missing secret', machine, undefined],
    ['unknown machine', null, 'right'],
    ['machine without a secret', { ...machine, secretHash: null }, 'right'],
  ])('rejects %s', async (_name, found, secret) => {
    const { service } = setup(found);
    await expect(service.authenticate('VM001', secret)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a machine that is not active', async () => {
    const { service } = setup({ ...machine, status: 'MAINTENANCE' });
    await expect(service.authenticate('VM001', 'right')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each([true, false])('replays the old result %s', async (paid) => {
    const { service, customers } = setup(machine, { ...dto, paid });
    await expect(service.pay(machine as any, dto)).resolves.toBe(paid);
    expect(customers.findUserIdByActiveCard).not.toHaveBeenCalled();
  });

  it('rejects a requestId reused with another amount', async () => {
    const { service } = setup(machine, { ...dto, amount: 5000, paid: true });
    await expect(service.pay(machine as any, dto)).rejects.toThrow(
      ConflictException,
    );
  });
});
