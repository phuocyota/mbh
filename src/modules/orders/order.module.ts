import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrderService } from './order.service';
import { OrderController } from './order.controller';
import { OrderNumberService } from './order-number.service';
import { Order, OrderStatusLog } from 'src/entities';
import { CustomerModule } from '../customer/customer.module';
import { OrderItemModule } from '../order-item/order-item.module';
import { PaymentModule } from '../payment/payment.module';
import { WalletModule } from '../wallet/wallet.module';
import { SocketModule } from '../socket/socket.module';
import { StockVoucherModule } from '../stock-voucher/stock-voucher.module';
import { KitchenModule } from '../kitchen/kitchen.module';
import { AutoDebitModule } from '../auto-debit/auto-debit.module';
import { AutoDebitPaymentController } from './auto-debit-payment.controller';
import { AutoDebitPaymentService } from './auto-debit-payment.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Order, OrderStatusLog]),
    OrderItemModule,
    PaymentModule,
    WalletModule,
    CustomerModule,
    SocketModule,
    StockVoucherModule,
    KitchenModule,
    AutoDebitModule,
  ],
  providers: [OrderService, OrderNumberService, AutoDebitPaymentService],
  controllers: [OrderController, AutoDebitPaymentController],
  exports: [OrderService, OrderNumberService, AutoDebitPaymentService],
})
export class OrderModule {}
