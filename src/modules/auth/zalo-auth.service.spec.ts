import { UnauthorizedException } from '@nestjs/common';
import { createHash, createHmac } from 'crypto';
import { ZaloAuthService } from './zalo-auth.service';

const SECRET = 'app-secret';
const mark = (hash: string) => createHash('sha256').update(hash).digest('hex');

function createContext(secret: string | undefined = SECRET) {
  const users: Record<string, any> = {
    s1: { id: 's1', role: 'STUDENT', status: 'ACTIVE', passwordHash: 'h1' },
    s2: { id: 's2', role: 'STUDENT', status: 'ACTIVE', passwordHash: 'h2' },
  };
  const authService = {
    loginStudent: jest.fn().mockResolvedValue({ userId: 's1' }),
    getStudentInfo: jest.fn().mockResolvedValue({ class: '3A' }),
    login: jest.fn().mockResolvedValue({ accessToken: 'jwt' }),
  };
  const links = {
    find: jest.fn().mockResolvedValue([
      { userId: 's1', passwordMark: mark('h1') },
      { userId: 's2', passwordMark: mark('h2') },
    ]),
    upsert: jest.fn(),
    delete: jest.fn(),
  };
  const service = new ZaloAuthService(
    { get: () => secret } as any,
    authService as any,
    { findById: (id: string) => Promise.resolve(users[id] ?? null) } as any,
    links as any,
  );
  return { service, authService, links, users };
}

describe('ZaloAuthService', () => {
  const fetchMock = jest.spyOn(global, 'fetch');
  const reply = (body: unknown) =>
    fetchMock.mockResolvedValue({ json: () => Promise.resolve(body) } as any);

  beforeEach(() => {
    fetchMock.mockReset();
    reply({ id: 'z1', error: 0 });
  });
  afterAll(() => fetchMock.mockRestore());

  it('proves the token belongs to our Zalo app', async () => {
    await createContext().service.getAccounts('token');
    expect(fetchMock.mock.calls[0][1]!.headers).toEqual({
      access_token: 'token',
      appsecret_proof: createHmac('sha256', SECRET)
        .update('token')
        .digest('hex'),
    });
  });

  it('links only after the password is accepted', async () => {
    const c = createContext();
    await c.service.link('token', ' HS1 ', 'pw');
    expect(c.links.upsert).toHaveBeenCalledWith(
      { zaloUserId: 'z1', userId: 's1', passwordMark: mark('h1') },
      ['zaloUserId', 'userId'],
    );

    c.links.upsert.mockClear();
    c.authService.loginStudent.mockRejectedValue(new UnauthorizedException());
    await expect(c.service.link('token', 'HS1', 'bad')).rejects.toThrow();
    expect(c.links.upsert).not.toHaveBeenCalled();
  });

  it('signs in only to linked students', async () => {
    const c = createContext();
    await c.service.login('token', 's2');
    expect(c.authService.login).toHaveBeenCalledWith(
      c.users.s2,
      'zalo-mini-app',
    );
    await expect(c.service.login('token', 's3')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it.each([
    ['password changed', { passwordHash: 'new' }],
    ['inactive', { status: 'INACTIVE' }],
    ['no longer a student', { role: 'ADMIN' }],
  ])('drops a link when the account is %s', async (_, change) => {
    const c = createContext();
    Object.assign(c.users.s1, change);
    const accounts = await c.service.getAccounts('token');
    expect(accounts.map((item) => item.userId)).toEqual(['s2']);
    await expect(c.service.login('token', 's1')).rejects.toThrow();
  });

  it.each([
    ['cashier', 'loginCashier'],
    ['kitchen', 'loginKitchen'],
  ] as const)(
    'links staff through the %s password check',
    async (portal, fn) => {
      const c = createContext();
      const check = jest.fn().mockResolvedValue({ userId: 's1' });
      Object.assign(c.authService, { [fn]: check });
      await c.service.link('token', ' a@b.vn ', 'pw', portal);
      expect(check).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'a@b.vn', password: 'pw' }),
      );
      expect(c.authService.loginStudent).not.toHaveBeenCalled();
      expect(c.links.upsert).toHaveBeenCalled();

      c.links.upsert.mockClear();
      check.mockRejectedValue(new UnauthorizedException());
      await expect(
        c.service.link('token', 'a@b.vn', 'bad', portal),
      ).rejects.toThrow();
      expect(c.links.upsert).not.toHaveBeenCalled();
    },
  );

  it('keeps students and staff in their own portals', async () => {
    const c = createContext();
    c.users.s1.role = 'CASHIER';
    const ids = async (portal?: 'student' | 'cashier' | 'kitchen') =>
      (await c.service.getAccounts('token', portal)).map((u) => u.userId);
    expect(await ids()).toEqual(['s2']);
    expect(await ids('cashier')).toEqual(['s1']);
    expect(await ids('kitchen')).toEqual([]);
    await expect(c.service.login('token', 's1')).rejects.toThrow();
    await expect(c.service.login('token', 's2', 'cashier')).rejects.toThrow();
  });

  it('rechecks kitchen access on every kitchen sign-in', async () => {
    const c = createContext();
    c.users.s1.role = 'KITCHEN';
    const createKitchenSession = jest
      .fn()
      .mockRejectedValue(new UnauthorizedException());
    Object.assign(c.authService, { createKitchenSession });
    await expect(c.service.login('token', 's1', 'kitchen')).rejects.toThrow(
      UnauthorizedException,
    );
    expect(c.authService.login).not.toHaveBeenCalled();
  });

  it('never returns the password hash', async () => {
    const accounts = await createContext().service.getAccounts('token');
    expect(JSON.stringify(accounts)).not.toContain('h1');
  });

  it.each([{ error: 452 }, { id: '', error: 0 }, {}])(
    'rejects an invalid Zalo session: %o',
    async (body) => {
      reply(body);
      const c = createContext();
      await expect(c.service.login('token', 's1')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(c.links.find).not.toHaveBeenCalled();
    },
  );

  it('refuses to run without the app secret', async () => {
    await expect(createContext('').service.getAccounts('t')).rejects.toThrow(
      'ZALO_APP_SECRET',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
