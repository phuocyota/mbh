import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Cart, CartItem, Customer, WalletTransaction } from '../../entities';
import { OrderService } from '../orders/order.service';
import { AutoDebitPaymentService } from '../orders/auto-debit-payment.service';
import { CompleteCartDto } from './dto/complete-cart.dto';
import { ProductService } from '../products/product.service';
import { CustomerService } from '../customer/customer.service';
import { assertWithinSpendingLimit } from '../wallet/spending-limit';
import {
  CART_NEXT_ACTION,
  ORDER_STATUS,
  ORDER_TYPE,
  PAYMENT_METHOD,
  WALLET_TRANSACTION_REF_TYPE,
  WALLET_TRANSACTION_TYPE,
} from '../../common/constant/constant';

@Injectable()
export class CartService {
  constructor(
    @InjectRepository(Cart)
    private cartRepository: Repository<Cart>,
    @InjectRepository(CartItem)
    private cartItemRepository: Repository<CartItem>,
    private productService: ProductService,
    private customerService: CustomerService,
    private orderService: OrderService,
    private autoDebitPaymentService: AutoDebitPaymentService,
  ) {}

  async getOrCreateCart(
    customerId?: string,
    sessionId?: string,
    branchId?: string,
    userId?: string,
  ): Promise<Cart> {
    if (userId && !branchId) {
      throw new BadRequestException(
        'Branch ID is required in authentication token',
      );
    }

    let cart: Cart | null = null;
    let resolvedCustomerId = customerId;

    // If userId provided, find customer by userId
    if (userId && !customerId) {
      const customer = await this.customerService.findByUserId(userId);
      if (customer) {
        resolvedCustomerId = customer.id;
      }
    }

    if (resolvedCustomerId) {
      cart = await this.cartRepository.findOne({
        where: { customerId: resolvedCustomerId },
        relations: ['items', 'items.product'],
      });
    } else if (sessionId) {
      cart = await this.cartRepository.findOne({
        where: { sessionId },
        relations: ['items', 'items.product'],
      });
    }

    if (!cart) {
      cart = this.cartRepository.create({
        customerId: resolvedCustomerId,
        sessionId,
        branchId,
        totalAmount: 0,
        itemCount: 0,
      });
      await this.cartRepository.save(cart);
    } else if (userId && branchId && cart.branchId !== branchId) {
      cart.branchId = branchId;
      await this.cartRepository.save(cart);
    }

    return cart;
  }

  async getMyCart(userId: string, branchId?: string): Promise<Cart> {
    const cart = await this.getOrCreateCart(
      undefined,
      undefined,
      branchId,
      userId,
    );
    return this.getCart(cart.id);
  }

  async addItem(
    cartId: string,
    productId: string,
    quantity: number,
    note?: string,
  ): Promise<CartItem> {
    const cart = await this.cartRepository.findOne({
      where: { id: cartId },
      relations: ['items'],
    });
    if (!cart) {
      throw new NotFoundException('Cart not found');
    }

    const product = await this.productService.findOne(productId);
    if (!product.isActive) {
      throw new BadRequestException(`Product ${product.name} is not available`);
    }

    // Check if item already exists in cart
    let cartItem = await this.cartItemRepository.findOne({
      where: { cartId, productId },
    });

    if (cartItem) {
      cartItem.quantity += quantity;
      cartItem.subtotal = cartItem.quantity * cartItem.unitPrice;
      await this.cartItemRepository.save(cartItem);
    } else {
      cartItem = this.cartItemRepository.create({
        cartId,
        productId,
        productName: product.name,
        unitPrice: product.price,
        quantity,
        subtotal: product.price * quantity,
        note,
      });
      await this.cartItemRepository.save(cartItem);
    }

    await this.recalculateCartTotals(cartId);

    return cartItem;
  }

  async updateItemQuantity(
    cartId: string,
    cartItemId: string,
    quantity: number,
    note?: string,
  ): Promise<CartItem> {
    const cartItem = await this.cartItemRepository.findOne({
      where: { id: cartItemId, cartId },
    });
    if (!cartItem) {
      throw new NotFoundException('Cart item not found');
    }

    if (quantity <= 0) {
      await this.cartItemRepository.remove(cartItem);
    } else {
      cartItem.quantity = quantity;
      cartItem.subtotal = cartItem.unitPrice * quantity;
      if (note !== undefined) {
        cartItem.note = note;
      }
      await this.cartItemRepository.save(cartItem);
    }

    await this.recalculateCartTotals(cartItem.cartId);

    return cartItem;
  }

  async removeItem(cartId: string, cartItemId: string): Promise<void> {
    const cartItem = await this.cartItemRepository.findOne({
      where: { id: cartItemId, cartId },
    });
    if (!cartItem) {
      throw new NotFoundException('Cart item not found');
    }

    await this.cartItemRepository.remove(cartItem);
    await this.recalculateCartTotals(cartItem.cartId);
  }

  async clearCart(cartId: string): Promise<void> {
    const cart = await this.cartRepository.findOne({ where: { id: cartId } });
    if (!cart) {
      throw new NotFoundException('Cart not found');
    }

    await this.cartItemRepository.delete({ cartId });

    cart.totalAmount = 0;
    cart.itemCount = 0;
    await this.cartRepository.save(cart);
  }

