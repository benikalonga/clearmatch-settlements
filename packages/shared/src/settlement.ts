import { z } from 'zod';
import { applyBps } from './money';
import { codeSchema, idSchema, isoDateSchema } from './sync';

export const SCHEMES = ['VISA', 'MASTERCARD', 'AMEX', 'WALLET'] as const;
export type Scheme = (typeof SCHEMES)[number];

/** Merchant discount rate (bps) plus a fixed fee per transaction, in minor units. */
export const MDR: Record<Scheme, { bps: number; fixed: number }> = {
  VISA: { bps: 150, fixed: 10 },
  MASTERCARD: { bps: 160, fixed: 10 },
  AMEX: { bps: 290, fixed: 0 },
  WALLET: { bps: 100, fixed: 5 },
};
/** Fee differences up to this many minor units are rounding, not a variance. */
export const FEE_TOLERANCE = 2;
/** Expected settlement: sales should be paid out within this many days. */
export const SETTLEMENT_SLA_DAYS = 3;
/** Amount+date matching looks back this many days from the payout date. */
export const MATCH_WINDOW_DAYS = 5;

export const expectedFee = (amount: number, scheme: Scheme) => applyBps(amount, MDR[scheme].bps) + MDR[scheme].fixed;
export const feeVariance = (charged: number, amount: number, scheme: Scheme) => {
  const diff = charged - expectedFee(amount, scheme);
  return Math.abs(diff) <= FEE_TOLERANCE ? 0 : diff;
};

export interface SaleRef { id: string; ref: string; scheme: Scheme; amount: number; capturedOn: string }
export interface LineRef { ref: string; amount: number }
export interface Match { saleId: string; lineRef: string; rule: 'REF' | 'AMOUNT_DATE' }

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/**
 * Two-pass matching. Pass 1: exact reference and amount. Pass 2: same amount, captured inside the
 * look-back window, and only when exactly one open sale and one open line qualify (no guessing).
 */
export function matchLines(sales: SaleRef[], lines: LineRef[], payoutDate: string, windowDays = MATCH_WINDOW_DAYS) {
  const matches: Match[] = [];
  const openSales = new Map(sales.map((s) => [s.id, s]));
  const openLines = new Map(lines.map((l) => [l.ref, l]));
  for (const l of lines) {
    const s = [...openSales.values()].find((x) => x.ref === l.ref && x.amount === l.amount);
    if (s) { matches.push({ saleId: s.id, lineRef: l.ref, rule: 'REF' }); openSales.delete(s.id); openLines.delete(l.ref); }
  }
  for (const l of [...openLines.values()]) {
    const inWindow = (x: SaleRef) => x.amount === l.amount && days(x.capturedOn, payoutDate) >= 0 && days(x.capturedOn, payoutDate) <= windowDays;
    const candidates = [...openSales.values()].filter(inWindow);
    const rivals = [...openLines.values()].filter((o) => o.amount === l.amount);
    if (candidates.length === 1 && rivals.length === 1) {
      matches.push({ saleId: candidates[0]!.id, lineRef: l.ref, rule: 'AMOUNT_DATE' });
      openSales.delete(candidates[0]!.id);
      openLines.delete(l.ref);
    }
  }
  return { matches, unmatchedSales: [...openSales.keys()], unmatchedLines: [...openLines.keys()] };
}

/** Net = gross − fees − chargebacks; returns the difference against the stated net (0 when it ties out). */
export function batchDifference(lines: Array<{ amount: number; fee: number }>, chargebacks: number, net: number): number {
  const gross = lines.reduce((s, l) => s + l.amount, 0);
  const fees = lines.reduce((s, l) => s + l.fee, 0);
  return gross - fees - chargebacks - net;
}

export const isOverdue = (capturedOn: string, asOf: string) => days(capturedOn, asOf) > SETTLEMENT_SLA_DAYS;

/** Parse "REF,SCHEME,AMOUNT,DATE" lines pasted from an export. Bad lines are returned with their error. */
export function parseSalesCsv(text: string): { rows: Array<Omit<SaleRef, 'id'>>; errors: string[] } {
  const rows: Array<Omit<SaleRef, 'id'>> = [];
  const errors: string[] = [];
  text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((line, i) => {
    if (i === 0 && /^ref/i.test(line)) return;
    const [ref, scheme, amount, date] = line.split(/[,;\t]/).map((x) => x.trim());
    const minor = Math.round(Number(amount) * 100);
    if (!ref || !/^[A-Z0-9_-]{1,40}$/i.test(ref)) errors.push(`line ${i + 1}: bad reference`);
    else if (!SCHEMES.includes(scheme?.toUpperCase() as Scheme)) errors.push(`line ${i + 1}: unknown scheme ${scheme}`);
    else if (!Number.isFinite(minor) || minor <= 0) errors.push(`line ${i + 1}: bad amount`);
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) errors.push(`line ${i + 1}: date must be YYYY-MM-DD`);
    else rows.push({ ref: ref.toUpperCase(), scheme: scheme!.toUpperCase() as Scheme, amount: minor, capturedOn: date! });
  });
  return { rows, errors };
}

const refSchema = z.string().regex(/^[A-Z0-9_-]{1,40}$/);
export const importSalesSchema = z.object({
  merchant: codeSchema,
  sales: z.array(z.object({ id: idSchema, ref: refSchema, scheme: z.enum(SCHEMES), amount: z.number().int().positive(), capturedOn: isoDateSchema })).min(1).max(500),
});
export const payoutSchema = z.object({
  id: idSchema, merchant: codeSchema, payoutDate: isoDateSchema, chargebacks: z.number().int().min(0), net: z.number().int(),
  lines: z.array(z.object({ ref: refSchema, scheme: z.enum(SCHEMES), amount: z.number().int().positive(), fee: z.number().int().min(0) })).min(1).max(500),
}).refine((p) => new Set(p.lines.map((l) => l.ref)).size === p.lines.length, { message: 'Duplicate line references', path: ['lines'] })
  .refine((p) => batchDifference(p.lines, p.chargebacks, p.net) === 0, { message: 'Gross − fees − chargebacks does not equal the net payout', path: ['net'] });
export const manualMatchSchema = z.object({ saleId: idSchema, batchId: idSchema, lineRef: refSchema });
export const writeOffSchema = z.object({ kind: z.enum(['SALE', 'LINE']), saleId: idSchema.optional(), batchId: idSchema.optional(), lineRef: refSchema.optional(), reason: z.string().min(3).max(120) });
export const chargebackSchema = z.object({ id: idSchema, merchant: codeSchema, ref: refSchema, amount: z.number().int().positive(), reason: z.enum(['FRAUD', 'NOT_RECEIVED', 'DUPLICATE', 'NOT_AS_DESCRIBED']), openedOn: isoDateSchema });
export const resolveChargebackSchema = z.object({ id: idSchema, outcome: z.enum(['WON', 'LOST']) });
export const closeBatchSchema = z.object({ batchId: idSchema, bankAmount: z.number().int() });
