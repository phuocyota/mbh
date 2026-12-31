import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserType } from '../../common/enum/user-type.enum';
import { RolesGuard } from '../../common/guard/roles.guard';
import { VendingMachineController } from './vending-machine.controller';
import { VendingMachineService } from './vending-machine.service';

describe('Phân quyền máy bán hàng', () => {
  const canCall = (
    method: keyof VendingMachineController,
    userType: UserType,
  ) => {
    const context = {
      getHandler: () => VendingMachineController.prototype[method],
      getClass: () => VendingMachineController,
      switchToHttp: () => ({ getRequest: () => ({ user: { userType } }) }),
    };
    try {
      return new RolesGuard(new Reflector()).canActivate(context as any);
    } catch {
      return false;
    }
  };

  it.each(['create', 'remove'] as const)('chỉ ADMIN được gọi %s', (method) => {
    expect(canCall(method, UserType.ADMIN)).toBe(true);
    expect(canCall(method, UserType.MANAGER)).toBe(false);
  });

  it.each(['update', 'saveShelves', 'issueSecret'] as const)(
    'MANAGER vẫn được gọi %s',
    (method) => {
      expect(canCall(method, UserType.MANAGER)).toBe(true);
    },
  );

  it('MANAGER không chuyển được máy sang chi nhánh khác', async () => {
    const save = jest.fn();
    const manager: any = {
      findOne: async () => ({ id: 'vm', branchId: 'branch-a' }),
      save,
    };
    manager.connection = {
      createQueryRunner: () => ({
        manager,
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
      }),
    };
    const service = new VendingMachineService({ manager } as any);
    await expect(
      service.update(
        { userType: UserType.MANAGER, branchId: 'branch-a' } as any,
        'vm',
        { branchId: 'branch-b' },
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(save).not.toHaveBeenCalled();
  });
});
