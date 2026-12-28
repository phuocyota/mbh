import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAutoDebitTermsVersion1765500000000 implements MigrationInterface {
  name = 'AddAutoDebitTermsVersion1765500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "auto_debit_accounts"
      ADD COLUMN IF NOT EXISTS "terms_version" varchar(20) NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "auto_debit_accounts" DROP COLUMN IF EXISTS "terms_version"`,
    );
  }
}
