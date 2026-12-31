import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class LinkZaloOrderDto {
  @ApiProperty({ description: 'orderId do CheckoutSDK.createOrder trả về' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  zaloOrderId: string;
}
