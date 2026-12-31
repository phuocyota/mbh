import {
  Controller,
  ConflictException,
  Get,
  Post,
  Body,
  Param,
  Put,
  Delete,
  Query,
  HttpCode,
  HttpStatus,
  Req,
  UseGuards,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { CustomerService } from './customer.service';
import {
  CreateCustomerDto,
  CreateCustomerWithCardDto,
} from './dto/create-customer.dto';
import { CustomerDto } from './dto/customer.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { StudentCardService } from '../student-card/student-card.service';
import { Roles } from '../../common/decorator/roles.decorator';
import { RolesGuard } from '../../common/guard/roles.guard';
import {
  CASH_COLLECTOR_ROLES,
  STAFF_ROLES,
  UserType,
} from '../../common/enum/user-type.enum';

const CARD_ROLES = [UserType.ADMIN, UserType.MANAGER, UserType.CASHIER];

@ApiTags('Customers')
@ApiBearerAuth()
@Controller('customers')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...STAFF_ROLES)
export class CustomerController {
  constructor(
    private customerService: CustomerService,
    private studentCardService: StudentCardService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Get all customers' })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiQuery({
    name: 'getDebt',
    required: false,
    type: Boolean,
    description:
      'Include the current customer debt derived from wallet balance',
  })
  @ApiResponse({
    status: 200,
    description: 'List of customers',
    type: [CustomerDto],
  })
  async findAll(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
    @Query('getDebt') getDebt?: string,
  ) {
    return this.customerService.findAll(
      page,
      size,
      req.user?.branchId || branchId,
      getDebt === 'true',
    );
  }

  @Get('search')
  @ApiOperation({
    summary: 'Tìm khách hàng theo tên / mã / số điện thoại',
  })
  @ApiQuery({ name: 'keyword', required: false, type: String })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'size', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async search(
    @Req() req: any,
    @Query('keyword') keyword: string,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
    @Query('limit') limit?: string,
  ) {
    return this.customerService.searchCustomers(
      keyword,
      page,
      size ?? limit,
      req.user?.branchId || branchId,
    );
  }

  @Get('by-card/:cardUid')
  @ApiOperation({
    summary: 'Tìm customer theo UID thẻ NFC/RFID',
    description: 'Trả về customer + thông tin card + số dư ví (nếu có).',
  })
  @ApiParam({ name: 'cardUid', description: 'Card UID (NFC/RFID)' })
  @ApiResponse({ status: 200, description: 'Customer + wallet info' })
  @ApiResponse({ status: 404, description: 'Card hoặc customer không tồn tại' })
  async findByCardUid(@Req() req: any, @Param('cardUid') cardUid: string) {
    const result = await this.customerService.findByCardUid(cardUid);
    await this.customerService.assertAccess(req.user, result.customer.id);
    return result;
  }

  @Post('generate-code')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sinh mã khách hàng mới',
    description:
      'Cấp mã KH000001, KH000002... Mỗi lần gọi cấp một mã mới; chưa tạo khách hàng.',
  })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      properties: { customerCode: { type: 'string', example: 'KH000001' } },
    },
  })
  async generateCode() {
    return { customerCode: await this.customerService.generateCode() };
  }

  @Get(':id')
  @Roles(...STAFF_ROLES, UserType.STUDENT)
  @ApiOperation({ summary: 'Get customer by ID' })
  @ApiParam({ name: 'id', description: 'Customer ID' })
  @ApiResponse({
    status: 200,
    description: 'Customer details',
    type: CustomerDto,
  })
  @ApiResponse({ status: 404, description: 'Customer not found' })
  async findOne(@Req() req: any, @Param('id') id: string) {
    await this.customerService.assertAccess(req.user, id);
    return this.customerService.findOne(id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create new customer' })
  @ApiResponse({
    status: 201,
    description: 'Customer created',
    type: CustomerDto,
  })
  async create(
    @Body() { cardId, ...createCustomerDto }: CreateCustomerWithCardDto,
    @Req() req: any,
  ) {
    if (!req.user?.branchId) {
      throw new BadRequestException(
        'Vui lòng chọn chi nhánh trước khi tạo khách hàng.',
      );
    }
    if (cardId && !CARD_ROLES.includes(req.user.userType)) {
      throw new ForbiddenException('Không có quyền gắn thẻ');
    }
    const data = { ...createCustomerDto, branchId: req.user.branchId };
    try {
      if (!cardId) return await this.customerService.create(data, req.user);
      // Thẻ không gắn được thì không để lại khách hàng dở dang.
      return await this.studentCardService.createCustomerWithCard(
        req.user,
        cardId,
        (manager) => this.customerService.create(data, req.user, manager),
      );
    } catch (error) {
      if (error?.driverError?.code === '23505' || error?.code === '23505') {
        throw new ConflictException(
          'Mã khách hàng đã tồn tại. Vui lòng lấy mã mới rồi thử lại.',
        );
      }
      throw error;
    }
  }

  @Put(':id')
  @Roles(...CASH_COLLECTOR_ROLES, UserType.STUDENT)
  @ApiOperation({ summary: 'Update customer' })
  @ApiParam({ name: 'id', description: 'Customer ID' })
  @ApiResponse({
    status: 200,
    description: 'Customer updated',
    type: CustomerDto,
  })
  @ApiResponse({ status: 404, description: 'Customer not found' })
  async update(
    @Req() req: any,
    @Param('id') id: string,
    @Body() createCustomerDto: CreateCustomerDto,
  ) {
    await this.customerService.assertAccess(req.user, id);
    // App phụ huynh gửi cả hồ sơ nhưng chỉ được đổi hạn mức ứng trước.
    const data =
      req.user.userType === UserType.STUDENT
        ? { debtLimit: createCustomerDto.debtLimit }
        : createCustomerDto;
    return this.customerService.update(id, data, req.user);
  }

  @Delete(':id')
  @Roles(UserType.ADMIN, UserType.MANAGER)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete customer' })
  @ApiParam({ name: 'id', description: 'Customer ID' })
  @ApiResponse({ status: 204, description: 'Customer deleted' })
  @ApiResponse({ status: 404, description: 'Customer not found' })
  async delete(@Req() req: any, @Param('id') id: string): Promise<void> {
    await this.customerService.assertAccess(req.user, id);
    await this.customerService.delete(id, req.user);
  }
}
