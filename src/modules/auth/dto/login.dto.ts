import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class LoginDto {
  @ApiProperty({
    description: 'Email (mọi vai trò) hoặc mã học sinh',
    example: 'student1@pos.local',
  })
  @IsNotEmpty()
  @IsString()
  username: string;

  @ApiProperty({ description: 'Mật khẩu', example: 'student123' })
  @IsNotEmpty()
  @IsString()
  password: string;

  @ApiProperty({
    description: 'Device ID',
    example: 'web-browser',
    required: false,
  })
  @IsOptional()
  @IsString()
  deviceId?: string;
}
