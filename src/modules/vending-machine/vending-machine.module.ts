import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { VendingMachine, VendingPayment } from '../../entities';
import { CustomerModule } from '../customer/customer.module';
import { OrderModule } from '../orders/order.module';
import { PaymentModule } from '../payment/payment.module';
import { UserModule } from '../user/user.module';
import { WalletModule } from '../wallet/wallet.module';
import { VendingMachineController } from './vending-machine.controller';
import { VendingMachineService } from './vending-machine.service';
import { VendingPaymentController } from './vending-payment.controller';
import { VendingPaymentService } from './vending-payment.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([VendingMachine, VendingPayment]),
    CustomerModule,
    OrderModule,
    PaymentModule,
    UserModule,
    WalletModule,
  ],
  controllers: [VendingMachineController, VendingPaymentController],
  providers: [VendingMachineService, VendingPaymentService],
})
export class VendingMachineModule {}
