import { ApiProperty } from '@nestjs/swagger';
import {
  Equals,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';

/** Ví ZaloPay: xác nhận trong app ZaloPay qua link/QR, không có OTP. */
export const ZALOPAY_BANK_CODE = 'ZALOPAY';

export const AUTO_DEBIT_BANK_CODES = ['970422', ZALOPAY_BANK_CODE];

/** Trang phụ huynh mà app ZaloPay quay về sau khi xác nhận. */
export const ZALOPAY_REDIRECT_URL =
  'https://fe.parent.kidocanteen.kidoedu.vn/bank-link?from=zalopay';

/** Bản điều khoản EPAY hiện hành (Auto Debit_EPAY_TnC_update 221226). */
export const AUTO_DEBIT_TERMS_VERSION = '221226';

/**
 * Phí đăng ký (VNĐ) EPAY/ngân hàng trích một lần ở lần đăng ký đầu tiên,
 * theo Điều 3 bản điều khoản hiện hành. FE phải hiển thị trước khi khách đồng ý.
 */
export const AUTO_DEBIT_REGISTRATION_FEES: Record<string, number> = {
  '970422': 1100,
};

export class RegisterAutoDebitDto {
  @ApiProperty({ enum: AUTO_DEBIT_BANK_CODES, example: '970422' })
  @IsIn(AUTO_DEBIT_BANK_CODES)
  bankCode: string;

  @ApiProperty({ enum: ['0', '1'], description: '0: số tài khoản, 1: số thẻ' })
  @IsIn(['0', '1'])
  cardType: string;

  @ApiProperty({
    description: 'Số tài khoản hoặc số thẻ; với ZaloPay là số điện thoại ví',
  })
  @Matches(/^[0-9A-Za-z]{6,25}$/)
  sourceNumber: string;

  @ApiProperty({ description: 'Tên chủ tài khoản' })
  @IsString()
  @Length(1, 100)
  sourceName: string;

  @ApiProperty({ description: 'Số CCCD của chủ tài khoản' })
  @Matches(/^[0-9A-Za-z]{6,25}$/)
  nationalId: string;

  @ApiProperty({ description: 'Số điện thoại đã đăng ký với ngân hàng' })
  @Matches(/^[0-9]{9,12}$/)
  phoneNumber: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsEmail()
  @MaxLength(100)
  email?: string;

  @ApiProperty({ description: 'Đồng ý điều khoản trích nợ tự động của EPAY' })
  @Equals(true)
  acceptTerms: boolean;
}

export class ConfirmAutoDebitDto {
  @ApiProperty()
  @Matches(/^[0-9A-Za-z]{4,20}$/)
  otp: string;
}
