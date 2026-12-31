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
import { SupplierService } from './supplier.service';
import { CreateSupplierDto } from './dto/create-supplier.dto';
import { UpdateSupplierDto } from './dto/update-supplier.dto';
import { SupplierDto } from './dto/supplier.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { JwtPayload } from '../../common/interface/jwt-payload.interface';
import { Roles } from '../../common/decorator/roles.decorator';
import { RolesGuard } from '../../common/guard/roles.guard';
import {
  STAFF_ROLES,
  FINANCE_APPROVER_ROLES,
} from '../../common/enum/user-type.enum';
import { assertBranchAccess } from '../../common/guard/branch-access';

@ApiTags('Suppliers')
@ApiBearerAuth()
@Controller('suppliers')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...STAFF_ROLES)
export class SupplierController {
  constructor(private supplierService: SupplierService) {}

  @Get()
  @ApiOperation({ summary: 'Get all suppliers with optional filters' })
  @ApiQuery({
    name: 'status',
    required: false,
    description: 'Filter by status (active, inactive, all)',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Search by code, name, or phone',
  })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'size', required: false, type: Number })
  @ApiResponse({
    status: 200,
    description: 'List of suppliers',
    type: [SupplierDto],
  })
  async findAll(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.supplierService.findAll({
      status,
      search,
      branchId: req.user?.branchId || branchId,
      page,
      size,
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get supplier by ID' })
  @ApiParam({ name: 'id', description: 'Supplier ID' })
  @ApiResponse({
    status: 200,
    description: 'Supplier details',
    type: SupplierDto,
  })
  @ApiResponse({ status: 404, description: 'Supplier not found' })
  async findOne(@Req() req: any, @Param('id') id: string) {
    return this.findReadable(req.user, id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create new supplier' })
  @ApiResponse({
    status: 201,
    description: 'Supplier created',
    type: SupplierDto,
  })
  async create(@Body() createDto: CreateSupplierDto, @Req() req: any) {
    const code = await this.supplierService.generateCode();
    const mappedData = {
      ...createDto,
      branchId: req.user?.branchId || createDto.branchId,
      province: createDto.city || createDto.province,
      idCard: createDto.cccd || createDto.idCard,
      companyName: createDto.company || createDto.companyName,
      code,
    };

    // Clean up FE specific fields to avoid TypeORM mismatch or other issues
    delete (mappedData as any).city;
    delete (mappedData as any).cccd;
    delete (mappedData as any).company;

    return this.supplierService.create(mappedData, req.user);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update supplier' })
  @ApiParam({ name: 'id', description: 'Supplier ID' })
  @ApiResponse({
    status: 200,
    description: 'Supplier updated',
    type: SupplierDto,
  })
  @ApiResponse({ status: 404, description: 'Supplier not found' })
  async update(
    @Req() req: any,
    @Param('id') id: string,
    @Body() updateDto: UpdateSupplierDto,
  ) {
    assertBranchAccess(
      req.user,
      (await this.supplierService.findOne(id)).branchId,
    );
    if (updateDto.branchId) assertBranchAccess(req.user, updateDto.branchId);
    const mappedData = {
      ...updateDto,
    };
    if ((updateDto as any).city !== undefined) {
      (mappedData as any).province = (updateDto as any).city;
      delete (mappedData as any).city;
    }
    if ((updateDto as any).cccd !== undefined) {
      (mappedData as any).idCard = (updateDto as any).cccd;
      delete (mappedData as any).cccd;
    }
    if ((updateDto as any).company !== undefined) {
      (mappedData as any).companyName = (updateDto as any).company;
      delete (mappedData as any).company;
    }

    return this.supplierService.update(id, mappedData, req.user);
  }

  @Delete(':id')
  @Roles(...FINANCE_APPROVER_ROLES)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete supplier' })
  @ApiParam({ name: 'id', description: 'Supplier ID' })
  @ApiResponse({ status: 204, description: 'Supplier deleted' })
  @ApiResponse({ status: 404, description: 'Supplier not found' })
  async delete(@Req() req: any, @Param('id') id: string): Promise<void> {
    assertBranchAccess(
      req.user,
      (await this.supplierService.findOne(id)).branchId,
    );
    await this.supplierService.delete(id, req.user);
  }

  @Get(':id/debts')
  @ApiOperation({ summary: 'Get supplier debt history' })
  @ApiParam({ name: 'id', description: 'Supplier ID' })
  @ApiResponse({ status: 200, description: 'Supplier debt history' })
  async getDebts(@Req() req: any, @Param('id') id: string) {
    await this.findReadable(req.user, id);
    return this.supplierService.getDebts(id);
  }

  /** Nhà cung cấp chưa gán chi nhánh thì mọi nhân viên xem được. */
  private async findReadable(actor: JwtPayload, id: string) {
    const supplier = await this.supplierService.findOne(id);
    if (supplier.branchId) assertBranchAccess(actor, supplier.branchId);
    return supplier;
  }
}
