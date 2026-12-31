import {
  Controller,
  Get,
  Header,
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
} from '@nestjs/swagger';
import { BranchService } from './branch.service';
import { CreateBranchDto } from './dto/create-branch.dto';
import { BranchDto } from './dto/branch.dto';
import { Roles } from '../../common/decorator/roles.decorator';
import { RolesGuard } from '../../common/guard/roles.guard';
import { UserType } from '../../common/enum/user-type.enum';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@ApiTags('Branches')
@ApiBearerAuth()
@Controller('branches')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserType.ADMIN)
export class BranchController {
  constructor(private branchService: BranchService) {}

  @Get()
  @Roles()
  @Header(
    'Cache-Control',
    'no-store, no-cache, must-revalidate, proxy-revalidate',
  )
  @Header('Pragma', 'no-cache')
  @Header('Expires', '0')
  @ApiOperation({ summary: 'Get all branches' })
  @ApiResponse({
    status: 200,
    description: 'List of branches',
    type: [BranchDto],
  })
  async findAll(@Query('page') page?: string, @Query('size') size?: string) {
    return this.branchService.findAll(page, size);
  }

  @Get(':id')
  @Roles()
  @ApiOperation({ summary: 'Get branch by ID' })
  @ApiParam({ name: 'id', description: 'Branch ID' })
  @ApiResponse({ status: 200, description: 'Branch details', type: BranchDto })
  @ApiResponse({ status: 404, description: 'Branch not found' })
  async findOne(@Param('id') id: string) {
    return this.branchService.findOne(id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create new branch' })
  @ApiResponse({ status: 201, description: 'Branch created', type: BranchDto })
  async create(@Req() req: any, @Body() createBranchDto: CreateBranchDto) {
    return this.branchService.create(createBranchDto, req.user);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update branch' })
  @ApiParam({ name: 'id', description: 'Branch ID' })
  @ApiResponse({ status: 200, description: 'Branch updated', type: BranchDto })
  @ApiResponse({ status: 404, description: 'Branch not found' })
  async update(
    @Req() req: any,
    @Param('id') id: string,
    @Body() createBranchDto: CreateBranchDto,
  ) {
    return this.branchService.update(id, createBranchDto, req.user);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete branch' })
  @ApiParam({ name: 'id', description: 'Branch ID' })
  @ApiResponse({ status: 204, description: 'Branch deleted' })
  @ApiResponse({ status: 404, description: 'Branch not found' })
  async delete(@Req() req: any, @Param('id') id: string): Promise<void> {
    await this.branchService.delete(id, req.user);
  }
}
