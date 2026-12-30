import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';

export class ZaloTokenDto {
  @ApiProperty({ description: 'Kết quả getAccessToken của zmp-sdk' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  accessToken: string;
}

export class ZaloAccountDto extends ZaloTokenDto {
  @ApiProperty({ description: 'Tài khoản học sinh đã liên kết' })
  @IsUUID()
  userId: string;
}

export class ZaloLinkDto extends ZaloTokenDto {
  @ApiProperty({ description: 'Mã học sinh hoặc email' })
  @IsString()
  @IsNotEmpty()
  username: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  password: string;
}
