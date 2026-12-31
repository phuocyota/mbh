import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export const ZALO_PORTALS = ['student', 'cashier', 'kitchen'] as const;
export type ZaloPortal = (typeof ZALO_PORTALS)[number];

export class ZaloTokenDto {
  @ApiProperty({ description: 'Kết quả getAccessToken của zmp-sdk' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  accessToken: string;

  @ApiPropertyOptional({
    enum: ZALO_PORTALS,
    default: 'student',
    description: 'Trang đang đăng nhập',
  })
  @IsOptional()
  @IsIn(ZALO_PORTALS)
  portal?: ZaloPortal;
}

export class ZaloAccountDto extends ZaloTokenDto {
  @ApiProperty({ description: 'Tài khoản đã liên kết' })
  @IsUUID()
  userId: string;
}

export class ZaloLinkDto extends ZaloTokenDto {
  @ApiProperty({ description: 'Mã học sinh hoặc email; nhân viên dùng email' })
  @IsString()
  @IsNotEmpty()
  username: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  password: string;
}
