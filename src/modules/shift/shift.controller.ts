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
import { ShiftService } from './shift.service';
import { CreateShiftDto } from './dto/create-shift.dto';
import { ShiftDto } from './dto/shift.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../../common/decorator/roles.decorator';
import { RolesGuard } from '../../common/guard/roles.guard';
import {
  STAFF_ROLES,
  CASH_COLLECTOR_ROLES,
  FINANCE_APPROVER_ROLES,
} from '../../common/enum/user-type.enum';
import { assertBranchAccess } from '../../common/guard/branch-access';

@ApiTags('Shifts')
@ApiBearerAuth()
@Controller('shifts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...STAFF_ROLES)
export class ShiftController {
  constructor(private shiftService: ShiftService) {}

  @Get()
  @ApiOperation({ summary: 'Get all shifts' })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiResponse({
    status: 200,
    description: 'List of shifts',
    type: [ShiftDto],
  })
  async findAll(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.shiftService.findAll(
      page,
      size,
      req.user?.branchId || branchId,
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get shift by ID' })
  @ApiParam({ name: 'id', description: 'Shift ID' })
  @ApiResponse({
    status: 200,
    description: 'Shift details',
    type: ShiftDto,
  })
  @ApiResponse({ status: 404, description: 'Shift not found' })
  async findOne(@Req() req: any, @Param('id') id: string) {
    assertBranchAccess(
      req.user,
      (await this.shiftService.findOne(id)).branchId,
    );
    return this.shiftService.findOne(id);
  }

  @Post()
  @Roles(...CASH_COLLECTOR_ROLES)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create new shift' })
  @ApiResponse({
    status: 201,
    description: 'Shift created',
    type: ShiftDto,
  })
  async create(@Req() req: any, @Body() createShiftDto: CreateShiftDto) {
    createShiftDto.branchId ??= req.user.branchId ?? undefined;
    assertBranchAccess(req.user, createShiftDto.branchId);
    return this.shiftService.create(createShiftDto, req.user);
  }

  @Put(':id')
  @Roles(...CASH_COLLECTOR_ROLES)
  @ApiOperation({ summary: 'Update shift' })
  @ApiParam({ name: 'id', description: 'Shift ID' })
  @ApiResponse({
    status: 200,
    description: 'Shift updated',
    type: ShiftDto,
  })
  @ApiResponse({ status: 404, description: 'Shift not found' })
  async update(
    @Req() req: any,
    @Param('id') id: string,
    @Body() createShiftDto: CreateShiftDto,
  ) {
    assertBranchAccess(
      req.user,
      (await this.shiftService.findOne(id)).branchId,
    );
    if (createShiftDto.branchId)
      assertBranchAccess(req.user, createShiftDto.branchId);
    return this.shiftService.update(id, createShiftDto, req.user);
  }

  @Delete(':id')
  @Roles(...FINANCE_APPROVER_ROLES)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete shift' })
  @ApiParam({ name: 'id', description: 'Shift ID' })
  @ApiResponse({ status: 204, description: 'Shift deleted' })
  @ApiResponse({ status: 404, description: 'Shift not found' })
  async delete(@Req() req: any, @Param('id') id: string): Promise<void> {
    assertBranchAccess(
      req.user,
      (await this.shiftService.findOne(id)).branchId,
    );
    await this.shiftService.delete(id, req.user);
  }
}
