import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, timingSafeEqual } from 'crypto';
import { EntityManager, Repository } from 'typeorm';
import {
  COMMON_STATUS,
  ORDER_PAYMENT_STATUS,
  ORDER_STATUS,
  PAYMENT_METHOD,
  USER_ROLE,
  VENDING_ORDER_TYPE,
} from '../../common/constant/constant';
import { runInTransaction } from '../../common/database/transaction.utils';
import {
  Customer,
  Order,
  StudentCard,
  VendingMachine,
  VendingPayment,
  Wallet,
} from '../../entities';
import { CustomerService } from '../customer/customer.service';
import { OrderNumberService } from '../orders/order-number.service';
import { PaymentService } from '../payment/payment.service';
import { UserService } from '../user/user.service';
import { assertWithinSpendingLimit } from '../wallet/spending-limit';
import { WalletService } from '../wallet/wallet.service';
import { VendingPaymentDto } from './dto/vending-payment.dto';

export const hashSecret = (secret: string) =>
  createHash('sha256').update(secret).digest('hex');

type Payer = { customerId: string; userId?: string } | { reason: string };

@Injectable()
export class VendingPaymentService {
  constructor(
    @InjectRepository(VendingMachine)
    private readonly machines: Repository<VendingMachine>,
    private readonly customerService: CustomerService,
    private readonly userService: UserService,
    private readonly walletService: WalletService,
    private readonly paymentService: PaymentService,
    private readonly orderNumberService: OrderNumberService,
  ) {}

  async authenticate(code?: string, secret?: string): Promise<VendingMachine> {
    const machine =
      code && secret
        ? await this.machines.findOne({
            where: { code },
            select: {
              id: true,
              code: true,
              branchId: true,
              status: true,
              secretHash: true,
            },
          })
        : null;
    if (
      !machine?.secretHash ||
      !timingSafeEqual(
        Buffer.from(machine.secretHash),
        Buffer.from(hashSecret(secret!)),
      )
    )
      throw new UnauthorizedException('Sai mã máy hoặc khóa máy');
    if (machine.status !== 'ACTIVE')
      throw new ForbiddenException('Máy đang ngừng hoạt động');
    return machine;
  }

  /** Trả về đã trừ tiền hay chưa; gửi lại cùng requestId thì trả kết quả cũ. */
  async pay(machine: VendingMachine, dto: VendingPaymentDto): Promise<boolean> {
    const { manager } = this.machines;
    const previous = await this.findPrevious(manager, machine, dto);
    if (previous) return previous.paid;

    const payer = await this.findPayer(dto.cardId, machine.branchId);
    return runInTransaction(manager, async (tx) => {
      // Request trùng chạy song song sẽ chờ ở đây tới khi request đầu xong.
      const claimed: unknown[] = await tx.query(
        `INSERT INTO vending_payments (machine_id, request_id, card_id, amount)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (machine_id, request_id) DO NOTHING
         RETURNING id`,
        [machine.id, dto.requestId, dto.cardId, dto.amount],
      );
      if (!claimed.length)
        return (await this.findPrevious(tx, machine, dto))!.paid;

      const result =
        'reason' in payer ? payer : await this.charge(tx, machine, dto, payer);
      const paid = 'orderId' in result;
      await tx.update(
        VendingPayment,
        { machineId: machine.id, requestId: dto.requestId },
        { paid, ...result },
      );
      return paid;
    });
  }

  private async findPrevious(
    manager: EntityManager,
    machine: VendingMachine,
    dto: VendingPaymentDto,
  ) {
    const previous = await manager.findOneBy(VendingPayment, {
      machineId: machine.id,
      requestId: dto.requestId,
    });
    if (
      previous &&
      (previous.cardId !== dto.cardId || previous.amount !== dto.amount)
    )
      throw new ConflictException('requestId đã dùng cho lần mua khác');
    return previous;
  }

  /** Khách không cần tài khoản đăng nhập; nếu có thì tài khoản phải hoạt động. */
  private async findPayer(cardId: string, branchId: string): Promise<Payer> {
    const card = await this.machines.manager.findOne(StudentCard, {
      where: [{ cardUid: cardId }, { cardNumber: cardId }],
      relations: { studentProfile: { customer: true } },
    });
    if (!card) return { reason: 'Thẻ chưa liên kết' };
    if (card.status !== COMMON_STATUS.ACTIVE)
      return { reason: 'Thẻ đang bị khóa' };
    if (card.expiredAt && card.expiredAt < new Date())
      return { reason: 'Thẻ đã hết hạn' };

    const { customer } = card.studentProfile;
    const { userId } = customer;
    const user = userId ? await this.userService.findById(userId) : null;
    if (
      customer.status !== COMMON_STATUS.ACTIVE ||
      (userId &&
        (user?.role !== USER_ROLE.STUDENT ||
          user.status !== COMMON_STATUS.ACTIVE))
    )
      return { reason: 'Khách hàng không hoạt động' };

    const customerBranchId =
      user?.branchId ||
      customer.branchId ||
      (userId
        ? (await this.customerService.getStudentInfoByUserId(userId)).branchId
        : null);
    if (customerBranchId !== branchId)
      return { reason: 'Khách hàng không thuộc chi nhánh của máy' };
    return { customerId: customer.id, userId: userId ?? undefined };
  }

  private async charge(
    manager: EntityManager,
    machine: VendingMachine,
    { amount }: VendingPaymentDto,
    { customerId, userId }: { customerId: string; userId?: string },
  ): Promise<{ orderId: string } | { reason: string }> {
    // Cùng thứ tự khóa với OrderService.createOrder để không deadlock.
    const orderNumber =
      await this.orderNumberService.generateNextOrderNumber(manager);
    const lock = { mode: 'pessimistic_write' as const };
    const customer = await manager.findOne(Customer, {
      where: { id: customerId },
      lock,
    });
    const wallet = await manager.findOne(Wallet, {
      where: { customerId },
      lock,
    });
    // chargeForOrder cho ví âm, còn máy không người trông thì không bán nợ.
    if (wallet?.status !== COMMON_STATUS.ACTIVE)
      return { reason: 'Ví không hoạt động' };
    if (Number(wallet.balance) < amount) return { reason: 'Số dư không đủ' };
    try {
      await assertWithinSpendingLimit(manager, customer, amount);
    } catch (error) {
      if (error instanceof BadRequestException)
        return { reason: error.message };
      throw error;
    }

    const now = new Date();
    // Máy không gửi món nên đơn không có item, không trừ kho và không xuống bếp.
    const order = await manager.save(
      Order,
      manager.create(Order, {
        orderCode: `VM${now.getTime()}${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        orderNumber,
        branchId: machine.branchId,
        customerId,
        orderType: VENDING_ORDER_TYPE,
        status: ORDER_STATUS.DONE,
        subtotal: amount,
        totalAmount: amount,
        paidAmount: amount,
        paymentStatus: ORDER_PAYMENT_STATUS.PAID,
        paymentMethod: PAYMENT_METHOD.WALLET,
        note: `Mua tại máy ${machine.code}`,
        paidAt: now,
        completedAt: now,
        createdBy: userId,
      }),
    );
    await this.walletService.chargeForOrder(
      customerId,
      amount,
      order.id,
      manager,
    );
    await this.paymentService.createSuccessPayment(
      {
        orderId: order.id,
        method: PAYMENT_METHOD.WALLET,
        amount,
        createdBy: userId,
      },
      manager,
    );
    return { orderId: order.id };
  }
}
