import { resolveEndOfDayRange } from './end-of-day-range';
import { stockProductCondition } from '../stock/stock-scope';
import {
  CASHIER_ORDERS_SQL,
  CashierOrderRow,
  groupCashierOrders,
} from './cashier-orders-report';
import {
  DIRECT_SALES_SQL,
  DirectSaleRow,
  mergeProductSales,
} from './direct-sales-report';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CustomerMealItem, Product, StockItem } from '../../entities';
import { OrderService } from '../orders/order.service';
import { OrderItemService } from '../order-item/order-item.service';
import { PaymentService } from '../payment/payment.service';
import { ShiftService } from '../shift/shift.service';
import { CashMovementService } from '../cash-movement/cash-movement.service';
import { CASH_MOVEMENT_TYPE, USER_ROLE } from '../../common/constant/constant';

interface DateRange {
  from?: string;
  to?: string;
}

interface ResolvedDateRange {
  from: Date;
  to: Date;
}

interface MealItemReportRow {
  date: string;
  level: string;
  mealPeriod: string;
  dishName: string;
  unitPrice: string | number;
  ordered: string | number;
  cancelled: string | number;
  served: string | number;
  amount: string | number;
}

type ReportUser = {
  role?: string;
  userType?: string;
  branchId?: string | null;
};

@Injectable()
export class ReportsService {
  constructor(
    private orderService: OrderService,
    private orderItemService: OrderItemService,
    private paymentService: PaymentService,
    private shiftService: ShiftService,
    private cashMovementService: CashMovementService,
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    @InjectRepository(StockItem)
    private stockItemRepository: Repository<StockItem>,
    @InjectRepository(CustomerMealItem)
    private customerMealItemRepository: Repository<CustomerMealItem>,
  ) {}

  private resolveRange(range: DateRange): ResolvedDateRange {
    const to = range.to ? new Date(range.to) : new Date();
    to.setHours(23, 59, 59, 999);

    const from = range.from
      ? new Date(range.from)
      : new Date(to.getFullYear(), to.getMonth(), to.getDate() - 30);
    from.setHours(0, 0, 0, 0);

    return { from, to };
  }

  private getDirectSales(
    from: Date,
    to: Date,
    branchId?: string,
  ): Promise<DirectSaleRow[]> {
    return this.productRepository.query(DIRECT_SALES_SQL, [
      from.toISOString(),
      to.toISOString(),
      branchId || null,
    ]);
  }

  private resolveCustomerRange(query: {
    from?: string;
    to?: string;
    filter?: string;
  }): ResolvedDateRange {
    if (query.from || query.to) {
      return this.resolveRange(query);
    }

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let from = new Date(today);
    from.setHours(0, 0, 0, 0);
    let to = new Date(today);
    to.setHours(23, 59, 59, 999);

    switch (query.filter || '7days') {
      case 'today':
        break;
      case 'yesterday':
        from.setDate(from.getDate() - 1);
        to.setDate(to.getDate() - 1);
        break;
      case 'thisMonth':
        from = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
      case 'lastMonth':
        from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        to = new Date(now.getFullYear(), now.getMonth(), 0);
        to.setHours(23, 59, 59, 999);
        break;
      case '7days':
      default:
        from.setDate(from.getDate() - 6);
        break;
    }

    return { from, to };
  }

  private resolveMonthlyRange(query: {
    from?: string;
    to?: string;
    month?: string;
  }): ResolvedDateRange {
    if (query.from || query.to) {
      return resolveEndOfDayRange(query);
    }

    const now = new Date();
    const [year, month] = (query.month || '').split('-').map(Number);
    const resolvedYear = Number.isInteger(year) ? year : now.getFullYear();
    const resolvedMonth = Number.isInteger(month) ? month - 1 : now.getMonth();

    const from = new Date(resolvedYear, resolvedMonth, 1);
    from.setHours(0, 0, 0, 0);

    const to = new Date(resolvedYear, resolvedMonth + 1, 0);
    to.setHours(23, 59, 59, 999);

    return { from, to };
  }

  private resolveBranchId(queryBranchId?: string, user?: ReportUser) {
    const userRole = (user?.userType || user?.role || '').toUpperCase();

    if (userRole === USER_ROLE.MANAGER) {
      if (!user?.branchId) {
        throw new ForbiddenException('Manager token does not include branchId');
      }

      return user.branchId;
    }

    return queryBranchId;
  }

