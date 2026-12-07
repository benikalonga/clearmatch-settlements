import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { formatMinor, parseSalesCsv } from '@clearmatch/shared';
import { Card, Empty, PendingTag, Tabs, Tag } from '../components/ui';
import { db } from '../db/local';
import { useScope } from '../hooks/useScope';
import { queue } from '../sync/queue';

const money = (n: number) => formatMinor(n, 'USD');
const FILTERS = ['OPEN', 'MATCHED', 'WRITTEN_OFF'] as const;

export function Sales() {
  const { code } = useScope();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('OPEN');
  const sales = useLiveQuery(() => db.sales.where('status').equals(filter).reverse().sortBy('capturedOn'), [filter], []);
  const [text, setText] = useState('');
  const parsed = text ? parseSalesCsv(text) : null;

  const importRows = async () => {
    if (!parsed?.rows.length) return;
    const sales = parsed.rows.map((r) => ({ id: crypto.randomUUID(), ...r }));
    await db.transaction('rw', db.sales, db.outbox, async () => {
      await db.sales.bulkPut(sales.map((s) => ({ ...s, status: 'OPEN' as const, batchId: null, rule: null, note: null, _pending: 1 as const })));
      await queue('sale', 'import', { merchant: code, sales });
    });
    setText('');
  };

  return (
    <>
      <Card title="Import expected sales">
        <p className="muted">Paste <code>REF,SCHEME,AMOUNT,DATE</code> lines from the till or web-shop export. References that already exist are skipped.</p>
        <textarea className="paste" value={text} onChange={(e) => setText(e.target.value)} placeholder={'ORD_2001,VISA,42.50,2026-03-01\nORD_2002,WALLET,9.90,2026-03-01'} />
        {parsed && <p>{parsed.rows.length} valid line(s){parsed.errors.length > 0 && <span className="error"> · {parsed.errors.join('; ')}</span>}</p>}
        <button className="primary" disabled={!parsed?.rows.length} onClick={() => void importRows()}>Import {parsed?.rows.length || ''}</button>
      </Card>
      <Tabs value={filter} options={FILTERS} onChange={setFilter} />
      <Card>
        {sales.length === 0 ? <Empty>No sales.</Empty> : (
          <table>
            <thead><tr><th>Reference</th><th>Scheme</th><th>Captured</th><th className="num">Amount</th><th>Match</th></tr></thead>
            <tbody>{sales.map((s) => (
              <tr key={s.id}><td className="ref">{s.ref} <PendingTag pending={s._pending} /></td><td>{s.scheme}</td><td>{s.capturedOn}</td><td className="num">{money(s.amount)}</td>
                <td>{s.rule ? <span className="rule">{s.rule}</span> : s.note ? <Tag tone="warn">{s.note}</Tag> : '—'}</td></tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
