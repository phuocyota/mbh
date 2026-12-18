import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Put,
  Delete,
  HttpCode,
  HttpStatus,
  UseGuards,
  Req,
  Query,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { RefundService } from './refund.service';
import {
  ApproveRefundDto,
  CreateRefundDto,
  RejectRefundDto,
} from './dto/create-refund.dto';
import { RefundDto } from './dto/refund.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guard/roles.guard';
import { Roles } from '../../common/decorator/roles.decorator';
import {
  CASH_COLLECTOR_ROLES,
  FINANCE_APPROVER_ROLES,
} from '../../common/enum/user-type.enum';

@ApiTags('Refunds')
@ApiBearerAuth()
@Controller('refunds')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RefundController {
  constructor(private refundService: RefundService) {}

  @Get()
  @ApiOperation({ summary: 'Get all refunds' })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiResponse({
    status: 200,
    description: 'List of refunds',
    type: [RefundDto],
  })
  async findAll(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.refundService.findAll(
      page,
      size,
      req.user?.branchId || branchId,
    );
  }

  @Get('by-order/:orderId')
  @ApiOperation({ summary: 'Lấy danh sách refund theo order' })
  @ApiParam({ name: 'orderId', description: 'Order ID' })
  async findByOrder(
    @Param('orderId') orderId: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.refundService.findByOrder(orderId, page, size);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get refund by ID (kèm items)' })
  @ApiParam({ name: 'id', description: 'Refund ID' })
  @ApiResponse({
    status: 200,
    description: 'Refund details with items',
  })
  @ApiResponse({ status: 404, description: 'Refund not found' })
  async findOne(@Param('id') id: string) {
    return this.refundService.findOneWithItems(id);
  }

  @Post()
  @Roles(...CASH_COLLECTOR_ROLES)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Tạo phiếu hoàn tiền (status=PENDING, chờ duyệt)',
  })
  @ApiResponse({ status: 201, description: 'Refund created' })
  async create(@Body() createRefundDto: CreateRefundDto, @Req() req: any) {
    const userId = req.user?.userId || 'system';
    return this.refundService.createRefund(createRefundDto, userId);
  }

  @Put(':id/approve')
  @Roles(...FINANCE_APPROVER_ROLES)
  @ApiOperation({
    summary:
      'Duyệt refund - hoàn ví (nếu thanh toán bằng WALLET) + cập nhật order',
  })
  @ApiParam({ name: 'id', description: 'Refund ID' })
  async approve(
    @Param('id') id: string,
    @Body() _: ApproveRefundDto,
    @Req() req: any,
  ) {
    const userId = req.user?.userId || 'system';
    return this.refundService.approveRefund(id, userId);
  }

  @Put(':id/reject')
  @Roles(...FINANCE_APPROVER_ROLES)
  @ApiOperation({ summary: 'Từ chối refund' })
  @ApiParam({ name: 'id', description: 'Refund ID' })
  async reject(
    @Param('id') id: string,
    @Body() body: RejectRefundDto,
    @Req() req: any,
  ) {
    const userId = req.user?.userId || 'system';
    return this.refundService.rejectRefund(id, userId, body.reason);
  }

  @Delete(':id')
  @Roles(...FINANCE_APPROVER_ROLES)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete refund' })
  @ApiParam({ name: 'id', description: 'Refund ID' })
  @ApiResponse({ status: 204, description: 'Refund deleted' })
  @ApiResponse({ status: 404, description: 'Refund not found' })
  async delete(@Param('id') id: string): Promise<void> {
    await this.refundService.delete(id, { userId: 'system' } as any);
  }
}
