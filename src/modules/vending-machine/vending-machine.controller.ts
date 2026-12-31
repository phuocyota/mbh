import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorator/roles.decorator';
import { User } from '../../common/decorator/user.decorator';
import { UserType } from '../../common/enum/user-type.enum';
import { RolesGuard } from '../../common/guard/roles.guard';
import type { JwtPayload } from '../../common/interface/jwt-payload.interface';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  CreateVendingMachineDto,
  SaveVendingShelvesDto,
  UpdateVendingMachineDto,
  VendingMachineQueryDto,
} from './dto/vending-machine.dto';
import { VendingMachineService } from './vending-machine.service';

@ApiTags('Vending Machines')
@ApiBearerAuth()
@Controller('vending-machines')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserType.ADMIN, UserType.MANAGER)
export class VendingMachineController {
  constructor(private readonly service: VendingMachineService) {}

  @Get()
  @Roles(UserType.ADMIN, UserType.MANAGER, UserType.SUPERVISOR)
  @ApiOperation({ summary: 'Danh sách máy bán hàng' })
  findAll(@User() user: JwtPayload, @Query() query: VendingMachineQueryDto) {
    return this.service.findAll(user, query);
  }

  @Get(':id')
  @Roles(UserType.ADMIN, UserType.MANAGER, UserType.SUPERVISOR)
  @ApiOperation({ summary: 'Chi tiết máy kèm kệ và khay' })
  findOne(@User() user: JwtPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.findOne(user, id);
  }

  @Post()
  @Roles(UserType.ADMIN)
  @ApiOperation({ summary: 'Thêm máy bán hàng' })
  create(@User() user: JwtPayload, @Body() dto: CreateVendingMachineDto) {
    return this.service.create(user, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Sửa thông tin máy' })
  update(
    @User() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVendingMachineDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Put(':id/shelves')
  @ApiOperation({ summary: 'Lưu toàn bộ sơ đồ kệ và khay' })
  saveShelves(
    @User() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveVendingShelvesDto,
  ) {
    return this.service.saveShelves(user, id, dto.shelves);
  }

  @Post(':id/secret')
  @ApiOperation({ summary: 'Cấp khóa mới cho máy, khóa cũ hết hiệu lực ngay' })
  issueSecret(
    @User() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.issueSecret(user, id);
  }

  @Delete(':id')
  @Roles(UserType.ADMIN)
  @ApiOperation({ summary: 'Xóa máy không còn hàng' })
  remove(@User() user: JwtPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(user, id);
  }
}
