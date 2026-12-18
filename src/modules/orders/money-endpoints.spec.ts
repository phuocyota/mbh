import {
  ExecutionContext,
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CouponController } from '../coupon/coupon.controller';
import { CouponService } from '../coupon/coupon.service';
import { OrderItemController } from '../order-item/order-item.controller';
import { OrderItemService } from '../order-item/order-item.service';
import { PaymentController } from '../payment/payment.controller';
import { PaymentService } from '../payment/payment.service';
import { RefundItemController } from '../refund-item/refund-item.controller';
import { RefundItemService } from '../refund-item/refund-item.service';
import { RefundController } from '../refund/refund.controller';
import { RefundService } from '../refund/refund.service';
import { WalletTransactionController } from '../wallet-transaction/wallet-transaction.controller';
import { WalletTransactionService } from '../wallet-transaction/wallet-transaction.service';
import { WalletController } from '../wallet/wallet.controller';
import { WalletService } from '../wallet/wallet.service';
import { OrderController } from './order.controller';
import { AutoDebitPaymentService } from './auto-debit-payment.service';
import { OrderService } from './order.service';

const id = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';
const tokenBranch = '33333333-3333-4333-8333-333333333333';

describe('money endpoints authorization', () => {
  let app: INestApplication;
  const orderService = {
    createPosOrder: jest.fn().mockResolvedValue({ id }),
    assertOwnedByUser: jest.fn(),
    cancelOrder: jest.fn().mockResolvedValue({ id }),
    receiveCashPayment: jest.fn().mockResolvedValue({ id }),
  };
  const walletService = {
    topup: jest.fn().mockResolvedValue({ id }),
    update: jest.fn().mockResolvedValue({ id }),
  };
  const couponService = { getAllCoupons: jest.fn().mockResolvedValue([]) };
  const refundService = { approveRefund: jest.fn().mockResolvedValue({ id }) };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [
        OrderController,
        WalletController,
        WalletTransactionController,
        PaymentController,
        RefundController,
        OrderItemController,
        RefundItemController,
        CouponController,
      ],
      providers: [
        { provide: OrderService, useValue: orderService },
        { provide: AutoDebitPaymentService, useValue: orderService },
        { provide: WalletService, useValue: walletService },
        { provide: WalletTransactionService, useValue: {} },
        { provide: PaymentService, useValue: {} },
        { provide: RefundService, useValue: refundService },
        { provide: OrderItemService, useValue: {} },
        { provide: RefundItemService, useValue: {} },
        { provide: CouponService, useValue: couponService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          const userType = req.headers['x-role'];
          if (!userType) throw new UnauthorizedException();
          req.user = { userId, userType, branchId: tokenBranch };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => jest.clearAllMocks());

  const call = (method: string, path: string, role?: string, body = {}) => {
    const req = (request(app.getHttpServer()) as any)[method](path).send(body);
    return role ? req.set('x-role', role) : req;
  };

  const writes = [
    ['post', '/wallets'],
    ['put', `/wallets/${id}`],
    ['delete', `/wallets/${id}`],
    ['post', '/wallets/topup'],
    ['post', '/wallets/debt-repayments/cash'],
    ['post', '/wallets/customer-debt/clearance'],
    ['post', '/wallet-transactions'],
    ['put', `/wallet-transactions/${id}`],
    ['delete', `/wallet-transactions/${id}`],
    ['post', '/payments'],
    ['put', `/payments/${id}`],
    ['delete', `/payments/${id}`],
    ['post', '/refunds'],
    ['put', `/refunds/${id}/approve`],
    ['put', `/refunds/${id}/reject`],
    ['delete', `/refunds/${id}`],
    ['post', '/order-items'],
    ['put', `/order-items/${id}`],
    ['delete', `/order-items/${id}`],
    ['post', '/refund-items'],
    ['put', `/refund-items/${id}`],
    ['delete', `/refund-items/${id}`],
    ['post', '/orders'],
    ['post', `/orders/${id}/items`],
    ['post', `/orders/${id}/receive-cash`],
    ['put', `/orders/${id}/pending`],
    ['put', `/orders/${id}/ready-to-pickup`],
    ['put', `/orders/${id}/done`],
    ['put', `/orders/${id}/received`],
    ['delete', `/orders/${id}`],
  ];
  it.each(writes)('%s %s rejects anonymous and student', async (m, path) => {
    await call(m, path).expect(401);
    await call(m, path, 'STUDENT').expect(403);
  });

  it.each(['ADMIN', 'MANAGER', 'CASHIER', 'STAFF'])(
    'allows %s to top up',
    async (role) => {
      await call('post', '/wallets/topup', role, {
        customerId: id,
        amount: 10000,
      }).expect(200);
    },
  );

  it.each([
    ['get', '/coupons'],
    ['get', `/coupons/${id}`],
    ['get', `/coupons/customer/${id}`],
    ['post', '/coupons'],
    ['put', `/coupons/${id}`],
    ['delete', `/coupons/${id}`],
    ['post', `/coupons/${id}/use/${id}`],
  ])('%s %s is limited to managers and admins', async (m, path) => {
    await call(m, path).expect(401);
    for (const role of ['STUDENT', 'CASHIER', 'STAFF', 'SUPERVISOR']) {
      await call(m, path, role).expect(403);
    }
  });

  it.each(['ADMIN', 'MANAGER'])('allows %s to list coupons', async (role) => {
    await call('get', '/coupons', role).expect(200);
  });

  it('lets only managers and admins approve refunds', async () => {
    await call('put', `/refunds/${id}/approve`, 'CASHIER').expect(403);
    await call('put', `/refunds/${id}/approve`, 'MANAGER').expect(200);
  });

  it.each(['KITCHEN', 'HEAD_CHEF', 'CASHIER'])(
    'allows %s to receive cash on the kitchen screen',
    async (role) => {
      await call('post', `/orders/${id}/receive-cash`, role, {
        amount: 1000,
      }).expect(201);
    },
  );

  it('never accepts a wallet balance from the client', async () => {
    await call('put', `/wallets/${id}`, 'ADMIN', {
      customerId: id,
      balance: 999999,
    }).expect(200);
    expect(walletService.update.mock.calls[0][1]).not.toHaveProperty('balance');
  });

  it('strips client prices and protected order fields', async () => {
    await call('post', '/orders', 'CASHIER', {
      id,
      paymentStatus: 'PAID',
      createdBy: id,
      branchId: id,
      items: [{ productId: id, quantity: 1, unitPrice: 1, productName: 'x' }],
    }).expect(201);
    const dto = orderService.createPosOrder.mock.calls[0][0];
    expect(dto).toMatchObject({ createdBy: userId, branchId: tokenBranch });
    expect(dto).not.toHaveProperty('id');
    expect(dto).not.toHaveProperty('paymentStatus');
    expect(dto.items[0]).not.toHaveProperty('unitPrice');
    expect(dto.items[0]).not.toHaveProperty('productName');
  });

  it('checks ownership when a student cancels an order', async () => {
    await call('put', `/orders/${id}/cancel`, 'STUDENT').expect(200);
    expect(orderService.assertOwnedByUser).toHaveBeenCalledWith(id, userId);
  });
});