  async revenueSummary(
    query: {
      from?: string;
      to?: string;
      branchId?: string;
    },
    user?: ReportUser,
  ) {
    const { from, to } = resolveEndOfDayRange(query);
    const branchId = this.resolveBranchId(query.branchId, user);
    const { totalRow, refundedRow } =
      await this.orderService.getRevenueSummaryRows({
        from,
        to,
        branchId,
      });
    const paymentBreakdown = await this.paymentService.getPaymentBreakdown({
      from,
      to,
      branchId,
    });
    const direct = await this.getDirectSales(from, to, branchId);
    const directRevenue = direct.reduce(
      (sum, row) => sum + Number(row.total),
      0,
    );
    for (const method of ['CASH', 'BANK_TRANSFER']) {
      const entries = direct.filter((row) => row.method === method);
      if (!entries.length) continue;
      const amount = entries.reduce((sum, row) => sum + Number(row.total), 0);
      const count = new Set(entries.map((row) => row.voucherId)).size;
      const existing = paymentBreakdown.find((row) => row.method === method);
      if (existing) {
        existing.amount = String(Number(existing.amount) + amount);
        existing.count = String(Number(existing.count) + count);
      } else
        paymentBreakdown.push({
          method,
          amount: String(amount),
          count: String(count),
        });
    }

    return {
      from,
      to,
      branchId: branchId || null,
      orderCount:
        Number(totalRow?.orderCount || 0) +
        new Set(direct.map((row) => row.voucherId)).size,
      totalRevenue: Number(totalRow?.totalRevenue || 0) + directRevenue,
      totalDiscount: Number(totalRow?.totalDiscount || 0),
      refundCount: Number(refundedRow?.refundCount || 0),
      refundAmount: Number(refundedRow?.refundAmount || 0),
      netRevenue:
        Number(totalRow?.totalRevenue || 0) -
        Number(refundedRow?.refundAmount || 0) +
        directRevenue,
      paymentBreakdown: paymentBreakdown.map((payment) => ({
        method: payment.method,
        count: Number(payment.count),
        amount: Number(payment.amount),
      })),
    };
  }

  async revenueDaily(
    query: { from?: string; to?: string; branchId?: string },
    user?: ReportUser,
  ) {
    const { from, to } = resolveEndOfDayRange(query);
    const branchId = this.resolveBranchId(query.branchId, user);
    const rows = await this.orderService.getDailyRevenueRows({
      from,
      to,
      branchId,
    });
    const direct = await this.getDirectSales(from, to, branchId);
    const days = new Map(
      rows.map((row) => [
        row.day,
        {
          day: row.day,
          orderCount: Number(row.orderCount),
          revenue: Number(row.revenue),
        },
      ]),
    );
    for (const day of new Set(direct.map((row) => row.date))) {
      const entries = direct.filter((row) => row.date === day);
      const value = days.get(day) || { day, orderCount: 0, revenue: 0 };
      value.orderCount += new Set(entries.map((row) => row.voucherId)).size;
      value.revenue += entries.reduce((sum, row) => sum + Number(row.total), 0);
      days.set(day, value);
    }

    return {
      from,
      to,
      branchId: branchId || null,
      data: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
    };
  }

  async servingStats(query: { branchId?: string }, user?: ReportUser) {
    const branchId = this.resolveBranchId(query.branchId, user);
    const row = await this.orderService.getServingStatsRow({
      branchId,
    });

    return {
      branchId: branchId || null,
      servingOrders: Number(row?.servingOrders || 0),
      servingCustomers: Number(row?.servingCustomers || 0),
    };
  }

  async customerStats(
    query: {
      from?: string;
      to?: string;
      branchId?: string;
      filter?: string;
    },
    user?: ReportUser,
  ) {
    const { from, to } = this.resolveCustomerRange(query);
    const branchId = this.resolveBranchId(query.branchId, user);
    const { dailyRows, totalRow } =
      await this.orderService.getCustomerStatsRows({
        from,
        to,
        branchId,
      });

    return {
      filter: query.filter || null,
      from,
      to,
      branchId: branchId || null,
      totalCustomers: Number(totalRow?.count || 0),
      daily: dailyRows.map((row) => ({
        date: row.date,
        customers: Number(row.uniqueCustomers),
        orders: Number(row.totalOrders),
      })),
    };
  }

