import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sqlInt, sqlUhid, assertReadOnly } from '../src/his/sql.js';

test('sqlInt accepts integers and numeric strings only', () => {
  assert.equal(sqlInt(1234567), '1234567');
  assert.equal(sqlInt('42'), '42');
  assert.throws(() => sqlInt('1; drop table x'));
  assert.throws(() => sqlInt('1 or 1=1'));
  assert.throws(() => sqlInt(1.5));
  assert.throws(() => sqlInt(undefined));
});

test('sqlUhid only allows digits and quotes the value', () => {
  assert.equal(sqlUhid('7654321'), "'7654321'");
  assert.equal(sqlUhid(' 123 '), "'123'");
  assert.throws(() => sqlUhid("1' or '1'='1"));
  assert.throws(() => sqlUhid(''));
  assert.throws(() => sqlUhid('-1'));
  assert.throws(() => sqlUhid('1234567890123'));
});

test('assertReadOnly blocks writes but allows column names containing keywords', () => {
  assert.doesNotThrow(() => assertReadOnly('Use kmch_frontoffice; select iUpdate_User_id, dCreate_dt from Mast_Patient'));
  assert.doesNotThrow(() => assertReadOnly("select 'drop table' as label"));
  assert.throws(() => assertReadOnly('delete from Mast_Patient'));
  assert.throws(() => assertReadOnly('select 1; update Mast_Patient set bActive = 0'));
  assert.throws(() => assertReadOnly('exec sp_who'));
  assert.throws(() => assertReadOnly('select * into #t from Mast_Patient'));
});
