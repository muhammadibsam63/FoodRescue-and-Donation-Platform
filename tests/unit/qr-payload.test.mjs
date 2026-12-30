import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQrPayload, formatCountdown } from '../../lib/qrPayload.js';

test('parses donor QR verify URL token', () => {
  assert.deepEqual(parseQrPayload('https://foodbridge-ten-eta.vercel.app/welfare/verify?token=abc123XYZ_-.~'), {
    token: 'abc123XYZ_-.~',
  });
});

test('parses bare 6-digit code and bare token', () => {
  assert.deepEqual(parseQrPayload(' 123456 '), { code: '123456' });
  assert.deepEqual(parseQrPayload('aB3dEf6hIjKlMnOpQrStUv'), { token: 'aB3dEf6hIjKlMnOpQrStUv' });
});

test('rejects unrelated QR content', () => {
  assert.equal(parseQrPayload('https://example.com/menu'), null);
  assert.equal(parseQrPayload('hello world'), null);
  assert.equal(parseQrPayload(''), null);
  assert.equal(parseQrPayload(null), null);
});

test('countdown formatting', () => {
  assert.equal(formatCountdown(-1), 'Expired');
  assert.equal(formatCountdown(45_000), '45s left');
  assert.equal(formatCountdown(125_000), '2m 5s left');
  assert.equal(formatCountdown(3_660_000), '1h 1m left');
  assert.equal(formatCountdown(90_000_000), '1d 1h left');
});