  async menuPerformance(
    query: {
      from?: string;
      to?: string;
      branchId?: string;
      filter?: string;
      groupBy?: 'category' | 'type';
    },
    user?: ReportUser,
  ) {
    const { from, to } = this.resolveCustomerRange(query);
    const branchId = this.resolveBranchId(query.branchId, user);
    const groupBy = query.groupBy || 'category';
    const [averageRow, groupRows] = await Promise.all([
      this.orderItemService.getMenuAverageRows({
        from,
        to,
        branchId,
      }),
      this.orderItemService.getMenuPerformanceGroups({
        from,
        to,
        branchId,
        groupBy,
      }),
    ]);

    const totalRevenue = Number(averageRow?.totalRevenue || 0);
    const totalQuantity = Number(averageRow?.totalQuantity || 0);
    const foodRevenue = Number(averageRow?.foodRevenue || 0);
    const foodQuantity = Number(averageRow?.foodQuantity || 0);
    const drinkRevenue = Number(averageRow?.drinkRevenue || 0);
    const drinkQuantity = Number(averageRow?.drinkQuantity || 0);

    return {
      filter: query.filter || null,
      from,
      to,
      branchId: branchId || null,
      groupBy,
      summary: {
        averagePerItem: this.safeAverage(totalRevenue, totalQuantity),
        averageFood: this.safeAverage(foodRevenue, foodQuantity),
        averageDrink: this.safeAverage(drinkRevenue, drinkQuantity),
        totalRevenue,
        totalQuantity,
      },
      groups: groupRows.map((row) => {
        const revenue = Number(row.revenue || 0);
        return {
          id: row.id,
          name: row.name,
          revenue,
          quantity: Number(row.quantity || 0),
          orderCount: Number(row.orderCount || 0),
          percentage:
            totalRevenue > 0
              ? Number(((revenue / totalRevenue) * 100).toFixed(2))
              : 0,
        };
      }),
    };
  }

  async cancellationReport(
    query: {
      from?: string;
      to?: string;
      branchId?: string;
      filter?: string;
    },
    user?: ReportUser,
  ) {
    const { from, to } =
      query.from || query.to
        ? resolveEndOfDayRange(query)
        : this.resolveCustomerRange(query);
    const branchId = this.resolveBranchId(query.branchId, user);
    const reportRows = await this.orderItemService.getCancellationReportRows({
      from,
      to,
      branchId,
    });

    const stageConfigs = [
      {
        key: 'afterKitchen',
        name: 'Hủy sau báo bếp',
        color: '#ff2d55',
        rows: reportRows.stages.afterKitchen,
      },
      {
        key: 'afterCheckout',
        name: 'Hủy sau tạm tính',
        color: '#ff7a00',
        rows: reportRows.stages.afterCheckout,
      },
      {
        key: 'afterInspection',
        name: 'Hủy khi kiểm đồ',
        color: '#ffc400',
        rows: reportRows.stages.afterInspection,
      },
    ];

    const totalCancelledItems = stageConfigs.reduce(
      (sum, stage) =>
        sum +
        stage.rows.reduce(
          (stageSum, row) => stageSum + Number(row.quantity || 0),
          0,
        ),
      0,
    );

    return {
      filter: query.filter || null,
      from,
      to,
      branchId: branchId || null,
      summary: {
        cancelledItems: totalCancelledItems,
        cancelledInvoices: reportRows.cancelledInvoiceCount,
      },
      stages: stageConfigs.map((stage) => {
        const itemCount = stage.rows.reduce(
          (sum, row) => sum + Number(row.quantity || 0),
          0,
        );
        const amount = stage.rows.reduce(
          (sum, row) => sum + Number(row.amount || 0),
          0,
        );

        return {
          key: stage.key,
          name: stage.name,
          color: stage.color,
          itemCount,
          amount,
          percentage:
            totalCancelledItems > 0
              ? Number(((itemCount / totalCancelledItems) * 100).toFixed(2))
              : 0,
          items: stage.rows.map((row) => ({
            productId: row.productId,
            productName: row.productName,
            quantity: Number(row.quantity || 0),
            amount: Number(row.amount || 0),
            invoiceCount: Number(row.invoiceCount || 0),
          })),
        };
      }),
    };
  }

