import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { ACTIVE_INACTIVE_STATUS_VALUES } from '../../../common/constant/constant';

const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

export class StudentCardQueryDto {
  @ApiProperty({
    required: false,
    description: 'Tên, mã học sinh, số điện thoại, hoặc đúng mã thẻ',
  })
  @IsOptional()
  @Trim()
  @IsString()
  keyword?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  page?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  size?: string;
}

export class LinkStudentCardDto {
  @ApiProperty({ description: 'customerId của học sinh' })
  @IsUUID()
  customerId: string;

  @ApiProperty({
    example: '0012345678',
    description: 'Mã đầu đọc trả về khi quẹt thẻ',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  cardUid: string;

  @ApiProperty({
    required: false,
    description: 'Số in trên thẻ, nếu khác mã đầu đọc trả về',
  })
  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  cardNumber?: string;
}

export class UpdateStudentCardDto {
  @ApiProperty({ enum: ACTIVE_INACTIVE_STATUS_VALUES })
  @IsIn(ACTIVE_INACTIVE_STATUS_VALUES)
  status: string;
}
