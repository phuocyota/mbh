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
import { StudentProfileService } from './student-profile.service';
import type { JwtPayload } from '../../common/interface/jwt-payload.interface';
import { CreateStudentProfileDto } from './dto/create-student-profile.dto';
import { StudentProfileDto } from './dto/student-profile.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CustomerService } from '../customer/customer.service';
import { Roles } from '../../common/decorator/roles.decorator';
import { RolesGuard } from '../../common/guard/roles.guard';
import { STAFF_ROLES, UserType } from '../../common/enum/user-type.enum';

@ApiTags('Student Profiles')
@ApiBearerAuth()
@Controller('student-profiles')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserType.ADMIN, UserType.MANAGER)
export class StudentProfileController {
  constructor(
    private studentProfileService: StudentProfileService,
    private customerService: CustomerService,
  ) {}

  @Get()
  @Roles(...STAFF_ROLES)
  @ApiOperation({ summary: 'Get all student profiles' })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiResponse({
    status: 200,
    description: 'List of student profiles',
    type: [StudentProfileDto],
  })
  async findAll(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    return this.studentProfileService.findAll(
      page,
      size,
      req.user?.branchId || branchId,
    );
  }

  @Get(':id')
  @Roles(...STAFF_ROLES)
  @ApiOperation({ summary: 'Get student profile by ID' })
  @ApiParam({ name: 'id', description: 'Student Profile ID' })
  @ApiResponse({
    status: 200,
    description: 'Student profile details',
    type: StudentProfileDto,
  })
  @ApiResponse({ status: 404, description: 'Student profile not found' })
  async findOne(@Req() req: any, @Param('id') id: string) {
    return this.findAccessible(req.user, id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create new student profile' })
  @ApiResponse({
    status: 201,
    description: 'Student profile created',
    type: StudentProfileDto,
  })
  async create(
    @Req() req: any,
    @Body() createStudentProfileDto: CreateStudentProfileDto,
  ) {
    await this.customerService.assertAccess(
      req.user,
      createStudentProfileDto.customerId,
    );
    return this.studentProfileService.create(createStudentProfileDto, req.user);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update student profile' })
  @ApiParam({ name: 'id', description: 'Student Profile ID' })
  @ApiResponse({
    status: 200,
    description: 'Student profile updated',
    type: StudentProfileDto,
  })
  @ApiResponse({ status: 404, description: 'Student profile not found' })
  async update(
    @Req() req: any,
    @Param('id') id: string,
    @Body() createStudentProfileDto: CreateStudentProfileDto,
  ) {
    await this.findAccessible(req.user, id);
    // Đổi customerId là chuyển thẻ sang ví khác, nên khách mới cũng phải cùng chi nhánh.
    await this.customerService.assertAccess(
      req.user,
      createStudentProfileDto.customerId,
    );
    return this.studentProfileService.update(
      id,
      createStudentProfileDto,
      req.user,
    );
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete student profile' })
  @ApiParam({ name: 'id', description: 'Student Profile ID' })
  @ApiResponse({ status: 204, description: 'Student profile deleted' })
  @ApiResponse({ status: 404, description: 'Student profile not found' })
  async delete(@Req() req: any, @Param('id') id: string): Promise<void> {
    await this.findAccessible(req.user, id);
    await this.studentProfileService.delete(id, req.user);
  }

  private async findAccessible(actor: JwtPayload, id: string) {
    const profile = await this.studentProfileService.findOne(id);
    await this.customerService.assertAccess(actor, profile.customerId);
    return profile;
  }
}
