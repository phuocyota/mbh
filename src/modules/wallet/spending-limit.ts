import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  ORDER_STATUS,
  WALLET_TRANSACTION_TYPE,
} from '../../common/constant/constant';
import { AUTO_DEBIT_TRANSACTION_STATUS } from '../../entities/auto-debit.entity';
import { Customer } from '../../entities/customer.entity';

export interface Spending {
  today: number;
  month: number;
}

/**
 * Tiền đơn đã trả bằng ví hoặc trích nợ trong ngày/tháng theo giờ Việt Nam.
 * Lệnh trích nợ đang chờ cũng tính; đơn đã huỷ hoặc hoàn toàn bộ thì không.
 */
export async function getSpending(
  manager: EntityManager,
  customerId: string,
): Promise<Spending> {
  const [row] = await manager.query(
    `
      WITH bounds AS (
        SELECT
          date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh' AS day_start,
          date_trunc('month', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh' AS month_start
      ),
      spending AS (
        SELECT ref_id AS order_id, amount, created_at::timestamptz AS spent_at
        FROM wallet_transactions
        WHERE customer_id = $1 AND type = $2
        UNION ALL
        SELECT order_id, amount, created_at
        FROM auto_debit_transactions
        WHERE customer_id = $1 AND status = ANY($3)
      )
      SELECT
        COALESCE(SUM(s.amount) FILTER (WHERE s.spent_at >= b.day_start), 0) AS today,
        COALESCE(SUM(s.amount), 0) AS month
      FROM spending s
      CROSS JOIN bounds b
      JOIN orders o ON o.id = s.order_id
      WHERE s.spent_at >= b.month_start AND o.status <> ALL($4)
    `,
    [
      customerId,
      WALLET_TRANSACTION_TYPE.PAYMENT,
      [
        AUTO_DEBIT_TRANSACTION_STATUS.PENDING,
        AUTO_DEBIT_TRANSACTION_STATUS.SUCCESS,
      ],
      [ORDER_STATUS.CANCELLED, ORDER_STATUS.REFUNDED],
    ],
  );
  return { today: Number(row.today), month: Number(row.month) };
}

/** Muốn chặn chắc chắn thì người gọi phải đang khoá dòng customer. */
export async function assertWithinSpendingLimit(
  manager: EntityManager,
  customer: Customer | null,
  amount: number,
): Promise<void> {
  const daily = customer?.dailySpendingLimit ?? null;
  const monthly = customer?.monthlySpendingLimit ?? null;
  if (!customer || (daily === null && monthly === null)) return;

  const spent = await getSpending(manager, customer.id);
  assertPeriod('ngày', daily, spent.today, amount);
  assertPeriod('tháng', monthly, spent.month, amount);
}

function assertPeriod(
  period: string,
  limit: number | null,
  spent: number,
  amount: number,
) {
  if (limit === null || spent + amount <= Number(limit)) return;
  const remaining = Math.max(0, Number(limit) - spent);
  throw new BadRequestException(
    `Vượt hạn mức chi tiêu ${period}: còn ${remaining.toLocaleString('vi-VN')}đ, đơn này ${amount.toLocaleString('vi-VN')}đ`,
  );
}
