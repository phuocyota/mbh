import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Order } from 'src/entities/order.entity';

@Injectable()
export class OrderNumberService {
  /**
   * Generate next order number by finding the smallest missing number
   * If no numbers are missing, returns the max number + 1
   * Example: If orders have numbers [1, 2, 3, 5, 6], it returns 4
   * If orders have numbers [1, 2, 3], it returns 4
   *
   * Giữ khoá tới khi transaction kết thúc để hai đơn không lấy cùng một số.
   */
  async generateNextOrderNumber(manager: EntityManager): Promise<number> {
    await manager.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('order-number',0))`,
    );

    // Get all existing order numbers sorted
    const orders = await manager
      .getRepository(Order)
      .createQueryBuilder('order')
      .select('order.orderNumber', 'orderNumber')
      .where('order.orderNumber IS NOT NULL')
      .orderBy('order.orderNumber', 'ASC')
      .getRawMany();

    const existingNumbers = orders
      .map((o) => parseInt(o.orderNumber, 10))
      .filter((num) => !isNaN(num))
      .sort((a, b) => a - b);

    if (existingNumbers.length === 0) {
      return 1;
    }

    // Find the first missing number (fill holes)
    for (let i = 1; i <= existingNumbers.length; i++) {
      if (!existingNumbers.includes(i)) {
        return i;
      }
    }

    // If no holes, return max + 1
    return Math.max(...existingNumbers) + 1;
  }
}
