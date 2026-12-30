import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { ZaloAuthController } from './zalo-auth.controller';
import { ZaloAuthService } from './zalo-auth.service';
import { LocalStrategy } from './strategies/local.strategy';
import { JwtStrategy } from './strategies/jwt.strategy';
import { UserModule } from '../user/user.module';
import { CustomerModule } from '../customer/customer.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Employee, ZaloAccountLink } from '../../entities';

@Module({
  imports: [
    UserModule,
    CustomerModule,
    TypeOrmModule.forFeature([Employee, ZaloAccountLink]),
    PassportModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get('JWT_SECRET') || 'your-secret-key-here',
        signOptions: {
          expiresIn: configService.get('JWT_EXPIRATION') || '7d',
        },
      }),
    }),
  ],
  providers: [AuthService, ZaloAuthService, LocalStrategy, JwtStrategy],
  controllers: [AuthController, ZaloAuthController],
  exports: [AuthService],
})
export class AuthModule {}
