import { useLiveQuery } from 'dexie-react-hooks';
import { formatMinor, isOverdue } from '@clearmatch/shared';
import { Card, Empty, Stat, Tag } from '../components/ui';
import { db, unresolved } from '../db/local';
import { useScope } from '../hooks/useScope';
import { queue, today } from '../sync/queue';

const money = (n: number) => formatMinor(n, 'USD');

/** Three exception lanes: sales not yet paid out, payout lines with no sale, and fee variances. */
export function Exceptions() {
  const { hasRole } = useScope();
  const openSales = useLiveQuery(() => db.sales.where('status').equals('OPEN').sortBy('capturedOn'), [], []);
  const payouts = useLiveQuery(() => db.payouts.toArray(), [], []);
  const now = today();
  const late = openSales.filter((s) => isOverdue(s.capturedOn, now));
  const orphans = payouts.flatMap((p) => p.lines.filter(unresolved).map((l) => ({ p, l })));
  const variances = payouts.flatMap((p) => p.lines.filter((l) => l.feeVariance !== 0).map((l) => ({ p, l })));
  const writeOff = (data: Record<string, unknown>) => { const reason = prompt('Write-off reason'); if (reason) void queue('exception', 'writeoff', { ...data, reason }); };
  return (
    <>
      <div className="page-head"><div><h1>Exceptions</h1><p>Everything that does not reconcile on its own.</p></div></div>
      <div className="stats">
        <Stat label="Open sales" value={openSales.length} />
        <Stat label="Past settlement SLA" value={late.length} tone={late.length ? 'danger' : 'ok'} />
        <Stat label="Unknown payout lines" value={orphans.length} tone={orphans.length ? 'warn' : 'ok'} />
        <Stat label="Fee variance" value={money(variances.reduce((s, v) => s + v.l.feeVariance, 0))} tone={variances.length ? 'warn' : 'ok'} />
      </div>
      <div className="recon">
        <section className="lane">
          <h3>Missing settlement</h3>
          {late.length === 0 ? <Empty>None past the SLA.</Empty> : (
            <ul className="list">{late.map((s) => (
              <li key={s.id}><span className="ref">{s.ref} · {s.capturedOn}</span><span className="row"><span className="mono">{money(s.amount)}</span>{hasRole('SUPERVISOR') && <button className="small ghost" onClick={() => writeOff({ kind: 'SALE', saleId: s.id })}>Write off</button>}</span></li>
            ))}</ul>
          )}
        </section>
        <section className="lane">
          <h3>Paid but unknown</h3>
          {orphans.length === 0 ? <Empty>Every payout line has a sale.</Empty> : (
            <ul className="list">{orphans.map(({ p, l }) => (
              <li key={p.id + l.ref}><span className="ref">{l.ref} · {p.payoutDate}</span><span className="row"><span className="mono">{money(l.amount)}</span>{hasRole('SUPERVISOR') && <button className="small ghost" onClick={() => writeOff({ kind: 'LINE', batchId: p.id, lineRef: l.ref })}>Write off</button>}</span></li>
            ))}</ul>
          )}
        </section>
        <section className="lane">
          <h3>Fee variances</h3>
          {variances.length === 0 ? <Empty>Fees match the MDR schedule.</Empty> : (
            <ul className="list">{variances.map(({ p, l }) => <li key={p.id + l.ref}><span className="ref">{l.ref} · {l.scheme}</span><Tag tone={l.feeVariance > 0 ? 'danger' : 'ok'}>{l.feeVariance > 0 ? '+' : ''}{money(l.feeVariance)}</Tag></li>)}</ul>
          )}
        </section>
      </div>
    </>
  );
}
