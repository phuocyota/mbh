import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { VendingMachine } from '../../entities';
import { VendingMachineController } from './vending-machine.controller';
import { VendingMachineService } from './vending-machine.service';

@Module({
  imports: [TypeOrmModule.forFeature([VendingMachine])],
  controllers: [VendingMachineController],
  providers: [VendingMachineService],
})
export class VendingMachineModule {}
