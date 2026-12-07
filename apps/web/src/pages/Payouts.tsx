import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { SCHEMES, batchDifference, expectedFee, formatMinor, toMinor, type Scheme } from '@clearmatch/shared';
import { Card, Empty, Field, Meter, PendingTag, Tag } from '../components/ui';
import { db, unresolved, type Payout } from '../db/local';
import { useScope } from '../hooks/useScope';
import { queue, today } from '../sync/queue';

const money = (n: number) => formatMinor(n, 'USD');

export function Payouts() {
  const payouts = useLiveQuery(() => db.payouts.orderBy('payoutDate').reverse().toArray(), [], []);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <RecordPayout />
      <Card title="Payout batches">
        {payouts.length === 0 ? <Empty>No payouts recorded.</Empty> : (
          <ul className="list">
            {payouts.map((p) => {
              const done = p.lines.filter((l) => !unresolved(l)).length;
              return (
                <li key={p.id} style={{ display: 'block' }}>
                  <div className="spread">
                    <button className="ghost" onClick={() => setOpen(open === p.id ? null : p.id)}>{p.payoutDate} · net <b className="mono">{money(p.net)}</b> · {p.lines.length} lines <PendingTag pending={p._pending} /></button>
                    <Tag tone={p.status === 'CLOSED' ? 'ok' : done === p.lines.length ? undefined : 'warn'}>{p.status === 'CLOSED' ? 'closed' : `${done}/${p.lines.length} resolved`}</Tag>
                  </div>
                  <Meter value={done} max={p.lines.length} tone={done === p.lines.length ? 'ok' : 'warn'} />
                  {open === p.id && <BatchDetail p={p} />}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}

function BatchDetail({ p }: { p: Payout }) {
  const { hasRole } = useScope();
  const openSales = useLiveQuery(() => db.sales.where('status').equals('OPEN').toArray(), [], []);
  const [bank, setBank] = useState('');
  return (
    <div style={{ marginTop: '0.75rem' }}>
      <table>
        <thead><tr><th>Line</th><th>Scheme</th><th className="num">Gross</th><th className="num">Fee</th><th>Sale</th></tr></thead>
        <tbody>
          {p.lines.map((l) => {
            const candidates = openSales.filter((s) => s.amount === l.amount);
            return (
              <tr key={l.ref} className={`${unresolved(l) ? 'unmatched' : ''} ${l.feeVariance ? 'variance' : ''} ${l.writtenOff ? 'written' : ''}`}>
                <td className="ref">{l.ref}</td><td>{l.scheme}</td><td className="num">{money(l.amount)}</td>
                <td className="num fee" title={`Expected ${money(expectedFee(l.amount, l.scheme))}`}>{money(l.fee)}</td>
                <td>
                  {l.saleId ? (
                    <span className="row"><span className="rule">{l.rule}</span>{hasRole('SUPERVISOR') && p.status === 'OPEN' && <button className="small ghost" onClick={() => void queue('match', 'undo', { saleId: l.saleId, batchId: p.id, lineRef: l.ref })}>Undo</button>}</span>
                  ) : l.writtenOff ? l.writtenOff : p.status === 'OPEN' && candidates.length ? (
                    <select defaultValue="" onChange={(e) => e.target.value && void queue('match', 'manual', { saleId: e.target.value, batchId: p.id, lineRef: l.ref })}>
                      <option value="">Match to…</option>{candidates.map((s) => <option key={s.id} value={s.id}>{s.ref} · {s.capturedOn}</option>)}
                    </select>
                  ) : <span className="muted">no candidate</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot><tr><td colSpan={3}>Chargebacks withheld</td><td className="num" colSpan={2}>{money(p.chargebacks)}</td></tr></tfoot>
      </table>
      {p.status === 'OPEN' && hasRole('SUPERVISOR') && (
        <form className="row" style={{ marginTop: '0.75rem' }} onSubmit={(e) => { e.preventDefault(); void queue('batch', 'close', { batchId: p.id, bankAmount: toMinor(bank, 'USD') }); }}>
          <input inputMode="decimal" placeholder="Amount on bank statement" value={bank} onChange={(e) => setBank(e.target.value)} style={{ width: 'auto' }} required />
          <button className="primary" disabled={p.lines.some(unresolved)}>Close batch</button>
        </form>
      )}
    </div>
  );
}

/** Lines pasted as REF,SCHEME,GROSS,FEE; the batch must tie out before it can be recorded. */
function RecordPayout() {
  const { code } = useScope();
  const [f, setF] = useState({ date: today(), lines: '', chargebacks: '0', net: '' });
  const lines = f.lines.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).map((x) => {
    const [ref, scheme, gross, fee] = x.split(/[,;\t]/).map((y) => y.trim());
    return { ref: (ref ?? '').toUpperCase(), scheme: (scheme ?? '').toUpperCase() as Scheme, amount: Math.round(Number(gross) * 100), fee: Math.round(Number(fee) * 100) };
  });
  const bad = lines.filter((l) => !SCHEMES.includes(l.scheme) || !(l.amount > 0) || !(l.fee >= 0) || !l.ref);
  const diff = f.net && !bad.length ? batchDifference(lines, toMinor(f.chargebacks || '0', 'USD'), toMinor(f.net, 'USD')) : null;
  return (
    <Card title="Record a payout batch">
      <form className="form" onSubmit={(e) => { e.preventDefault(); void queue('payout', 'record', { id: crypto.randomUUID(), merchant: code, payoutDate: f.date, chargebacks: toMinor(f.chargebacks || '0', 'USD'), net: toMinor(f.net, 'USD'), lines }).then(() => setF({ ...f, lines: '', net: '' })); }}>
        <Field label="Lines from the acquirer report" hint="REF,SCHEME,GROSS,FEE per line"><textarea className="paste" value={f.lines} onChange={(e) => setF({ ...f, lines: e.target.value })} placeholder="ORD_1001,VISA,42.50,0.74" required /></Field>
        <div className="form-row">
          <Field label="Payout date"><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Chargebacks withheld"><input inputMode="decimal" value={f.chargebacks} onChange={(e) => setF({ ...f, chargebacks: e.target.value })} /></Field>
          <Field label="Net paid out"><input inputMode="decimal" value={f.net} onChange={(e) => setF({ ...f, net: e.target.value })} required /></Field>
        </div>
        {bad.length > 0 && <p className="error">{bad.length} line(s) are not REF,SCHEME,GROSS,FEE</p>}
        {diff !== null && diff !== 0 && <p className="error">Does not tie out: off by {money(diff)}</p>}
        <button className="primary" disabled={!lines.length || bad.length > 0 || diff !== 0}>Record and auto-match</button>
      </form>
    </Card>
  );
}
