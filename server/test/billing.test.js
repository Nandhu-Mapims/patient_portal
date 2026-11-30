import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { settlement, receiptRow } from '../src/his/queries/billing.js';

test('IP bill: money paid at discharge, deposit adjusted and insurance are told apart', () => {
  const b = settlement({ type: 'IP', billNo: 7, netAmount: 21630, paid: 7000, settled: 21630, receipts: 1, insurance: null });
  assert.equal(b.paid, 7000);
  assert.equal(b.fromDeposit, 14630);
  assert.equal(b.insurance, null);
  assert.equal(b.receiptCount, 1);
  assert.ok(!('settled' in b));
  const ins = settlement({ type: 'IP', paid: 0, settled: 10, receipts: 1, insurance: 8624 });
  assert.deepEqual([ins.paid, ins.fromDeposit, ins.insurance], [0, 10, 8624]);
  const op = settlement({ type: 'OP', paid: 300, settled: 300, receipts: 2 });
  assert.deepEqual([op.paid, op.fromDeposit], [300, 0]);
  const unpaid = settlement({ type: 'OP', paid: null, settled: null, receipts: 0 });
  assert.deepEqual([unpaid.paid, unpaid.receiptCount], [0, 0]);
});

test('each payment says what it was for; a deposit says where it went', () => {
  assert.equal(receiptRow({ kind: 'op', id: 1, billNo: 55 }).forText, 'OP bill 55');
  assert.equal(receiptRow({ kind: 'ip', id: 2, billNo: 9, ipNo: 'IP07' }).forText, 'Final bill 9 · IP07');
  assert.equal(receiptRow({ kind: 'pharmacy', id: 3, billNo: 4 }).type, 'Pharmacy bill payment');
  const used = receiptRow({ kind: 'deposit', id: 4, billNo: 9, ipNo: 'IP07', depositBalance: 0, refunded: 500 });
  assert.equal(used.forText, 'Hospital stay IP07');
  assert.equal(used.status, 'Adjusted in final bill 9 · ₹500 refunded');
  const open = receiptRow({ kind: 'deposit', id: 5, billNo: null, ipNo: 'IP08', depositBalance: 13300 });
  assert.equal(open.status, 'Stay not billed yet · ₹13,300 available');
  assert.notEqual(used.key, open.key);
});

test('receipts are always joined to the bill table their bBill_Type names (OP and IP ids overlap)', () => {
  const src = readFileSync(new URL('../src/his/queries/billing.js', import.meta.url), 'utf8');
  const joins = src.match(/join (Bill_Header|IP_Bill_Header) h on h\.iBill_Hdr_id = r\.iBill_Hdr_id[^\n]*\n[\s\S]*?where r\.bBill_Type = (\d)/g) || [];
  assert.equal(joins.length, 2, 'both receipt joins are typed');
  for (const j of joins) {
    const ip = j.includes('IP_Bill_Header');
    assert.match(j, ip ? /bBill_Type = 0/ : /bBill_Type = 1/);
  }
  const sums = src.match(/where r\.iBill_Hdr_id = h\.iBill_Hdr_id and r\.bBill_Type = \$\{billType\}/g) || [];
  assert.equal(sums.length, 1, 'bill settlement sums are typed too');
  assert.match(src, /receiptSums\(1, OP_SCHEME\)/);
  assert.match(src, /receiptSums\(0, IP_SCHEME\)/);
});
