import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { User } from '../../common/decorator/user.decorator';
import type { JwtPayload } from '../../common/interface/jwt-payload.interface';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AutoDebitAccountService } from './auto-debit-account.service';
import {
  AUTO_DEBIT_BANK_CODES,
  AUTO_DEBIT_REGISTRATION_FEES,
  AUTO_DEBIT_TERMS_VERSION,
  ConfirmAutoDebitDto,
  RegisterAutoDebitDto,
} from './dto/auto-debit.dto';

@ApiTags('Auto Debit')
@ApiBearerAuth()
@Controller('auto-debit/accounts')
@UseGuards(JwtAuthGuard)
export class AutoDebitAccountController {
  constructor(private readonly service: AutoDebitAccountService) {}

  @Get('terms')
  @ApiOperation({
    summary: 'Phiên bản điều khoản và phí đăng ký theo ngân hàng',
  })
  getTerms() {
    return {
      version: AUTO_DEBIT_TERMS_VERSION,
      banks: AUTO_DEBIT_BANK_CODES.map((bankCode) => ({
        bankCode,
        registrationFee: AUTO_DEBIT_REGISTRATION_FEES[bankCode] ?? 0,
      })),
    };
  }

  @Get('me')
  @ApiOperation({ summary: 'Tài khoản đang liên kết của tôi' })
  getMine(@User() user: JwtPayload) {
    return this.service.getMine(user.userId);
  }

  @Post()
  @ApiOperation({ summary: 'Đăng ký liên kết, ngân hàng gửi OTP' })
  register(@User() user: JwtPayload, @Body() dto: RegisterAutoDebitDto) {
    return this.service.register(user.userId, dto);
  }

  @Post(':id/confirm')
  @ApiOperation({ summary: 'Xác nhận OTP đăng ký' })
  confirm(
    @User() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmAutoDebitDto,
  ) {
    return this.service.confirmRegister(user.userId, id, dto.otp);
  }

  @Post(':id/check')
  @ApiOperation({
    summary: 'Hỏi kết quả xác nhận ZaloPay, FE gọi lặp mỗi 3 giây',
  })
  check(@User() user: JwtPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.checkZaloPay(user.userId, id);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Huỷ liên kết' })
  cancel(@User() user: JwtPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.cancel(user.userId, id);
  }

  @Post(':id/cancel/confirm')
  @ApiOperation({ summary: 'Xác nhận OTP huỷ liên kết' })
  confirmCancel(
    @User() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmAutoDebitDto,
  ) {
    return this.service.confirmCancel(user.userId, id, dto.otp);
  }
}
