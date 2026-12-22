import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomInt } from 'crypto';
import { Repository } from 'typeorm';
import {
  AUTO_DEBIT_ACCOUNT_STATUS,
  AUTO_DEBIT_TRANSACTION_STATUS,
  AutoDebitAccount,
  AutoDebitTransaction,
} from '../../entities';
import { CustomerService } from '../customer/customer.service';
import {
  decryptVietinBankSecret,
  encryptVietinBankSecret,
} from '../vietinbank/vietinbank-secret.crypto';
import {
  AutoDebitGatewayService,
  EpayResult,
} from './auto-debit-gateway.service';
import {
  AUTO_DEBIT_TERMS_VERSION,
  RegisterAutoDebitDto,
} from './dto/auto-debit.dto';

/** OTP hết hạn hoặc sai quá số lần: phải đăng ký lại từ đầu. */
const OTP_DEAD_CODES = ['13', '14'];

@Injectable()
export class AutoDebitAccountService {
  constructor(
    @InjectRepository(AutoDebitAccount)
    private readonly accounts: Repository<AutoDebitAccount>,
    @InjectRepository(AutoDebitTransaction)
    private readonly transactions: Repository<AutoDebitTransaction>,
    private readonly customerService: CustomerService,
    private readonly gateway: AutoDebitGatewayService,
    private readonly configService: ConfigService,
  ) {}

  findActive(customerId: string): Promise<AutoDebitAccount | null> {
    return this.accounts.findOne({
      where: { customerId, status: AUTO_DEBIT_ACCOUNT_STATUS.ACTIVE },
    });
  }

  decryptSourceNumber(account: AutoDebitAccount): string {
    return decryptVietinBankSecret(
      JSON.parse(account.sourceNumberEncrypted),
      this.dataKey(),
    );
  }

  async getMine(userId: string) {
    const account = await this.findActive(await this.customerId(userId));
    return account ? this.toView(account) : null;
  }

  async register(userId: string, dto: RegisterAutoDebitDto) {
    const customerId = await this.customerId(userId);
    if (await this.findActive(customerId)) {
      throw new BadRequestException('Đã có tài khoản liên kết, hãy huỷ trước');
    }

    const account = await this.accounts.save(
      this.accounts.create({
        customerId,
        contractId: `KD${Date.now()}${randomInt(1000, 10000)}`,
        bankCode: dto.bankCode,
        sourceNumberEncrypted: JSON.stringify(
          encryptVietinBankSecret(dto.sourceNumber, this.dataKey()),
        ),
        sourceNumberLast4: dto.sourceNumber.slice(-4),
        sourceName: dto.sourceName,
        status: AUTO_DEBIT_ACCOUNT_STATUS.PENDING_OTP,
        termsAcceptedAt: new Date(),
        termsVersion: AUTO_DEBIT_TERMS_VERSION,
        createdBy: userId,
      }),
    );

    const result = await this.gateway.send(
      '6000',
      this.gateway.newReferenceId(),
      {
        bank_cd: dto.bankCode,
        contract_id: account.contractId,
        cusType: '1',
        nationalId: dto.nationalId,
        sourceNumber: dto.sourceNumber,
        sourceName: dto.sourceName,
        phoneNumber: dto.phoneNumber,
        // Bắt buộc theo tài liệu nhưng chỉ Shinhan áp dụng.
        expiryDate: `${new Date().getFullYear() + 10}1231`,
        email: dto.email,
        cardType: dto.cardType,
      },
    );
    if (result.errorCode !== '00') {
      await this.accounts.update(account.id, {
        status: AUTO_DEBIT_ACCOUNT_STATUS.FAILED,
      });
      this.reject(result);
    }

    if (!this.needsOtp(result)) {
      return this.activate(account, result);
    }
    account.epayRequestId = this.requireField(result, 'requestId');
    await this.accounts.save(account);
    return this.toView(account, result);
  }

  async confirmRegister(userId: string, id: string, otp: string) {
    const account = await this.findOwned(
      userId,
      id,
      AUTO_DEBIT_ACCOUNT_STATUS.PENDING_OTP,
    );
    const result = await this.confirmOtp('6001', account, otp);
    if (OTP_DEAD_CODES.includes(result.errorCode)) {
      await this.accounts.update(account.id, {
        status: AUTO_DEBIT_ACCOUNT_STATUS.FAILED,
      });
    }
    if (result.errorCode !== '00') this.reject(result);
    return this.activate(account, result);
  }

