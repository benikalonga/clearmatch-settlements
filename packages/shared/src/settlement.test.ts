import { describe, expect, it } from 'vitest';
import { batchDifference, expectedFee, feeVariance, isOverdue, matchLines, parseSalesCsv, payoutSchema } from './settlement';

describe('settlement reconciliation', () => {
  it('computes MDR fees and ignores rounding noise', () => {
    expect(expectedFee(10_000, 'VISA')).toBe(160);
    expect(expectedFee(10_000, 'AMEX')).toBe(290);
    expect(feeVariance(161, 10_000, 'VISA')).toBe(0);
    expect(feeVariance(200, 10_000, 'VISA')).toBe(40);
  });

  it('matches by reference first, then by unique amount in the window', () => {
    const sales = [
      { id: 's1', ref: 'A1', scheme: 'VISA' as const, amount: 5_000, capturedOn: '2026-03-01' },
      { id: 's2', ref: 'A2', scheme: 'VISA' as const, amount: 7_000, capturedOn: '2026-03-02' },
      { id: 's3', ref: 'A3', scheme: 'VISA' as const, amount: 9_000, capturedOn: '2026-02-01' },
    ];
    const r = matchLines(sales, [{ ref: 'A1', amount: 5_000 }, { ref: 'X9', amount: 7_000 }, { ref: 'X8', amount: 9_000 }], '2026-03-04');
    expect(r.matches).toEqual([{ saleId: 's1', lineRef: 'A1', rule: 'REF' }, { saleId: 's2', lineRef: 'X9', rule: 'AMOUNT_DATE' }]);
    expect(r.unmatchedSales).toEqual(['s3']);
    expect(r.unmatchedLines).toEqual(['X8']);
  });

  it('refuses to guess between identical amounts', () => {
    const sales = [
      { id: 's1', ref: 'A1', scheme: 'VISA' as const, amount: 5_000, capturedOn: '2026-03-01' },
      { id: 's2', ref: 'A2', scheme: 'VISA' as const, amount: 5_000, capturedOn: '2026-03-02' },
    ];
    expect(matchLines(sales, [{ ref: 'Z1', amount: 5_000 }], '2026-03-03').matches).toEqual([]);
  });

  it('ties out a batch', () => {
    expect(batchDifference([{ amount: 10_000, fee: 160 }, { amount: 5_000, fee: 85 }], 1_000, 13_755)).toBe(0);
    expect(payoutSchema.safeParse({ id: crypto.randomUUID(), merchant: 'MER_01', payoutDate: '2026-03-03', chargebacks: 0, net: 9_000, lines: [{ ref: 'A', scheme: 'VISA', amount: 10_000, fee: 160 }] }).success).toBe(false);
  });

  it('flags sales past the settlement SLA', () => {
    expect(isOverdue('2026-03-01', '2026-03-04')).toBe(false);
    expect(isOverdue('2026-03-01', '2026-03-05')).toBe(true);
  });

  it('parses pasted sales with per-line errors', () => {
    const r = parseSalesCsv('ref,scheme,amount,date\nA1,visa,50.00,2026-03-01\nA2,diners,10,2026-03-01\nA3,AMEX,x,2026-03-01');
    expect(r.rows).toEqual([{ ref: 'A1', scheme: 'VISA', amount: 5_000, capturedOn: '2026-03-01' }]);
    expect(r.errors).toHaveLength(2);
  });
});
