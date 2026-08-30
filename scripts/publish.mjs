import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert, assertSemver, PRODUCTS, readJson, validateCatalog, validateChannel } from './schema.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const owner = 'shAdow-XJY-Website';
const repo = 'XJY.WEB.Releases';
const apiBase = `https://api.github.com/repos/${owner}/${repo}`;

export function validateDescriptor(descriptor) {
  assert(PRODUCTS.has(descriptor?.product), `Unsupported product: ${descriptor?.product}`);
  assertSemver(descriptor.version);
  assert(typeof descriptor.notes === 'string', 'Missing release notes');
  assert(!Number.isNaN(Date.parse(descriptor.pubDate)), 'Invalid publication date');
  assert(Array.isArray(descriptor.artifacts) && descriptor.artifacts.length >= 2, 'DMG and updater artifacts are required');
  const kinds = new Set();
  for (const artifact of descriptor.artifacts) {
    assert(artifact.platform === 'macos' && artifact.arch === 'aarch64', 'Only verified macOS arm64 artifacts are accepted');
    assert(artifact.kind === 'dmg' || artifact.kind === 'updater', `Unsupported artifact kind: ${artifact.kind}`);
    assert(typeof artifact.path === 'string' && basename(artifact.path) === artifact.path.split('/').at(-1) && /^[A-Za-z0-9][A-Za-z0-9._/-]+$/.test(artifact.path), 'Unsafe artifact path');
    assert(artifact.mime === (artifact.kind === 'dmg' ? 'application/x-apple-diskimage' : 'application/gzip'), 'Artifact MIME does not match kind');
    if (artifact.kind === 'updater') {
      assert(typeof artifact.signature === 'string' && artifact.signature.length > 100, 'Updater signature is required');
      assert(artifact.signaturePath === `${artifact.path}.sig`, 'Updater signature path must match the updater artifact');
    }
    assert(!kinds.has(artifact.kind), `Duplicate ${artifact.kind} artifact`);
    kinds.add(artifact.kind);
  }
  assert(kinds.has('dmg') && kinds.has('updater'), 'DMG and updater artifacts are required');
  return descriptor;
}