  async cancel(userId: string, id: string) {
    const account = await this.findOwned(
      userId,
      id,
      AUTO_DEBIT_ACCOUNT_STATUS.ACTIVE,
    );
    const pending = await this.transactions.exists({
      where: {
        accountId: account.id,
        status: AUTO_DEBIT_TRANSACTION_STATUS.PENDING,
      },
    });
    if (pending) {
      throw new BadRequestException('Còn giao dịch trích nợ đang chờ kết quả');
    }

    const result = await this.gateway.send(
      '6002',
      this.gateway.newReferenceId(),
      {
        bank_cd: account.bankCode,
        contract_id: account.contractId,
        sourceId: account.sourceId,
      },
    );
    if (result.errorCode !== '00') this.reject(result);
    if (!this.needsOtp(result)) return this.markCancelled(account);

    account.epayRequestId = this.requireField(result, 'requestId');
    await this.accounts.save(account);
    return this.toView(account, result);
  }

  async confirmCancel(userId: string, id: string, otp: string) {
    const account = await this.findOwned(
      userId,
      id,
      AUTO_DEBIT_ACCOUNT_STATUS.ACTIVE,
    );
    const result = await this.confirmOtp('6003', account, otp);
    if (result.errorCode !== '00') this.reject(result);
    return this.markCancelled(account);
  }

  private confirmOtp(pcode: string, account: AutoDebitAccount, otp: string) {
    if (!account.epayRequestId) {
      throw new BadRequestException('Không có yêu cầu nào đang chờ OTP');
    }
    return this.gateway.send(pcode, this.gateway.newReferenceId(), {
      bank_cd: account.bankCode,
      contract_id: account.contractId,
      requestId: account.epayRequestId,
      otpRequest: otp,
    });
  }

  private async activate(account: AutoDebitAccount, result: EpayResult) {
    account.sourceId = this.requireField(result, 'sourceId');
    account.epayRequestId = null;
    account.status = AUTO_DEBIT_ACCOUNT_STATUS.ACTIVE;
    return this.toView(await this.accounts.save(account));
  }

  private async markCancelled(account: AutoDebitAccount) {
    account.epayRequestId = null;
    account.status = AUTO_DEBIT_ACCOUNT_STATUS.CANCELLED;
    return this.toView(await this.accounts.save(account));
  }

  private async findOwned(userId: string, id: string, status: string) {
    const account = await this.accounts.findOne({
      where: { id, customerId: await this.customerId(userId), status },
    });
    if (!account) {
      throw new NotFoundException('Không tìm thấy tài khoản liên kết');
    }
    return account;
  }

  private async customerId(userId: string): Promise<string> {
    const customer = await this.customerService.findByUserId(userId);
    if (!customer) {
      throw new NotFoundException('Customer not found for this user');
    }
    return customer.id;
  }

  private needsOtp(result: EpayResult): boolean {
    return String(result.otp_confirm) !== 'false';
  }

  private requireField(result: EpayResult, field: string): string {
    if (!result[field]) {
      throw new InternalServerErrorException(`EPAY không trả về ${field}`);
    }
    return String(result[field]);
  }

  private reject(result: EpayResult): never {
    throw new BadRequestException(
      `EPAY ${result.errorCode}: ${result.errorDesc || 'Yêu cầu bị từ chối'}`,
    );
  }

  private dataKey(): Buffer {
    const key = Buffer.from(
      this.configService.get<string>('AUTO_DEBIT_DATA_KEY') || '',
      'base64',
    );
    if (key.length !== 32) {
      throw new InternalServerErrorException(
        'AUTO_DEBIT_DATA_KEY phải là khoá 32 byte dạng base64',
      );
    }
    return key;
  }

  private toView(account: AutoDebitAccount, otp?: EpayResult) {
    return {
      id: account.id,
      bankCode: account.bankCode,
      sourceNumberLast4: account.sourceNumberLast4,
      sourceName: account.sourceName,
      status: account.status,
      otpRequired: Boolean(otp),
      otpExpiresInSeconds: otp?.otp_expired ? Number(otp.otp_expired) : null,
      otpTryTimes: otp?.try_times ? Number(otp.try_times) : null,
    };
  }
}
