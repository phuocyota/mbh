import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Server tin số tiền máy gửi nên phải chặn trần mỗi lần quẹt. */
export const VENDING_MAX_AMOUNT = 100_000;

export class VendingPaymentDto {
  @ApiProperty({
    example: '0012345678',
    description: 'UID hoặc số in trên thẻ',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  cardId: string;

  @ApiProperty({ example: 10000, maximum: VENDING_MAX_AMOUNT })
  @IsInt()
  @Min(1)
  @Max(VENDING_MAX_AMOUNT)
  amount: number;

  @ApiProperty({ description: 'Mã riêng mỗi lần mua, gửi lại thì giữ nguyên' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  requestId: string;
}
