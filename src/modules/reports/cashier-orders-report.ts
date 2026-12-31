/**
 * Mọi thao tác của tài khoản thu ngân trên đơn: tạo, thu tiền, giao, hủy, hoàn.
 * $1 từ, $2 đến, $3 chi nhánh (null = tất cả). Bỏ phiếu tạm vì chưa thành đơn.
 */
export const CASHIER_ORDERS_SQL = `
  WITH actions AS (
    SELECT cashier_id::text AS user_id, id AS order_id, 'CREATE' AS action,
      created_at::timestamp AS at
      FROM orders
    UNION ALL
    SELECT created_by::text, order_id, 'PAYMENT', created_at::timestamp
      FROM payments WHERE status IN ('SUCCESS', 'REFUNDED')
    UNION ALL
    SELECT changed_by::text, order_id,
      CASE WHEN new_status = 0 THEN 'CANCEL'
           WHEN new_status = 6 THEN 'REFUND'
           WHEN reason = 'COMPLETE' THEN 'COMPLETE'
           WHEN reason LIKE '%PAYMENT' THEN 'PAYMENT'
           ELSE 'UPDATE' END,
      created_at::timestamp
      FROM order_status_logs
  )
  SELECT u.id AS "cashierId", u.full_name AS "cashierName",
    o.id AS "orderId", o.order_code AS "orderCode", c.full_name AS "customerName",
    o.total_amount AS "totalAmount", o.status, o.payment_status AS "paymentStatus",
    a.action, MIN(a.at) AT TIME ZONE current_setting('TimeZone') AS at
  FROM actions a
  JOIN users u ON u.id::text = a.user_id AND u.role = 'CASHIER'
  JOIN orders o ON o.id = a.order_id AND o.status <> 7
  LEFT JOIN customers c ON c.id = o.customer_id
  WHERE a.at BETWEEN ($1::timestamptz AT TIME ZONE current_setting('TimeZone'))
                 AND ($2::timestamptz AT TIME ZONE current_setting('TimeZone'))
    AND ($3::uuid IS NULL OR o.branch_id = $3::uuid)
  GROUP BY u.id, u.full_name, o.id, c.full_name, a.action
  ORDER BY u.full_name, u.id, at`;

export interface CashierOrderRow {
  cashierId: string;
  cashierName: string;
  orderId: string;
  orderCode: string;
  customerName: string | null;
  totalAmount: string | null;
  status: number;
  paymentStatus: string;
  action: string;
  at: Date;
}

/** Gộp thao tác theo thu ngân rồi theo đơn; rows đã xếp theo thời gian. */
export function groupCashierOrders(rows: CashierOrderRow[]) {
  const cashiers = new Map<string, ReturnType<typeof newCashier>>();
  for (const row of rows) {
    let cashier = cashiers.get(row.cashierId);
    if (!cashier) cashiers.set(row.cashierId, (cashier = newCashier(row)));
    cashier.lastAt = row.at;
    let order = cashier.orders.find((item) => item.id === row.orderId);
    if (!order) cashier.orders.push((order = newOrder(row)));
    order.actions.push({ action: row.action, at: row.at });
  }
  return [...cashiers.values()].map((cashier) => ({
    ...cashier,
    orderCount: cashier.orders.length,
  }));
}

const newCashier = (row: CashierOrderRow) => ({
  id: row.cashierId,
  name: row.cashierName,
  firstAt: row.at,
  lastAt: row.at,
  orders: [] as ReturnType<typeof newOrder>[],
});

const newOrder = (row: CashierOrderRow) => ({
  id: row.orderId,
  orderCode: row.orderCode,
  customerName: row.customerName,
  totalAmount: Number(row.totalAmount || 0),
  status: row.status,
  paymentStatus: row.paymentStatus,
  actions: [] as { action: string; at: Date }[],
});
