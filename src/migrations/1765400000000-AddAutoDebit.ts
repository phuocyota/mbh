import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAutoDebit1765400000000 implements MigrationInterface {
  name = 'AddAutoDebit1765400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "auto_debit_accounts" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "created_by" varchar NULL,
        "updated_by" varchar NULL,
        "customer_id" uuid NOT NULL,
        "contract_id" varchar(20) NOT NULL UNIQUE,
        "bank_code" varchar(8) NOT NULL,
        "source_number_encrypted" text NOT NULL,
        "source_number_last4" varchar(4) NOT NULL,
        "source_name" varchar(100) NOT NULL,
        "status" varchar(16) NOT NULL,
        "source_id" varchar(100) NULL,
        "epay_request_id" varchar(50) NULL,
        "terms_accepted_at" TIMESTAMPTZ NOT NULL
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_auto_debit_accounts_active_customer"
      ON "auto_debit_accounts" ("customer_id") WHERE "status" = 'ACTIVE'
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "auto_debit_transactions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "created_by" varchar NULL,
        "updated_by" varchar NULL,
        "reference_id" varchar(50) NOT NULL UNIQUE,
        "order_id" uuid NOT NULL,
        "customer_id" uuid NOT NULL,
        "account_id" uuid NOT NULL,
        "amount" numeric(12,2) NOT NULL,
        "status" varchar(16) NOT NULL,
        "error_code" varchar(100) NULL,
        "error_desc" text NULL,
        "checked_at" TIMESTAMPTZ NULL,
        "applied_at" TIMESTAMPTZ NULL
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_auto_debit_transactions_open_order"
      ON "auto_debit_transactions" ("order_id")
      WHERE "status" IN ('PENDING', 'SUCCESS')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "auto_debit_transactions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "auto_debit_accounts"`);
  }
}
