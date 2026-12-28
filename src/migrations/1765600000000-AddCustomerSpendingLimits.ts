import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCustomerSpendingLimits1765600000000 implements MigrationInterface {
  name = 'AddCustomerSpendingLimits1765600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "customers"
      ADD COLUMN IF NOT EXISTS "daily_spending_limit" numeric(12,2) NULL,
      ADD COLUMN IF NOT EXISTS "monthly_spending_limit" numeric(12,2) NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "customers"
      DROP COLUMN IF EXISTS "daily_spending_limit",
      DROP COLUMN IF EXISTS "monthly_spending_limit"
    `);
  }
}
