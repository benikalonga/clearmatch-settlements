import { randomUUID } from 'node:crypto';
import { emit } from '../sync/engine';
import { pool, withTx } from './pool';

const SCHEMES = ['VISA', 'MASTERCARD', 'AMEX', 'WALLET'] as const;

/** A week of demo sales for merchant MER_01 with synthetic references (no card data). */
async function main(): Promise<void> {
  const base = Date.now() - 7 * 86_400_000;
  await withTx(async (conn) => {
    for (let i = 0; i < 24; i++) {
      const id = randomUUID();
      const ref = `ORD_${String(1001 + i)}`;
      const scheme = SCHEMES[i % 4]!;
      const amount = 1_500 + ((i * 3_517) % 20_000);
      const capturedOn = new Date(base + Math.floor(i / 4) * 86_400_000).toISOString().slice(0, 10);
      const res = await conn.query("INSERT IGNORE INTO sales (id, merchant, ref, scheme, amount, captured_on) VALUES (?, 'MER_01', ?, ?, ?, ?)", [id, ref, scheme, amount, capturedOn]);
      if (res.affectedRows) await emit(conn, [{ entity: 'sale', id, scope: 'MER_01', data: { id, ref, scheme, amount, capturedOn, status: 'OPEN', batchId: null, rule: null, note: null } }]);
    }
  });
  console.log('Seed complete.');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
