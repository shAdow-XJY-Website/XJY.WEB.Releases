import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, validateCatalog, validateChannel } from './schema.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const catalog = validateCatalog(readJson(join(root, 'catalog/products.json')));
const remote = process.argv.includes('--remote');

for (const product of catalog.products) {
  if (!product.release) continue;
  const channelPath = join(root, 'channels', product.id, 'stable.json');
  if (!existsSync(channelPath)) throw new Error(`${product.id}: missing stable channel`);
  const channel = validateChannel(readJson(channelPath), product.id);
  if (channel.version !== product.release.version) throw new Error(`${product.id}: catalog/channel version mismatch`);
  if (!product.release.downloads.some((download) => download.kind === 'dmg')) throw new Error(`${product.id}: release has no manual DMG`);
  if (!product.release.downloads.some((download) => download.kind === 'updater')) throw new Error(`${product.id}: release has no updater artifact`);
}

if (remote) {
  const downloads = catalog.products.flatMap((product) => product.release?.downloads ?? []);
  for (const download of downloads) {
    const response = await fetch(download.url, { method: 'HEAD', redirect: 'follow' });
    if (!response.ok) throw new Error(`${download.fileName}: remote asset returned ${response.status}`);
    const size = Number(response.headers.get('content-length'));
    if (size && size !== download.size) throw new Error(`${download.fileName}: remote size mismatch`);
  }
}

console.log(`[releases] verified ${catalog.products.length} products${remote ? ' and remote assets' : ''}`);
