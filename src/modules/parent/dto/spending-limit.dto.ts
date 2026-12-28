import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

const MAX_LIMIT = 1_000_000_000;

export class UpdateSpendingLimitDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Hạn mức ngày (VNĐ); null = không giới hạn, 0 = chặn hết',
    example: 50000,
  })
  @ValidateIf((dto: UpdateSpendingLimitDto) => dto.dailyLimit !== null)
  @IsInt()
  @Min(0)
  @Max(MAX_LIMIT)
  dailyLimit: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Hạn mức tháng (VNĐ); null = không giới hạn, 0 = chặn hết',
    example: 1000000,
  })
  @ValidateIf((dto: UpdateSpendingLimitDto) => dto.monthlyLimit !== null)
  @IsInt()
  @Min(0)
  @Max(MAX_LIMIT)
  monthlyLimit: number | null;

  @ApiProperty({
    description: 'Mật khẩu tài khoản, vì quẹt thẻ học sinh cũng đăng nhập được',
  })
  @IsString()
  @IsNotEmpty()
  password: string;
}
