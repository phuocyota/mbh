import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  UseGuards,
  Query,
  Put,
  Delete,
  Req,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
  ApiBody,
} from '@nestjs/swagger';
import { OrderService } from './order.service';
import { AutoDebitPaymentService } from './auto-debit-payment.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guard/roles.guard';
import { Roles } from '../../common/decorator/roles.decorator';
import {
  CASH_COLLECTOR_ROLES,
  FINANCE_APPROVER_ROLES,
  ORDER_OPERATOR_ROLES,
  UserType,
} from '../../common/enum/user-type.enum';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { CreateOrderDto, CreateOrderLineDto } from './dto/create-order.dto';
import { ORDER_STATUS } from '../../common/constant/constant';

@ApiTags('Orders')
@ApiBearerAuth()
@Controller('orders')
@UseGuards(JwtAuthGuard, RolesGuard)
export class OrderController {
  constructor(
    private orderService: OrderService,
    private autoDebitPaymentService: AutoDebitPaymentService,
  ) {}

  private resolveBranchId(req: any, queryBranchId?: string) {
    return req.user?.branchId || queryBranchId;
  }

  @ApiOperation({ summary: 'Get all orders with optional filtering' })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'size', required: false, type: Number })
  @ApiResponse({ status: 200, description: 'List of orders' })
  @Get()
  async findAll(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.orderService.findAll(
      this.resolveBranchId(req, branchId),
      status,
      page,
      size,
    );
  }

  @ApiOperation({ summary: 'Get orders waiting for cash payment' })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiResponse({
    status: 200,
    description: 'List of cash payment pending orders',
  })
  @Get('pending-cash')
  async findPendingCash(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.orderService.findPendingCashOrders(
      this.resolveBranchId(req, branchId),
      page,
      size,
    );
  }

  @ApiOperation({ summary: 'Get orders currently preparing' })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiResponse({ status: 200, description: 'List of preparing orders' })
  @Get('preparing')
  async findPreparing(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.orderService.findPreparingOrders(
      this.resolveBranchId(req, branchId),
      page,
      size,
    );
  }

  @ApiOperation({ summary: 'Get orders ready for pickup' })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiResponse({ status: 200, description: 'List of ready-to-pickup orders' })
  @Get('ready-to-pickup')
  async findReadyToPickup(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.orderService.findReadyToPickupOrders(
      this.resolveBranchId(req, branchId),
      page,
      size,
    );
  }

  @ApiOperation({ summary: 'Get order status logs' })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({ status: 200, description: 'Order status logs' })
  @Get(':id/status-logs')
  async getStatusLogs(@Param('id') id: string) {
    return this.orderService.getStatusLogs(id);
  }

  @ApiOperation({ summary: 'Get order with items and payments' })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({ status: 200, description: 'Order details with items' })
  @Get(':id')
  async getOrderWithItems(@Param('id') id: string) {
    return this.orderService.getOrderWithItems(id);
  }

  @ApiOperation({ summary: 'Create new order' })
  @ApiResponse({ status: 201, description: 'Order created' })
  @Post()
  @Roles(...CASH_COLLECTOR_ROLES)
  async createOrder(@Body() createOrderDto: CreateOrderDto, @Req() req: any) {
    return this.autoDebitPaymentService.createPosOrder({
      ...createOrderDto,
      branchId: this.resolveBranchId(req, createOrderDto.branchId),
      createdBy: req.user.userId,
    });
  }

  @ApiOperation({ summary: 'Add item to order' })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({ status: 201, description: 'Item added to order' })
  @Post(':id/items')
  @Roles(...CASH_COLLECTOR_ROLES)
  async addItemToOrder(
    @Param('id') id: string,
    @Body() createOrderItemDto: CreateOrderLineDto,
  ) {
    return this.orderService.addItemToOrder(id, createOrderItemDto);
  }

  @ApiOperation({
    summary:
      'Receive cash payment from customer (PENDING_PAYMENT -> READY_TO_PICKUP)',
  })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({
    status: 200,
    description:
      'Cash payment received, order status updated to ready-to-pickup',
  })
  @ApiResponse({
    status: 400,
    description: 'A valid payment amount is required',
  })
  @Post(':id/receive-cash')
  @Roles(...ORDER_OPERATOR_ROLES)
  async receiveCashPayment(
    @Param('id') id: string,
    @Body() paymentDto: any,
    @Req() req: any,
  ) {
    const userId = req.user?.userId;
    return this.orderService.receiveCashPayment(id, {
      amount: paymentDto?.amount,
      createdBy: userId,
    });
  }

  // FE Actions APIs

  @ApiOperation({ summary: 'Set order status to pending' })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({ status: 200, description: 'Order status set to pending' })
  @Put(':id/pending')
  @Roles(...ORDER_OPERATOR_ROLES)
  async setPending(@Param('id') id: string, @Req() req: any) {
    return this.orderService.updateStatus(
      id,
      ORDER_STATUS.PENDING,
      req.user?.userId,
    );
  }

  @ApiOperation({ summary: 'Set order status to ready for pickup' })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({
    status: 200,
    description: 'Order status set to ready for pickup',
  })
  @Put(':id/ready-to-pickup')
  @Roles(...ORDER_OPERATOR_ROLES)
  async setReadyToPickup(@Param('id') id: string, @Req() req: any) {
    return this.orderService.updateStatus(
      id,
      ORDER_STATUS.READY_TO_PICKUP,
      req.user?.userId,
    );
  }

  @ApiOperation({ summary: 'Set order status to done (complete)' })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({ status: 200, description: 'Order completed' })
  @Put(':id/done')
  @Roles(...ORDER_OPERATOR_ROLES)
  async setDone(@Param('id') id: string, @Req() req: any) {
    return this.orderService.completeOrder(id, req.user?.userId);
  }

  @ApiOperation({ summary: 'Student confirms they received their order' })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({
    status: 200,
    description: 'Order marked as received by student',
  })
  @Put('me/:id/received')
  async confirmMyReceived(@Req() req: any, @Param('id') id: string) {
    const userId = req.user?.userId;
    return this.orderService.confirmReceivedByCustomer(id, userId);
  }

  @ApiOperation({ summary: 'Cashier confirms customer received order' })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({
    status: 200,
    description: 'Order marked as received by cashier',
  })
  @Put(':id/received')
  @Roles(...ORDER_OPERATOR_ROLES)
  async confirmReceivedByCashier(@Param('id') id: string, @Req() req: any) {
    return this.orderService.confirmReceivedByCashier(id, req.user?.userId);
  }

  @ApiOperation({ summary: 'Cancel order with refund info' })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiBody({ type: CancelOrderDto })
  @ApiResponse({ status: 200, description: 'Order cancelled with refund info' })
  @Put(':id/cancel')
  async cancelOrder(
    @Param('id') id: string,
    @Body() dto: CancelOrderDto,
    @Req() req: any,
  ) {
    if (req.user?.userType === UserType.STUDENT) {
      await this.orderService.assertOwnedByUser(id, req.user.userId);
    }
    return this.orderService.cancelOrder(id, dto, req.user?.userId);
  }

  @ApiOperation({ summary: 'Remove/delete order' })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({ status: 200, description: 'Order removed' })
  @Delete(':id')
  @Roles(...FINANCE_APPROVER_ROLES)
  async removeOrder(@Param('id') id: string) {
    return this.orderService.deleteOrder(id);
  }
}
