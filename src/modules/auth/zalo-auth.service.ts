import {
  Injectable,
  InternalServerErrorException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, createHmac } from 'crypto';
import { Repository } from 'typeorm';
import { COMMON_STATUS, USER_ROLE } from '../../common/constant/constant';
import { User, ZaloAccountLink } from '../../entities';
import { UserService } from '../user/user.service';
import { AuthService } from './auth.service';

const REQUEST_TIMEOUT_MS = 10_000;
const DEVICE_ID = 'zalo-mini-app';

@Injectable()
export class ZaloAuthService {
  constructor(
    private readonly configService: ConfigService,
    private readonly authService: AuthService,
    private readonly userService: UserService,
    @InjectRepository(ZaloAccountLink)
    private readonly links: Repository<ZaloAccountLink>,
  ) {}

  /** Bắt buộc mật khẩu: phiên đăng nhập bằng thẻ không đủ để mở quyền lâu dài. */
  async link(accessToken: string, username: string, password: string) {
    const session = await this.authService.loginStudent({
      username: username.trim(),
      password,
      deviceId: DEVICE_ID,
    });
    const zaloUserId = await this.getZaloUserId(accessToken);
    const user = (await this.userService.findById(session.userId))!;
    await this.links.upsert(
      { zaloUserId, userId: user.id, passwordMark: this.passwordMark(user) },
      ['zaloUserId', 'userId'],
    );
    return { linked: true };
  }

  async getAccounts(accessToken: string) {
    const users = await this.findLinkedUsers(accessToken);
    return Promise.all(
      users.map(async (user) => {
        const info = await this.authService.getStudentInfo(user.id);
        return {
          userId: user.id,
          fullName: user.fullName,
          avatar: user.avatar || null,
          className: info.class,
        };
      }),
    );
  }

  async login(accessToken: string, userId: string) {
    const users = await this.findLinkedUsers(accessToken);
    const user = users.find((item) => item.id === userId);
    if (!user) {
      throw new UnauthorizedException('Tài khoản chưa liên kết với Zalo này');
    }
    return this.authService.login(user, DEVICE_ID);
  }

  async unlink(accessToken: string, userId: string) {
    const zaloUserId = await this.getZaloUserId(accessToken);
    await this.links.delete({ zaloUserId, userId });
    return { linked: false };
  }

  private async findLinkedUsers(accessToken: string): Promise<User[]> {
    const zaloUserId = await this.getZaloUserId(accessToken);
    const links = await this.links.find({
      where: { zaloUserId },
      order: { createdAt: 'ASC' },
    });
    const users = await Promise.all(
      links.map(async (link) => {
        const user = await this.userService
          .findById(link.userId)
          .catch(() => null);
        return user?.role === USER_ROLE.STUDENT &&
          user.status === COMMON_STATUS.ACTIVE &&
          link.passwordMark === this.passwordMark(user)
          ? user
          : null;
      }),
    );
    return users.filter((user): user is User => user !== null);
  }

  private passwordMark(user: User): string {
    return createHash('sha256').update(user.passwordHash).digest('hex');
  }

  /** appsecret_proof buộc Zalo từ chối token cấp cho ứng dụng khác. */
  private async getZaloUserId(accessToken: string): Promise<string> {
    const secret = this.configService.get<string>('ZALO_APP_SECRET');
    if (!secret) {
      throw new InternalServerErrorException('Missing ZALO_APP_SECRET');
    }

    let profile: { id?: unknown; error?: number };
    try {
      const response = await fetch('https://graph.zalo.me/v2.0/me?fields=id', {
        headers: {
          access_token: accessToken,
          appsecret_proof: createHmac('sha256', secret)
            .update(accessToken)
            .digest('hex'),
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      profile = await response.json();
    } catch {
      throw new ServiceUnavailableException('Không kết nối được Zalo');
    }
    if (profile.error || typeof profile.id !== 'string' || !profile.id) {
      throw new UnauthorizedException('Phiên Zalo không hợp lệ');
    }
    return profile.id;
  }
}
