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
  const releases = new Map();
  for (const download of downloads) {
    const match = download.url.match(/^https:\/\/github\.com\/shAdow-XJY-Website\/XJY\.WEB\.Releases\/releases\/download\/([^/]+)\/([^/]+)$/);
    if (!match) throw new Error(`${download.fileName}: invalid central release URL`);
    const [, tag, encodedName] = match;
    if (!releases.has(tag)) {
      const response = await fetch(`https://api.github.com/repos/shAdow-XJY-Website/XJY.WEB.Releases/releases/tags/${encodeURIComponent(tag)}`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'xjy-release-validator' },
      });
      if (!response.ok) throw new Error(`${tag}: remote release returned ${response.status}`);
      releases.set(tag, await response.json());
    }
    const asset = releases.get(tag).assets.find((item) => item.name === decodeURIComponent(encodedName));
    if (!asset) throw new Error(`${download.fileName}: remote asset is missing`);
    if (asset.size !== download.size || asset.content_type !== download.mime) {
      throw new Error(`${download.fileName}: remote metadata mismatch`);
    }
  }
}

console.log(`[releases] verified ${catalog.products.length} products${remote ? ' and remote assets' : ''}`);
