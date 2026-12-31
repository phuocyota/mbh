import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  Unique,
} from 'typeorm';
import { LedgerBaseEntity } from '../common/sql/ledger-base.entity';
import { Branch } from './branch.entity';
import { Product } from './product.entity';

export const VENDING_MACHINE_STATUSES = [
  'ACTIVE',
  'MAINTENANCE',
  'INACTIVE',
] as const;
export type VendingMachineStatus = (typeof VENDING_MACHINE_STATUSES)[number];

@Entity('vending_machines')
@Unique('UQ_vending_machines_code', ['code'])
@Index('IDX_vending_machines_branch_id', ['branchId'])
export class VendingMachine extends LedgerBaseEntity {
  @Column('varchar', { length: 50 }) code: string;
  @Column('varchar') name: string;
  @Column('uuid', { name: 'branch_id' }) branchId: string;
  @Column('varchar', { nullable: true }) location: string | null;
  @Column('varchar', { name: 'serial_number', nullable: true })
  serialNumber: string | null;
  @Column('varchar', { nullable: true }) model: string | null;
  @Column('varchar', { length: 16, default: 'ACTIVE' })
  status: VendingMachineStatus;
  /** SHA-256 của khóa máy; null = chưa cấp khóa nên chưa gọi được API trừ tiền. */
  @Column('varchar', {
    name: 'secret_hash',
    length: 64,
    nullable: true,
    select: false,
  })
  secretHash?: string | null;

  @ManyToOne(() => Branch)
  @JoinColumn({
    name: 'branch_id',
    foreignKeyConstraintName: 'FK_vending_machines_branch',
  })
  branch: Branch;

  @OneToMany(() => VendingSlot, (slot) => slot.machine)
  slots: VendingSlot[];
}

/** Số lượng do người vận hành nhập, không trừ hay cộng tồn kho chi nhánh. */
@Entity('vending_slots')
@Unique('UQ_vending_slots_machine_code', ['machineId', 'code'])
export class VendingSlot extends LedgerBaseEntity {
  @Column('uuid', { name: 'machine_id' }) machineId: string;
  @Column('varchar', { length: 20 }) shelf: string;
  @Column('varchar', { length: 20 }) code: string;
  @Column('int', { name: 'sort_order' }) sortOrder: number;
  @Column('uuid', { name: 'product_id', nullable: true })
  productId: string | null;
  @Column('int', { default: 0 }) quantity: number;
  @Column('int', { default: 10 }) capacity: number;
  @Column('int', { name: 'low_threshold', default: 2 }) lowThreshold: number;
  @Column('boolean', { default: true }) active: boolean;

  @ManyToOne(() => VendingMachine, (machine) => machine.slots, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({
    name: 'machine_id',
    foreignKeyConstraintName: 'FK_vending_slots_machine',
  })
  machine: VendingMachine;

  @ManyToOne(() => Product, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'product_id',
    foreignKeyConstraintName: 'FK_vending_slots_product',
  })
  product: Product | null;
}

/**
 * Một lần quẹt thẻ tại máy. Không có khóa ngoại tới máy để xóa máy vẫn giữ
 * được lịch sử trừ tiền.
 */
@Entity('vending_payments')
@Unique('UQ_vending_payments_machine_request', ['machineId', 'requestId'])
export class VendingPayment extends LedgerBaseEntity {
  @Column('uuid', { name: 'machine_id' }) machineId: string;
  @Column('varchar', { name: 'request_id', length: 64 }) requestId: string;
  @Column('varchar', { name: 'card_id', length: 64 }) cardId: string;
  @Column('int') amount: number;
  @Column('boolean', { default: false }) paid: boolean;
  /** Lý do không trừ tiền, chỉ để tra cứu, không trả cho máy. */
  @Column('varchar', { nullable: true }) reason: string | null;
  @Column('uuid', { name: 'order_id', nullable: true }) orderId: string | null;
}