  async employeeReport(
    query: {
      from?: string;
      to?: string;
      branchId?: string;
      filter?: string;
      employeeId?: string;
      limit?: number;
    },
    user?: ReportUser,
  ) {
    const { from, to } =
      query.from || query.to
        ? resolveEndOfDayRange(query)
        : this.resolveCustomerRange(query);
    const branchId = this.resolveBranchId(query.branchId, user);
    const limit = Math.min(Math.max(Number(query.limit) || 10, 1), 100);
    const reportQuery = {
      from,
      to,
      branchId,
      employeeId: undefined,
    };

    const [salesRows, cashierRows, profitRows, direct] = await Promise.all([
      this.orderService.getEmployeeSalesRows(reportQuery),
      this.orderItemService.getEmployeeCashierRows(reportQuery),
      this.orderItemService.getEmployeeProfitRows(reportQuery),
      this.getDirectSales(from, to, branchId),
    ]);

    let sales = salesRows.map((row) => ({
      id: row.id,
      employee: row.employee,
      orders: Number(row.orders || 0),
      totalAmount: Number(row.totalAmount || 0),
      discount: Number(row.discount || 0),
      revenue: Number(row.revenue || 0),
    }));

    let cashier = cashierRows.map((row) => ({
      id: row.id,
      employee: row.employee,
      quantity: Number(row.quantity || 0),
      revenue: Number(row.revenue || 0),
    }));

    let profit = profitRows.map((row) => {
      const revenue = Number(row.revenue || 0);
      const cost = Number(row.cost || 0);

      return {
        id: row.id,
        employee: row.employee,
        totalPurchase: Number(row.totalPurchase || 0),
        discount: Number(row.discount || 0),
        revenue,
        cost,
        profit: revenue - cost,
      };
    });

    for (const id of new Set(direct.map((row) => row.employeeId))) {
      const entries = direct.filter((row) => row.employeeId === id);
      const revenue = entries.reduce((sum, row) => sum + Number(row.total), 0);
      const quantity = entries.reduce((sum, row) => sum + Number(row.qty), 0);
      const cost = entries.reduce((sum, row) => sum + Number(row.cost), 0);
      const orders = new Set(entries.map((row) => row.voucherId)).size;
      const employee = entries[0].employee;
      const sale = sales.find((row) => row.id === id);
      if (sale) {
        sale.orders += orders;
        sale.revenue += revenue;
        sale.totalAmount += revenue;
      } else
        sales.push({
          id,
          employee,
          orders,
          revenue,
          totalAmount: revenue,
          discount: 0,
        });
      const cash = cashier.find((row) => row.id === id);
      if (cash) {
        cash.quantity += quantity;
        cash.revenue += revenue;
      } else cashier.push({ id, employee, quantity, revenue });
      const earnings = profit.find((row) => row.id === id);
      if (earnings) {
        earnings.revenue += revenue;
        earnings.totalPurchase += revenue;
        earnings.cost += cost;
        earnings.profit += revenue - cost;
      } else
        profit.push({
          id,
          employee,
          revenue,
          totalPurchase: revenue,
          discount: 0,
          cost,
          profit: revenue - cost,
        });
    }
    sales.sort((a, b) => b.revenue - a.revenue);
    const employees = sales.map((row) => ({
      id: row.id,
      code: null,
      name: row.employee,
      department: null,
      position: 'Thu ngân',
      workDays: 0,
      workHours: 0,
      overtime: 0,
      late: 0,
      absent: 0,
      salary: 0,
      performance: 0,
    }));
    if (query.employeeId && query.employeeId !== 'all') {
      sales = sales.filter((row) => row.id === query.employeeId);
      cashier = cashier.filter((row) => row.id === query.employeeId);
      profit = profit.filter((row) => row.id === query.employeeId);
    }
    return {
      filter: query.filter || null,
      from,
      to,
      branchId: branchId || null,
      employeeId: query.employeeId || null,
      employees,
      chart: sales.slice(0, limit).map((row) => ({
        id: row.id,
        name: row.employee,
        revenue: Number(row.revenue || 0),
      })),
      sales,
      cashier,
      profit,
      summary: {
        orders: sales.reduce((sum, row) => sum + row.orders, 0),
        totalAmount: sales.reduce((sum, row) => sum + row.totalAmount, 0),
        discount: sales.reduce((sum, row) => sum + row.discount, 0),
        revenue: sales.reduce((sum, row) => sum + row.revenue, 0),
        quantity: cashier.reduce((sum, row) => sum + row.quantity, 0),
        cost: profit.reduce((sum, row) => sum + row.cost, 0),
        profit: profit.reduce((sum, row) => sum + row.profit, 0),
      },
    };
  }

  async cashierOrders(
    query: { from?: string; to?: string; branchId?: string },
    user?: ReportUser,
  ) {
    const isAdmin = user?.userType === USER_ROLE.ADMIN;
    if (!isAdmin && !user?.branchId)
      throw new ForbiddenException('Tài khoản chưa có chi nhánh');
    const { from, to } = resolveEndOfDayRange(query);
    const branchId = (isAdmin ? query.branchId : user?.branchId) || null;
    const rows: CashierOrderRow[] = await this.productRepository.query(
      CASHIER_ORDERS_SQL,
      [from.toISOString(), to.toISOString(), branchId],
    );
    return { from, to, branchId, cashiers: groupCashierOrders(rows) };
  }

