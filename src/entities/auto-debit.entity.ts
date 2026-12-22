import { Column, Entity, Index } from 'typeorm';
import { LedgerBaseEntity } from '../common/sql/ledger-base.entity';

export const AUTO_DEBIT_ACCOUNT_STATUS = {
  PENDING_OTP: 'PENDING_OTP',
  ACTIVE: 'ACTIVE',
  CANCELLED: 'CANCELLED',
  FAILED: 'FAILED',
} as const;

export const AUTO_DEBIT_TRANSACTION_STATUS = {
  PENDING: 'PENDING',
  SUCCESS: 'SUCCESS',
  FAILED: 'FAILED',
} as const;

/** Tài khoản ngân hàng khách đã liên kết trích nợ tự động qua EPAY. */
@Entity('auto_debit_accounts')
@Index('UQ_auto_debit_accounts_active_customer', ['customerId'], {
  unique: true,
  where: `"status" = 'ACTIVE'`,
})
export class AutoDebitAccount extends LedgerBaseEntity {
  @Column('uuid', { name: 'customer_id' }) customerId: string;
  /** Mã hợp đồng gửi EPAY, tối đa 20 ký tự nên không dùng được UUID. */
  @Column('varchar', { name: 'contract_id', length: 20, unique: true })
  contractId: string;
  @Column('varchar', { name: 'bank_code', length: 8 }) bankCode: string;
  /** JSON AES-256-GCM; không trả ra API. */
  @Column('text', { name: 'source_number_encrypted' })
  sourceNumberEncrypted: string;
  @Column('varchar', { name: 'source_number_last4', length: 4 })
  sourceNumberLast4: string;
  @Column('varchar', { name: 'source_name', length: 100 }) sourceName: string;
  @Column('varchar', { length: 16 }) status: string;
  @Column('varchar', { name: 'source_id', length: 100, nullable: true })
  sourceId: string | null;
  /** requestId EPAY trả về, dùng cho bước xác nhận OTP kế tiếp. */
  @Column('varchar', { name: 'epay_request_id', length: 50, nullable: true })
  epayRequestId: string | null;
  @Column('timestamptz', { name: 'terms_accepted_at' }) termsAcceptedAt: Date;
  /** Bản điều khoản EPAY khách đồng ý khi liên kết; null với liên kết cũ. */
  @Column('varchar', { name: 'terms_version', length: 20, nullable: true })
  termsVersion: string | null;
}

/** Một lệnh trích nợ cho một đơn; ghi xuống DB trước khi gọi EPAY. */
@Entity('auto_debit_transactions')
@Index('UQ_auto_debit_transactions_open_order', ['orderId'], {
  unique: true,
  where: `"status" IN ('PENDING', 'SUCCESS')`,
})
export class AutoDebitTransaction extends LedgerBaseEntity {
  @Column('varchar', { name: 'reference_id', length: 50, unique: true })
  referenceId: string;
  @Column('uuid', { name: 'order_id' }) orderId: string;
  @Column('uuid', { name: 'customer_id' }) customerId: string;
  @Column('uuid', { name: 'account_id' }) accountId: string;
  @Column('numeric', { precision: 12, scale: 2 }) amount: number;
  @Column('varchar', { length: 16 }) status: string;
  @Column('varchar', { name: 'error_code', length: 100, nullable: true })
  errorCode: string | null;
  @Column('text', { name: 'error_desc', nullable: true })
  errorDesc: string | null;
  @Column('timestamptz', { name: 'checked_at', nullable: true })
  checkedAt: Date | null;
  /** Thời điểm đơn được ghi nhận đã trả; null khi SUCCESS nghĩa là còn phải xử lý. */
  @Column('timestamptz', { name: 'applied_at', nullable: true })
  appliedAt: Date | null;
}
