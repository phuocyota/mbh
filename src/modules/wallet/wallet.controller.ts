import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Put,
  Delete,
  Query,
  HttpCode,
  HttpStatus,
  UseGuards,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { WalletService } from './wallet.service';
import { CreateWalletDto } from './dto/create-wallet.dto';
import { WalletDto } from './dto/wallet.dto';
import {
  ClearCustomerDebtDto,
  RepayCustomerDebtCashDto,
  TopupWalletDto,
  WalletBalanceDto,
} from './dto/topup-wallet.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guard/roles.guard';
import { Roles } from '../../common/decorator/roles.decorator';
import {
  CASH_COLLECTOR_ROLES,
  UserType,
} from '../../common/enum/user-type.enum';

@ApiTags('Wallets')
@ApiBearerAuth()
@Controller('wallets')
@UseGuards(JwtAuthGuard, RolesGuard)
export class WalletController {
  constructor(private walletService: WalletService) {}

  private getAuthenticatedUserId(req: any): string {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Missing authenticated user');
    }

    return userId;
  }

  @Get()
  @ApiOperation({ summary: 'Get all wallets' })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiResponse({
    status: 200,
    description: 'List of wallets',
    type: [WalletDto],
  })
  async findAll(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.walletService.findAll(
      page,
      size,
      req.user?.branchId || branchId,
    );
  }

  @Post('topup')
  @Roles(...CASH_COLLECTOR_ROLES)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Nạp tiền vào ví của customer',
    description:
      'Tự động tạo ví nếu chưa có. Ghi nhận giao dịch type=TOPUP. Cần JWT.',
  })
  @ApiResponse({ status: 200, description: 'Nạp tiền thành công' })
  async topup(@Body() dto: TopupWalletDto, @Req() req: any) {
    const userId = this.getAuthenticatedUserId(req);
    return this.walletService.topup(
      dto.customerId,
      dto.amount,
      userId,
      dto.note,
      dto.fundId,
      dto.paymentMethod || 'CASH',
    );
  }

  @Post('debt-repayments/cash')
  @Roles(...CASH_COLLECTOR_ROLES)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Khách hàng trả nợ bằng tiền mặt',
    description:
      'Chỉ áp dụng khi ví khách hàng đang âm. Ghi nhận giao dịch ví và tạo phiếu thu tiền mặt CUSTOMER_DEBT_COLLECTION.',
  })
  @ApiResponse({ status: 200, description: 'Trả nợ tiền mặt thành công' })
  async repayDebtByCash(
    @Body() dto: RepayCustomerDebtCashDto,
    @Req() req: any,
  ) {
    const userId = this.getAuthenticatedUserId(req);
    return this.walletService.repayDebtByCash(
      dto.customerId,
      dto.amount,
      userId,
      dto.note,
      dto.fundId,
    );
  }

  @Post('customer-debt/clearance')
  @Roles(...CASH_COLLECTOR_ROLES)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Gạch nợ khách hàng bằng phiếu thu',
    description:
      'Tạo phiếu thu dùng lý do TNBHTS hoặc TNBHTS_BANK theo phương thức thanh toán và giảm công nợ tương ứng trên ví khách hàng.',
  })
  @ApiResponse({ status: 200, description: 'Gạch nợ khách hàng thành công' })
  async clearCustomerDebt(@Body() dto: ClearCustomerDebtDto, @Req() req: any) {
    const userId = this.getAuthenticatedUserId(req);
    return this.walletService.clearCustomerDebt(
      dto.customerId,
      dto.amount,
      userId,
      dto.note,
      dto.fundId,
      dto.paymentMethod || 'CASH',
    );
  }

  @Get('customer/:customerId/balance')
  @ApiOperation({ summary: 'Lấy số dư ví của customer' })
  @ApiParam({ name: 'customerId', description: 'Customer ID' })
  @ApiResponse({ status: 200, type: WalletBalanceDto })
  async getBalance(@Param('customerId') customerId: string) {
    return this.walletService.getBalanceByCustomer(customerId);
  }

  @Get('customer/:customerId/transactions')
  @ApiOperation({ summary: 'Lịch sử giao dịch ví của customer' })
  @ApiParam({ name: 'customerId', description: 'Customer ID' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'size', required: false, type: Number, example: 20 })
  async getTransactions(
    @Param('customerId') customerId: string,
    @Query('page') page?: number,
    @Query('size') size?: number,
  ) {
    return this.walletService.getTransactionsByCustomer(customerId, page, size);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get wallet by ID' })
  @ApiParam({ name: 'id', description: 'Wallet ID' })
  @ApiResponse({
    status: 200,
    description: 'Wallet details',
    type: WalletDto,
  })
  @ApiResponse({ status: 404, description: 'Wallet not found' })
  async findOne(@Param('id') id: string) {
    return this.walletService.findOne(id);
  }

  @Post()
  @Roles(UserType.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create new wallet' })
  @ApiResponse({
    status: 201,
    description: 'Wallet created',
    type: WalletDto,
  })
  async create(@Body() createWalletDto: CreateWalletDto) {
    return this.walletService.create(createWalletDto, {
      userId: 'system',
    } as any);
  }

  @Put(':id')
  @Roles(UserType.ADMIN)
  @ApiOperation({ summary: 'Update wallet' })
  @ApiParam({ name: 'id', description: 'Wallet ID' })
  @ApiResponse({
    status: 200,
    description: 'Wallet updated',
    type: WalletDto,
  })
  @ApiResponse({ status: 404, description: 'Wallet not found' })
  async update(
    @Param('id') id: string,
    @Body() createWalletDto: CreateWalletDto,
  ) {
    return this.walletService.update(id, createWalletDto, {
      userId: 'system',
    } as any);
  }

  @Delete(':id')
  @Roles(UserType.ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete wallet' })
  @ApiParam({ name: 'id', description: 'Wallet ID' })
  @ApiResponse({ status: 204, description: 'Wallet deleted' })
  @ApiResponse({ status: 404, description: 'Wallet not found' })
  async delete(@Param('id') id: string): Promise<void> {
    await this.walletService.delete(id, { userId: 'system' } as any);
  }
}
