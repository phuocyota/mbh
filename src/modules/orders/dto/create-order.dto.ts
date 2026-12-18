import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ORDER_TYPE_VALUES,
  PAYMENT_METHOD_VALUES,
} from '../../../common/constant/constant';

/** Đơn giá và tên món luôn lấy từ bảng products, không nhận từ client. */
export class CreateOrderLineDto {
  @ApiProperty()
  @IsNotEmpty()
  @IsUUID()
  productId: string;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  quantity: number;

  @ApiProperty({ required: false, default: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  discountAmount?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  note?: string;
}

export class CreateOrderPaymentDto {
  @ApiProperty({ enum: PAYMENT_METHOD_VALUES, required: false })
  @IsOptional()
  @IsIn(PAYMENT_METHOD_VALUES)
  method?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsNumber()
  @Min(0)
  amount?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  transactionCode?: string;
}

export class CreateOrderDto {
  @ApiProperty({
    required: false,
    description: 'Chỉ dùng khi token không gắn với chi nhánh',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  posDeviceId?: string;

  @ApiProperty({ required: false, description: 'Bắt buộc khi trả bằng ví' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  cashierId?: string;

  @ApiProperty({ enum: ORDER_TYPE_VALUES, required: false })
  @IsOptional()
  @IsIn(ORDER_TYPE_VALUES)
  orderType?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiProperty({ type: [CreateOrderLineDto], required: false })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateOrderLineDto)
  items?: CreateOrderLineDto[];

  @ApiProperty({ enum: PAYMENT_METHOD_VALUES, required: false })
  @IsOptional()
  @IsIn(PAYMENT_METHOD_VALUES)
  paymentMethod?: string;

  @ApiProperty({ type: CreateOrderPaymentDto, required: false })
  @IsOptional()
  @ValidateNested()
  @Type(() => CreateOrderPaymentDto)
  payment?: CreateOrderPaymentDto;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsNumber()
  @Min(0)
  paymentAmount?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsNumber()
  @Min(0)
  paidAmount?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  transactionCode?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  transId?: string;
}