  async topProducts(
    query: {
      from?: string;
      to?: string;
      branchId?: string;
      limit?: number;
    },
    user?: ReportUser,
  ) {
    const { from, to } = resolveEndOfDayRange(query);
    const branchId = this.resolveBranchId(query.branchId, user);
    const limit = Math.min(Math.max(Number(query.limit) || 10, 1), 100);
    const direct = await this.getDirectSales(from, to, branchId);
    const rows = await this.orderItemService.getTopProducts({
      from,
      to,
      branchId,
      limit: direct.length ? undefined : limit,
    });

    return mergeProductSales(rows, direct, limit).map((row) => ({
      productId: row.productId,
      productName: row.productName,
      totalQuantity: Number(row.totalQuantity),
      totalRevenue: Number(row.totalRevenue),
    }));
  }

  async shiftSummary(shiftId: string) {
    const shift = await this.shiftService.findByIdOrThrow(shiftId);
    const rangeFrom = shift.openedAt;
    const rangeTo = shift.closedAt || new Date();

    const ordersAggr = await this.orderService.getShiftOrderAggregate({
      cashierId: shift.cashierId,
      branchId: shift.branchId,
      from: rangeFrom,
      to: rangeTo,
    });
    const cashAggr = await this.paymentService.getShiftCashAggregate({
      cashierId: shift.cashierId,
      branchId: shift.branchId,
      from: rangeFrom,
      to: rangeTo,
    });
    const movements = await this.cashMovementService.findByShift(shift.id);

    const cashIn = movements
      .filter((movement) => movement.type === CASH_MOVEMENT_TYPE.CASH_IN)
      .reduce((sum, movement) => sum + Number(movement.amount), 0);
    const cashOut = movements
      .filter((movement) => movement.type === CASH_MOVEMENT_TYPE.CASH_OUT)
      .reduce((sum, movement) => sum + Number(movement.amount), 0);

    const cashRevenue = Number(cashAggr?.cashRevenue || 0);
    const expectedCash =
      Number(shift.openingCash) + cashRevenue + cashIn - cashOut;

    return {
      shift: {
        id: shift.id,
        branchId: shift.branchId,
        cashierId: shift.cashierId,
        openedAt: shift.openedAt,
        closedAt: shift.closedAt,
        status: shift.status,
        openingCash: Number(shift.openingCash),
        closingCash:
          shift.closingCash != null ? Number(shift.closingCash) : null,
      },
      orders: {
        count: Number(ordersAggr?.orderCount || 0),
        totalRevenue: Number(ordersAggr?.totalRevenue || 0),
        cashRevenue,
        walletRevenue: Number(cashAggr?.walletRevenue || 0),
        otherRevenue: Number(cashAggr?.otherRevenue || 0),
      },
      cashMovements: {
        cashIn,
        cashOut,
        items: movements,
      },
      expectedCash,
      differenceCash:
        shift.closingCash != null
          ? Number(shift.closingCash) - expectedCash
          : null,
    };
  }

  async stockSnapshot(branchId?: string, user?: ReportUser) {
    const resolvedBranchId = this.resolveBranchId(branchId, user);
    const query = this.productRepository
      .createQueryBuilder('product')
      .leftJoin('stock_items', 'stockItem', 'stockItem.product_id = product.id')
      .leftJoin('stocks', 'stock', 'stock.id = stockItem.stock_id')
      .select('product.id', 'productId')
      .addSelect('product.code', 'code')
      .addSelect('product.name', 'name')
      .addSelect('product.unit', 'unit')
      .addSelect('product.category_id', 'categoryId')
      .addSelect('product.product_type', 'productType')
      .addSelect(
        'MAX(COALESCE(stockItem.updated_at, product.updated_at))',
        'updatedAt',
      )
      .where('product.is_active = :isActive', { isActive: true })
      .groupBy('product.id')
      .addGroupBy('product.code')
      .addGroupBy('product.name')
      .addGroupBy('product.unit')
      .addGroupBy('product.category_id')
      .addGroupBy('product.product_type')
      .orderBy('product.name', 'ASC');

    if (resolvedBranchId) {
      query
        .andWhere(stockProductCondition('product'), {
          branchId: resolvedBranchId,
        })
        .addSelect(
          'COALESCE(SUM(CASE WHEN stock.branch_id = :branchId THEN stockItem.quantity ELSE 0 END), 0)',
          'quantity',
        )
        .setParameter('branchId', resolvedBranchId);
    } else {
      query.addSelect('COALESCE(SUM(stockItem.quantity), 0)', 'quantity');
    }

    const rows = await query.getRawMany();

    return rows.map((row) => ({
      productId: row.productId,
      code: row.code,
      name: row.name,
      unit: row.unit,
      categoryId: row.categoryId,
      productType: row.productType,
      quantity: Number(row.quantity || 0),
      updatedAt: row.updatedAt,
    }));
  }

