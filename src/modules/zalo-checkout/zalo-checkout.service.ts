import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import * as crypto from 'crypto';
import { IsNull, Not, Repository } from 'typeorm';
import {
  ORDER_PAYMENT_STATUS,
  ORDER_STATUS,
  PAYMENT_METHOD,
} from '../../common/constant/constant';
import { Order } from '../../entities';
import { OrderService } from '../orders/order.service';

const REPORT_INTERVAL_MS = 15_000;
const REQUEST_TIMEOUT_MS = 10_000;
const ZALO_RESULT_SUCCESS = 1;

/** Đơn tiền mặt đặt trong Zalo Mini App (COD): thu ngân thu xong thì báo Zalo. */
@Injectable()
export class ZaloCheckoutService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ZaloCheckoutService.name);
  private readonly appId: string;
  private readonly privateKey: string;
  private readonly codMethod: string;
  private timer?: NodeJS.Timeout;
  private reporting = false;

  constructor(
    configService: ConfigService,
    @InjectRepository(Order)
    private readonly orders: Repository<Order>,
    private readonly orderService: OrderService,
  ) {
    this.appId = configService.get<string>('ZALO_MINI_APP_ID') || '';
    this.privateKey =
      configService.get<string>('ZALO_CHECKOUT_PRIVATE_KEY') || '';
    this.codMethod =
      configService.get<string>('ZALO_CHECKOUT_COD_METHOD') || 'COD';
  }

  onModuleInit() {
    if (!this.appId || !this.privateKey) return;
    // PM2 chạy nhiều tiến trình: chỉ tiến trình đầu quét để không báo Zalo trùng.
    if ((process.env.NODE_APP_INSTANCE ?? '0') !== '0') return;
    this.timer = setInterval(
      () => void this.reportCollectedOrders(),
      REPORT_INTERVAL_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Tham số cho CheckoutSDK.createOrder; Mini App phải truyền nguyên vẹn. */
  async createCodParams(orderId: string, userId: string) {
    this.assertReady();
    await this.orderService.assertOwnedByUser(orderId, userId);
    const order = (await this.orderService.getOrderWithItems(orderId))!;
    if (
      order.paymentMethod !== PAYMENT_METHOD.CASH ||
      order.paymentStatus !== ORDER_PAYMENT_STATUS.UNPAID ||
      order.status !== ORDER_STATUS.PENDING_PAYMENT
    ) {
      throw new BadRequestException('Đơn không ở trạng thái chờ thu tiền mặt');
    }

    const params = {
      amount: Number(order.totalAmount),
      desc: `Thanh toan don hang ${order.orderCode}`,
      extradata: JSON.stringify({ orderId }),
      item: order.items.map((item) => ({
        id: item.productId,
        name: item.productName,
        quantity: item.quantity,
        amount: Number(item.totalAmount),
      })),
      method: JSON.stringify({ id: this.codMethod, isCustom: false }),
    };
    // Các khoá đã theo thứ tự từ điển như Zalo yêu cầu.
    const mac = this.sign(
      `amount=${params.amount}&desc=${params.desc}&extradata=${params.extradata}` +
        `&item=${JSON.stringify(params.item)}&method=${params.method}`,
    );
    return { ...params, mac };
  }

  async linkOrder(orderId: string, userId: string, zaloOrderId: string) {
    await this.orderService.assertOwnedByUser(orderId, userId);
    const order = await this.orderService.findOrderByIdOrThrow(orderId);
    if (order.zaloOrderId === zaloOrderId) return { orderId, zaloOrderId };
    if (order.paymentMethod !== PAYMENT_METHOD.CASH || order.zaloReportedAt) {
      throw new BadRequestException('Không thể gắn mã đơn Zalo cho đơn này');
    }
    if (await this.orders.exists({ where: { zaloOrderId } })) {
      throw new BadRequestException('Mã đơn Zalo đã gắn với đơn khác');
    }
    await this.orders.update(orderId, { zaloOrderId });
    return { orderId, zaloOrderId };
  }

  /** Zalo báo khách đã chọn COD; phải trả returnCode 1 thì khách mới xong bước. */
  processNotify(body: any) {
    const { appId, orderId, method } = body?.data ?? {};
    const expected = this.sign(
      `appId=${appId}&orderId=${orderId}&method=${method}`,
    );
    if (
      !this.privateKey ||
      String(appId) !== this.appId ||
      !this.isSameMac(body?.mac, expected)
    ) {
      this.logger.warn('Notify Zalo Checkout không hợp lệ');
      return { returnCode: -1, returnMessage: 'Invalid request' };
    }
    this.logger.log(`Zalo ghi nhận đơn ${orderId} chọn ${method}`);
    return { returnCode: 1, returnMessage: 'Success' };
  }

  /** Quét thay vì gọi ngay lúc thu tiền: Zalo lỗi không ảnh hưởng thu ngân và tự gửi lại. */
  async reportCollectedOrders() {
    if (this.reporting) return;
    this.reporting = true;
    try {
      const collected = await this.orders.find({
        select: { id: true, zaloOrderId: true },
        where: {
          zaloOrderId: Not(IsNull()),
          zaloReportedAt: IsNull(),
          paymentStatus: ORDER_PAYMENT_STATUS.PAID,
        },
        order: { paidAt: 'DESC' },
        take: 20,
      });
      for (const order of collected) await this.report(order);
    } catch (error) {
      this.logger.error('Quét đơn cần báo Zalo thất bại', error);
    } finally {
      this.reporting = false;
    }
  }

  private async report(order: Order) {
    try {
      const body = {
        appId: this.appId,
        orderId: order.zaloOrderId,
        resultCode: ZALO_RESULT_SUCCESS,
      };
      const response = await fetch(
        `https://payment-mini.zalo.me/api/transaction/${this.appId}/cod-callback-payment`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...body,
            mac: this.sign(
              `appId=${body.appId}&orderId=${body.orderId}&resultCode=${body.resultCode}&privateKey=${this.privateKey}`,
            ),
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
      const result = await response.json();
      if (result?.err !== 0) {
        throw new Error(`${result?.err} ${result?.msg}`);
      }
      await this.orders.update(order.id, { zaloReportedAt: new Date() });
    } catch (error) {
      this.logger.warn(
        `Chưa báo được Zalo đơn ${order.id}: ${(error as Error).message}`,
      );
    }
  }

  private assertReady() {
    if (!this.appId || !this.privateKey) {
      throw new InternalServerErrorException(
        'Missing ZALO_MINI_APP_ID or ZALO_CHECKOUT_PRIVATE_KEY',
      );
    }
  }

  private sign(data: string): string {
    return crypto
      .createHmac('sha256', this.privateKey)
      .update(data)
      .digest('hex');
  }

  private isSameMac(mac: unknown, expected: string): boolean {
    const actual = Buffer.from(String(mac));
    const wanted = Buffer.from(expected);
    return (
      actual.length === wanted.length && crypto.timingSafeEqual(actual, wanted)
    );
  }
}
