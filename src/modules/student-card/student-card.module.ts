import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StudentCard } from '../../entities';
import { StudentCardController } from './student-card.controller';
import { StudentCardService } from './student-card.service';

@Module({
  imports: [TypeOrmModule.forFeature([StudentCard])],
  controllers: [StudentCardController],
  providers: [StudentCardService],
  exports: [StudentCardService],
})
export class StudentCardModule {}
