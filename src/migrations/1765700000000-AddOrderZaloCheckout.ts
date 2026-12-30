import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddOrderZaloCheckout1765700000000 implements MigrationInterface {
  name = 'AddOrderZaloCheckout1765700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "orders"
      ADD COLUMN IF NOT EXISTS "zalo_order_id" varchar NULL,
      ADD COLUMN IF NOT EXISTS "zalo_reported_at" timestamp NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_orders_zalo_order_id"
      ON "orders" ("zalo_order_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "UQ_orders_zalo_order_id"');
    await queryRunner.query(`
      ALTER TABLE "orders"
      DROP COLUMN IF EXISTS "zalo_reported_at",
      DROP COLUMN IF EXISTS "zalo_order_id"
    `);
  }
}
