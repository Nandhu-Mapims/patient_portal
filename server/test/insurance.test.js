import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverStatus, insuranceView, refNumber, schemeName } from '../src/his/queries/insurance.js';

test('scheme payment status allows for the 10% TDS insurers deduct', () => {
  assert.equal(coverStatus({ billed: 8800, received: 7920 }), 'Paid by scheme');
  assert.equal(coverStatus({ billed: 8800, received: 8800 }), 'Paid by scheme');
  assert.equal(coverStatus({ billed: 40800, received: 20400 }), 'Partly paid by scheme');
  assert.equal(coverStatus({ billed: null, received: 47493 }), 'Paid by scheme');
  assert.equal(coverStatus({ billed: 18750, received: null }), 'Awaiting scheme payment');
  assert.equal(coverStatus({ billed: null, received: null }), null);
  assert.equal(coverStatus({ billed: 0.25, received: 0 }), null);
});

const row = (o) => ({
  corpId: 2002, scheme: 'CMCHIS  CM Scheme', type: 'OP', visitId: 1, refNo: '15H-1', validFrom: '2026-10-14T19:13:00',
  validTo: '2026-10-14T23:59:59', appType: 0, appAmount: 8800, visitNo: '6485302', visitDate: '2026-10-01T09:35:00',
  dischargeDate: null, department: 'NEPHROLOGY', doctor: 'X', billed: 8800, bills: 1, received: 7920, receivedOn: '2026-11-16', ...o,
});

test('cover rows: OP dated by the authorisation, stays by admission; amounts and percent; no received amount', () => {
  const { cover } = insuranceView([
    row({}),
    row({ type: 'IP', visitId: 9, visitDate: '2026-08-06T15:48:00', validFrom: '2026-08-06T15:48:00', appAmount: 0.25, billed: null, received: null }),
    row({ visitId: 2, appType: 1, appAmount: 100, refNo: '0', validFrom: '2026-01-02T10:00:00' }),
  ]);
  assert.equal(cover[0].date, '2026-10-14T19:13:00');
  assert.equal(cover[0].scheme, 'CMCHIS CM Scheme');
  assert.equal(cover[0].approvedAmount, 8800);
  assert.equal(cover[0].status, 'Paid by scheme');
  assert.ok(!('received' in cover[0]), 'the amount after TDS is not shown');
  assert.equal(cover[1].type, 'IP');
  assert.equal(cover[1].approvedAmount, null, 'a placeholder amount under ₹1 is not an approval');
  assert.equal(cover[1].status, null);
  assert.equal(cover[2].approvedPercent, 100);
  assert.equal(cover[2].refNo, null);
});

test('one card per scheme with the latest reference number and counts', () => {
  const { schemes } = insuranceView([
    row({ visitId: 1, refNo: 'OLD', validFrom: '2025-01-01T10:00:00' }),
    row({ visitId: 2, refNo: 'NEW', validFrom: '2026-01-01T10:00:00' }),
    row({ visitId: 3, type: 'IP', visitDate: '2025-06-01T10:00:00' }),
    row({ corpId: 2009, scheme: 'Employees State Insurance Corporation ESI', visitId: 4, validFrom: '2024-05-01T10:00:00' }),
  ]);
  assert.equal(schemes.length, 2);
  assert.deepEqual(
    [schemes[0].name, schemes[0].refNo, schemes[0].visits, schemes[0].stays, schemes[0].firstUsed, schemes[0].lastUsed],
    ['CMCHIS CM Scheme', 'NEW', 2, 1, '2025-01-01T10:00:00', '2026-01-01T10:00:00'],
  );
  assert.equal(schemeName(' A  B '), 'A B');
});

test('placeholder reference numbers are not shown', () => {
  for (const v of ['', ' ', '0', '0000', '1111', '12', '1234', '12345', '123456', '1234567890', null]) assert.equal(refNumber(v), null, String(v));
  for (const v of ['5142401571', '15H-1840082737592-2', 'IPENO156281833111-1', '7997935', '123457']) assert.equal(refNumber(v), v);
});
