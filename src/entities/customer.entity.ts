import { Entity, Column, OneToMany, OneToOne } from 'typeorm';
import { BaseEntity } from '../common/sql/base.entity';
import { Order } from './order.entity';
import { Wallet } from './wallet.entity';
import { StudentProfile } from './student-profile.entity';
import { StudentClass } from './student-class.entity';
import { Coupon } from './coupon.entity';
import { COMMON_STATUS } from '../common/constant/constant';

@Entity('customers')
export class Customer extends BaseEntity {
  @Column('uuid', { nullable: true, name: 'branch_id' })
  branchId: string | null;

  @Column('varchar', { unique: true, name: 'customer_code' })
  customerCode: string;

  @Column('varchar', { name: 'full_name' })
  fullName: string;

  @Column('varchar', { nullable: true })
  phone: string;

  @Column('varchar', { default: 'GUEST' })
  type: string; // STUDENT, TEACHER, GUEST

  @Column('varchar', { default: COMMON_STATUS.ACTIVE })
  status: string;

  // Fixed maximum total debt. Actual debt is derived from negative wallet balance.
  @Column('numeric', {
    precision: 12,
    scale: 2,
    default: 50000,
    name: 'debt_limit',
  })
  debtLimit: number;

  /** Hạn mức đơn trả bằng ví hoặc trích nợ do phụ huynh đặt; null = không giới hạn. */
  @Column('numeric', {
    precision: 12,
    scale: 2,
    nullable: true,
    name: 'daily_spending_limit',
  })
  dailySpendingLimit: number | null;

  @Column('numeric', {
    precision: 12,
    scale: 2,
    nullable: true,
    name: 'monthly_spending_limit',
  })
  monthlySpendingLimit: number | null;

  @Column('uuid', { nullable: true, name: 'user_id', unique: true })
  userId: string;

  // Relations
  @OneToMany(() => Order, (order) => order.customer)
  orders: Order[];

  @OneToOne(() => Wallet, (wallet) => wallet.customer)
  wallet: Wallet;

  @OneToOne(() => StudentProfile, (profile) => profile.customer)
  studentProfile: StudentProfile;

  @OneToMany(() => StudentClass, (sc) => sc.student)
  classes: StudentClass[];

  @OneToMany(() => Coupon, (coupon) => coupon.customer)
  coupons: Coupon[];
}