  async bottomProducts(
    query: {
      from?: string;
      to?: string;
      branchId?: string;
      limit?: number;
    },
    user?: ReportUser,
  ) {
    const { from, to } = resolveEndOfDayRange(query);
    const branchId = this.resolveBranchId(query.branchId, user);
    const limit = Math.min(Math.max(Number(query.limit) || 10, 1), 100);
    const direct = await this.getDirectSales(from, to, branchId);
    const rows = await this.orderItemService.getBottomProducts({
      from,
      to,
      branchId,
      limit: direct.length ? undefined : limit,
    });

    return mergeProductSales(rows, direct, limit, true).map((row) => ({
      productId: row.productId,
      productName: row.productName,
      totalQuantity: Number(row.totalQuantity),
      totalRevenue: Number(row.totalRevenue),
    }));
  }

  async endOfDay(
    query: { from?: string; to?: string; branchId?: string },
    user?: ReportUser,
  ) {
    const { from, to } = resolveEndOfDayRange(query);
    const branchId = this.resolveBranchId(query.branchId, user);
    const rows = await this.orderItemService.getEndOfDayItems({
      from,
      to,
      branchId,
    });
    const direct = await this.getDirectSales(from, to, branchId);
    const data = rows.map((row) => ({
      ...row,
      price: Number(row.price),
      qty: Number(row.qty),
      total: Number(row.total),
      gross: Number(row.gross),
      tax: Number(row.tax),
      net: Number(row.net),
    }));
    const manual = direct.map((row) => ({
      date: row.date,
      code: row.code,
      name: row.name,
      categoryId: row.categoryId,
      productType: row.productType,
      productId: row.productId,
      price: row.qty ? row.total / row.qty : 0,
      qty: Number(row.qty),
      total: Number(row.total),
      gross: Number(row.total),
      tax: null,
      net: null,
    }));

    return {
      from,
      to,
      branchId: branchId || null,
      data: [...data, ...manual].sort(
        (a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name),
      ),
    };
  }

