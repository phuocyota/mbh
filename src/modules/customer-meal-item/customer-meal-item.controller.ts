import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CustomerService } from '../customer/customer.service';
import { CustomerMealItemService } from './customer-meal-item.service';
import { CustomerMealItemDto } from './dto/customer-meal-item.dto';
import { CustomerMealItemQueryDto } from './dto/customer-meal-item-query.dto';
import { CreateCustomerMealItemDto } from './dto/create-customer-meal-item.dto';
import { SelectCustomerMealItemDto } from './dto/select-customer-meal-item.dto';
import { UpdateCustomerMealItemDto } from './dto/update-customer-meal-item.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../../common/decorator/roles.decorator';
import { RolesGuard } from '../../common/guard/roles.guard';
import { STAFF_ROLES, UserType } from '../../common/enum/user-type.enum';

@ApiTags('Customer Meal Items')
@ApiBearerAuth()
@Controller('customer-meal-items')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...STAFF_ROLES, UserType.STUDENT)
export class CustomerMealItemController {
  constructor(
    private customerMealItemService: CustomerMealItemService,
    private customerService: CustomerService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Get customer meal items' })
  @ApiResponse({
    status: 200,
    description: 'List of customer meal items',
    type: [CustomerMealItemDto],
  })
  async findAll(@Query() query: CustomerMealItemQueryDto, @Req() req: any) {
    if (req.user.userType === UserType.STUDENT) {
      const own = await this.customerService.findByUserId(req.user.userId);
      if (!own) throw new ForbiddenException('Bạn không có quyền');
      query.customerId = own.id;
    }
    return this.customerMealItemService.findAll({
      ...query,
      branchId: req.user?.branchId || query.branchId,
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get customer meal item by ID' })
  @ApiParam({ name: 'id', description: 'Customer meal item ID' })
  @ApiResponse({
    status: 200,
    description: 'Customer meal item details',
    type: CustomerMealItemDto,
  })
  async findOne(@Req() req: any, @Param('id') id: string) {
    await this.customerService.assertAccess(
      req.user,
      (await this.customerMealItemService.findOne(id)).customerId,
    );
    return this.customerMealItemService.findOne(id);
  }

  @Post('me/select')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Select one meal item for the current customer in its day/meal slot',
  })
  @ApiResponse({
    status: 201,
    description: 'Customer meal item selected',
    type: CustomerMealItemDto,
  })
  async selectForCurrentCustomer(
    @Body() dto: SelectCustomerMealItemDto,
    @Req() req: any,
  ) {
    return this.customerMealItemService.selectForUser(
      req.user?.userId,
      dto,
      req.user,
    );
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create customer meal item' })
  @ApiResponse({
    status: 201,
    description: 'Customer meal item created',
    type: CustomerMealItemDto,
  })
  async create(@Req() req: any, @Body() dto: CreateCustomerMealItemDto) {
    await this.customerService.assertAccess(req.user, dto.customerId);
    return this.customerMealItemService.createCustomerMealItem(dto, req.user);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update customer meal item' })
  @ApiParam({ name: 'id', description: 'Customer meal item ID' })
  @ApiResponse({
    status: 200,
    description: 'Customer meal item updated',
    type: CustomerMealItemDto,
  })
  async update(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateCustomerMealItemDto,
  ) {
    await this.customerService.assertAccess(
      req.user,
      (await this.customerMealItemService.findOne(id)).customerId,
    );
    if (dto.customerId)
      await this.customerService.assertAccess(req.user, dto.customerId);
    return this.customerMealItemService.updateCustomerMealItem(
      id,
      dto,
      req.user,
    );
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete customer meal item' })
  @ApiParam({ name: 'id', description: 'Customer meal item ID' })
  @ApiResponse({ status: 204, description: 'Customer meal item deleted' })
  async delete(@Req() req: any, @Param('id') id: string): Promise<void> {
    await this.customerService.assertAccess(
      req.user,
      (await this.customerMealItemService.findOne(id)).customerId,
    );
    await this.customerMealItemService.delete(id, req.user);
  }
}
