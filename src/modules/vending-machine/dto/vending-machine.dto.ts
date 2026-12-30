import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationRequestDto } from '../../../common/dto/pagination.dto';
import { VENDING_MACHINE_STATUSES } from '../../../entities/vending-machine.entity';
import type { VendingMachineStatus } from '../../../entities/vending-machine.entity';

const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

export class VendingMachineQueryDto extends PaginationRequestDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ enum: VENDING_MACHINE_STATUSES })
  @IsOptional()
  @IsIn(VENDING_MACHINE_STATUSES)
  status?: VendingMachineStatus;
}

export class CreateVendingMachineDto {
  @ApiProperty({ example: 'VM001' })
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Mã máy không được để trống' })
  @MaxLength(50)
  code: string;

  @ApiProperty({ example: 'Máy bán hàng sảnh A' })
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Tên máy không được để trống' })
  @MaxLength(255)
  name: string;

  @ApiProperty() @IsUUID() branchId: string;

  @ApiPropertyOptional() @IsOptional() @IsString() location?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() serialNumber?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() model?: string | null;

  @ApiPropertyOptional({ enum: VENDING_MACHINE_STATUSES, default: 'ACTIVE' })
  @IsOptional()
  @IsIn(VENDING_MACHINE_STATUSES)
  status?: VendingMachineStatus;
}

export class UpdateVendingMachineDto extends PartialType(
  CreateVendingMachineDto,
) {}

export class VendingSlotDto {
  @ApiProperty({ example: 'A01' })
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Mã khay không được để trống' })
  @MaxLength(20)
  code: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  productId?: string | null;

  @ApiProperty({ example: 5 }) @IsInt() @Min(0) quantity: number;
  @ApiProperty({ example: 10 }) @IsInt() @Min(1) capacity: number;
  @ApiProperty({ example: 2 }) @IsInt() @Min(0) lowThreshold: number;
  @ApiProperty({ example: true }) @IsBoolean() active: boolean;
}

export class VendingShelfDto {
  @ApiProperty({ example: 'A' })
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Tên kệ không được để trống' })
  @MaxLength(20)
  label: string;

  @ApiProperty({ type: [VendingSlotDto] })
  @IsArray()
  @ArrayMinSize(1, { message: 'Mỗi kệ phải có ít nhất một khay' })
  @ValidateNested({ each: true })
  @Type(() => VendingSlotDto)
  slots: VendingSlotDto[];
}

export class SaveVendingShelvesDto {
  @ApiProperty({ type: [VendingShelfDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VendingShelfDto)
  shelves: VendingShelfDto[];
}
