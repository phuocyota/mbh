export enum UserType {
  ADMIN = 'ADMIN',
  MANAGER = 'MANAGER',
  SUPERVISOR = 'SUPERVISOR',
  CASHIER = 'CASHIER',
  KITCHEN = 'KITCHEN',
  HEAD_CHEF = 'HEAD_CHEF',
  STAFF = 'STAFF',
  TEACHER = 'TEACHER',
  STUDENT = 'STUDENT',
}

/** Vai trò được thu tiền: nạp ví, thu/gạch nợ, bán hàng tại quầy, lập phiếu hoàn. */
export const CASH_COLLECTOR_ROLES = [
  UserType.ADMIN,
  UserType.MANAGER,
  UserType.CASHIER,
  UserType.STAFF,
];

/** Mọi vai trò nhân viên, không gồm tài khoản học sinh/phụ huynh. */
export const STAFF_ROLES = Object.values(UserType).filter(
  (role) => role !== UserType.STUDENT,
);

/** Vai trò vận hành đơn; RolesGuard cho HEAD_CHEF kế thừa KITCHEN. */
export const ORDER_OPERATOR_ROLES = [...CASH_COLLECTOR_ROLES, UserType.KITCHEN];

export const FINANCE_APPROVER_ROLES = [UserType.ADMIN, UserType.MANAGER];