  async completeCart(
    userId: string,
    dto: CompleteCartDto,
    role?: string,
    branchId?: string,
  ) {
    if (!userId) {
      throw new BadRequestException('User is required');
    }

    const cart = await this.getOrCreateCart(
      undefined,
      undefined,
      branchId,
      userId,
    );
    const cartWithItems = await this.claimCart(cart.id);
    let orderId: string | undefined;

    try {
      return await this.checkoutClaimedCart(
        cartWithItems,
        userId,
        dto,
        role,
        branchId,
        (id) => (orderId = id),
      );
    } catch (error) {
      // Đã trừ ví thì giữ giỏ rỗng, để lần thử lại không trừ tiền lần nữa.
      if (!orderId || !(await this.isWalletCharged(orderId))) {
        await this.restoreCart(cartWithItems);
      }
      throw error;
    }
  }

  /** Khoá giỏ và lấy hết món ra trước khi thu tiền: mỗi giỏ chỉ thanh toán một lần. */
  private async claimCart(cartId: string): Promise<Cart> {
    return this.cartRepository.manager.transaction(async (manager) => {
      const cart = await manager.findOne(Cart, {
        where: { id: cartId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!cart) {
        throw new NotFoundException('Cart not found');
      }

      const items = await manager.find(CartItem, { where: { cartId } });
      if (!items.length) {
        throw new BadRequestException('Cart is empty');
      }

      await manager.delete(CartItem, { id: In(items.map((item) => item.id)) });
      await manager.update(Cart, cartId, { totalAmount: 0, itemCount: 0 });
      return { ...cart, items };
    });
  }

  private async restoreCart(cart: Cart): Promise<void> {
    await this.cartItemRepository.insert(cart.items);
    await this.recalculateCartTotals(cart.id);
  }

  private async isWalletCharged(orderId: string): Promise<boolean> {
    return this.cartRepository.manager.exists(WalletTransaction, {
      where: {
        refType: WALLET_TRANSACTION_REF_TYPE.ORDER,
        refId: orderId,
        type: WALLET_TRANSACTION_TYPE.PAYMENT,
      },
    });
  }

  private async checkoutClaimedCart(
    cartWithItems: Cart,
    userId: string,
    dto: CompleteCartDto,
    role: string | undefined,
    branchId: string | undefined,
    onOrderCreated: (orderId: string) => void,
  ) {
    const totalAmount = Number(cartWithItems.totalAmount);
    const paymentMethod = dto.paymentMethod ?? PAYMENT_METHOD.WALLET;

    // Kiểm tra trước để không để lại đơn treo; lúc trừ tiền sẽ kiểm tra lại.
    if (paymentMethod === PAYMENT_METHOD.WALLET && cartWithItems.customerId) {
      const { manager } = this.cartRepository;
      await assertWithinSpendingLimit(
        manager,
        await manager.findOne(Customer, {
          where: { id: cartWithItems.customerId },
        }),
        totalAmount,
      );
    }

    const order = await this.orderService.createOrder({
      branchId,
      posDeviceId: dto.posDeviceId || undefined,
      customerId: cartWithItems.customerId,
      cashierId: role === 'STUDENT' || role === 'CUSTOMER' ? null : userId,
      orderType: dto.orderType ?? ORDER_TYPE.TAKEAWAY,
      paymentMethod,
      note: dto.note,
      items: cartWithItems.items.map((item) => ({
        productId: item.productId,
        productName: item.productName,
        unitPrice: Number(item.unitPrice),
        quantity: item.quantity,
        discountAmount: 0,
      })),
    });
    if (!order) {
      throw new BadRequestException('Could not create order from cart');
    }
    onOrderCreated(order.id);

    if (
      paymentMethod === PAYMENT_METHOD.CASH ||
      paymentMethod === PAYMENT_METHOD.MOMO
    ) {
      const waitingOrder = await this.orderService.updateStatus(
        order.id,
        ORDER_STATUS.PENDING_PAYMENT,
        userId,
      );

      return {
        order: waitingOrder,
        payment: null,
        nextAction: CART_NEXT_ACTION.WAITING_FOR_CASHIER_PAYMENT,
      };
    }

    if (paymentMethod === PAYMENT_METHOD.WALLET && cartWithItems.customerId) {
      const debited = await this.autoDebitPaymentService.payOrder(
        order.id,
        cartWithItems.customerId,
        userId,
      );
      if (debited) {
        const nextActions: Record<string, string> = {
          SUCCESS: CART_NEXT_ACTION.WAITING_FOR_PREPARATION,
          FAILED: CART_NEXT_ACTION.WAITING_FOR_CASHIER_PAYMENT,
        };
        return {
          order: debited,
          payment: null,
          nextAction:
            nextActions[debited.autoDebit.status] ??
            CART_NEXT_ACTION.WAITING_FOR_AUTO_DEBIT,
        };
      }
    }

    const payment = await this.orderService.processPayment(order.id, {
      method: paymentMethod,
      amount: totalAmount,
      customerId: cartWithItems.customerId,
      createdBy: userId,
    });

    const preparingOrder = await this.orderService.updateStatus(
      order.id,
      ORDER_STATUS.PREPARING,
      userId,
    );

    return {
      order: preparingOrder,
      payment,
      nextAction: CART_NEXT_ACTION.WAITING_FOR_PREPARATION,
    };
  }

  async getCart(cartId: string): Promise<Cart> {
    const cart = await this.cartRepository.findOne({
      where: { id: cartId },
      relations: ['items', 'items.product'],
    });
    if (!cart) {
      throw new NotFoundException('Cart not found');
    }
    return cart;
  }

  private async recalculateCartTotals(cartId: string): Promise<void> {
    const items = await this.cartItemRepository.find({ where: { cartId } });
    const totalAmount = items.reduce(
      (sum, item) => sum + Number(item.subtotal),
      0,
    );
    const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);

    await this.cartRepository.update(cartId, {
      totalAmount,
      itemCount,
    });
  }
}
