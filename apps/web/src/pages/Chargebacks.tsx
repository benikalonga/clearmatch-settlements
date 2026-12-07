import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { formatMinor, toMinor } from '@clearmatch/shared';
import { Card, Empty, Field, PendingTag, Tag } from '../components/ui';
import { db } from '../db/local';
import { useScope } from '../hooks/useScope';
import { queue, today } from '../sync/queue';

const money = (n: number) => formatMinor(n, 'USD');
const REASONS = ['FRAUD', 'NOT_RECEIVED', 'DUPLICATE', 'NOT_AS_DESCRIBED'] as const;

export function Chargebacks() {
  const { code, hasRole } = useScope();
  const items = useLiveQuery(() => db.chargebacks.toArray(), [], []);
  const [f, setF] = useState({ ref: '', amount: '', reason: 'FRAUD' as (typeof REASONS)[number], openedOn: today() });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const id = crypto.randomUUID();
    const data = { id, merchant: code, ref: f.ref, amount: toMinor(f.amount, 'USD'), reason: f.reason, openedOn: f.openedOn };
    const respondBy = new Date(Date.parse(f.openedOn) + 10 * 86_400_000).toISOString().slice(0, 10);
    await queue('chargeback', 'open', data, { table: 'chargebacks', row: { ...data, respondBy, status: 'OPEN' } });
    setF({ ...f, ref: '', amount: '' });
  };
  const open = items.filter((c) => c.status === 'OPEN').sort((a, b) => a.respondBy.localeCompare(b.respondBy));
  const closed = items.filter((c) => c.status !== 'OPEN');
  return (
    <>
      <Card title="Open chargebacks">
        {open.length === 0 ? <Empty>No open disputes.</Empty> : (
          <table>
            <thead><tr><th>Sale</th><th>Reason</th><th className="num">Amount</th><th>Respond by</th><th /></tr></thead>
            <tbody>{open.map((c) => (
              <tr key={c.id}><td className="ref">{c.ref} <PendingTag pending={c._pending} /></td><td>{c.reason.replaceAll('_', ' ').toLowerCase()}</td><td className="num">{money(c.amount)}</td>
                <td>{c.respondBy < today() ? <Tag tone="danger">{c.respondBy}</Tag> : c.respondBy}</td>
                <td>{hasRole('SUPERVISOR') && <span className="row"><button className="small" onClick={() => void queue('chargeback', 'resolve', { id: c.id, outcome: 'WON' })}>Won</button><button className="small ghost" onClick={() => void queue('chargeback', 'resolve', { id: c.id, outcome: 'LOST' })}>Lost</button></span>}</td></tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <Card title="Log a chargeback notice">
        <form className="form" onSubmit={submit}>
          <div className="form-row">
            <Field label="Sale reference"><input value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value.toUpperCase() })} required /></Field>
            <Field label="Amount"><input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></Field>
          </div>
          <div className="form-row">
            <Field label="Reason"><select value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value as typeof f.reason })}>{REASONS.map((r) => <option key={r}>{r}</option>)}</select></Field>
            <Field label="Notice date"><input type="date" max={today()} value={f.openedOn} onChange={(e) => setF({ ...f, openedOn: e.target.value })} /></Field>
          </div>
          <button className="primary">Open dispute</button>
        </form>
      </Card>
      {closed.length > 0 && (
        <Card title="Resolved">
          <ul className="list">{closed.map((c) => <li key={c.id}><span className="ref">{c.ref}</span><Tag tone={c.status === 'WON' ? 'ok' : 'danger'}>{c.status.toLowerCase()} · {money(c.amount)}</Tag></li>)}</ul>
        </Card>
      )}
    </>
  );
}
