import { Router } from 'express';
import { pool } from '../db/pool';
import { ah, ctxOf } from '../http/context';

export const domainRouter = Router();

/** Reconciliation health per merchant: open sales, unresolved lines, fee variance and open chargebacks. */
domainRouter.get(
  '/reports/recon',
  ah(async (_req, res) => {
    const ctx = ctxOf(res);
    if (!ctx.scopes.length) return res.json({ rows: [] });
    const rows = await pool.query(
      `SELECT m.merchant,
         (SELECT COUNT(*) FROM sales s WHERE s.merchant = m.merchant AND s.status = 'OPEN') AS open_sales,
         (SELECT COUNT(*) FROM payout_lines l JOIN payouts p ON p.id = l.batch_id WHERE p.merchant = m.merchant AND l.sale_id IS NULL AND l.written_off IS NULL) AS open_lines,
         (SELECT CAST(COALESCE(SUM(l.fee_variance), 0) AS SIGNED) FROM payout_lines l JOIN payouts p ON p.id = l.batch_id WHERE p.merchant = m.merchant) AS fee_variance,
         (SELECT COUNT(*) FROM chargebacks c WHERE c.merchant = m.merchant AND c.status = 'OPEN') AS open_chargebacks
       FROM (SELECT DISTINCT merchant FROM sales WHERE merchant IN (?)) m`,
      [ctx.scopes],
    );
    res.json({ rows: rows.map((r: Record<string, unknown>) => ({ merchant: r.merchant, openSales: Number(r.open_sales), openLines: Number(r.open_lines), feeVariance: Number(r.fee_variance), openChargebacks: Number(r.open_chargebacks) })) });
  }),
);
