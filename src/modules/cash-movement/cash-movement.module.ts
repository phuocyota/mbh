import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CashMovementService } from './cash-movement.service';
import { CashMovementController } from './cash-movement.controller';
import { CashMovement } from '../../entities/cash-movement.entity';
import { ShiftModule } from '../shift/shift.module';

@Module({
  imports: [TypeOrmModule.forFeature([CashMovement]), ShiftModule],
  providers: [CashMovementService],
  controllers: [CashMovementController],
  exports: [CashMovementService],
})
export class CashMovementModule {}
