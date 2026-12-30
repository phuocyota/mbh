import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Order } from '../../entities';
import { OrderModule } from '../orders/order.module';
import { ZaloCheckoutController } from './zalo-checkout.controller';
import { ZaloCheckoutService } from './zalo-checkout.service';

@Module({
  imports: [TypeOrmModule.forFeature([Order]), OrderModule],
  controllers: [ZaloCheckoutController],
  providers: [ZaloCheckoutService],
})
export class ZaloCheckoutModule {}
