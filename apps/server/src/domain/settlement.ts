import {
  chargebackSchema,
  closeBatchSchema,
  feeVariance,
  importSalesSchema,
  manualMatchSchema,
  matchLines,
  payoutSchema,
  resolveChargebackSchema,
  writeOffSchema,
  type Scheme,
} from '@clearmatch/shared';
import type { Conn } from '../db/pool';
import { DomainError, NotFoundError, invariant } from '../errors';
import type { RequestContext } from '../http/context';
import type { Change, CommandRegistry } from '../sync/engine';

/** Chargebacks must be answered within this many days. */
const RESPONSE_DAYS = 10;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function requireRole(ctx: RequestContext, role: string): void {
  if (!ctx.roles.includes(role)) throw new DomainError(`Requires role ${role}`, 'FORBIDDEN');
}
function requireScope(ctx: RequestContext, merchant: string): void {
  if (!ctx.scopes.includes(merchant)) throw new DomainError(`Device is not scoped to ${merchant}`, 'FORBIDDEN');
}

function saleData(s: Record<string, unknown>) {
  return { id: s.id, ref: s.ref, scheme: s.scheme, amount: Number(s.amount), capturedOn: s.captured_on, status: s.status, batchId: s.batch_id, rule: s.rule, note: s.note };
}
async function saleChange(conn: Conn, id: string): Promise<Change> {
  const [s] = await conn.query('SELECT * FROM sales WHERE id = ?', [id]);
  return { entity: 'sale', id, scope: s.merchant, data: saleData(s) };
}
async function payoutChange(conn: Conn, id: string): Promise<Change> {
  const [p] = await conn.query('SELECT * FROM payouts WHERE id = ?', [id]);
  const lines = await conn.query('SELECT * FROM payout_lines WHERE batch_id = ? ORDER BY ref', [id]);
  return {
    entity: 'payout', id, scope: p.merchant,
    data: {
      id, payoutDate: p.payout_date, chargebacks: Number(p.chargebacks), net: Number(p.net), status: p.status, bankAmount: p.bank_amount === null ? null : Number(p.bank_amount),
      lines: lines.map((l: Record<string, unknown>) => ({ ref: l.ref, scheme: l.scheme, amount: Number(l.amount), fee: Number(l.fee), feeVariance: Number(l.fee_variance), saleId: l.sale_id, rule: l.rule, writtenOff: l.written_off })),
    },
  };
}

async function lockBatch(conn: Conn, id: string, ctx: RequestContext) {
  const [p] = await conn.query('SELECT * FROM payouts WHERE id = ? FOR UPDATE', [id]);
  if (!p) throw new NotFoundError('Payout batch');
  requireScope(ctx, p.merchant);
  invariant(p.status === 'OPEN', 'Payout batch is closed');
  return p;
}

async function link(conn: Conn, batchId: string, ref: string, saleId: string, rule: string): Promise<void> {
  await conn.query("UPDATE sales SET status = 'MATCHED', batch_id = ?, rule = ? WHERE id = ?", [batchId, rule, saleId]);
  await conn.query('UPDATE payout_lines SET sale_id = ?, rule = ? WHERE batch_id = ? AND ref = ?', [saleId, rule, batchId, ref]);
}

