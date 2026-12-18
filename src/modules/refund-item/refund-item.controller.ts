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
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
} from '@nestjs/swagger';
import { RefundItemService } from './refund-item.service';
import { CreateRefundItemDto } from './dto/create-refund-item.dto';
import { RefundItemDto } from './dto/refund-item.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guard/roles.guard';
import { Roles } from '../../common/decorator/roles.decorator';
import { UserType } from '../../common/enum/user-type.enum';

@ApiTags('Refund Items')
@ApiBearerAuth()
@Controller('refund-items')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RefundItemController {
  constructor(private refundItemService: RefundItemService) {}

  @Get()
  @ApiOperation({ summary: 'Get all refund items' })
  @ApiResponse({
    status: 200,
    description: 'List of refund items',
    type: [RefundItemDto],
  })
  async findAll(@Query('page') page?: string, @Query('size') size?: string) {
    return this.refundItemService.findAll(page, size);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get refund item by ID' })
  @ApiParam({ name: 'id', description: 'Refund Item ID' })
  @ApiResponse({
    status: 200,
    description: 'Refund item details',
    type: RefundItemDto,
  })
  @ApiResponse({ status: 404, description: 'Refund item not found' })
  async findOne(@Param('id') id: string) {
    return this.refundItemService.findOne(id);
  }

  @Post()
  @Roles(UserType.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create new refund item' })
  @ApiResponse({
    status: 201,
    description: 'Refund item created',
    type: RefundItemDto,
  })
  async create(@Body() createRefundItemDto: CreateRefundItemDto) {
    return this.refundItemService.create(createRefundItemDto, {
      userId: 'system',
    } as any);
  }

  @Put(':id')
  @Roles(UserType.ADMIN)
  @ApiOperation({ summary: 'Update refund item' })
  @ApiParam({ name: 'id', description: 'Refund Item ID' })
  @ApiResponse({
    status: 200,
    description: 'Refund item updated',
    type: RefundItemDto,
  })
  @ApiResponse({ status: 404, description: 'Refund item not found' })
  async update(
    @Param('id') id: string,
    @Body() createRefundItemDto: CreateRefundItemDto,
  ) {
    return this.refundItemService.update(id, createRefundItemDto, {
      userId: 'system',
    } as any);
  }

  @Delete(':id')
  @Roles(UserType.ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete refund item' })
  @ApiParam({ name: 'id', description: 'Refund Item ID' })
  @ApiResponse({ status: 204, description: 'Refund item deleted' })
  @ApiResponse({ status: 404, description: 'Refund item not found' })
  async delete(@Param('id') id: string): Promise<void> {
    await this.refundItemService.delete(id, { userId: 'system' } as any);
  }
}
