import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { EntityManager, In, Repository } from 'typeorm';
import { runInTransaction } from '../../common/database/transaction.utils';
import {
  normalizePagination,
  toPaginationResponse,
} from '../../common/dto/pagination.dto';
import { UserType } from '../../common/enum/user-type.enum';
import type { JwtPayload } from '../../common/interface/jwt-payload.interface';
import { Branch, Product, VendingMachine, VendingSlot } from '../../entities';
import { canUseStockProduct, resolveStockBranch } from '../stock/stock-scope';
import {
  CreateVendingMachineDto,
  UpdateVendingMachineDto,
  VendingMachineQueryDto,
  VendingShelfDto,
} from './dto/vending-machine.dto';
import { groupShelves, layoutError, planLayout } from './vending-machine.rules';
import { hashSecret } from './vending-payment.service';

@Injectable()
export class VendingMachineService {
  constructor(
    @InjectRepository(VendingMachine)
    private readonly machines: Repository<VendingMachine>,
  ) {}

  async findAll(actor: JwtPayload, query: VendingMachineQueryDto) {
    // Quản trị viên không chọn chi nhánh thì xem tất cả.
    const branchId =
      actor.userType === UserType.ADMIN
        ? query.branchId
        : (resolveStockBranch(actor, query.branchId) as string);
    const { page, size, skip } = normalizePagination(query.page, query.size);
    const [machines, total] = await this.machines.findAndCount({
      where: { branchId, status: query.status },
      relations: { branch: true, slots: true },
      order: { code: 'ASC' },
      skip,
      take: size,
    });
    return toPaginationResponse(
      machines.map(({ branch, slots, ...machine }) => ({
        ...machine,
        branchName: branch.name,
        slotCount: slots.length,
        lowSlotCount: slots.filter(
          (slot) =>
            slot.active && slot.productId && slot.quantity <= slot.lowThreshold,
        ).length,
      })),
      total,
      page,
      size,
    );
  }

  async findOne(actor: JwtPayload, id: string) {
    const machine = await this.machines.findOne({
      where: { id },
      relations: { branch: true, slots: { product: true } },
    });
    if (!machine) throw new NotFoundException('Không tìm thấy máy bán hàng');
    resolveStockBranch(actor, machine.branchId);
    const { branch, slots, ...rest } = machine;
    return { ...rest, branchName: branch.name, shelves: groupShelves(slots) };
  }

  async create(actor: JwtPayload, dto: CreateVendingMachineDto) {
    resolveStockBranch(actor, dto.branchId);
    await this.assertBranch(this.machines.manager, dto.branchId);
    const machine = await runInTransaction(
      this.machines.manager,
      async (manager) =>
        this.saveMachine(
          manager,
          this.machines.create({
            ...dto,
            code: dto.code ?? (await this.nextCode(manager)),
            status: dto.status ?? 'ACTIVE',
            secretHash: dto.secret ? hashSecret(dto.secret) : null,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          }),
        ),
    );
    return this.findOne(actor, machine.id);
  }

  async update(actor: JwtPayload, id: string, dto: UpdateVendingMachineDto) {
    await runInTransaction(this.machines.manager, async (manager) => {
      const machine = await this.lockMachine(manager, actor, id);
      if (dto.branchId && dto.branchId !== machine.branchId) {
        resolveStockBranch(actor, dto.branchId);
        await this.assertBranch(manager, dto.branchId);
      }
      await this.saveMachine(manager, {
        ...machine,
        // Trường bắt buộc: bỏ qua null. Trường tùy chọn: null để xóa giá trị.
        code: dto.code ?? machine.code,
        name: dto.name ?? machine.name,
        branchId: dto.branchId ?? machine.branchId,
        status: dto.status ?? machine.status,
        location: dto.location === undefined ? machine.location : dto.location,
        serialNumber:
          dto.serialNumber === undefined
            ? machine.serialNumber
            : dto.serialNumber,
        model: dto.model === undefined ? machine.model : dto.model,
        updatedBy: actor.userId,
      });
    });
    return this.findOne(actor, id);
  }

