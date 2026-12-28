import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorator/public.decorator';
import { PublicFullTraceQueryDto } from './dto/full-trace-query.dto';
import { StockTraceService } from './stock-trace.service';

/** Khách quét QR không được thấy số tồn kho; quản trị xem qua API có đăng nhập. */
export function hideStockQuantities(trace: any) {
  const omit = (value: any, ...keys: string[]) =>
    value &&
    Object.fromEntries(
      Object.entries(value).filter(([key]) => !keys.includes(key)),
    );
  const result: any = omit(trace, 'quantities', 'movements');
  if (trace.lot) result.lot = omit(trace.lot, 'quantity');
  if (trace.origin) result.origin = omit(trace.origin, 'quantity');
  if (trace.inputs)
    result.inputs = trace.inputs.map((input: any) => ({
      ...input,
      origin: omit(input.origin, 'quantity'),
    }));
  if (trace.timeline)
    result.timeline = trace.timeline.map((event: any) => ({
      ...event,
      detail: omit(event.detail, 'quantity', 'cumulativeQuantity'),
    }));
  return result;
}

@ApiTags('Stock Traceability')
@Controller('stock-trace')
export class PublicStockTraceController {
  constructor(private readonly stockTraceService: StockTraceService) {}

  @Public()
  @Get('full')
  @ApiOperation({
    summary:
      'Truy xuất nguồn gốc tổng hợp công khai: lot + sản phẩm + chi nhánh + nguồn gốc (NCC/sản xuất) + consumption + recipe + timeline (không gồm số tồn kho)',
  })
  async getFullTrace(@Query() query: PublicFullTraceQueryDto) {
    return hideStockQuantities(
      await this.stockTraceService.getFullTrace(query),
    );
  }
}
