import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { Wallet } from '../../entities/wallet.entity';
import { WalletTransaction } from '../../entities/wallet-transaction.entity';
import { Customer } from '../../entities/customer.entity';
import { BaseService } from '../../common/sql/base.service';
import { ERROR_MESSAGES } from '../../common/constant/error-messages.constant';
import { CustomerService } from '../customer/customer.service';
import { FinanceService } from '../finance/finance.service';
import { SocketService } from '../socket/socket.service';
import {
  COMMON_STATUS,
  WALLET_TRANSACTION_REF_TYPE,
  WALLET_TRANSACTION_TYPE,
} from '../../common/constant/constant';
import {
  normalizePagination,
  toPaginationResponse,
} from '../../common/dto/pagination.dto';
import {
  ACCOUNTING_PURPOSE,
  ACCOUNTING_SOURCE_TYPE,
  MONEY_VOUCHER_TYPE,
} from '../../../packages/accounting/src/index.js';

const DEFERRED_PAYMENT_REASON_CODE = 'TT_TRA_CHAM';
const CASH_DEBT_CLEARANCE_REASON_CODE = 'TNBHTS';
const BANK_DEBT_CLEARANCE_REASON_CODE = 'TNBHTS_BANK';

export interface TopupResult {
  walletId: string;
  customerId: string;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  transactionId: string;
}

type DebtCollectionPaymentMethod = 'CASH' | 'BANK';
import { assertWithinSpendingLimit } from './spending-limit';

@Injectable()
export class WalletService extends BaseService<Wallet> {
  constructor(
    @InjectRepository(Wallet)
    private walletRepository: Repository<Wallet>,
    @InjectRepository(WalletTransaction)
    private walletTransactionRepository: Repository<WalletTransaction>,
    private customerService: CustomerService,
    private financeService: FinanceService,
    private socketService: SocketService,
  ) {
    super(walletRepository);
  }

  protected getEntityName(): string {
    return 'Wallet';
  }

  async findAll(page?: any, size?: any, branchId?: string) {
    const pagination = normalizePagination(page, size);
    const query = this.walletRepository
      .createQueryBuilder('wallet')
      .leftJoinAndSelect('wallet.customer', 'customer')
      .leftJoin('users', 'customerUser', 'customerUser.id = customer.user_id')
      .orderBy('wallet.createdAt', 'DESC')
      .skip(pagination.skip)
      .take(pagination.size);

    if (branchId) {
      query.andWhere(
        'COALESCE(customer.branch_id, customerUser.branch_id) = :branchId',
        { branchId },
      );
    }

    const [data, total] = await query.getManyAndCount();
    return toPaginationResponse(data, total, pagination.page, pagination.size);
  }

  /**
   * Lấy số dư ví theo customerId. Nếu chưa có ví thì tạo mới với balance=0.
   */
  async getBalanceByCustomer(customerId: string) {
    const customer = await this.customerService.findById(customerId);
    if (!customer) {
      throw new NotFoundException(
        ERROR_MESSAGES.NOT_FOUND_WITH_ID('Customer', customerId),
      );
    }

    let wallet = await this.walletRepository.findOne({
      where: { customerId },
    });

    if (!wallet) {
      wallet = this.walletRepository.create({
        customerId,
        balance: 0,
        status: COMMON_STATUS.ACTIVE,
      });
      wallet = await this.walletRepository.save(wallet);
    }

    return {
      walletId: wallet.id,
      customerId: wallet.customerId,
      balance: Number(wallet.balance),
      status: wallet.status,
      debtLimit: Math.min(Number(customer.debtLimit ?? 50000), 50000),
      debt: Math.max(0, -Number(wallet.balance)),
      availableDebtLimit: Math.max(
        0,
        Math.min(Number(customer.debtLimit ?? 50000), 50000) -
          Math.max(0, -Number(wallet.balance)),
      ),
    };
  }