  async remove(actor: JwtPayload, id: string) {
    await runInTransaction(this.machines.manager, async (manager) => {
      await this.lockMachine(manager, actor, id);
      const slots = await manager.findBy(VendingSlot, { machineId: id });
      if (slots.some((slot) => slot.quantity > 0))
        throw new BadRequestException(
          'Máy còn hàng trong khay, hãy đưa số lượng về 0 trước khi xóa',
        );
      await manager.delete(VendingMachine, id);
    });
    return { id };
  }

  async saveShelves(actor: JwtPayload, id: string, shelves: VendingShelfDto[]) {
    await runInTransaction(this.machines.manager, async (manager) => {
      const machine = await this.lockMachine(manager, actor, id);
      const stored = await manager.findBy(VendingSlot, { machineId: id });
      const error = layoutError(shelves, stored);
      if (error) throw new BadRequestException(error);
      await this.assertProducts(manager, machine.branchId, shelves);

      const { save, removeIds } = planLayout(shelves, stored);
      if (removeIds.length) await manager.delete(VendingSlot, removeIds);
      const isNew = new Set(save.filter((slot) => !slot.id));
      await manager.save(
        VendingSlot,
        save.map((slot) => ({
          ...slot,
          machineId: id,
          updatedBy: actor.userId,
          ...(isNew.has(slot) && { createdBy: actor.userId }),
        })),
      );
    });
    return this.findOne(actor, id);
  }

  /** Khóa chỉ trả về một lần, DB chỉ giữ bản băm. */
  async issueSecret(actor: JwtPayload, id: string) {
    const secret = randomBytes(32).toString('hex');
    const code = await runInTransaction(
      this.machines.manager,
      async (manager) => {
        const machine = await this.lockMachine(manager, actor, id);
        await manager.update(VendingMachine, id, {
          secretHash: hashSecret(secret),
          updatedBy: actor.userId,
        });
        return machine.code;
      },
    );
    return { code, secret };
  }

  /** VM001, VM002... Khóa đến hết transaction để hai máy không nhận cùng mã. */
  private async nextCode(manager: EntityManager) {
    await manager.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('vending-machine-code',0))`,
    );
    const [{ next }] = await manager.query<{ next: number }[]>(
      `SELECT COALESCE(MAX(substring(code from 3)::int), 0) + 1 AS next
       FROM vending_machines WHERE code ~ '^VM[0-9]{1,9}$'`,
    );
    return `VM${String(next).padStart(3, '0')}`;
  }

  /** Khóa dòng máy để hai người lưu cùng lúc không ghi chồng nửa chừng. */
  private async lockMachine(
    manager: EntityManager,
    actor: JwtPayload,
    id: string,
  ) {
    const machine = await manager.findOne(VendingMachine, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!machine) throw new NotFoundException('Không tìm thấy máy bán hàng');
    resolveStockBranch(actor, machine.branchId);
    return machine;
  }

  private async saveMachine(manager: EntityManager, machine: VendingMachine) {
    try {
      return await manager.save(VendingMachine, machine);
    } catch (error) {
      if ((error as { code?: string })?.code === '23505')
        throw new ConflictException(`Mã máy ${machine.code} đã tồn tại`);
      throw error;
    }
  }

  private async assertBranch(manager: EntityManager, branchId: string) {
    if (!(await manager.existsBy(Branch, { id: branchId })))
      throw new BadRequestException('Chi nhánh không tồn tại');
  }

  private async assertProducts(
    manager: EntityManager,
    branchId: string,
    shelves: VendingShelfDto[],
  ) {
    const ids = new Set(
      shelves.flatMap((shelf) =>
        shelf.slots.flatMap((slot) => slot.productId ?? []),
      ),
    );
    const products = await manager.find(Product, {
      where: { id: In([...ids]) },
      select: { id: true, name: true, branchId: true },
    });
    if (products.length !== ids.size)
      throw new BadRequestException('Có sản phẩm không tồn tại');
    for (const product of products) {
      if (!(await canUseStockProduct(manager, product, branchId)))
        throw new BadRequestException(
          `Sản phẩm ${product.name} không thuộc chi nhánh của máy`,
        );
    }
  }
}
