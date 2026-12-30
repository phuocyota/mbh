import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ZaloAccountDto,
  ZaloLinkDto,
  ZaloTokenDto,
} from './dto/zalo-login.dto';
import { ZaloAuthService } from './zalo-auth.service';

@ApiTags('Auth')
@Controller('auth/zalo')
export class ZaloAuthController {
  constructor(private readonly service: ZaloAuthService) {}

  @Post('link')
  @HttpCode(200)
  @ApiOperation({ summary: 'Liên kết Zalo với tài khoản' })
  link(@Body() dto: ZaloLinkDto) {
    return this.service.link(
      dto.accessToken,
      dto.username,
      dto.password,
      dto.portal,
    );
  }

  @Post('accounts')
  @HttpCode(200)
  @ApiOperation({ summary: 'Các tài khoản đã liên kết với Zalo này' })
  getAccounts(@Body() dto: ZaloTokenDto) {
    return this.service.getAccounts(dto.accessToken, dto.portal);
  }

  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Đăng nhập vào một tài khoản đã liên kết' })
  login(@Body() dto: ZaloAccountDto) {
    return this.service.login(dto.accessToken, dto.userId, dto.portal);
  }

  @Post('unlink')
  @HttpCode(200)
  @ApiOperation({ summary: 'Gỡ liên kết một tài khoản' })
  unlink(@Body() dto: ZaloAccountDto) {
    return this.service.unlink(dto.accessToken, dto.userId);
  }
}
