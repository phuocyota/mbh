import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import {
  AUTO_DEBIT_PAYMENT_METHOD,
  ORDER_PAYMENT_STATUS,
  ORDER_STATUS,
  PAYMENT_METHOD,
} from '../../common/constant/constant';
import {
  AUTO_DEBIT_TRANSACTION_STATUS as STATUS,
  AutoDebitAccount,
  AutoDebitTransaction,
  Customer,
  Order,
} from '../../entities';
import { AutoDebitAccountService } from '../auto-debit/auto-debit-account.service';
import { AutoDebitGatewayService } from '../auto-debit/auto-debit-gateway.service';
import {
  DebitOutcome,
  interpretFinal,
  interpretSubmit,
} from '../auto-debit/auto-debit.rules';
import { SocketService } from '../socket/socket.service';
import { assertWithinSpendingLimit } from '../wallet/spending-limit';
import { CreateOrderDto } from './dto/create-order.dto';
import { OrderService } from './order.service';

const RECONCILE_INTERVAL_MS = 60_000;
const MIN_CHECK_INTERVAL_MS = 3_000;

/** Đơn chọn trả bằng ví mà khách đã liên kết tài khoản thì trích nợ qua EPAY. */
@Injectable()
export class AutoDebitPaymentService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutoDebitPaymentService.name);
  private timer?: NodeJS.Timeout;
  private reconciling = false;

  constructor(
    @InjectRepository(AutoDebitTransaction)
    private readonly transactions: Repository<AutoDebitTransaction>,
    private readonly accountService: AutoDebitAccountService,
    private readonly gateway: AutoDebitGatewayService,
    private readonly orderService: OrderService,
    private readonly socketService: SocketService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(
      () => void this.reconcile(),
      RECONCILE_INTERVAL_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async createPosOrder(dto: CreateOrderDto & { createdBy: string }) {
    const payment = this.orderService.getInitialPaymentDto(dto);
    const linked =
      payment?.method === PAYMENT_METHOD.WALLET &&
      dto.customerId &&
      (await this.accountService.findActive(dto.customerId));
    if (!linked) return this.orderService.createPosOrder(dto);

    // Kiểm tra trước để không để lại đơn treo; payOrder kiểm tra lại khi đã khoá.
    const { manager } = this.transactions;
    await assertWithinSpendingLimit(
      manager,
      await manager.findOne(Customer, { where: { id: dto.customerId } }),
      payment.amount,
    );

    const order = await this.orderService.createPosOrder(
      {
        ...dto,
        payment: undefined,
        paymentAmount: undefined,
        paidAmount: undefined,
      },
      payment.amount,
    );
    return this.payOrder(order!.id, dto.customerId!, dto.createdBy);
  }

  /** Trả null khi khách chưa liên kết tài khoản: người gọi trừ ví như cũ. */
  async payOrder(orderId: string, customerId: string, createdBy: string) {
    const account = await this.accountService.findActive(customerId);
    if (!account) return null;

    const sourceNumber = this.accountService.decryptSourceNumber(account);
    const order = await this.orderService.updateStatus(
      orderId,
      ORDER_STATUS.PENDING_PAYMENT,
      createdBy,
      'AUTO_DEBIT',
    );
    const amount = Number(order!.totalAmount);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new BadRequestException('Số tiền trích nợ không hợp lệ');
    }

    // Ghi lệnh trước khi gọi EPAY để không mất dấu tiền đã trừ khi timeout.
    const transaction = await this.transactions.manager.transaction(
      async (manager) => {
        const customer = await manager.findOne(Customer, {
          where: { id: customerId },
          lock: { mode: 'pessimistic_write' },
        });
        await assertWithinSpendingLimit(manager, customer, amount);
        await manager.update(Order, orderId, {
          paymentMethod: AUTO_DEBIT_PAYMENT_METHOD,
        });
        return manager.save(
          AutoDebitTransaction,
          manager.create(AutoDebitTransaction, {
            referenceId: this.gateway.newReferenceId(),
            orderId,
            customerId,
            accountId: account.id,
            amount,
            status: STATUS.PENDING,
            createdBy,
          }),
        );
      },
    );

    // Từ đây không ném lỗi: lệnh có thể đã tới ngân hàng.
    try {
      await this.submit(transaction, account, sourceNumber, order!.orderCode);
    } catch (error) {
      this.logger.warn(
        `Chưa rõ kết quả trích nợ ${transaction.referenceId}: ${(error as Error).message}`,
      );
    }
    return this.getOrderResult(orderId);
  }

  async getStatus(orderId: string) {
    const transaction = await this.findLatest(orderId);
    if (!transaction) {
      throw new NotFoundException('Đơn không có giao dịch trích nợ');
    }
    const checkedAt = transaction.checkedAt?.getTime() ?? 0;
    if (Date.now() - checkedAt >= MIN_CHECK_INTERVAL_MS) {
      await this.resolveQuietly(transaction);
    }
    return this.toView((await this.findLatest(orderId))!);
  }

  /** Callback không có chữ ký: chỉ dùng làm tín hiệu để tự tra lại 6011. */
  async processNotify(body: Record<string, any>) {
    try {
      this.gateway.decrypt(body?.data);
    } catch {
      return { errorCode: '06', errorDesc: 'Data khong hop le' };
    }
    const transaction = await this.transactions.findOne({
      where: { referenceId: String(body.reference_id) },
    });
    if (!transaction) {
      return { errorCode: '35', errorDesc: 'Ma giao dich khong hop le' };
    }
    await this.resolveQuietly(transaction);
    const latest = await this.transactions.findOneByOrFail({
      id: transaction.id,
    });
    return latest.status === STATUS.PENDING
      ? { errorCode: '99', errorDesc: 'Cho xu ly' }
      : { errorCode: '00', errorDesc: 'Thanh cong' };
  }

  async reconcile() {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const open = await this.transactions.find({
        where: [
          { status: STATUS.PENDING },
          { status: STATUS.SUCCESS, appliedAt: IsNull() },
        ],
        order: { checkedAt: { direction: 'ASC', nulls: 'FIRST' } },
        take: 20,
      });
      for (const transaction of open) await this.resolveQuietly(transaction);
    } catch (error) {
      this.logger.error('Đối soát trích nợ thất bại', error);
    } finally {
      this.reconciling = false;
    }
  }

  private async submit(
    transaction: AutoDebitTransaction,
    account: AutoDebitAccount,
    sourceNumber: string,
    orderCode: string,
  ) {
    const result = await this.gateway.send('6010', transaction.referenceId, {
      sourceNumber,
      sourceName: account.sourceName,
      curencyCode: 'VND',
      amount: Number(transaction.amount),
      content: `Thanh toan don ${orderCode}`,
      bank_cd: account.bankCode,
      contract_id: account.contractId,
    });
    const outcome = interpretSubmit(result.errorCode);
    if (outcome === 'FAILED') {
      await this.settle(transaction, outcome, result);
    } else {
      await this.resolve(transaction);
    }
  }

  private async resolveQuietly(transaction: AutoDebitTransaction) {
    try {
      await this.resolve(transaction);
    } catch (error) {
      this.logger.error(
        `Chưa xử lý được trích nợ ${transaction.referenceId}: ${(error as Error).message}`,
      );
    }
  }

  private async resolve(transaction: AutoDebitTransaction) {
    if (transaction.status === STATUS.FAILED || transaction.appliedAt) return;
    await this.transactions.update(transaction.id, { checkedAt: new Date() });
    if (transaction.status === STATUS.SUCCESS) {
      return this.applyToOrder(transaction);
    }

    const result = await this.gateway.queryTransaction(transaction.referenceId);
    if (!result) return;
    const outcome = interpretFinal(result.errorCode);
    if (
      outcome === 'SUCCESS' &&
      Number(result.amount) !== Number(transaction.amount)
    ) {
      throw new Error(`EPAY trả về số tiền không khớp: ${result.amount}`);
    }
    await this.settle(transaction, outcome, result);
  }

  private async settle(
    transaction: AutoDebitTransaction,
    outcome: DebitOutcome,
    result: { errorCode: string; errorDesc?: string },
  ) {
    if (outcome === 'PENDING') return;
    const changed = await this.transactions.manager.transaction(
      async (manager) => {
        const { affected } = await manager.update(
          AutoDebitTransaction,
          { id: transaction.id, status: STATUS.PENDING },
          {
            status: outcome,
            errorCode: result.errorCode,
            errorDesc: result.errorDesc ?? null,
          },
        );
        // Trích nợ hỏng thì đơn chờ khách trả tiền mặt tại quầy.
        if (affected && outcome === 'FAILED') {
          await manager.update(Order, transaction.orderId, {
            paymentMethod: PAYMENT_METHOD.CASH,
          });
        }
        return Boolean(affected);
      },
    );
    if (outcome === 'SUCCESS') return this.applyToOrder(transaction);
    if (changed) {
      this.socketService.emitOrderUpdated(
        await this.orderService.getOrderWithItems(transaction.orderId),
      );
    }
  }

  /** Tiền đã trừ. Nếu đơn chưa ghi nhận được thì appliedAt vẫn null để chạy lại. */
  private async applyToOrder(transaction: AutoDebitTransaction) {
    let alreadyApplied = false;
    try {
      await this.orderService.processPayment(
        transaction.orderId,
        {
          method: AUTO_DEBIT_PAYMENT_METHOD,
          amount: Number(transaction.amount),
          customerId: transaction.customerId,
          transactionCode: transaction.referenceId,
          createdBy: transaction.createdBy,
        },
        async (manager) => {
          const lock = { mode: 'pessimistic_write' as const };
          const current = await manager.findOneOrFail(AutoDebitTransaction, {
            where: { id: transaction.id },
            lock,
          });
          if (current.appliedAt) {
            alreadyApplied = true;
            throw new Error('already applied');
          }
          const order = await manager.findOneOrFail(Order, {
            where: { id: transaction.orderId },
            lock,
          });
          if (
            order.paymentStatus !== ORDER_PAYMENT_STATUS.UNPAID ||
            order.status === ORDER_STATUS.CANCELLED
          ) {
            throw new Error('Đơn không còn chờ thanh toán');
          }
          await manager.update(AutoDebitTransaction, transaction.id, {
            appliedAt: new Date(),
          });
        },
      );
    } catch (error) {
      if (!alreadyApplied) throw error;
    }
  }

  private findLatest(orderId: string) {
    return this.transactions.findOne({
      where: { orderId },
      order: { createdAt: 'DESC' },
    });
  }

  private async getOrderResult(orderId: string) {
    const [order, transaction] = await Promise.all([
      this.orderService.getOrderWithItems(orderId),
      this.findLatest(orderId),
    ]);
    return { ...order!, autoDebit: this.toView(transaction!) };
  }

  private toView(transaction: AutoDebitTransaction) {
    return {
      orderId: transaction.orderId,
      referenceId: transaction.referenceId,
      amount: Number(transaction.amount),
      // Tiền đã trừ nhưng đơn chưa ghi nhận thì FE vẫn phải chờ.
      status:
        transaction.status === STATUS.SUCCESS && !transaction.appliedAt
          ? STATUS.PENDING
          : transaction.status,
      errorCode: transaction.errorCode,
      errorDesc: transaction.errorDesc,
    };
  }
}
