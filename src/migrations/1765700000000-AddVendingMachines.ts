import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVendingMachines1765700000000 implements MigrationInterface {
  name = 'AddVendingMachines1765700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "vending_machines" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "created_by" varchar NULL,
        "updated_by" varchar NULL,
        "code" varchar(50) NOT NULL,
        "name" varchar NOT NULL,
        "branch_id" uuid NOT NULL,
        "location" varchar NULL,
        "serial_number" varchar NULL,
        "model" varchar NULL,
        "status" varchar(16) NOT NULL DEFAULT 'ACTIVE',
        CONSTRAINT "UQ_vending_machines_code" UNIQUE ("code"),
        CONSTRAINT "FK_vending_machines_branch"
          FOREIGN KEY ("branch_id") REFERENCES "branches"("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_vending_machines_branch_id"
      ON "vending_machines" ("branch_id")
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "vending_slots" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "created_by" varchar NULL,
        "updated_by" varchar NULL,
        "machine_id" uuid NOT NULL,
        "shelf" varchar(20) NOT NULL,
        "code" varchar(20) NOT NULL,
        "sort_order" int NOT NULL,
        "product_id" uuid NULL,
        "quantity" int NOT NULL DEFAULT 0,
        "capacity" int NOT NULL DEFAULT 10,
        "low_threshold" int NOT NULL DEFAULT 2,
        "active" boolean NOT NULL DEFAULT true,
        CONSTRAINT "UQ_vending_slots_machine_code" UNIQUE ("machine_id", "code"),
        CONSTRAINT "FK_vending_slots_machine"
          FOREIGN KEY ("machine_id") REFERENCES "vending_machines"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_vending_slots_product"
          FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "vending_slots"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "vending_machines"`);
  }
}
