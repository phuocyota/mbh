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
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import type { JwtPayload } from '../../common/interface/jwt-payload.interface';
import { ShiftService } from '../shift/shift.service';
import { CashMovementService } from './cash-movement.service';
import { CreateCashMovementDto } from './dto/create-cash-movement.dto';
import { CashMovementDto } from './dto/cash-movement.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../../common/decorator/roles.decorator';
import { RolesGuard } from '../../common/guard/roles.guard';
import {
  FINANCE_APPROVER_ROLES,
  STAFF_ROLES,
  CASH_COLLECTOR_ROLES,
} from '../../common/enum/user-type.enum';
import { assertBranchAccess } from '../../common/guard/branch-access';

@ApiTags('Cash Movements')
@ApiBearerAuth()
@Controller('cash-movements')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...FINANCE_APPROVER_ROLES)
export class CashMovementController {
  constructor(
    private cashMovementService: CashMovementService,
    private shiftService: ShiftService,
  ) {}

  @Get()
  @Roles(...STAFF_ROLES)
  @ApiOperation({ summary: 'Get all cash movements' })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiResponse({
    status: 200,
    description: 'List of cash movements',
    type: [CashMovementDto],
  })
  async findAll(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.cashMovementService.findAll(
      page,
      size,
      req.user?.branchId || branchId,
    );
  }

  @Get(':id')
  @Roles(...STAFF_ROLES)
  @ApiOperation({ summary: 'Get cash movement by ID' })
  @ApiParam({ name: 'id', description: 'Cash Movement ID' })
  @ApiResponse({
    status: 200,
    description: 'Cash movement details',
    type: CashMovementDto,
  })
  @ApiResponse({ status: 404, description: 'Cash movement not found' })
  async findOne(@Req() req: any, @Param('id') id: string) {
    await this.assertShift(
      req.user,
      (await this.cashMovementService.findOne(id)).shiftId,
    );
    return this.cashMovementService.findOne(id);
  }

  @Post()
  @Roles(...CASH_COLLECTOR_ROLES)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create new cash movement' })
  @ApiResponse({
    status: 201,
    description: 'Cash movement created',
    type: CashMovementDto,
  })
  async create(
    @Req() req: any,
    @Body() createCashMovementDto: CreateCashMovementDto,
  ) {
    await this.assertShift(req.user, createCashMovementDto.shiftId);
    return this.cashMovementService.create(createCashMovementDto, req.user);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update cash movement' })
  @ApiParam({ name: 'id', description: 'Cash Movement ID' })
  @ApiResponse({
    status: 200,
    description: 'Cash movement updated',
    type: CashMovementDto,
  })
  @ApiResponse({ status: 404, description: 'Cash movement not found' })
  async update(
    @Req() req: any,
    @Param('id') id: string,
    @Body() createCashMovementDto: CreateCashMovementDto,
  ) {
    await this.assertShift(
      req.user,
      (await this.cashMovementService.findOne(id)).shiftId,
    );
    await this.assertShift(req.user, createCashMovementDto.shiftId);
    return this.cashMovementService.update(id, createCashMovementDto, req.user);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete cash movement' })
  @ApiParam({ name: 'id', description: 'Cash Movement ID' })
  @ApiResponse({ status: 204, description: 'Cash movement deleted' })
  @ApiResponse({ status: 404, description: 'Cash movement not found' })
  async delete(@Req() req: any, @Param('id') id: string): Promise<void> {
    await this.assertShift(
      req.user,
      (await this.cashMovementService.findOne(id)).shiftId,
    );
    await this.cashMovementService.delete(id, req.user);
  }

  private async assertShift(actor: JwtPayload, shiftId: string) {
    const shift = await this.shiftService.findOne(shiftId);
    assertBranchAccess(actor, shift.branchId);
  }
}
