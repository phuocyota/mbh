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
import { POSDeviceService } from './pos-device.service';
import { CreatePOSDeviceDto } from './dto/create-pos-device.dto';
import { POSDeviceDto } from './dto/pos-device.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../../common/decorator/roles.decorator';
import { RolesGuard } from '../../common/guard/roles.guard';
import {
  FINANCE_APPROVER_ROLES,
  STAFF_ROLES,
} from '../../common/enum/user-type.enum';
import { assertBranchAccess } from '../../common/guard/branch-access';

@ApiTags('POS Devices')
@ApiBearerAuth()
@Controller('pos-devices')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...FINANCE_APPROVER_ROLES)
export class POSDeviceController {
  constructor(private posDeviceService: POSDeviceService) {}

  @Get()
  @Roles(...STAFF_ROLES)
  @ApiOperation({ summary: 'Get all POS devices' })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiResponse({
    status: 200,
    description: 'List of POS devices',
    type: [POSDeviceDto],
  })
  async findAll(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.posDeviceService.findAll(
      page,
      size,
      req.user?.branchId || branchId,
    );
  }

  @Get(':id')
  @Roles(...STAFF_ROLES)
  @ApiOperation({ summary: 'Get POS device by ID' })
  @ApiParam({ name: 'id', description: 'POS Device ID' })
  @ApiResponse({
    status: 200,
    description: 'POS device details',
    type: POSDeviceDto,
  })
  @ApiResponse({ status: 404, description: 'POS device not found' })
  async findOne(@Req() req: any, @Param('id') id: string) {
    assertBranchAccess(
      req.user,
      (await this.posDeviceService.findOne(id)).branchId,
    );
    return this.posDeviceService.findOne(id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create new POS device' })
  @ApiResponse({
    status: 201,
    description: 'POS device created',
    type: POSDeviceDto,
  })
  async create(
    @Req() req: any,
    @Body() createPOSDeviceDto: CreatePOSDeviceDto,
  ) {
    createPOSDeviceDto.branchId ??= req.user.branchId ?? undefined;
    assertBranchAccess(req.user, createPOSDeviceDto.branchId);
    return this.posDeviceService.create(createPOSDeviceDto, req.user);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update POS device' })
  @ApiParam({ name: 'id', description: 'POS Device ID' })
  @ApiResponse({
    status: 200,
    description: 'POS device updated',
    type: POSDeviceDto,
  })
  @ApiResponse({ status: 404, description: 'POS device not found' })
  async update(
    @Req() req: any,
    @Param('id') id: string,
    @Body() createPOSDeviceDto: CreatePOSDeviceDto,
  ) {
    assertBranchAccess(
      req.user,
      (await this.posDeviceService.findOne(id)).branchId,
    );
    if (createPOSDeviceDto.branchId)
      assertBranchAccess(req.user, createPOSDeviceDto.branchId);
    return this.posDeviceService.update(id, createPOSDeviceDto, req.user);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete POS device' })
  @ApiParam({ name: 'id', description: 'POS Device ID' })
  @ApiResponse({ status: 204, description: 'POS device deleted' })
  @ApiResponse({ status: 404, description: 'POS device not found' })
  async delete(@Req() req: any, @Param('id') id: string): Promise<void> {
    assertBranchAccess(
      req.user,
      (await this.posDeviceService.findOne(id)).branchId,
    );
    await this.posDeviceService.delete(id, req.user);
  }
}