  async monthlyOrderPlan(
    query: {
      from?: string;
      to?: string;
      month?: string;
      branchId?: string;
      minRate?: number;
      maxRate?: number;
    },
    user?: ReportUser,
  ) {
    const { from, to } = this.resolveMonthlyRange(query);
    const branchId = this.resolveBranchId(query.branchId, user);
    const minRate = Number(query.minRate || 1.2);
    const maxRate = Number(query.maxRate || 1.5);
    const [orderRows, revenueRows, stockRows, direct] = await Promise.all([
      this.orderItemService.getMonthlyOrderPlanRows({
        from,
        to,
        branchId,
        minRate,
        maxRate,
      }),
      this.orderService.getRevenueSummaryRows({
        from,
        to,
        branchId,
      }),
      this.getStockOnHandByProduct(branchId),
      this.getDirectSales(from, to, branchId),
    ]);
    const rowsByProduct = new Map<string, (typeof orderRows)[number]>();
    for (const row of orderRows) {
      const existing = rowsByProduct.get(row.productId);
      if (existing) {
        existing.monthlyUsage = String(
          Number(existing.monthlyUsage) + Number(row.monthlyUsage),
        );
        existing.revenue = String(
          Number(existing.revenue) + Number(row.revenue),
        );
      } else rowsByProduct.set(row.productId, { ...row });
    }
    for (const item of direct) {
      const existing = rowsByProduct.get(item.productId);
      if (existing) {
        existing.monthlyUsage = String(
          Number(existing.monthlyUsage) + Number(item.qty),
        );
        existing.revenue = String(
          Number(existing.revenue) + Number(item.total),
        );
      } else {
        rowsByProduct.set(item.productId, {
          productId: item.productId,
          code: item.code,
          name: item.name,
          unit: item.unit,
          categoryId: item.categoryId || null,
          productType: item.productType || null,
          groupName: item.groupName || 'Chưa phân loại',
          branchId: item.branchId || null,
          branchName: item.branchName || null,
          monthlyUsage: String(item.qty),
          revenue: String(item.total),
        });
      }
    }
    const rows = [...rowsByProduct.values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const stockByProductId = new Map(
      stockRows.map((row) => [row.productId, Number(row.quantity || 0)]),
    );

    const revenueMonth =
      Number(revenueRows.totalRow?.totalRevenue || 0) +
      direct.reduce((sum, row) => sum + Number(row.total), 0);
    const firstRow = rows[0];

    return {
      companyName: 'CONG TY TNHH KIDO EDU',
      schoolName: firstRow?.branchName || 'KIDO',
      title: 'Ke hoach dat hang hoa trong Thang',
      from,
      to,
      month: `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}`,
      branchId: branchId || firstRow?.branchId || null,
      branchName: firstRow?.branchName || null,
      revenueMonth,
      note: 'Doanh thu cua thang truoc do ma minh muon lay lam du lieu',
      planSalesImportWindow: {
        minRate,
        maxRate,
        minPercent: Math.round(minRate * 100),
        maxPercent: Math.round(maxRate * 100),
      },
      dataAvailable: {
        stockOnHand: true,
        usagePerMil: false,
      },
      data: rows.map((row, index) => {
        const monthlyUsage = Number(row.monthlyUsage || 0);
        const minPlan = Math.ceil(monthlyUsage * minRate);
        const maxPlan = Math.ceil(monthlyUsage * maxRate);
        const stockOnHand = stockByProductId.get(row.productId) || 0;

        return {
          stt: index + 1,
          group: row.groupName,
          code: row.code,
          productId: row.productId,
          categoryId: row.categoryId,
          productType: row.productType,
          name: row.name,
          unit: row.unit,
          monthlyUsage,
          stockOnHand,
          usagePerMil: null,
          planSales: {
            min: minPlan,
            max: maxPlan,
          },
          warningQuantity: null,
          suggestedOrderQuantity: Math.max(maxPlan - stockOnHand, 0),
          revenue: Number(row.revenue || 0),
        };
      }),
    };
  }

  async inventoryReport(branchId?: string, user?: ReportUser) {
    return this.stockSnapshot(branchId, user);
  }

  async mealItemReport(
    query: {
      from: string;
      to: string;
      branchId?: string;
      level?: string;
      mealPeriod?: string;
    },
    user?: ReportUser,
  ) {
    const branchId = this.resolveBranchId(query.branchId, user);
    const reportQuery = this.customerMealItemRepository
      .createQueryBuilder('cmi')
      .innerJoin('cmi.mealItem', 'meal')
      .innerJoin('meal.product', 'product')
      .select('meal.dateKey', 'date')
      .addSelect('meal.level', 'level')
      .addSelect('meal.mealPeriod', 'mealPeriod')
      .addSelect('product.name', 'dishName')
      .addSelect('product.price', 'unitPrice')
      .addSelect('COALESCE(SUM(cmi.quantity), 0)', 'ordered')
      .addSelect(
        `COALESCE(SUM(CASE WHEN cmi.status <> :activeStatus THEN cmi.quantity ELSE 0 END), 0)`,
        'cancelled',
      )
      .addSelect(
        `COALESCE(SUM(CASE WHEN cmi.status = :activeStatus THEN cmi.quantity ELSE 0 END), 0)`,
        'served',
      )
      .addSelect(
        `COALESCE(SUM(CASE WHEN cmi.status = :activeStatus THEN cmi.quantity * product.price ELSE 0 END), 0)`,
        'amount',
      )
      .where('meal.dateKey >= :from', { from: query.from })
      .andWhere('meal.dateKey <= :to', { to: query.to })
      .setParameter('activeStatus', 'ACTIVE')
      .groupBy('meal.dateKey')
      .addGroupBy('meal.level')
      .addGroupBy('meal.mealPeriod')
      .addGroupBy('product.id')
      .addGroupBy('product.name')
      .addGroupBy('product.price')
      .orderBy('meal.dateKey', 'ASC')
      .addOrderBy('meal.level', 'ASC')
      .addOrderBy('meal.mealPeriod', 'ASC')
      .addOrderBy('product.name', 'ASC');

    if (branchId) {
      reportQuery.andWhere('meal.branchId = :branchId', { branchId });
    }

    if (query.level && query.level !== 'all') {
      reportQuery.andWhere('meal.level = :level', {
        level: query.level,
      });
    }

    if (query.mealPeriod && query.mealPeriod !== 'all') {
      reportQuery.andWhere('meal.mealPeriod = :mealPeriod', {
        mealPeriod: query.mealPeriod,
      });
    }

    const rows = await reportQuery.getRawMany<MealItemReportRow>();
    const detailLogs = rows.map((row) => {
      const ordered = Number(row.ordered || 0);
      const cancelled = Number(row.cancelled || 0);
      const served = Number(row.served || 0);
      const amount = Number(row.amount || 0);

      return {
        date: row.date,
        level: row.level,
        mealPeriod: row.mealPeriod,
        dishName: row.dishName,
        unitPrice: Number(row.unitPrice || 0),
        ordered,
        cancelled,
        served,
        amount,
        status: this.resolveMealItemReportStatus(ordered, cancelled, served),
      };
    });

    const totalMealsOrdered = detailLogs.reduce(
      (sum, row) => sum + row.ordered,
      0,
    );
    const totalMealsCancelled = detailLogs.reduce(
      (sum, row) => sum + row.cancelled,
      0,
    );
    const totalMealsServed = detailLogs.reduce(
      (sum, row) => sum + row.served,
      0,
    );
    const totalRevenue = detailLogs.reduce((sum, row) => sum + row.amount, 0);

    return {
      summary: {
        totalMealsOrdered,
        totalMealsCancelled,
        totalMealsServed,
        totalRevenue,
        completionRate:
          totalMealsOrdered > 0
            ? Number(((totalMealsServed / totalMealsOrdered) * 100).toFixed(2))
            : 0,
      },
      dailyTrend: this.buildMealItemDailyTrend(detailLogs),
      levelStats: this.buildMealItemLevelStats(detailLogs),
      mealStats: this.buildMealItemPeriodStats(detailLogs),
      detailLogs,
    };
  }

  private safeAverage(total: number, quantity: number) {
    if (quantity <= 0) {
      return 0;
    }

    return Math.round(total / quantity);
  }

  private resolveMealItemReportStatus(
    ordered: number,
    cancelled: number,
    served: number,
  ) {
    if (ordered > 0 && served === 0 && cancelled > 0) {
      return 'CANCELLED';
    }

    if (cancelled > 0) {
      return 'PARTIAL_CANCELLED';
    }

    return 'COMPLETED';
  }

  private buildMealItemDailyTrend(
    rows: Array<{ date: string; served: number; amount: number }>,
  ) {
    const daily = new Map<
      string,
      { date: string; portions: number; revenue: number }
    >();

    rows.forEach((row) => {
      const item = daily.get(row.date) || {
        date: row.date,
        portions: 0,
        revenue: 0,
      };

      item.portions += row.served;
      item.revenue += row.amount;
      daily.set(row.date, item);
    });

    return Array.from(daily.values()).sort((left, right) =>
      left.date.localeCompare(right.date),
    );
  }

  private buildMealItemLevelStats(
    rows: Array<{ level: string; served: number }>,
  ) {
    const levels = new Map<string, number>();

    rows.forEach((row) => {
      levels.set(row.level, (levels.get(row.level) || 0) + row.served);
    });

    return Array.from(levels.entries())
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([level, value]) => ({
        level,
        name: this.getMealItemLevelName(level),
        value,
      }));
  }

