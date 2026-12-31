import {
  Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { User } from '../../common/decorator/user.decorator';
import type { JwtPayload } from '../../common/interface/jwt-payload.interface';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { LinkZaloOrderDto } from './dto/link-zalo-order.dto';
import { ZaloCheckoutService } from './zalo-checkout.service';

@ApiTags('Zalo Checkout')
@Controller('zalo-checkout')
export class ZaloCheckoutController {
  constructor(private readonly service: ZaloCheckoutService) {}

  @Post('orders/:orderId/cod-params')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tham số và mac cho CheckoutSDK.createOrder (COD)' })
  createCodParams(
    @User() user: JwtPayload,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.service.createCodParams(orderId, user.userId);
  }

  @Post('orders/:orderId/link')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Gắn mã đơn Zalo vào đơn để báo khi đã thu tiền' })
  linkOrder(
    @User() user: JwtPayload,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: LinkZaloOrderDto,
  ) {
    return this.service.linkOrder(orderId, user.userId, dto.zaloOrderId);
  }

  @Post('notify')
  @ApiOperation({ summary: 'Zalo Checkout báo khách đã chọn COD' })
  notify(@Body() body: Record<string, unknown>, @Res() response: Response) {
    // Zalo cần JSON đúng dạng tài liệu, không bọc bởi ResponseInterceptor.
    response.status(200).json(this.service.processNotify(body));
  }
}
