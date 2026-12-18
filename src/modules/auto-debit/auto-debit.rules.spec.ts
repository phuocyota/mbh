import {
  decryptEpay,
  encryptEpay,
  epayTime,
  interpretFinal,
  interpretSubmit,
} from './auto-debit.rules';

describe('auto debit rules', () => {
  const key = 'k'.repeat(32);
  const iv = 'i'.repeat(16);

  it('round-trips encrypted data and rejects a wrong key', () => {
    const data = { sourceName: 'Nguyễn Văn A', amount: 25000 };
    const encrypted = encryptEpay(data, key, iv);
    expect(decryptEpay(encrypted, key, iv)).toEqual(data);
    expect(() => decryptEpay(encrypted, 'x'.repeat(32), iv)).toThrow();
  });

  it.each(['00', '66', '99', '11', '25', 'unknown'])(
    'never treats submit code %s as final',
    (code) => expect(interpretSubmit(code)).toBe('PENDING'),
  );

  it('treats insufficient balance as rejected', () => {
    expect(interpretSubmit('27')).toBe('FAILED');
  });

  it.each([
    ['00', 'SUCCESS'],
    ['11', 'FAILED'],
    ['27', 'FAILED'],
    ['66', 'PENDING'],
    ['99', 'PENDING'],
    ['unknown', 'PENDING'],
  ])('reads final code %s as %s', (code, outcome) =>
    expect(interpretFinal(code)).toBe(outcome),
  );

  it('formats request time in Vietnam time', () => {
    expect(epayTime(new Date('2026-12-16T18:05:09Z'))).toBe('20261217010509');
  });
});
