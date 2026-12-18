import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AutoDebitAccount, AutoDebitTransaction } from '../../entities';
import { CustomerModule } from '../customer/customer.module';
import { AutoDebitAccountController } from './auto-debit-account.controller';
import { AutoDebitAccountService } from './auto-debit-account.service';
import { AutoDebitGatewayService } from './auto-debit-gateway.service';

/** Không phụ thuộc OrderModule: phần trừ tiền cho đơn nằm ở modules/orders. */
@Module({
  imports: [
    TypeOrmModule.forFeature([AutoDebitAccount, AutoDebitTransaction]),
    CustomerModule,
  ],
  controllers: [AutoDebitAccountController],
  providers: [AutoDebitAccountService, AutoDebitGatewayService],
  exports: [AutoDebitAccountService, AutoDebitGatewayService, TypeOrmModule],
})
export class AutoDebitModule {}
