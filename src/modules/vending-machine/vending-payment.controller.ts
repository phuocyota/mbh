import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { VendingPaymentDto } from './dto/vending-payment.dto';
import { VendingPaymentService } from './vending-payment.service';

/** Máy bán hàng gọi trực tiếp, xác thực bằng khóa máy thay cho JWT. */
@ApiTags('Vending Payments')
@Controller('vending/payments')
export class VendingPaymentController {
  constructor(private readonly service: VendingPaymentService) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Quẹt thẻ trừ tiền ví học sinh' })
  @ApiHeader({ name: 'X-Machine-Code' })
  @ApiHeader({ name: 'X-Machine-Secret' })
  async pay(
    @Headers('x-machine-code') code: string | undefined,
    @Headers('x-machine-secret') secret: string | undefined,
    @Body() dto: VendingPaymentDto,
  ) {
    const machine = await this.service.authenticate(code, secret);
    return { paid: await this.service.pay(machine, dto) };
  }
}
