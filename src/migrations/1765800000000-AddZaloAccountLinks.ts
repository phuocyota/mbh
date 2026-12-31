import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddZaloAccountLinks1765800000000 implements MigrationInterface {
  name = 'AddZaloAccountLinks1765800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "zalo_account_links" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "created_by" varchar NULL,
        "updated_by" varchar NULL,
        "zalo_user_id" varchar(64) NOT NULL,
        "user_id" uuid NOT NULL,
        "password_mark" varchar(64) NOT NULL
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_zalo_account_links_zalo_user"
      ON "zalo_account_links" ("zalo_user_id", "user_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "zalo_account_links"');
  }
}