  /**
   * Nạp tiền vào ví của customer. Tự động tạo ví nếu chưa có.
   * Ghi nhận giao dịch type=TOPUP trong wallet_transactions.
   */
  async topup(
    customerId: string,
    amount: number,
    createdBy?: string,
    note?: string,
    fundId?: string,
    paymentMethod: DebtCollectionPaymentMethod = 'CASH',
    externalRef?: string,
  ): Promise<TopupResult> {
    if (amount <= 0) {
      throw new BadRequestException('Số tiền nạp phải lớn hơn 0');
    }

    const auditUserId = this.toUuidOrNull(createdBy);
    let alreadyProcessed = false;

    const result = await this.walletRepository.manager.transaction(
      async (manager) => {
        const customerRepository = manager.getRepository(Customer);
        const walletRepository = manager.getRepository(Wallet);
        const walletTransactionRepository =
          manager.getRepository(WalletTransaction);

        const customer = await customerRepository.findOne({
          where: { id: customerId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!customer) {
          throw new NotFoundException(
            ERROR_MESSAGES.NOT_FOUND_WITH_ID('Customer', customerId),
          );
        }

        // Phải kiểm tra sau khi khóa khách hàng: cổng thanh toán có thể báo
        // cùng một giao dịch nhiều lần đồng thời.
        const processed = externalRef
          ? await walletTransactionRepository.findOne({
              where: { externalRef },
            })
          : null;
        if (processed) {
          alreadyProcessed = true;
          return {
            walletId: processed.walletId,
            customerId: processed.customerId,
            amount: Number(processed.amount),
            balanceBefore: Number(processed.balanceBefore),
            balanceAfter: Number(processed.balanceAfter),
            transactionId: processed.id,
          };
        }

        let wallet = await walletRepository.findOne({
          where: { customerId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!wallet) {
          wallet = walletRepository.create({
            customerId,
            balance: 0,
            status: COMMON_STATUS.ACTIVE,
            createdBy: auditUserId,
          });
          wallet = await walletRepository.save(wallet);
        }

        if (wallet.status !== COMMON_STATUS.ACTIVE) {
          throw new BadRequestException('Ví không ở trạng thái ACTIVE');
        }

        const balanceBefore = Number(wallet.balance);
        const topupAmount = Number(amount);
        const balanceAfter = balanceBefore + topupAmount;

        wallet.balance = balanceAfter;
        wallet.updatedBy = auditUserId;
        await walletRepository.save(wallet);

        const tx = walletTransactionRepository.create({
          walletId: wallet.id,
          customerId,
          type: WALLET_TRANSACTION_TYPE.TOPUP,
          amount: topupAmount,
          balanceBefore,
          balanceAfter,
          refType: WALLET_TRANSACTION_REF_TYPE.MANUAL,
          reasonCode: DEFERRED_PAYMENT_REASON_CODE,
          externalRef,
          note,
          createdBy: auditUserId,
        });
        const savedTx = await walletTransactionRepository.save(tx);

        // Mỗi lần nạp luôn có đúng 1 phiếu thu cho toàn bộ số tiền (Có 131).
        const branchId = await this.resolveCustomerBranchId(
          manager,
          customerId,
        );
        await this.financeService.createMoneyVoucher(
          {
            type: MONEY_VOUCHER_TYPE.RECEIPT,
            branchId,
            fundId,
            amount: topupAmount,
            customerId,
            purpose: ACCOUNTING_PURPOSE.CUSTOMER_DEBT_COLLECTION,
            reasonCode:
              paymentMethod === 'BANK'
                ? BANK_DEBT_CLEARANCE_REASON_CODE
                : CASH_DEBT_CLEARANCE_REASON_CODE,
            refType: ACCOUNTING_SOURCE_TYPE.WALLET_TRANSACTION,
            refId: savedTx.id,
            note:
              note ||
              `Thu tiền nạp ví khách hàng ${customer.customerCode || customer.fullName}`,
          },
          manager,
        );

        return {
          walletId: wallet.id,
          customerId,
          amount,
          balanceBefore,
          balanceAfter,
          transactionId: savedTx.id,
        };
      },
    );

    if (
      !alreadyProcessed &&
      result.balanceBefore < 0 &&
      result.balanceAfter > result.balanceBefore
    ) {
      this.socketService.emitCustomerDebtPaid({
        customerId: result.customerId,
        transactionId: result.transactionId,
      });
    }
    return result;
  }

  /** Gọi trước khi thu tiền qua cổng: thiếu điều kiện thì báo lỗi ngay. */
  async assertCanTopupByBank(customerId: string): Promise<void> {
    if (!this.toUuidOrNull(customerId)) {
      throw new BadRequestException('customerId không hợp lệ');
    }

    const { manager } = this.walletRepository;
    const customer = await manager
      .getRepository(Customer)
      .findOne({ where: { id: customerId } });
    if (!customer) {
      throw new NotFoundException(
        ERROR_MESSAGES.NOT_FOUND_WITH_ID('Customer', customerId),
      );
    }

    const wallet = await this.walletRepository.findOne({
      where: { customerId },
    });
    if (wallet && wallet.status !== COMMON_STATUS.ACTIVE) {
      throw new BadRequestException('Ví không ở trạng thái ACTIVE');
    }

    const branchId = await this.resolveCustomerBranchId(manager, customerId);
    await this.financeService.assertReceiptFund(
      branchId,
      BANK_DEBT_CLEARANCE_REASON_CODE,
    );
  }

  async repayDebtByCash(
    customerId: string,
    amount: number,
    createdBy?: string,
    note?: string,
    fundId?: string,
  ): Promise<TopupResult> {
    return this.repayCustomerDebt(
      customerId,
      amount,
      createdBy,
      note,
      fundId,
      'CASH',
    );
  }

  async clearCustomerDebt(
    customerId: string,
    amount: number,
    createdBy?: string,
    note?: string,
    fundId?: string,
    paymentMethod: DebtCollectionPaymentMethod = 'CASH',
  ): Promise<TopupResult> {
    if (paymentMethod === 'CASH') {
      return this.repayDebtByCash(customerId, amount, createdBy, note, fundId);
    }

    return this.repayCustomerDebt(
      customerId,
      amount,
      createdBy,
      note,
      fundId,
      paymentMethod,
    );
  }

  private async repayCustomerDebt(
    customerId,
    amount,
    createdBy,
    note,
    fundId,
    paymentMethod: DebtCollectionPaymentMethod,
  ): Promise<TopupResult> {
    const repaymentAmount = Number(amount);
    if (!Number.isFinite(repaymentAmount) || repaymentAmount <= 0) {
      throw new BadRequestException('Số tiền trả nợ phải lớn hơn 0');
    }

    const auditUserId = this.toUuidOrNull(createdBy);
    const reasonCode =
      paymentMethod === 'BANK'
        ? BANK_DEBT_CLEARANCE_REASON_CODE
        : CASH_DEBT_CLEARANCE_REASON_CODE;

    const result = await this.walletRepository.manager.transaction(
      async (manager) => {
        const customerRepository = manager.getRepository(Customer);
        const walletRepository = manager.getRepository(Wallet);
        const walletTransactionRepository =
          manager.getRepository(WalletTransaction);

        const customer = await customerRepository.findOne({
          where: { id: customerId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!customer) {
          throw new NotFoundException(
            ERROR_MESSAGES.NOT_FOUND_WITH_ID('Customer', customerId),
          );
        }

        const wallet = await walletRepository.findOne({
          where: { customerId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!wallet) {
          throw new BadRequestException('Khách hàng chưa có ví để ghi nhận nợ');
        }

        if (wallet.status !== COMMON_STATUS.ACTIVE) {
          throw new BadRequestException('Ví không ở trạng thái ACTIVE');
        }

        const balanceBefore = Number(wallet.balance);
        const currentDebt = Math.max(0, -balanceBefore);
        if (currentDebt <= 0) {
          throw new BadRequestException('Khách hàng không có công nợ cần trả');
        }

        if (repaymentAmount > currentDebt) {
          throw new BadRequestException(
            'Số tiền trả nợ vượt quá công nợ hiện tại',
          );
        }

        const balanceAfter = balanceBefore + repaymentAmount;
        wallet.balance = balanceAfter;
        wallet.updatedBy = auditUserId;
        await walletRepository.save(wallet);

        const tx = walletTransactionRepository.create({
          walletId: wallet.id,
          customerId,
          type: WALLET_TRANSACTION_TYPE.TOPUP,
          amount: repaymentAmount,
          balanceBefore,
          balanceAfter,
          refType: WALLET_TRANSACTION_REF_TYPE.MANUAL,
          reasonCode,
          note:
            note ||
            `Khách hàng trả nợ bằng ${
              paymentMethod === 'BANK' ? 'tiền gửi' : 'tiền mặt'
            }`,
          createdBy: auditUserId,
        });
        const savedTx = await walletTransactionRepository.save(tx);

        const branchId = await this.resolveCustomerBranchId(
          manager,
          customerId,
        );

        await this.financeService.createMoneyVoucher(
          {
            type: MONEY_VOUCHER_TYPE.RECEIPT,
            branchId,
            fundId,
            amount: repaymentAmount,
            customerId,
            purpose: ACCOUNTING_PURPOSE.CUSTOMER_DEBT_COLLECTION,
            reasonCode,
            refType: ACCOUNTING_SOURCE_TYPE.WALLET_TRANSACTION,
            refId: savedTx.id,
            note:
              note ||
              `Thu ${
                paymentMethod === 'BANK' ? 'tiền gửi' : 'tiền mặt'
              } công nợ khách hàng ${customer.customerCode || customer.fullName}`,
          },
          manager,
        );

        return {
          walletId: wallet.id,
          customerId,
          amount: repaymentAmount,
          balanceBefore,
          balanceAfter,
          transactionId: savedTx.id,
        };
      },
    );

    this.socketService.emitCustomerDebtPaid({
      customerId: result.customerId,
      transactionId: result.transactionId,
    });
    return result;
  }

  private async resolveCustomerBranchId(
    manager: EntityManager,
    customerId: string,
  ): Promise<string> {
    const [customerBranch] = await manager.query(
      `
        SELECT COALESCE(c.branch_id, u.branch_id) AS branch_id
        FROM customers c
        LEFT JOIN users u ON u.id = c.user_id
        WHERE c.id = $1
        LIMIT 1
      `,
      [customerId],
    );
    const branchId = customerBranch?.branch_id;

    if (!branchId) {
      throw new BadRequestException(
        'Không xác định được chi nhánh khách hàng để resolve quỹ từ accounting_formula',
      );
    }

    return branchId;
  }

  async chargeForOrder(
    customerId: string,
    amount: number,
    orderId: string,
    manager?: EntityManager,
  ) {
    if (amount <= 0) {
      return null;
    }
    if (!manager) {
      return this.walletRepository.manager.transaction((m) =>
        this.chargeForOrder(customerId, amount, orderId, m),
      );
    }

    // Ví được phép âm không giới hạn; debtLimit chỉ còn để hiển thị.
    const customerRepository = manager.getRepository(Customer);
    const walletRepository = manager.getRepository(Wallet);
    const walletTransactionRepository =
      manager.getRepository(WalletTransaction);

    const customer = await customerRepository.findOne({
      where: { id: customerId },
      lock: { mode: 'pessimistic_write' },
    });

    if (!customer) {
      throw new NotFoundException(
        ERROR_MESSAGES.NOT_FOUND_WITH_ID('Customer', customerId),
      );
    }

    await assertWithinSpendingLimit(manager, customer, amount);

    let wallet = await walletRepository.findOne({
      where: { customerId },
      lock: { mode: 'pessimistic_write' },
    });

    if (!wallet) {
      wallet = walletRepository.create({
        customerId,
        balance: 0,
        status: COMMON_STATUS.ACTIVE,
      });
      wallet = await walletRepository.save(wallet);
    }
    if (wallet.status !== COMMON_STATUS.ACTIVE) {
      throw new BadRequestException('Wallet is not active');
    }

    const balanceBefore = Number(wallet.balance);
    const balanceAfter = balanceBefore - amount;

    wallet.balance = balanceAfter;
    await walletRepository.save(wallet);

    const tx = walletTransactionRepository.create({
      walletId: wallet.id,
      customerId,
      type: WALLET_TRANSACTION_TYPE.PAYMENT,
      amount,
      balanceBefore,
      balanceAfter,
      refType: WALLET_TRANSACTION_REF_TYPE.ORDER,
      refId: orderId,
    });

    return walletTransactionRepository.save(tx);
  }

  async refundToWallet(
    customerId: string,
    amount: number,
    refundId: string,
    orderCode: string,
    updatedBy: string,
  ) {
    if (amount <= 0) {
      return null;
    }

    const wallet = await this.walletRepository.findOne({
      where: { customerId },
    });

    if (!wallet) {
      return null;
    }

    const balanceBefore = Number(wallet.balance);
    const balanceAfter = balanceBefore + amount;
    wallet.balance = balanceAfter;
    wallet.updatedBy = updatedBy;
    await this.walletRepository.save(wallet);

    const walletTx = this.walletTransactionRepository.create({
      walletId: wallet.id,
      customerId,
      type: WALLET_TRANSACTION_TYPE.REFUND,
      amount,
      balanceBefore,
      balanceAfter,
      refType: WALLET_TRANSACTION_REF_TYPE.REFUND,
      refId: refundId,
      note: `Hoàn tiền cho đơn ${orderCode}`,
      createdBy: updatedBy,
    });

    return this.walletTransactionRepository.save(walletTx);
  }

  /**
   * Lịch sử giao dịch ví của 1 customer (mới nhất trước).
   */
  async getTransactionsByCustomer(customerId: string, page = 1, size = 20) {
    const safePage = Math.max(Number(page) || 1, 1);
    const safeSize = Math.min(Math.max(Number(size) || 20, 1), 100);

    const [data, total] = await this.walletTransactionRepository.findAndCount({
      where: { customerId },
      order: { createdAt: 'DESC' },
      skip: (safePage - 1) * safeSize,
      take: safeSize,
    });

    return {
      data,
      page: safePage,
      size: safeSize,
      total,
    };
  }

  private toUuidOrNull(value?: string): string | undefined {
    if (
      typeof value === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        value,
      )
    ) {
      return value;
    }

    return undefined;
  }
}
