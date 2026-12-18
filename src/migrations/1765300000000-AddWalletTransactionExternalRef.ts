import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddWalletTransactionExternalRef1765300000000 implements MigrationInterface {
  name = 'AddWalletTransactionExternalRef1765300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "wallet_transactions"
      ADD COLUMN IF NOT EXISTS "external_ref" varchar
    `);
    // Giao dịch MoMo cũ chỉ lưu mã trong note. Nếu từng bị cộng trùng, chỉ dòng
    // đầu tiên nhận mã để không vi phạm ràng buộc; không sửa số dư lịch sử.
    await queryRunner.query(`
      UPDATE "wallet_transactions" wt
      SET "external_ref" = src.ref
      FROM (
        SELECT DISTINCT ON (ref) id, ref
        FROM (
          SELECT id, created_at,
            'MOMO:' || substring(note from '^Nap tien qua MoMo \\(GD: ([^)]+)\\)$') AS ref
          FROM "wallet_transactions"
          WHERE type = 'TOPUP'
        ) parsed
        WHERE ref IS NOT NULL
        ORDER BY ref, created_at, id
      ) src
      WHERE wt.id = src.id AND wt."external_ref" IS NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_wallet_transactions_external_ref"
      ON "wallet_transactions" ("external_ref")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_wallet_transactions_external_ref"`,
    );
    await queryRunner.query(
      `ALTER TABLE "wallet_transactions" DROP COLUMN IF EXISTS "external_ref"`,
    );
  }
}
