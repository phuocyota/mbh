import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { User } from '../../common/decorator/user.decorator';
import { UserType } from '../../common/enum/user-type.enum';
import type { JwtPayload } from '../../common/interface/jwt-payload.interface';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AutoDebitPaymentService } from './auto-debit-payment.service';
import { OrderService } from './order.service';

@ApiTags('Auto Debit')
@Controller('auto-debit')
export class AutoDebitPaymentController {
  constructor(
    private readonly service: AutoDebitPaymentService,
    private readonly orderService: OrderService,
  ) {}

  @Get('orders/:orderId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Trạng thái trích nợ của đơn, FE gọi lặp để chờ' })
  async getStatus(
    @User() user: JwtPayload,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    if (user.userType === UserType.STUDENT) {
      await this.orderService.assertOwnedByUser(orderId, user.userId);
    }
    return this.service.getStatus(orderId);
  }

  @Post('notify')
  @ApiOperation({ summary: 'EPAY báo kết quả cuối giao dịch trích nợ' })
  async notify(
    @Body() body: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    // EPAY cần JSON đúng dạng tài liệu, không bọc bởi ResponseInterceptor.
    response.status(200).json(await this.service.processNotify(body));
  }
}
