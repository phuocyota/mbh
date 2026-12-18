import {
  BadGatewayException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomInt } from 'crypto';
import { decryptEpay, encryptEpay, epayTime } from './auto-debit.rules';

const TIMEOUT_MS = 15_000;

export interface EpayResult {
  errorCode: string;
  errorDesc?: string;
  [key: string]: any;
}

@Injectable()
export class AutoDebitGatewayService {
  constructor(private readonly configService: ConfigService) {}

  newReferenceId(): string {
    return `${this.required('AUTO_DEBIT_MERCHANT_CODE')}_${Date.now()}${randomInt(100000, 1000000)}`;
  }

  /** Các hàm 6000-6003 và 6010. Lỗi mạng ném exception: kết quả là không rõ. */
  async send(
    pcode: string,
    referenceId: string,
    data: Record<string, unknown>,
  ): Promise<EpayResult> {
    const response = await this.post({
      reference_id: referenceId,
      pcode,
      data: encryptEpay(data, this.key, this.iv),
    });
    return this.decrypt(response.data);
  }

  /** 6011. Trả null khi EPAY chưa cho biết trạng thái của giao dịch. */
  async queryTransaction(referenceId: string): Promise<EpayResult | null> {
    const response = await this.post({
      request_id: this.newReferenceId(),
      pcode: '6011',
      reference_id: referenceId,
    });
    return response.apiCode === '00' && response.data
      ? this.decrypt(response.data)
      : null;
  }

  decrypt(data: unknown): EpayResult {
    try {
      const result = decryptEpay(String(data), this.key, this.iv);
      return { ...result, errorCode: String(result.errorCode) };
    } catch {
      throw new BadGatewayException('Dữ liệu EPAY không hợp lệ');
    }
  }

  private async post(body: Record<string, unknown>): Promise<any> {
    const url = this.required('AUTO_DEBIT_URL');
    if (
      this.configService.get('NODE_ENV') === 'production' &&
      !url.startsWith('https://')
    ) {
      throw new InternalServerErrorException(
        'AUTO_DEBIT_URL phải dùng HTTPS ở production',
      );
    }
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({
          ...body,
          merchant_code: this.required('AUTO_DEBIT_MERCHANT_CODE'),
          request_time: epayTime(),
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return await response.json();
    } catch {
      throw new BadGatewayException('Không thể kết nối EPAY');
    }
  }

  private get key() {
    return this.required('AUTO_DEBIT_AES_KEY');
  }

  private get iv() {
    return this.required('AUTO_DEBIT_AES_IV');
  }

  private required(name: string): string {
    const value = this.configService.get<string>(name);
    if (!value) {
      throw new InternalServerErrorException(`Thiếu cấu hình ${name}`);
    }
    return value;
  }
}
