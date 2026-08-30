import { readFileSync } from 'node:fs';

export const PRODUCTS = new Set(['toolkit', 'writing', 'comic-studio']);
export const TARGETS = new Set(['darwin-aarch64']);
const CAPABILITIES = new Set(['web', 'desktop']);
const KINDS = new Set(['dmg', 'updater']);
const MIME = {
  dmg: 'application/x-apple-diskimage',
  updater: 'application/gzip',
};
const RELEASE_HOST = 'github.com';
const RELEASE_PATH = '/shAdow-XJY-Website/XJY.WEB.Releases/releases/download/';

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export function assertSemver(version, label = 'version') {
  assert(typeof version === 'string' && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version), `Invalid ${label}: ${version}`);
}

export function validateDownload(download, product, version) {
  assert(download && typeof download === 'object', `${product}: invalid download`);
  assert(download.platform === 'macos', `${product}: unsupported platform ${download.platform}`);
  assert(download.arch === 'aarch64', `${product}: unsupported architecture ${download.arch}`);
  assert(KINDS.has(download.kind), `${product}: unsupported download kind ${download.kind}`);
  assert(typeof download.fileName === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]+$/.test(download.fileName), `${product}: unsafe file name`);
  assert(download.mime === MIME[download.kind], `${product}: wrong MIME for ${download.fileName}`);
  assert(Number.isSafeInteger(download.size) && download.size > 0, `${product}: invalid size for ${download.fileName}`);
  assert(typeof download.sha256 === 'string' && /^[a-f0-9]{64}$/.test(download.sha256), `${product}: invalid SHA-256 for ${download.fileName}`);
  const url = new URL(download.url);
  assert(url.protocol === 'https:' && url.hostname === RELEASE_HOST && url.pathname.startsWith(RELEASE_PATH), `${product}: invalid release URL`);
  assert(url.pathname.includes(`/${product}-v${version}/`) && url.pathname.endsWith(`/${download.fileName}`), `${product}: release URL does not match version or file`);
}

export function validateCatalog(catalog) {
  assert(catalog?.schemaVersion === 1 && Array.isArray(catalog.products), 'Unsupported catalog schema');
  const ids = new Set();
  for (const product of catalog.products) {
    assert(typeof product.id === 'string' && /^[a-z][a-z0-9-]+$/.test(product.id), 'Invalid product id');
    assert(!ids.has(product.id), `Duplicate product id: ${product.id}`);
    ids.add(product.id);
    assert(typeof product.name === 'string' && product.name.length > 0, `${product.id}: missing name`);
    assert(Array.isArray(product.capabilities) && product.capabilities.length > 0 && product.capabilities.every((item) => CAPABILITIES.has(item)), `${product.id}: invalid capabilities`);
    if (product.capabilities.includes('web')) {
      const web = new URL(product.webUrl);
      assert(web.protocol === 'https:' && web.hostname === 'shadowplusing.us' && web.pathname.endsWith('/'), `${product.id}: invalid Web URL`);
    } else {
      assert(product.webUrl === undefined, `${product.id}: desktop-only product has Web URL`);
    }
    if (product.release !== null) {
      assert(product.capabilities.includes('desktop'), `${product.id}: release on non-desktop product`);
      assertSemver(product.release.version, `${product.id} version`);
      assert(!Number.isNaN(Date.parse(product.release.publishedAt)), `${product.id}: invalid publication date`);
      assert(Array.isArray(product.release.downloads) && product.release.downloads.length > 0, `${product.id}: release has no downloads`);
      const files = new Set();
      for (const download of product.release.downloads) {
        validateDownload(download, product.id, product.release.version);
        assert(!files.has(download.fileName), `${product.id}: duplicate file ${download.fileName}`);
        files.add(download.fileName);
      }
    }
  }
  for (const product of PRODUCTS) assert(ids.has(product), `Missing required product: ${product}`);
  return catalog;
}

export function validateChannel(channel, product) {
  assertSemver(channel?.version, `${product} channel version`);
  assert(typeof channel.notes === 'string', `${product}: missing notes`);
  assert(!Number.isNaN(Date.parse(channel.pub_date)), `${product}: invalid pub_date`);
  assert(channel.platforms && Object.keys(channel.platforms).length > 0, `${product}: channel has no platforms`);
  for (const [target, entry] of Object.entries(channel.platforms)) {
    assert(TARGETS.has(target), `${product}: unsupported updater target ${target}`);
    const url = new URL(entry.url);
    assert(url.hostname === RELEASE_HOST && url.pathname.includes(`/${product}-v${channel.version}/`) && url.pathname.endsWith('.app.tar.gz'), `${product}: invalid updater URL`);
    assert(typeof entry.signature === 'string' && entry.signature.length > 100, `${product}: missing updater signature`);
  }
  return channel;
}
