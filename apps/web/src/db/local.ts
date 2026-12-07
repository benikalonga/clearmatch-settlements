import type { Table } from 'dexie';
import type { Scheme } from '@clearmatch/shared';
import { BASE_STORES, BaseDb, type Pending } from './base';

export interface Sale extends Pending { id: string; ref: string; scheme: Scheme; amount: number; capturedOn: string; status: 'OPEN' | 'MATCHED' | 'WRITTEN_OFF'; batchId: string | null; rule: string | null; note: string | null }
export interface PayoutLine { ref: string; scheme: Scheme; amount: number; fee: number; feeVariance: number; saleId: string | null; rule: string | null; writtenOff: string | null }
export interface Payout extends Pending { id: string; payoutDate: string; chargebacks: number; net: number; status: 'OPEN' | 'CLOSED'; bankAmount: number | null; lines: PayoutLine[] }
export interface Chargeback extends Pending { id: string; merchant: string; ref: string; amount: number; reason: string; openedOn: string; respondBy: string; status: 'OPEN' | 'WON' | 'LOST' }

class ClearmatchDb extends BaseDb {
  declare sales: Table<Sale, string>;
  declare payouts: Table<Payout, string>;
  declare chargebacks: Table<Chargeback, string>;

  constructor() {
    super('clearmatch');
    this.version(1).stores({ ...BASE_STORES, sales: 'id, ref, status, capturedOn', payouts: 'id, payoutDate, status', chargebacks: 'id, status' });
  }
}

export const db = new ClearmatchDb();

export const ENTITY_TABLES: Record<string, string> = { sale: 'sales', payout: 'payouts', chargeback: 'chargebacks' };

export const unresolved = (l: PayoutLine) => !l.saleId && !l.writtenOff;
