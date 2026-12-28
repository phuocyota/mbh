import { Body, Controller, Get, Put, UseGuards, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ParentService } from './parent.service';
import { ParentHomeResponseDto } from './dto/parent-home-response.dto';
import { UpdateSpendingLimitDto } from './dto/spending-limit.dto';

interface AuthenticatedRequest extends Request {
  user: {
    userId: string;
    email: string;
    role: string;
  };
}

@ApiTags('Parent')
@Controller('parent')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class ParentController {
  constructor(private readonly parentService: ParentService) {}

  @Get('home')
  @ApiOperation({ summary: 'Get parent home data' })
  @ApiResponse({
    status: 200,
    description: 'Parent home data retrieved successfully',
    type: ParentHomeResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized',
  })
  async getHome(
    @Req() req: AuthenticatedRequest,
  ): Promise<ParentHomeResponseDto> {
    const userId = req.user.userId;
    return this.parentService.getParentHome(userId);
  }

  @Get('spending-limit')
  @ApiOperation({ summary: 'Hạn mức chi tiêu và số đã chi trong ngày/tháng' })
  getSpendingLimit(@Req() req: AuthenticatedRequest) {
    return this.parentService.getSpendingLimit(req.user.userId);
  }

  @Put('spending-limit')
  @ApiOperation({ summary: 'Đặt hạn mức chi tiêu, cần nhập lại mật khẩu' })
  updateSpendingLimit(
    @Req() req: AuthenticatedRequest,
    @Body() dto: UpdateSpendingLimitDto,
  ) {
    return this.parentService.updateSpendingLimit(req.user.userId, dto);
  }
}
