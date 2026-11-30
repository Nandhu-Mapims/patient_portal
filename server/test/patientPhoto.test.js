import { test } from 'node:test';
import assert from 'node:assert/strict';
import { photoBytes } from '../src/his/queries/patient.js';

// A tiny JPEG-looking payload (header bytes are all the check needs).
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const b64 = (b) => Buffer.from(b).toString('base64');

test('photo: the three ways the HIS stores it all give the image bytes', () => {
  // The proxy base64-encodes the column; the column holds bytes, base64 text, or a data URL.
  for (const stored of [jpeg, Buffer.from(b64(jpeg)), Buffer.from(`data:image/jpeg;base64,${b64(jpeg)}`)]) {
    const p = photoBytes(b64(stored));
    assert.equal(p?.type, 'image/jpeg');
    assert.ok(p.bytes.equals(jpeg));
  }
  assert.equal(photoBytes(b64(png))?.type, 'image/png');
});

test('photo: anything that is not a JPEG or PNG is no photo', () => {
  assert.equal(photoBytes(null), null);
  assert.equal(photoBytes(''), null);
  assert.equal(photoBytes(b64(Buffer.from('<svg onload=alert(1)>'))), null);
  assert.equal(photoBytes(b64(Buffer.from([0x9e, 0xe9, 0x65, 0x01]))), null);
  assert.equal(photoBytes(b64(Buffer.concat([jpeg, Buffer.alloc(400 * 1024)]))), null, 'too large');
});
