import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { inspectArtifact, validateDescriptor } from '../scripts/publish.mjs';
import { validateCatalog } from '../scripts/schema.mjs';

const signature = 'x'.repeat(101);
const valid = {
  product: 'toolkit', version: '1.2.3', notes: 'test', pubDate: '2026-08-30T00:00:00Z',
  artifacts: [
    { path: 'Toolkit.dmg', platform: 'macos', arch: 'aarch64', kind: 'dmg', mime: 'application/x-apple-diskimage' },
    { path: 'Toolkit.app.tar.gz', platform: 'macos', arch: 'aarch64', kind: 'updater', mime: 'application/gzip', signature },
  ],
};

test('accepts only allowlisted, signed, structured release descriptors', () => {
  assert.equal(validateDescriptor(structuredClone(valid)).product, 'toolkit');
  assert.throws(() => validateDescriptor({ ...structuredClone(valid), product: 'unknown' }), /Unsupported product/);
  const unsigned = structuredClone(valid); delete unsigned.artifacts[1].signature;
  assert.throws(() => validateDescriptor(unsigned), /signature/);
  const unsafe = structuredClone(valid); unsafe.artifacts[0].path = '../bad.dmg';
  assert.throws(() => validateDescriptor(unsafe), /Unsafe/);
});

test('checks artifact signatures and computes the real hash and size', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xjy-release-test-'));
  writeFileSync(join(dir, 'ok.tar.gz'), Buffer.from([0x1f, 0x8b, 1, 2]));
  const inspected = inspectArtifact({ ...valid.artifacts[1], path: 'ok.tar.gz' }, dir);
  assert.equal(inspected.size, 4);
  assert.equal(inspected.sha256.length, 64);
  writeFileSync(join(dir, 'bad.tar.gz'), 'not gzip');
  assert.throws(() => inspectArtifact({ ...valid.artifacts[1], path: 'bad.tar.gz' }, dir), /gzip/);
});

test('rejects duplicate products and invented download metadata', () => {
  const product = { id: 'reading', name: 'Shadow Reading', capabilities: ['web'], webUrl: 'https://shadowplusing.us/reading/', release: null };
  assert.throws(() => validateCatalog({ schemaVersion: 1, products: [product, product] }), /Duplicate/);
  assert.throws(() => validateCatalog({ schemaVersion: 1, products: [{ ...product, webUrl: 'https://example.com/' }] }), /Web URL/);
});
