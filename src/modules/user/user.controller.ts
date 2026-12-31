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
  Req,
  UseGuards,
  Patch,
  Query,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { UserService } from './user.service';
import { CreateUserDto } from './dto/create-user.dto';
import { User } from '../../entities';
import { UserDto } from './dto/user.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../../common/decorator/roles.decorator';
import { RolesGuard } from '../../common/guard/roles.guard';
import {
  UserType,
  FINANCE_APPROVER_ROLES,
} from '../../common/enum/user-type.enum';

/** Không trả mã băm mật khẩu ra ngoài. */
const withoutPassword = ({ passwordHash: _hash, ...user }: User) => user;

@ApiTags('Users')
@ApiBearerAuth()
@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserType.ADMIN)
export class UserController {
  constructor(private userService: UserService) {}

  @ApiOperation({
    summary: 'Get current user profile (name, class, school, wallet)',
  })
  @ApiResponse({ status: 200, description: 'User profile retrieved' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Customer not found' })
  @Get('me')
  @Roles()
  async getMe(@Req() req: any) {
    const userId = req.user?.userId;
    return this.userService.getMe(userId);
  }

  @ApiOperation({
    summary: 'Update current user profile',
  })
  @ApiResponse({ status: 200, description: 'Profile updated' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @Put('me')
  @Roles()
  async updateProfile(@Req() req: any, @Body() dto: UpdateProfileDto) {
    const userId = req.user?.userId;
    return withoutPassword(await this.userService.updateProfile(userId, dto));
  }

  @Get()
  @Roles(...FINANCE_APPROVER_ROLES)
  @ApiOperation({ summary: 'Get all users' })
  @ApiQuery({ name: 'branchId', required: false })
  @ApiResponse({ status: 200, description: 'List of users', type: [UserDto] })
  async findAll(
    @Req() req: any,
    @Query('branchId') branchId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    const result = await this.userService.findAll(
      page,
      size,
      req.user?.branchId || branchId,
    );
    return { ...result, data: result.data.map(withoutPassword) };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get user by ID' })
  @ApiParam({ name: 'id', description: 'User ID' })
  @ApiResponse({ status: 200, description: 'User details', type: UserDto })
  @ApiResponse({ status: 404, description: 'User not found' })
  async findOne(@Param('id') id: string) {
    return withoutPassword(await this.userService.findOne(id));
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create new user' })
  @ApiResponse({ status: 201, description: 'User created', type: UserDto })
  async create(@Req() req: any, @Body() createUserDto: CreateUserDto) {
    return withoutPassword(
      await this.userService.create(createUserDto, req.user),
    );
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update user' })
  @ApiParam({ name: 'id', description: 'User ID' })
  @ApiResponse({ status: 200, description: 'User updated', type: UserDto })
  @ApiResponse({ status: 404, description: 'User not found' })
  async update(
    @Req() req: any,
    @Param('id') id: string,
    @Body() createUserDto: CreateUserDto,
  ) {
    return withoutPassword(
      await this.userService.update(id, createUserDto, req.user),
    );
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete user' })
  @ApiParam({ name: 'id', description: 'User ID' })
  @ApiResponse({ status: 204, description: 'User deleted' })
  @ApiResponse({ status: 404, description: 'User not found' })
  async delete(@Req() req: any, @Param('id') id: string): Promise<void> {
    await this.userService.delete(id, req.user);
  }
}
