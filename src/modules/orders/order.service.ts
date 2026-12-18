import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull, Repository } from 'typeorm';
import {
  AUTO_DEBIT_TRANSACTION_STATUS,
  AutoDebitTransaction,
  Customer,
  Order,
  OrderStatusLog,
} from 'src/entities';
import { Product } from '../../entities/product.entity';
import { ERROR_MESSAGES } from '../../common/constant/error-messages.constant';
import { OrderNumberService } from './order-number.service';
import { OrderItemService } from '../order-item/order-item.service';
import { PaymentService } from '../payment/payment.service';
import { WalletService } from '../wallet/wallet.service';
import { CustomerService } from '../customer/customer.service';
import { SocketService } from '../socket/socket.service';
import { StockVoucherService } from '../stock-voucher/stock-voucher.service';
import { KitchenService } from '../kitchen/kitchen.service';
import { CreateOrderDto, CreateOrderLineDto } from './dto/create-order.dto';
import {
  ORDER_PAYMENT_STATUS,
  ORDER_STATUS,
  PAYMENT_METHOD,
  REVENUE_ORDER_STATUSES,
  resolveOrderStatus,
} from '../../common/constant/constant';
import {
  normalizePagination,
  toPaginationResponse,
} from '../../common/dto/pagination.dto';

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    @InjectRepository(Order)
    private orderRepository: Repository<Order>,
    @InjectRepository(OrderStatusLog)
    private orderStatusLogRepository: Repository<OrderStatusLog>,
    private dataSource: DataSource,
    private orderNumberService: OrderNumberService,
    private orderItemService: OrderItemService,
    private paymentService: PaymentService,
    private walletService: WalletService,
    private customerService: CustomerService,
    private socketService: SocketService,
    private stockVoucherService: StockVoucherService,
    private kitchenService: KitchenService,
  ) {}

  /** Đơn tạo trực tiếp qua API: giá và tên món lấy từ DB. */
  async createPosOrder(
    dto: CreateOrderDto & { createdBy: string },
    expectedTotal?: number,
  ) {
    const items = await this.priceOrderLines(dto.items ?? []);
    if (
      expectedTotal !== undefined &&
      expectedTotal !== items.reduce((sum, item) => sum + item.totalAmount, 0)
    ) {
      throw new BadRequestException('Số tiền thanh toán phải bằng tổng đơn');
    }
    return this.createOrder({ ...dto, items });
  }

  private async priceOrderLines(lines: CreateOrderLineDto[]) {
    if (!lines.length) return [];

    const products = await this.dataSource.getRepository(Product).find({
      where: { id: In(lines.map((line) => line.productId)) },
    });
    const productById = new Map(products.map((item) => [item.id, item]));

    return lines.map((line) => {
      const product = productById.get(line.productId);
      if (!product) {
        throw new BadRequestException(`Product not found: ${line.productId}`);
      }
      if (!product.isActive) {
        throw new BadRequestException(
          `Product ${product.name} is not available`,
        );
      }

      const unitPrice = Number(product.price);
      const subtotal = unitPrice * line.quantity;
      const discountAmount = line.discountAmount ?? 0;
      if (discountAmount > subtotal) {
        throw new BadRequestException(
          `Giảm giá vượt quá thành tiền của ${product.name}`,
        );
      }

      return {
        productId: product.id,
        productName: product.name,
        unitPrice,
        quantity: line.quantity,
        subtotal,
        discountAmount,
        totalAmount: subtotal - discountAmount,
        note: line.note,
      };
    });
  }

  async createOrder(createOrderDto: any) {
    const orderCode = `ORD${Date.now()}${Math.random().toString(36).substr(2, 9).toUpperCase()}`;

    const items = Array.isArray(createOrderDto.items)
      ? createOrderDto.items.map((item: any) => {
          const unitPrice = Number(item.unitPrice);
          const quantity = Number(item.quantity);
          const discountAmount = Number(item.discountAmount ?? 0);
          const itemSubtotal = unitPrice * quantity;
          const itemTotalAmount = itemSubtotal - discountAmount;

          if (
            !item.productId ||
            !item.productName ||
            !Number.isFinite(unitPrice) ||
            !Number.isFinite(quantity) ||
            quantity <= 0 ||
            !Number.isFinite(discountAmount) ||
            !Number.isFinite(itemSubtotal) ||
            !Number.isFinite(itemTotalAmount)
          ) {
            throw new BadRequestException('Invalid order item');
          }

          return {
            productId: item.productId,
            productName: item.productName,
            unitPrice,
            quantity,
            subtotal: itemSubtotal,
            discountAmount,
            totalAmount: itemTotalAmount,
            note: item.note,
          };
        })
      : [];

    const subtotal = items.reduce(
      (sum: number, item: any) => sum + item.subtotal,
      0,
    );
    const discount = items.reduce(
      (sum: number, item: any) => sum + item.discountAmount,
      0,
    );
    const totalAmount = subtotal - discount;

    const initialPayment = this.getInitialPaymentDto(createOrderDto);
    const isWalletPayment = initialPayment?.method === PAYMENT_METHOD.WALLET;
    if (isWalletPayment) {
      if (!createOrderDto.customerId) {
        throw new BadRequestException(
          'Customer is required for wallet payment',
        );
      }
      if (initialPayment.amount > totalAmount) {
        throw new BadRequestException(
          'Wallet payment must not exceed order total',
        );
      }
    }

    // Lỗi ở bất kỳ bước nào cũng rollback cả đơn, ví, kho và phiếu bếp.
    const { order, isPaid, exported } = await this.dataSource.transaction(
      async (manager) => {
        const orderNumber =
          await this.orderNumberService.generateNextOrderNumber(manager);
        if (isWalletPayment) {
          // Khoá khách trước khi lưu đơn: khoá ngoại của đơn giữ KEY SHARE,
          // nâng lên FOR UPDATE lúc trừ ví có thể gây deadlock.
          await manager.findOne(Customer, {
            where: { id: createOrderDto.customerId },
            lock: { mode: 'pessimistic_write' },
          });
        }

        const savedOrder = await manager.save(
          Order,
          manager.create(Order, {
            ...createOrderDto,
            items: undefined,
            orderCode: orderCode,
            orderNumber: orderNumber,
            status: ORDER_STATUS.PENDING,
            paymentStatus: ORDER_PAYMENT_STATUS.UNPAID,
            paymentMethod: createOrderDto.paymentMethod ?? null,
            subtotal,
            totalAmount,
          } as Partial<Order>),
        );

        // Create order items if provided
        if (items.length > 0) {
          await this.orderItemService.createManyForOrder(
            savedOrder.id,
            items,
            manager,
          );
        }

        let isPaid = false;
        let exported = false;
        if (initialPayment) {
          if (isWalletPayment) {
            await this.walletService.chargeForOrder(
              createOrderDto.customerId,
              initialPayment.amount,
              savedOrder.id,
              manager,
            );
          }

          await this.paymentService.createSuccessPayment(
            { ...initialPayment, orderId: savedOrder.id },
            manager,
          );

          const paidAmount = Number(initialPayment.amount);
          isPaid = paidAmount >= totalAmount;
          await this.updateOrderWithStatusLog(
            savedOrder,
            {
              paymentStatus: isPaid
                ? ORDER_PAYMENT_STATUS.PAID
                : ORDER_PAYMENT_STATUS.PARTIAL,
              paymentMethod: initialPayment.method,
              paidAmount,
              changeAmount: paidAmount - totalAmount,
              status: isPaid ? ORDER_STATUS.PREPARING : ORDER_STATUS.DRAFT,
              paidAt: isPaid ? new Date() : undefined,
              updatedBy: initialPayment.createdBy,
            },
            initialPayment.createdBy,
            'INITIAL_PAYMENT',
            manager,
          );

          if (isPaid) {
            exported = await this.exportLegacyStockItems(
              await this.getOrderWithItems(savedOrder.id, manager),
              initialPayment,
              manager,
            );
          }
        }

        return {
          order: await this.getOrderWithItems(savedOrder.id, manager),
          isPaid,
          exported,
        };
      },
    );

    if (isPaid) await this.notifyPaidOrder(order, exported);
    this.socketService.emitOrderCreated(order);
    return order;
  }

  /** Chạy sau commit: tiền đã trừ nên lỗi thông báo không được làm hỏng request. */
  private async notifyPaidOrder(order: any, exported: boolean) {
    try {
      if (exported) {
        this.stockVoucherService.emitVoucherCreated('EXPORT', order.branchId);
      }
      await this.kitchenService.createTicketForPaidOrder(order.id, true);
    } catch (error) {
      this.logger.error(`Không gửi được thông báo đơn ${order.id}`, error);
    }
  }

  getInitialPaymentDto(createOrderDto: any) {
    const payment = createOrderDto.payment || {};
    const amount = Number(
      payment.amount ??
        createOrderDto.paymentAmount ??
        createOrderDto.paidAmount ??
        0,
    );

    if (!Number.isFinite(amount) || amount <= 0) {
      return null;
    }

    return {
      ...payment,
      method:
        payment.method || createOrderDto.paymentMethod || PAYMENT_METHOD.CASH,
      amount,
      createdBy: payment.createdBy || createOrderDto.createdBy,
      transactionCode:
        payment.transactionCode ||
        createOrderDto.transactionCode ||
        createOrderDto.transId,
    };
  }

  private async exportLegacyStockItems(
    order: any,
    payment: any,
    manager?: EntityManager,
  ): Promise<boolean> {
    const legacyOrder = await this.kitchenService.orderForLegacyStockExport(
      order,
      manager,
    );
    if (!legacyOrder.items?.length) return false;

    await this.stockVoucherService.createExportFromOrder(
      legacyOrder,
      payment,
      manager,
    );
    return true;
  }

  private async updateOrderWithStatusLog(
    order: Order,
    updateData: Partial<Order>,
    changedBy?: string | null,
    reason?: string,
    manager?: EntityManager,
  ) {
    const newStatus = updateData.status;
    const shouldLogStatusChange =
      newStatus !== undefined && Number(order.status) !== Number(newStatus);

    const run = async (manager: EntityManager) => {
      await manager.update(Order, order.id, updateData);

      if (shouldLogStatusChange) {
        await manager.save(
          OrderStatusLog,
          manager.create(OrderStatusLog, {
            orderId: order.id,
            oldStatus: order.status,
            newStatus: Number(newStatus),
            changedBy: changedBy ?? null,
            reason: reason ?? null,
            createdBy: changedBy ?? undefined,
          }),
        );
      }

      if (updateData.paymentStatus === ORDER_PAYMENT_STATUS.PAID) {
        await this.kitchenService.createTicketInTransaction(manager, order.id);
      }
    };
    await (manager ? run(manager) : this.dataSource.transaction(run));
  }

  async findOrderByIdOrThrow(orderId: string): Promise<Order> {
    const order = await this.orderRepository.findOne({
      where: { id: orderId },
    });

    if (!order) {
      throw new NotFoundException(
        ERROR_MESSAGES.NOT_FOUND_WITH_ID('Order', orderId),
      );
    }

    return order;
  }

  /** Lệnh trích nợ chưa ngã ngũ: thu thêm, sửa hay huỷ đơn đều có thể làm khách mất tiền. */
  private async assertNoOpenAutoDebit(orderId: string) {
    const open = await this.dataSource
      .getRepository(AutoDebitTransaction)
      .exists({
        where: [
          { orderId, status: AUTO_DEBIT_TRANSACTION_STATUS.PENDING },
          {
            orderId,
            status: AUTO_DEBIT_TRANSACTION_STATUS.SUCCESS,
            appliedAt: IsNull(),
          },
        ],
      });
    if (open) {
      throw new BadRequestException(
        'Đơn đang chờ kết quả trích nợ tự động, vui lòng thử lại sau',
      );
    }
  }

  async markRefunded(
    orderId: string,
    isFullRefund: boolean,
    updatedBy: string,
  ): Promise<void> {
    const order = await this.findOrderByIdOrThrow(orderId);

    await this.updateOrderWithStatusLog(
      order,
      {
        paymentStatus: ORDER_PAYMENT_STATUS.REFUNDED,
        status: isFullRefund ? ORDER_STATUS.REFUNDED : order.status,
        updatedBy,
      },
      updatedBy,
      'REFUND',
    );

    const updatedOrder = await this.getOrderWithItems(order.id);
    this.socketService.emitOrderRefunded(updatedOrder);
    this.socketService.emitOrderStatusChanged(updatedOrder);
  }

  async addItemToOrder(
    orderId: string,
    createOrderItemDto: CreateOrderLineDto,
  ) {
    const order = await this.findOrderByIdOrThrow(orderId);
    if (order.paymentStatus !== ORDER_PAYMENT_STATUS.UNPAID) {
      throw new BadRequestException('Cannot add items to a paid order');
    }
    await this.assertNoOpenAutoDebit(orderId);

    const [line] = await this.priceOrderLines([createOrderItemDto]);
    const item = await this.orderItemService.createForOrder(orderId, line);

    // Update order totals
    await this.recalculateOrderTotals(orderId);

    const updatedOrder = await this.getOrderWithItems(orderId);
    this.socketService.emitOrderItemAdded(updatedOrder, item);
    this.socketService.emitOrderUpdated(updatedOrder);

    return item;
  }

  async recalculateOrderTotals(orderId: string) {
    const items = await this.orderItemService.findNormalByOrder(orderId);

    const subtotal = items.reduce(
      (sum, item) => sum + Number(item.subtotal),
      0,
    );
    const discount = items.reduce(
      (sum, item) => sum + Number(item.discountAmount),
      0,
    );
    const total = subtotal - discount;

    await this.orderRepository.update(orderId, {
      subtotal,
      discountAmount: discount,
      totalAmount: total,
    });
  }

  async processPayment(
    orderId: string,
    paymentDto: any,
    beforePayment?: (manager: EntityManager) => Promise<void>,
  ) {
    const order = await this.findOrderByIdOrThrow(orderId);

    const amount = Number(paymentDto.amount || 0);

    if (amount > 0 && paymentDto.method === PAYMENT_METHOD.WALLET) {
      if (!paymentDto.customerId) {
        throw new BadRequestException(
          'Customer is required for wallet payment',
        );
      }
    }

    // Update order status
    const paidAmount =
      Number(order.paidAmount || 0) + Number(paymentDto.amount || 0);
    const totalAmount = Number(order.totalAmount || 0);
    const isPaid = paidAmount >= totalAmount;

    const updateData: any = {
      paidAmount: paidAmount,
      changeAmount: paidAmount - totalAmount,
      paymentStatus: isPaid
        ? ORDER_PAYMENT_STATUS.PAID
        : ORDER_PAYMENT_STATUS.PARTIAL,
      paymentMethod: paymentDto.method,
      status: isPaid ? ORDER_STATUS.PREPARING : ORDER_STATUS.DRAFT,
      paidAt: isPaid ? new Date() : undefined,
      updatedBy: paymentDto.createdBy,
    };

    // Lỗi ở bất kỳ bước nào cũng rollback cả ví, payment, kho và phiếu bếp.
    const { payment, updatedOrder, exported } =
      await this.dataSource.transaction(async (manager) => {
        await beforePayment?.(manager);
        if (amount > 0 && paymentDto.method === PAYMENT_METHOD.WALLET) {
          await this.walletService.chargeForOrder(
            paymentDto.customerId,
            amount,
            orderId,
            manager,
          );
        }

        const payment = await this.paymentService.createSuccessPayment(
          { ...paymentDto, orderId: orderId },
          manager,
        );

        await this.updateOrderWithStatusLog(
          order,
          updateData,
          paymentDto.createdBy,
          'PAYMENT',
          manager,
        );

        const updatedOrder = await this.getOrderWithItems(orderId, manager);
        const exported =
          isPaid &&
          (await this.exportLegacyStockItems(
            updatedOrder,
            paymentDto,
            manager,
          ));
        return { payment, updatedOrder, exported };
      });

    if (isPaid) await this.notifyPaidOrder(updatedOrder, exported);
    this.socketService.emitOrderPaymentReceived(updatedOrder, payment);
    if (isPaid) {
      this.socketService.emitOrderPaid(updatedOrder);
      this.socketService.emitOrderPreparing(updatedOrder);
      this.socketService.emitOrderStatusChanged(updatedOrder);
    } else {
      this.socketService.emitOrderUpdated(updatedOrder);
    }

    return payment;
  }

  async completeOrder(orderId: string, changedBy?: string) {
    const order = await this.findOrderByIdOrThrow(orderId);
    await this.kitchenService.assertTaskHandover(orderId);

    if (
      (await this.kitchenService.hasTicket(orderId)) &&
      order.status !== ORDER_STATUS.READY_TO_PICKUP
    ) {
      throw new BadRequestException('ORDER_NOT_READY_FROM_KITCHEN');
    }

    if (order.paymentStatus !== ORDER_PAYMENT_STATUS.PAID) {
      throw new BadRequestException(
        'Order must be fully paid before completion',
      );
    }

    await this.updateOrderWithStatusLog(
      order,
      {
        status: ORDER_STATUS.DONE,
        completedAt: new Date(),
        updatedBy: changedBy,
      },
      changedBy,
      'COMPLETE',
    );

    const updatedOrder = await this.getOrderWithItems(orderId);
    this.socketService.emitOrderCompleted(updatedOrder);
    this.socketService.emitOrderStatusChanged(updatedOrder);
    await this.kitchenService.markDelivered(orderId, changedBy);
    return updatedOrder;
  }

  async assertOwnedByUser(orderId: string, userId: string) {
    const order = await this.findOrderByIdOrThrow(orderId);

    const customer = await this.customerService.findByUserId(userId);
    if (!customer || order.customerId !== customer.id) {
      throw new BadRequestException('Order does not belong to this customer');
    }
  }

  async confirmReceivedByCustomer(orderId: string, userId: string) {
    if (!userId) {
      throw new BadRequestException('User is required');
    }

    await this.assertOwnedByUser(orderId, userId);

    return this.completeOrder(orderId, userId);
  }

  async confirmReceivedByCashier(orderId: string, userId?: string) {
    return this.completeOrder(orderId, userId);
  }

  async getOrderWithItems(orderId: string, manager?: EntityManager) {
    const orderRepository =
      manager?.getRepository(Order) ?? this.orderRepository;
    return orderRepository.findOne({
      where: { id: orderId },
      relations: ['items', 'payments', 'customer'],
    });
  }

  async getStatusLogs(orderId: string) {
    await this.findOrderByIdOrThrow(orderId);

    const rows = await this.orderStatusLogRepository
      .createQueryBuilder('log')
      .leftJoin(
        'users',
        'changedByUser',
        'CAST(changedByUser.id AS text) = log.changed_by',
      )
      .select('log.id', 'id')
      .addSelect('log.orderId', 'orderId')
      .addSelect('log.oldStatus', 'oldStatus')
      .addSelect('log.newStatus', 'newStatus')
      .addSelect('log.changedBy', 'changedBy')
      .addSelect('log.reason', 'reason')
      .addSelect('log.createdAt', 'createdAt')
      .addSelect('changedByUser.id', 'changedByUserId')
      .addSelect('changedByUser.fullName', 'changedByUserFullName')
      .addSelect('changedByUser.email', 'changedByUserEmail')
      .addSelect('changedByUser.role', 'changedByUserRole')
      .where('log.orderId = :orderId', { orderId })
      .orderBy('log.createdAt', 'DESC')
      .getRawMany();

    return rows.map((row) => ({
      id: row.id,
      orderId: row.orderId,
      oldStatus: row.oldStatus,
      newStatus: row.newStatus,
      changedBy: row.changedBy,
      reason: row.reason,
      createdAt: row.createdAt,
      changedByUser: row.changedByUserId
        ? {
            id: row.changedByUserId,
            fullName: row.changedByUserFullName,
            email: row.changedByUserEmail,
            role: row.changedByUserRole,
          }
        : null,
    }));
  }

  async findAll(
    branchId?: string,
    status?: string | number,
    page?: number | string,
    size?: number | string,
  ) {
    const pagination = normalizePagination(page, size);
    const baseQuery = this.orderRepository
      .createQueryBuilder('o')
      .orderBy('o.createdAt', 'DESC');

    if (branchId) {
      baseQuery.where('o.branch_id = :branchId', { branchId });
    }

    const resolvedStatus = resolveOrderStatus(status);
    if (resolvedStatus !== undefined) {
      baseQuery.andWhere('o.status = :status', { status: resolvedStatus });
    }

    const [idRows, total] = await Promise.all([
      baseQuery
        .clone()
        .select('o.id', 'id')
        .offset(pagination.skip)
        .limit(pagination.size)
        .getRawMany<{ id: string }>(),
      baseQuery.clone().getCount(),
    ]);

    const ids = idRows.map((row) => row.id);
    if (!ids.length) {
      return toPaginationResponse([], total, pagination.page, pagination.size);
    }

    const orders = await this.orderRepository.find({
      where: { id: In(ids) },
      relations: ['items', 'customer'],
    });

    const orderById = new Map(orders.map((order) => [order.id, order]));
    const data = ids
      .map((id) => orderById.get(id))
      .filter((order): order is Order => !!order);

    return toPaginationResponse(data, total, pagination.page, pagination.size);
  }

  async getRevenueSummaryRows(query: {
    from: Date;
    to: Date;
    branchId?: string;
  }) {
    const orderQb = this.orderRepository
      .createQueryBuilder('o')
      .where(
        `o.created_at BETWEEN (CAST(:from AS timestamptz) AT TIME ZONE current_setting('TimeZone')) AND (CAST(:to AS timestamptz) AT TIME ZONE current_setting('TimeZone'))`,
        { from: query.from.toISOString(), to: query.to.toISOString() },
      )
      .andWhere('o.payment_status = :paymentStatus', {
        paymentStatus: ORDER_PAYMENT_STATUS.PAID,
      });
    if (query.branchId) {
      orderQb.andWhere('o.branch_id = :branchId', {
        branchId: query.branchId,
      });
    }

    const totalRow = await orderQb
      .clone()
      .select('COUNT(o.id)', 'orderCount')
      .addSelect('COALESCE(SUM(o.total_amount), 0)', 'totalRevenue')
      .addSelect('COALESCE(SUM(o.discount_amount), 0)', 'totalDiscount')
      .getRawOne<{
        orderCount: string;
        totalRevenue: string;
        totalDiscount: string;
      }>();

    const refundQb = this.orderRepository
      .createQueryBuilder('o')
      .where(
        `o.created_at BETWEEN (CAST(:from AS timestamptz) AT TIME ZONE current_setting('TimeZone')) AND (CAST(:to AS timestamptz) AT TIME ZONE current_setting('TimeZone'))`,
        { from: query.from.toISOString(), to: query.to.toISOString() },
      )
      .andWhere('o.payment_status = :paymentStatus', {
        paymentStatus: ORDER_PAYMENT_STATUS.REFUNDED,
      });
    if (query.branchId) {
      refundQb.andWhere('o.branch_id = :branchId', {
        branchId: query.branchId,
      });
    }

    const refundedRow = await refundQb
      .select('COUNT(o.id)', 'refundCount')
      .addSelect('COALESCE(SUM(o.total_amount), 0)', 'refundAmount')
      .getRawOne<{ refundCount: string; refundAmount: string }>();

    return { totalRow, refundedRow };
  }

  async getDailyRevenueRows(query: {
    from: Date;
    to: Date;
    branchId?: string;
  }) {
    const qb = this.orderRepository
      .createQueryBuilder('o')
      .select(
        "TO_CHAR(o.created_at AT TIME ZONE current_setting('TimeZone') AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD')",
        'day',
      )
      .addSelect('COUNT(o.id)', 'orderCount')
      .addSelect('COALESCE(SUM(o.total_amount), 0)', 'revenue')
      .where(
        "o.created_at BETWEEN (CAST(:from AS timestamptz) AT TIME ZONE current_setting('TimeZone')) AND (CAST(:to AS timestamptz) AT TIME ZONE current_setting('TimeZone'))",
        {
          from: query.from.toISOString(),
          to: query.to.toISOString(),
        },
      )
      .andWhere('o.payment_status = :paymentStatus', {
        paymentStatus: ORDER_PAYMENT_STATUS.PAID,
      })
      .groupBy('day')
      .orderBy('day', 'ASC');

    if (query.branchId) {
      qb.andWhere('o.branch_id = :branchId', { branchId: query.branchId });
    }

    return qb.getRawMany<{
      day: string;
      orderCount: string;
      revenue: string;
    }>();
  }

  async getServingStatsRow(query: { branchId?: string }) {
    const servingStatuses = [
      ORDER_STATUS.PREPARING,
      ORDER_STATUS.READY_TO_PICKUP,
    ];

    const qb = this.orderRepository
      .createQueryBuilder('o')
      .select('COUNT(o.id)', 'servingOrders')
      .addSelect(
        'COUNT(DISTINCT COALESCE(CAST(o.customer_id AS text), CAST(o.id AS text)))',
        'servingCustomers',
      )
      .where('o.payment_status = :paymentStatus', {
        paymentStatus: ORDER_PAYMENT_STATUS.PAID,
      })
      .andWhere('o.status IN (:...statuses)', {
        statuses: servingStatuses,
      });

    if (query.branchId) {
      qb.andWhere('o.branch_id = :branchId', {
        branchId: query.branchId,
      });
    }

    return qb.getRawOne<{
      servingOrders: string;
      servingCustomers: string;
    }>();
  }

  async getCustomerStatsRows(query: {
    from: Date;
    to: Date;
    branchId?: string;
  }) {
    const baseQb = this.orderRepository
      .createQueryBuilder('o')
      .where('o.created_at BETWEEN :from AND :to', {
        from: query.from,
        to: query.to,
      })
      .andWhere('o.payment_status = :paymentStatus', {
        paymentStatus: ORDER_PAYMENT_STATUS.PAID,
      })
      .andWhere('o.status IN (:...statuses)', {
        statuses: REVENUE_ORDER_STATUSES,
      });

    if (query.branchId) {
      baseQb.andWhere('o.branch_id = :branchId', {
        branchId: query.branchId,
      });
    }

    const dailyRows = await baseQb
      .clone()
      .select("TO_CHAR(o.created_at, 'YYYY-MM-DD')", 'date')
      .addSelect(
        'COUNT(DISTINCT COALESCE(CAST(o.customer_id AS text), CAST(o.id AS text)))',
        'uniqueCustomers',
      )
      .addSelect('COUNT(o.id)', 'totalOrders')
      .groupBy('date')
      .orderBy('date', 'ASC')
      .getRawMany<{
        date: string;
        uniqueCustomers: string;
        totalOrders: string;
      }>();

    const totalRow = await baseQb
      .clone()
      .select(
        'COUNT(DISTINCT COALESCE(CAST(o.customer_id AS text), CAST(o.id AS text)))',
        'count',
      )
      .getRawOne<{ count: string }>();

    return { dailyRows, totalRow };
  }

  async getEmployeeSalesRows(query: {
    from: Date;
    to: Date;
    branchId?: string;
    employeeId?: string;
    limit?: number;
  }) {
    const qb = this.orderRepository
      .createQueryBuilder('o')
      .leftJoin('users', 'u', 'u.id = o.cashier_id')
      .select("COALESCE(CAST(o.cashier_id AS text), 'system')", 'id')
      .addSelect("COALESCE(u.full_name, 'Hệ thống')", 'employee')
      .addSelect('COUNT(o.id)', 'orders')
      .addSelect('COALESCE(SUM(o.subtotal), 0)', 'totalAmount')
      .addSelect('COALESCE(SUM(o.discount_amount), 0)', 'discount')
      .addSelect('COALESCE(SUM(o.total_amount), 0)', 'revenue')
      .where(
        "o.created_at BETWEEN (CAST(:from AS timestamptz) AT TIME ZONE current_setting('TimeZone')) AND (CAST(:to AS timestamptz) AT TIME ZONE current_setting('TimeZone'))",
        {
          from: query.from.toISOString(),
          to: query.to.toISOString(),
        },
      )
      .andWhere('o.payment_status = :paymentStatus', {
        paymentStatus: ORDER_PAYMENT_STATUS.PAID,
      })
      .groupBy('o.cashier_id')
      .addGroupBy('u.full_name')
      .orderBy('"revenue"', 'DESC');

    if (query.branchId) {
      qb.andWhere('o.branch_id = :branchId', { branchId: query.branchId });
    }

    if (query.employeeId) {
      qb.andWhere('o.cashier_id = :employeeId', {
        employeeId: query.employeeId,
      });
    }

    if (query.limit) {
      qb.limit(query.limit);
    }

    return qb.getRawMany<{
      id: string;
      employee: string;
      orders: string;
      totalAmount: string;
      discount: string;
      revenue: string;
    }>();
  }

  async getShiftOrderAggregate(query: {
    cashierId: string;
    branchId: string;
    from: Date;
    to: Date;
  }) {
    return this.orderRepository
      .createQueryBuilder('o')
      .select('COUNT(o.id)', 'orderCount')
      .addSelect('COALESCE(SUM(o.total_amount), 0)', 'totalRevenue')
      .where('o.cashier_id = :cashierId', { cashierId: query.cashierId })
      .andWhere('o.branch_id = :branchId', { branchId: query.branchId })
      .andWhere('o.created_at BETWEEN :from AND :to', {
        from: query.from,
        to: query.to,
      })
      .andWhere('o.payment_status = :paymentStatus', {
        paymentStatus: ORDER_PAYMENT_STATUS.PAID,
      })
      .getRawOne<{ orderCount: string; totalRevenue: string }>();
  }

  async findPendingCashOrders(
    branchId?: string,
    page?: number | string,
    size?: number | string,
  ) {
    return this.findAll(branchId, ORDER_STATUS.PENDING_PAYMENT, page, size);
  }

  async findPreparingOrders(
    branchId?: string,
    page?: number | string,
    size?: number | string,
  ) {
    return this.findAll(branchId, ORDER_STATUS.PREPARING, page, size);
  }

  async findReadyToPickupOrders(
    branchId?: string,
    page?: number | string,
    size?: number | string,
  ) {
    return this.findAll(branchId, ORDER_STATUS.READY_TO_PICKUP, page, size);
  }

  async receiveCashPayment(
    orderId: string,
    paymentDto: { amount?: number; createdBy?: string },
  ) {
    const amount = Number(paymentDto?.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('amount must be a positive number');
    }

    const order = await this.findOrderByIdOrThrow(orderId);

    if (Number(paymentDto.amount) < Number(order.totalAmount || 0)) {
      throw new BadRequestException('Cash payment must fully cover the order');
    }

    if (order.paymentStatus !== ORDER_PAYMENT_STATUS.UNPAID) {
      throw new BadRequestException('Order payment must be in UNPAID status');
    }

    if (order.status !== ORDER_STATUS.PENDING_PAYMENT) {
      throw new BadRequestException('Order status must be PENDING_PAYMENT');
    }

    await this.assertNoOpenAutoDebit(orderId);

    // Create payment record
    await this.paymentService.createSuccessPayment({
      orderId: orderId,
      method: PAYMENT_METHOD.CASH,
      amount,
      createdBy: paymentDto.createdBy,
    });

    // Paid orders enter the kitchen queue before they can be picked up.
    await this.updateOrderWithStatusLog(
      order,
      {
        paymentStatus: ORDER_PAYMENT_STATUS.PAID,
        status: ORDER_STATUS.PREPARING,
        paidAmount: amount,
        paidAt: new Date(),
        updatedBy: paymentDto.createdBy,
      },
      paymentDto.createdBy,
      'CASH_PAYMENT',
    );

    const updatedOrder = await this.getOrderWithItems(orderId);
    await this.exportLegacyStockItems(updatedOrder, {
      ...paymentDto,
      method: PAYMENT_METHOD.CASH,
    });
    await this.kitchenService.createTicketForPaidOrder(orderId, true);
    this.socketService.emitOrderPaymentReceived(updatedOrder);
    this.socketService.emitOrderPaid(updatedOrder);
    this.socketService.emitOrderPreparing(updatedOrder);
    this.socketService.emitOrderStatusChanged(updatedOrder);
    return updatedOrder;
  }

  async receiveMomoPayment(
    orderId: string,
    paymentDto: {
      amount: number;
      transId: string;
      createdBy?: string;
    },
  ) {
    const order = await this.findOrderByIdOrThrow(orderId);

    if (order.paymentStatus !== ORDER_PAYMENT_STATUS.UNPAID) {
      const existingPayment =
        await this.paymentService.findSuccessfulByTransactionCode(
          paymentDto.transId,
        );
      if (existingPayment?.orderId === orderId) {
        return this.getOrderWithItems(orderId);
      }

      throw new BadRequestException('Order payment must be in UNPAID status');
    }
    if (order.status !== ORDER_STATUS.PENDING_PAYMENT) {
      throw new BadRequestException('Order status must be PENDING_PAYMENT');
    }
    if (Number(paymentDto.amount) !== Number(order.totalAmount)) {
      throw new BadRequestException('MoMo payment amount does not match order');
    }

    const existingPayment =
      await this.paymentService.findSuccessfulByTransactionCode(
        paymentDto.transId,
      );
    if (existingPayment) {
      throw new BadRequestException('MoMo transaction already processed');
    }

    await this.assertNoOpenAutoDebit(orderId);

    // MoMo payment creates a payment record
    await this.paymentService.createSuccessPayment({
      orderId: orderId,
      method: PAYMENT_METHOD.MOMO,
      amount: Number(paymentDto.amount),
      transactionCode: paymentDto.transId,
      createdBy: paymentDto.createdBy,
    });

    // Paid orders enter the kitchen queue before they can be picked up.
    await this.updateOrderWithStatusLog(
      order,
      {
        paymentStatus: ORDER_PAYMENT_STATUS.PAID,
        status: ORDER_STATUS.PREPARING,
        paymentMethod: PAYMENT_METHOD.MOMO,
        paidAmount: paymentDto.amount,
        paidAt: new Date(),
        updatedBy: paymentDto.createdBy,
      },
      paymentDto.createdBy,
      'MOMO_PAYMENT',
    );

    const updatedOrder = await this.getOrderWithItems(orderId);

    // Create stock voucher (same as cash)
    await this.exportLegacyStockItems(updatedOrder, {
      method: PAYMENT_METHOD.MOMO,
      amount: paymentDto.amount,
      createdBy: paymentDto.createdBy,
    } as any);
    await this.kitchenService.createTicketForPaidOrder(orderId, true);

    // Emit socket events
    this.socketService.emitOrderPaymentReceived(updatedOrder);
    this.socketService.emitOrderPaid(updatedOrder);
    this.socketService.emitOrderPreparing(updatedOrder);
    this.socketService.emitOrderStatusChanged(updatedOrder);
    return updatedOrder;
  }

  async updateStatus(
    orderId: string,
    status: string | number,
    changedBy?: string,
    reason?: string,
  ) {
    const order = await this.findOrderByIdOrThrow(orderId);
    const resolvedStatus = resolveOrderStatus(status);

    if (resolvedStatus === undefined) {
      throw new BadRequestException(`Invalid order status: ${status}`);
    }

    await this.updateOrderWithStatusLog(
      order,
      {
        status: resolvedStatus,
        updatedAt: new Date(),
        updatedBy: changedBy,
      },
      changedBy,
      reason ?? 'MANUAL',
    );

    const updatedOrder = await this.getOrderWithItems(orderId);
    if (resolvedStatus === ORDER_STATUS.PREPARING) {
      this.socketService.emitOrderPreparing(updatedOrder);
    }
    if (resolvedStatus === ORDER_STATUS.READY_TO_PICKUP) {
      this.socketService.emitOrderReadyToPickup(updatedOrder);
    }
    this.socketService.emitOrderStatusChanged(updatedOrder);
    return updatedOrder;
  }

  async cancelOrder(
    orderId: string,
    dto?: { reason?: string; isRefunded?: boolean },
    changedBy?: string,
  ) {
    const order = await this.findOrderByIdOrThrow(orderId);

    if (await this.kitchenService.hasTicket(orderId)) {
      throw new BadRequestException('ORDER_ALREADY_SENT_TO_KITCHEN');
    }
    await this.assertNoOpenAutoDebit(orderId);

    if (order.status === ORDER_STATUS.DONE) {
      throw new BadRequestException('Cannot cancel completed orders');
    }

    const orderTime = new Date(order.createdAt).getTime();
    if (Date.now() - orderTime > 15 * 60 * 1000) {
      throw new BadRequestException(
        'Orders cannot be cancelled after 15 minutes',
      );
    }

    await this.updateOrderWithStatusLog(
      order,
      {
        status: ORDER_STATUS.CANCELLED,
        cancelledAt: new Date(),
        updatedBy: changedBy,
      },
      changedBy,
      dto?.reason ?? 'CANCEL',
    );

    // Return order with cancel info (for FE compatibility)
    const updatedOrder = await this.getOrderWithItems(orderId);
    this.socketService.emitOrderCancelled(updatedOrder, {
      reason: dto?.reason ?? 'Không có lý do',
      isRefunded: dto?.isRefunded ?? true,
    });
    this.socketService.emitOrderStatusChanged(updatedOrder);
    return {
      ...updatedOrder,
      isRefunded: dto?.isRefunded ?? true,
      cancelReason: dto?.reason ?? 'Không có lý do',
    };
  }

  async deleteOrder(orderId: string) {
    const order = await this.findOrderByIdOrThrow(orderId);

    await this.assertNoOpenAutoDebit(orderId);

    // Delete order items first (if cascade not set)
    await this.orderItemService.deleteByOrder(orderId);

    // Delete order
    await this.orderRepository.delete(orderId);
    this.socketService.emitOrderDeleted({
      id: orderId,
      branchId: order.branchId,
    });

    return { message: 'Order deleted successfully' };
  }
}