export const settlementCommands: CommandRegistry = {
  'sale.import': async (conn, raw, ctx) => {
    const d = importSalesSchema.parse(raw);
    requireRole(ctx, 'CLERK');
    requireScope(ctx, d.merchant);
    const changes: Change[] = [];
    for (const s of d.sales) {
      const res = await conn.query('INSERT IGNORE INTO sales (id, merchant, ref, scheme, amount, captured_on) VALUES (?, ?, ?, ?, ?, ?)', [s.id, d.merchant, s.ref, s.scheme, s.amount, s.capturedOn]);
      if (res.affectedRows) changes.push({ entity: 'sale', id: s.id, scope: d.merchant, data: { ...s, status: 'OPEN', batchId: null, rule: null, note: null } });
    }
    return changes;
  },

  /** Record an acquirer payout batch and auto-match it against open sales. */
  'payout.record': async (conn, raw, ctx) => {
    const d = payoutSchema.parse(raw);
    requireRole(ctx, 'CLERK');
    requireScope(ctx, d.merchant);
    await conn.query('INSERT INTO payouts (id, merchant, payout_date, chargebacks, net) VALUES (?, ?, ?, ?, ?)', [d.id, d.merchant, d.payoutDate, d.chargebacks, d.net]);
    for (const l of d.lines) {
      await conn.query('INSERT INTO payout_lines (batch_id, ref, scheme, amount, fee, fee_variance) VALUES (?, ?, ?, ?, ?, ?)', [d.id, l.ref, l.scheme, l.amount, l.fee, feeVariance(l.fee, l.amount, l.scheme)]);
    }
    const open = await conn.query("SELECT id, ref, scheme, amount, captured_on FROM sales WHERE merchant = ? AND status = 'OPEN' AND captured_on <= ? FOR UPDATE", [d.merchant, d.payoutDate]);
    const { matches } = matchLines(open.map((s: Record<string, unknown>) => ({ id: String(s.id), ref: String(s.ref), scheme: s.scheme as Scheme, amount: Number(s.amount), capturedOn: String(s.captured_on) })), d.lines, d.payoutDate);
    const changes: Change[] = [];
    for (const m of matches) {
      await link(conn, d.id, m.lineRef, m.saleId, m.rule);
      changes.push(await saleChange(conn, m.saleId));
    }
    changes.push(await payoutChange(conn, d.id));
    return changes;
  },

  'match.manual': async (conn, raw, ctx) => {
    const d = manualMatchSchema.parse(raw);
    requireRole(ctx, 'CLERK');
    const p = await lockBatch(conn, d.batchId, ctx);
    const [s] = await conn.query('SELECT * FROM sales WHERE id = ? FOR UPDATE', [d.saleId]);
    if (!s) throw new NotFoundError('Sale');
    invariant(s.merchant === p.merchant, 'Sale belongs to another merchant');
    invariant(s.status === 'OPEN', 'Sale is already matched or written off');
    const [l] = await conn.query('SELECT * FROM payout_lines WHERE batch_id = ? AND ref = ? FOR UPDATE', [d.batchId, d.lineRef]);
    if (!l) throw new NotFoundError('Payout line');
    invariant(!l.sale_id && !l.written_off, 'Payout line is already resolved');
    invariant(Number(l.amount) === Number(s.amount), 'Amounts differ: write off the difference instead of forcing a match');
    await link(conn, d.batchId, d.lineRef, d.saleId, 'MANUAL');
    return [await saleChange(conn, d.saleId), await payoutChange(conn, d.batchId)];
  },

  'match.undo': async (conn, raw, ctx) => {
    const d = manualMatchSchema.parse(raw);
    requireRole(ctx, 'SUPERVISOR');
    await lockBatch(conn, d.batchId, ctx);
    await conn.query("UPDATE sales SET status = 'OPEN', batch_id = NULL, rule = NULL WHERE id = ? AND batch_id = ?", [d.saleId, d.batchId]);
    await conn.query('UPDATE payout_lines SET sale_id = NULL, rule = NULL WHERE batch_id = ? AND ref = ?', [d.batchId, d.lineRef]);
    return [await saleChange(conn, d.saleId), await payoutChange(conn, d.batchId)];
  },

  'exception.writeoff': async (conn, raw, ctx) => {
    const d = writeOffSchema.parse(raw);
    requireRole(ctx, 'SUPERVISOR');
    if (d.kind === 'SALE') {
      invariant(d.saleId, 'saleId is required');
      const [s] = await conn.query('SELECT * FROM sales WHERE id = ? FOR UPDATE', [d.saleId]);
      if (!s) throw new NotFoundError('Sale');
      requireScope(ctx, s.merchant);
      invariant(s.status === 'OPEN', 'Only open sales can be written off');
      await conn.query("UPDATE sales SET status = 'WRITTEN_OFF', note = ? WHERE id = ?", [d.reason, d.saleId]);
      return [await saleChange(conn, d.saleId)];
    }
    invariant(d.batchId && d.lineRef, 'batchId and lineRef are required');
    await lockBatch(conn, d.batchId, ctx);
    const res = await conn.query('UPDATE payout_lines SET written_off = ? WHERE batch_id = ? AND ref = ? AND sale_id IS NULL', [d.reason, d.batchId, d.lineRef]);
    invariant(res.affectedRows === 1, 'Line not found or already matched');
    return [await payoutChange(conn, d.batchId)];
  },

  'chargeback.open': async (conn, raw, ctx) => {
    const d = chargebackSchema.parse(raw);
    requireRole(ctx, 'CLERK');
    requireScope(ctx, d.merchant);
    const [s] = await conn.query('SELECT amount FROM sales WHERE merchant = ? AND ref = ?', [d.merchant, d.ref]);
    invariant(s, `No sale with reference ${d.ref}`);
    invariant(d.amount <= Number(s.amount), 'Chargeback exceeds the original sale');
    const respondBy = addDays(d.openedOn, RESPONSE_DAYS);
    await conn.query('INSERT INTO chargebacks (id, merchant, ref, amount, reason, opened_on, respond_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [d.id, d.merchant, d.ref, d.amount, d.reason, d.openedOn, respondBy]);
    return [{ entity: 'chargeback', id: d.id, scope: d.merchant, data: { ...d, respondBy, status: 'OPEN' } }];
  },

  'chargeback.resolve': async (conn, raw, ctx) => {
    const d = resolveChargebackSchema.parse(raw);
    requireRole(ctx, 'SUPERVISOR');
    const [c] = await conn.query('SELECT * FROM chargebacks WHERE id = ? FOR UPDATE', [d.id]);
    if (!c) throw new NotFoundError('Chargeback');
    requireScope(ctx, c.merchant);
    invariant(c.status === 'OPEN', 'Chargeback is already resolved');
    await conn.query('UPDATE chargebacks SET status = ? WHERE id = ?', [d.outcome, d.id]);
    return [{ entity: 'chargeback', id: d.id, scope: c.merchant, data: { id: d.id, merchant: c.merchant, ref: c.ref, amount: Number(c.amount), reason: c.reason, openedOn: c.opened_on, respondBy: c.respond_by, status: d.outcome } }];
  },

  /** Close a batch once every line is matched or written off and the bank deposit equals the net. */
  'batch.close': async (conn, raw, ctx) => {
    const d = closeBatchSchema.parse(raw);
    requireRole(ctx, 'SUPERVISOR');
    const p = await lockBatch(conn, d.batchId, ctx);
    const [{ open }] = await conn.query('SELECT COUNT(*) AS open FROM payout_lines WHERE batch_id = ? AND sale_id IS NULL AND written_off IS NULL', [d.batchId]);
    invariant(Number(open) === 0, `${open} line(s) are still unresolved`);
    invariant(d.bankAmount === Number(p.net), `Bank deposit differs from the net payout by ${d.bankAmount - Number(p.net)}`);
    await conn.query("UPDATE payouts SET status = 'CLOSED', bank_amount = ?, closed_by = ? WHERE id = ?", [d.bankAmount, ctx.actorId, d.batchId]);
    return [await payoutChange(conn, d.batchId)];
  },
};
