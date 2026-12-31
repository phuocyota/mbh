import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
  LinkStudentCardDto,
  StudentCardQueryDto,
  UpdateStudentCardDto,
} from './dto/student-card.dto';
import { StudentCardService } from './student-card.service';

@ApiTags('Student Cards')
@ApiBearerAuth()
@Controller('student-cards')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserType.ADMIN, UserType.MANAGER)
export class StudentCardController {
  constructor(private readonly service: StudentCardService) {}

  @Get('students')
  @ApiOperation({ summary: 'Tìm tài khoản học sinh kèm các thẻ đã liên kết' })
  findStudents(@User() user: JwtPayload, @Query() query: StudentCardQueryDto) {
    return this.service.findStudents(user, query);
  }

  @Post()
  @ApiOperation({ summary: 'Liên kết thẻ với tài khoản học sinh' })
  link(@User() user: JwtPayload, @Body() dto: LinkStudentCardDto) {
    return this.service.link(user, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Khóa hoặc mở lại thẻ' })
  update(
    @User() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStudentCardDto,
  ) {
    return this.service.updateStatus(user, id, dto.status);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Gỡ liên kết để thẻ gắn được cho học sinh khác' })
  unlink(@User() user: JwtPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.unlink(user, id);
  }
}
