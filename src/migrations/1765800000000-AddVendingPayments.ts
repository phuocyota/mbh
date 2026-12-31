import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVendingPayments1765800000000 implements MigrationInterface {
  name = 'AddVendingPayments1765800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "vending_machines"
      ADD COLUMN IF NOT EXISTS "secret_hash" varchar(64) NULL
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "vending_payments" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "created_by" varchar NULL,
        "updated_by" varchar NULL,
        "machine_id" uuid NOT NULL,
        "request_id" varchar(64) NOT NULL,
        "card_id" varchar(64) NOT NULL,
        "amount" int NOT NULL,
        "paid" boolean NOT NULL DEFAULT false,
        "reason" varchar NULL,
        "order_id" uuid NULL,
        CONSTRAINT "UQ_vending_payments_machine_request"
          UNIQUE ("machine_id", "request_id")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "vending_payments"`);
    await queryRunner.query(
      `ALTER TABLE "vending_machines" DROP COLUMN IF EXISTS "secret_hash"`,
    );
  }
}
