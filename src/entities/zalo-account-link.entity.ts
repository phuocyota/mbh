import { Column, Entity, Index } from 'typeorm';
import { LedgerBaseEntity } from '../common/sql/ledger-base.entity';

/** Tài khoản Zalo được vào thẳng tài khoản học sinh; một Zalo gắn được nhiều con. */
@Entity('zalo_account_links')
@Index('UQ_zalo_account_links_zalo_user', ['zaloUserId', 'userId'], {
  unique: true,
})
export class ZaloAccountLink extends LedgerBaseEntity {
  @Column('varchar', { name: 'zalo_user_id', length: 64 }) zaloUserId: string;
  @Column('uuid', { name: 'user_id' }) userId: string;
  /** Dấu vết mật khẩu lúc liên kết: đổi mật khẩu thì liên kết hết hiệu lực. */
  @Column('varchar', { name: 'password_mark', length: 64 })
  passwordMark: string;
}
