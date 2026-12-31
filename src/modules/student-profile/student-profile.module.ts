import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StudentProfileService } from './student-profile.service';
import { StudentProfileController } from './student-profile.controller';
import { StudentProfile } from '../../entities/student-profile.entity';
import { CustomerModule } from '../customer/customer.module';

@Module({
  imports: [TypeOrmModule.forFeature([StudentProfile]), CustomerModule],
  providers: [StudentProfileService],
  controllers: [StudentProfileController],
  exports: [StudentProfileService],
})
export class StudentProfileModule {}
