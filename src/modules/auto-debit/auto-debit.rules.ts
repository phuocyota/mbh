import { createCipheriv, createDecipheriv } from 'crypto';

export type DebitOutcome = 'SUCCESS' | 'FAILED' | 'PENDING';

/** Các mã EPAY từ chối chắc chắn, tiền chưa bị trừ. */
const REJECTED_CODES = new Set(
  '01 02 03 04 05 06 10 12 17 19 24 26 27 28 31 33 34 37 38 43'.split(' '),
);

/**
 * Kết quả của 6010: 00 chỉ có nghĩa EPAY đã nhận lệnh. Mã lạ, 11 (không rõ
 * nguyên nhân) và 25 (trùng mã) đều phải tra 6011, không được coi là thất bại.
 */
export function interpretSubmit(code: string): DebitOutcome {
  return REJECTED_CODES.has(code) ? 'FAILED' : 'PENDING';
}

/** Trạng thái cuối trong data của 6011; tại đây 11 là thất bại. */
export function interpretFinal(code: string): DebitOutcome {
  if (code === '00') return 'SUCCESS';
  return code === '11' || REJECTED_CODES.has(code) ? 'FAILED' : 'PENDING';
}

/** Tài liệu EPAY không ghi mode/encoding: giả định AES-256-CBC, PKCS7, base64. */
export function encryptEpay(data: unknown, key: string, iv: string): string {
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([
    cipher.update(JSON.stringify(data), 'utf8'),
    cipher.final(),
  ]).toString('base64');
}

export function decryptEpay(
  data: string,
  key: string,
  iv: string,
): Record<string, any> {
  const decipher = createDecipheriv('aes-256-cbc', key, iv);
  return JSON.parse(
    Buffer.concat([
      decipher.update(Buffer.from(data, 'base64')),
      decipher.final(),
    ]).toString('utf8'),
  );
}

/** yyyyMMddHHmmss theo giờ Việt Nam. */
export function epayTime(now = new Date()): string {
  return new Date(now.getTime() + 7 * 3_600_000)
    .toISOString()
    .replace(/\D/g, '')
    .slice(0, 14);
}