export function inspectSignature(artifact, cwd = process.cwd()) {
  const path = resolve(cwd, artifact.signaturePath);
  const bytes = readFileSync(path);
  assert(bytes.toString('utf8').trim() === artifact.signature, `${artifact.signaturePath}: signature content mismatch`);
  return {
    path,
    fileName: basename(path),
    mime: 'text/plain',
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

export function inspectArtifact(artifact, cwd = process.cwd()) {
  const path = resolve(cwd, artifact.path);
  const bytes = readFileSync(path);
  if (artifact.kind === 'updater') assert(bytes[0] === 0x1f && bytes[1] === 0x8b, `${artifact.path}: invalid gzip header`);
  if (artifact.kind === 'dmg') assert(bytes.subarray(Math.max(0, bytes.length - 512)).includes(Buffer.from('koly')), `${artifact.path}: invalid DMG trailer`);
  return {
    ...artifact,
    path,
    fileName: basename(path),
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

async function github(path, options = {}) {
  const { allowNotFound = false, ...requestOptions } = options;
  const response = await fetch(path.startsWith('http') ? path : `${apiBase}${path}`, {
    ...requestOptions,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...requestOptions.headers,
    },
  });
  if (allowNotFound && response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub ${requestOptions.method ?? 'GET'} ${path}: ${response.status} ${await response.text()}`);
  if (response.status === 204) return null;
  return response.json();
}

export function assertTagAvailable(tag, releases, tagRef) {
  assert(!releases.some((release) => release.tag_name === tag) && !tagRef, `Release tag already exists: ${tag}`);
}

async function verifyUploaded(asset, local) {
  const response = await fetch(asset.url, {
    headers: { Accept: 'application/octet-stream', Authorization: `Bearer ${process.env.GITHUB_TOKEN}` },
    redirect: 'follow',
  });
  if (!response.ok) throw new Error(`Unable to verify uploaded ${local.fileName}: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  assert(bytes.length === local.size && sha256 === local.sha256, `${local.fileName}: remote verification failed`);
}

async function atomicMetadataCommit(files, message) {
  const ref = await github('/git/ref/heads/main');
  const commit = await github(`/git/commits/${ref.object.sha}`);
  const tree = [];
  for (const [path, content] of Object.entries(files)) {
    const blob = await github('/git/blobs', { method: 'POST', body: JSON.stringify({ content, encoding: 'utf-8' }) });
    tree.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  const nextTree = await github('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: commit.tree.sha, tree }) });
  const nextCommit = await github('/git/commits', { method: 'POST', body: JSON.stringify({ message, tree: nextTree.sha, parents: [ref.object.sha] }) });
  await github('/git/refs/heads/main', { method: 'PATCH', body: JSON.stringify({ sha: nextCommit.sha, force: false }) });
}

export async function publish(descriptorPath, { updateChannel = true } = {}) {
  assert(process.env.GITHUB_TOKEN, 'GITHUB_TOKEN is required');
  const descriptor = validateDescriptor(readJson(descriptorPath));
  const artifactRoot = dirname(resolve(descriptorPath));
  const artifacts = descriptor.artifacts.map((artifact) => inspectArtifact(artifact, artifactRoot));
  const uploads = [...artifacts, inspectSignature(artifacts.find((artifact) => artifact.kind === 'updater'), artifactRoot)];
  const tag = `${descriptor.product}-v${descriptor.version}`;
  const existing = await github('/releases?per_page=100');
  const tagRef = await github(`/git/ref/tags/${encodeURIComponent(tag)}`, { allowNotFound: true });
  assertTagAvailable(tag, existing, tagRef);

  const draft = await github('/releases', {
    method: 'POST',
    body: JSON.stringify({ tag_name: tag, target_commitish: 'main', name: tag, body: descriptor.notes, draft: true, prerelease: false }),
  });
  const uploaded = [];
  for (const artifact of uploads) {
    const url = `${draft.upload_url.replace('{?name,label}', '')}?name=${encodeURIComponent(artifact.fileName)}`;
    const asset = await github(url, { method: 'POST', headers: { 'Content-Type': artifact.mime }, body: readFileSync(artifact.path) });
    await verifyUploaded(asset, artifact);
    uploaded.push(asset);
  }
  await github(`/releases/${draft.id}`, { method: 'PATCH', body: JSON.stringify({ draft: false }) });
  if (!updateChannel) {
    console.log(`[releases] migrated and verified historical ${tag} (${uploaded.length} assets)`);
    return;
  }

  const base = `https://github.com/${owner}/${repo}/releases/download/${tag}`;
  const updater = artifacts.find((artifact) => artifact.kind === 'updater');
  const channel = validateChannel({
    version: descriptor.version,
    notes: descriptor.notes,
    pub_date: descriptor.pubDate,
    platforms: { 'darwin-aarch64': { url: `${base}/${updater.fileName}`, signature: updater.signature } },
  }, descriptor.product);
  const catalog = validateCatalog(readJson(join(root, 'catalog/products.json')));
  const product = catalog.products.find((item) => item.id === descriptor.product);
  assert(product, `${descriptor.product}: missing catalog product`);
  product.release = {
    version: descriptor.version,
    publishedAt: descriptor.pubDate,
    downloads: artifacts.map((artifact) => ({
      platform: artifact.platform, arch: artifact.arch, kind: artifact.kind,
      fileName: artifact.fileName, url: `${base}/${artifact.fileName}`,
      mime: artifact.mime, size: artifact.size, sha256: artifact.sha256,
    })),
  };
  validateCatalog(catalog);
  const channelText = `${JSON.stringify(channel, null, 2)}\n`;
  const catalogText = `${JSON.stringify(catalog, null, 2)}\n`;
  await atomicMetadataCommit({
    [`channels/${descriptor.product}/stable.json`]: channelText,
    'catalog/products.json': catalogText,
  }, `release: publish ${tag}`);
  writeFileSync(join(root, 'channels', descriptor.product, 'stable.json'), channelText);
  writeFileSync(join(root, 'catalog/products.json'), catalogText);
  console.log(`[releases] published and verified ${tag} (${uploaded.length} assets)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const descriptorPath = process.argv[2];
  if (!descriptorPath) throw new Error('Usage: npm run publish -- release-descriptor.json');
  await publish(resolve(descriptorPath), { updateChannel: !process.argv.includes('--historical') });
}
