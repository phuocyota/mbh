import { Controller, Post, Body, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBody } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { AdminLoginDto } from './dto/admin-login.dto';
import { CashierLoginDto } from './dto/cashier-login.dto';
import { LoginDto } from './dto/login.dto';
import { StudentLoginDto } from './dto/student-login.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { Roles } from '../../common/decorator/roles.decorator';
import { RolesGuard } from '../../common/guard/roles.guard';
import { UserType } from '../../common/enum/user-type.enum';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  @ApiOperation({ summary: 'Register a new user' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        email: { type: 'string' },
        password: { type: 'string' },
        fullName: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'User registered successfully' })
  @ApiResponse({ status: 400, description: 'Bad request' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserType.ADMIN)
  @Post('register')
  async register(
    @Body()
    registerDto: {
      email: string;
      password: string;
      fullName: string;
    },
  ) {
    return this.authService.register(
      registerDto.email,
      registerDto.password,
      registerDto.fullName,
    );
  }

  @ApiOperation({
    summary:
      'Central login for every role with email or student code; userType in the response decides the destination site',
  })
  @ApiBody({ type: LoginDto })
  @ApiResponse({
    status: 200,
    description:
      'Login successful, same response as the role-specific login endpoint',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @Post('login')
  async loginAny(@Body() dto: LoginDto) {
    return this.authService.loginAny(dto);
  }

  @ApiOperation({ summary: 'Student login with card or email/password' })
  @ApiBody({ type: StudentLoginDto })
  @ApiResponse({
    status: 200,
    description:
      'Student login successful, returns JWT token, walletBalance and debtLimit (fixed maximum total debt as a number)',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Only students can use this endpoint',
  })
  @Post('login/student')
  async loginStudent(@Body() dto: StudentLoginDto) {
    return this.authService.loginStudent(dto);
  }

  @ApiOperation({ summary: 'Cashier login with email/password' })
  @ApiBody({ type: CashierLoginDto })
  @ApiResponse({
    status: 200,
    description: 'Cashier login successful, returns JWT token',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Only cashiers can use this endpoint',
  })
  @Post('login/cashier')
  async loginCashier(@Body() dto: CashierLoginDto) {
    return this.authService.loginCashier(dto);
  }

  @ApiOperation({
    summary: 'Kitchen staff, head chef or cashier login with email/password',
  })
  @ApiBody({ type: CashierLoginDto })
  @ApiResponse({
    status: 200,
    description: 'Login successful, returns JWT token and employeeId',
  })
  @ApiResponse({
    status: 401,
    description:
      'Unauthorized - Requires an active kitchen staff, head chef or cashier account linked to a working employee in the same branch',
  })
  @Post('login/kitchen')
  async loginKitchen(@Body() dto: CashierLoginDto) {
    return this.authService.loginKitchen(dto);
  }

  @ApiOperation({
    summary: 'Admin/Manager/Supervisor/Staff login with email/password',
  })
  @ApiBody({ type: AdminLoginDto })
  @ApiResponse({
    status: 200,
    description: 'Login successful, returns JWT token',
  })
  @ApiResponse({
    status: 401,
    description:
      'Unauthorized - Only admin/manager/supervisor/staff can use this endpoint',
  })
  @Post('login/admin')
  async loginAdmin(@Body() dto: AdminLoginDto) {
    return this.authService.loginAdmin(dto);
  }
}
