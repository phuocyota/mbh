import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { FinanceService } from './finance.service';
import { CreateFundDto } from './dto/create-fund.dto';
import { CreateMoneyVoucherDto } from './dto/create-money-voucher.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../../common/decorator/roles.decorator';
import { RolesGuard } from '../../common/guard/roles.guard';
import {
  STAFF_ROLES,
  FINANCE_APPROVER_ROLES,
} from '../../common/enum/user-type.enum';
import { assertBranchAccess } from '../../common/guard/branch-access';

@ApiTags('Finance')
@ApiBearerAuth()
@Controller('finance')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...STAFF_ROLES)
export class FinanceController {
  constructor(private financeService: FinanceService) {}

  @Get('funds')
  @ApiOperation({ summary: 'Get all funds' })
  @ApiQuery({ name: 'branchId', required: false })
  findFunds(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.financeService.findFunds(
      page,
      size,
      req.user?.branchId || branchId,
    );
  }

  @Post('funds')
  @Roles(...FINANCE_APPROVER_ROLES)
  @ApiOperation({ summary: 'Create fund' })
  createFund(@Req() req: any, @Body() dto: CreateFundDto) {
    dto.branchId ??= req.user.branchId ?? undefined;
    assertBranchAccess(req.user, dto.branchId);
    return this.financeService.createFund(dto);
  }

  @Get('money-vouchers')
  @ApiOperation({ summary: 'Get all money vouchers' })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'voucherType', required: false })
  @ApiQuery({ name: 'search', required: false })
  findMoneyVouchers(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('voucherType') voucherType?: string,
    @Query('search') search?: string,
  ) {
    return this.financeService.findMoneyVouchers(
      page,
      size,
      req.user?.branchId || branchId,
      { from, to, voucherType, search },
    );
  }

  @Get('summary')
  @ApiOperation({ summary: 'Get income/expense summary by branch' })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({
    name: 'voucherType',
    required: false,
    enum: ['RECEIVED', 'PAID', 'TRANSFER', 'PT', 'PC', 'CQ'],
  })
  summary(
    @Req() req: any,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('voucherType') voucherType?: string,
    @Query('search') search?: string,
  ) {
    return this.financeService.summary(req.user?.branchId, {
      from,
      to,
      voucherType,
      search,
    });
  }

  @Post('receipts')
  @ApiOperation({ summary: 'Create receipt voucher' })
  createReceipt(
    @Body() dto: Omit<CreateMoneyVoucherDto, 'type'>,
    @Req() req: any,
  ) {
    return this.financeService.createReceipt({
      ...dto,
      branchId: req.user?.branchId || dto.branchId,
    });
  }

  @Post('payments')
  @ApiOperation({ summary: 'Create payment voucher' })
  createPayment(
    @Body() dto: Omit<CreateMoneyVoucherDto, 'type'>,
    @Req() req: any,
  ) {
    return this.financeService.createPayment({
      ...dto,
      branchId: req.user?.branchId || dto.branchId,
    });
  }

  @Get('receipts/received')
  @ApiOperation({ summary: 'Get all received receipts (PT)' })
  @ApiQuery({ name: 'branchId', required: false })
  findReceiptsReceived(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.financeService.findReceiptsReceived(
      page,
      size,
      req.user?.branchId || branchId,
    );
  }

  @Get('receipts/paid')
  @ApiOperation({ summary: 'Get all paid receipts (PC)' })
  @ApiQuery({ name: 'branchId', required: false })
  findReceiptsPaid(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.financeService.findReceiptsPaid(
      page,
      size,
      req.user?.branchId || branchId,
    );
  }

  @Get('transfers')
  @ApiOperation({ summary: 'Get all fund transfers (CQ)' })
  @ApiQuery({ name: 'branchId', required: false })
  findTransfers(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.financeService.findTransfers(
      page,
      size,
      req.user?.branchId || branchId,
    );
  }

  @Get('details')
  @ApiOperation({ summary: 'Get all fund details' })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({
    name: 'voucherType',
    required: false,
    enum: ['RECEIVED', 'PAID', 'TRANSFER', 'PT', 'PC', 'CQ'],
  })
  @ApiQuery({ name: 'search', required: false })
  findDetails(
    @Req() req: any,
    @Query('page') page?: string,
    @Query('size') size?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('voucherType') voucherType?: string,
    @Query('search') search?: string,
  ) {
    return this.financeService.findDetails(page, size, req.user?.branchId, {
      from,
      to,
      voucherType,
      search,
    });
  }

  // Nghiệp vụ tạo chuyển quỹ hiện không còn được sử dụng.
  // Giữ các API GET để đọc dữ liệu lịch sử, không expose POST /finance/transfers.
}