  private buildMealItemPeriodStats(
    rows: Array<{ mealPeriod: string; served: number }>,
  ) {
    const periods = new Map<string, number>();
    const order = ['BREAKFAST', 'LUNCH', 'AFTERNOON', 'DINNER'];

    rows.forEach((row) => {
      periods.set(
        row.mealPeriod,
        (periods.get(row.mealPeriod) || 0) + row.served,
      );
    });

    return Array.from(periods.entries())
      .sort(
        ([left], [right]) =>
          order.indexOf(left) - order.indexOf(right) ||
          left.localeCompare(right),
      )
      .map(([mealPeriod, value]) => ({
        mealPeriod,
        name: this.getMealItemPeriodName(mealPeriod),
        value,
      }));
  }

  private getMealItemLevelName(level: string) {
    const names: Record<string, string> = {
      preschool: 'M\u1ea7m non',
      primary: 'Ti\u1ec3u h\u1ecdc',
    };

    return names[level] || level;
  }

  private getMealItemPeriodName(mealPeriod: string) {
    const names: Record<string, string> = {
      BREAKFAST: '\u0102n s\u00e1ng',
      LUNCH: '\u0102n tr\u01b0a',
      AFTERNOON: '\u0102n x\u1ebf',
      DINNER: '\u0102n t\u1ed1i',
    };

    return names[mealPeriod] || mealPeriod;
  }

  private async getStockOnHandByProduct(branchId?: string) {
    const query = this.stockItemRepository
      .createQueryBuilder('stockItem')
      .innerJoin('stockItem.stock', 'stock')
      .select('stockItem.productId', 'productId')
      .addSelect('COALESCE(SUM(stockItem.quantity), 0)', 'quantity')
      .groupBy('stockItem.productId');

    if (branchId) {
      query.where('stock.branchId = :branchId', { branchId });
    }

    return query.getRawMany<{ productId: string; quantity: string }>();
  }
}
