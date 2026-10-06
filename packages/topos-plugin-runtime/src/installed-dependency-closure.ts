import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  captureInstalledDependencyGraph,
  type CapturedInstalledGraph,
  type InstalledGraphNode,
  type InstalledPackageManifest,
} from './installed-dependency-graph.js';
import { pluginPackageDigest } from './installed-discovery.js';
import type { InstalledObjectSealV2, InstalledObjectTarget } from './installed-object-format.js';
import {
  encodeInstalledResolutionReceipt,
  installedResolutionReceiptDigest,
  parseInstalledResolutionReceipt,
  type InstalledFileFormat,
  type InstalledResolutionReceiptV1,
} from './installed-resolution-receipt.js';

export interface PreparedInstalledObject {
  readonly objectDigest: string;
  readonly rootPackageDigest: string;
  readonly closureDigest: string;
  readonly resolutionReceiptDigest: string;
  readonly receipt: InstalledResolutionReceiptV1;
  readonly seal: InstalledObjectSealV2;
}

export interface PrepareInstalledDependencyClosureOptions {
  readonly afterGraphCapture?: (() => Promise<void> | void) | undefined;
  readonly afterCopy?: ((packageRoot: string) => Promise<void> | void) | undefined;
  readonly afterCopiedDigest?: (() => Promise<void> | void) | undefined;
}

const digestPattern = /^sha256:[0-9a-f]{64}$/u;

function sha256(value: string | Uint8Array): string {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`;
}

async function copyPayload(source: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (entry.name === 'node_modules' && entry.isDirectory()) {
      continue;
    }
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    const info = await lstat(from);
    if (info.isDirectory()) {
      // eslint-disable-next-line no-await-in-loop -- payload copy must preserve deterministic full-tree validation.
      await copyPayload(from, to);
    } else if (info.isFile() && info.nlink === 1) {
      // eslint-disable-next-line no-await-in-loop -- every copied byte is inventoried below.
      await copyFile(from, to);
    } else {
      throw new TypeError(`Package payload contains an unsafe entry: ${from}.`);
    }
  }
}

async function assertSourceIdentity(node: InstalledGraphNode): Promise<void> {
  const [info, resolved] = await Promise.all([lstat(node.sourceRoot), realpath(node.sourceRoot)]);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    info.dev !== node.sourceDevice ||
    info.ino !== node.sourceInode ||
    resolved !== node.resolvedRoot
  ) {
    throw new TypeError(`Package ${node.manifest.name} changed while staging.`);
  }
}

function formatOf(
  file: string,
  packageType: InstalledPackageManifest['type'],
): InstalledFileFormat {
  if (file.endsWith('.mjs')) {
    return 'module';
  }
  if (file.endsWith('.cjs')) {
    return 'commonjs';
  }
  if (file.endsWith('.js')) {
    return packageType === 'module' ? 'module' : 'commonjs';
  }
  if (file.endsWith('.json')) {
    return 'json';
  }
  if (file.endsWith('.wasm')) {
    return 'wasm';
  }
  if (file.endsWith('.node')) {
    return 'addon';
  }
  return 'asset';
}

async function inventoryOf(
  objectRoot: string,
  graph: CapturedInstalledGraph,
): Promise<InstalledResolutionReceiptV1['files']> {
  const files: InstalledResolutionReceiptV1['files'][number][] = [];
  for (const node of graph.nodes) {
    const relativeRoot = node.nodeId === 'root' ? 'package' : `closure/${node.nodeId}/package`;
    const packageRoot = path.join(objectRoot, ...relativeRoot.split('/'));
    const walk = async (current: string): Promise<void> => {
      for (const entry of await readdir(current, { withFileTypes: true })) {
        const target = path.join(current, entry.name);
        if (entry.isDirectory()) {
          // eslint-disable-next-line no-await-in-loop -- inventory ordering is normalized after full traversal.
          await walk(target);
          continue;
        }
        const [bytes, info] = await Promise.all([readFile(target), lstat(target)]);
        if (!info.isFile() || info.nlink !== 1) {
          throw new TypeError(`Staged payload contains an unsafe entry: ${target}.`);
        }
        const relative = path.relative(objectRoot, target).split(path.sep).join('/');
        files.push(
          Object.freeze({
            path: relative,
            digest: sha256(bytes),
            size: bytes.byteLength,
            executable: (info.mode & 0o111) !== 0,
            format: formatOf(relative, node.manifest.type),
          }),
        );
      }
    };
    // eslint-disable-next-line no-await-in-loop -- each graph node owns a distinct staged payload root.
    await walk(packageRoot);
  }
  return Object.freeze(files.sort((left, right) => left.path.localeCompare(right.path)));
}

function entryOf(
  node: InstalledGraphNode,
  files: InstalledResolutionReceiptV1['files'],
  mode: 'import' | 'require',
): string {
  const root = node.nodeId === 'root' ? 'package' : `closure/${node.nodeId}/package`;
  let declared: unknown = node.manifest.exports;
  if (
    declared !== undefined &&
    typeof declared === 'object' &&
    declared !== null &&
    !Array.isArray(declared)
  ) {
    const exportsRecord = declared as Record<string, unknown>;
    if (
      Object.keys(exportsRecord).some((key) => key.startsWith('.')) &&
      !Object.hasOwn(exportsRecord, '.')
    ) {
      throw new TypeError(`Package ${node.manifest.name} does not export its root.`);
    }
    declared = Object.hasOwn(exportsRecord, '.') ? exportsRecord['.'] : exportsRecord;
  }
  if (typeof declared === 'object' && declared !== null && !Array.isArray(declared)) {
    const conditions = declared as Record<string, unknown>;
    declared = conditions[mode] ?? conditions.node ?? conditions.default;
  }
  const relative = typeof declared === 'string' ? declared : (node.manifest.main ?? 'index.js');
  const normalized = relative.replace(/^\.\//u, '');
  const target = `${root}/${normalized}`;
  if (!files.some((file) => file.path === target)) {
    throw new TypeError(`Package ${node.manifest.name} entry does not exist: ${relative}.`);
  }
  return target;
}

function resolutionsOf(
  graph: CapturedInstalledGraph,
  files: InstalledResolutionReceiptV1['files'],
): InstalledResolutionReceiptV1['resolutions'] {
  const result: InstalledResolutionReceiptV1['resolutions'][number][] = [];
  const fileByPath = new Map(files.map((file) => [file.path, file]));
  const nodeById = new Map(graph.nodes.map((node) => [node.nodeId, node]));
  const importers = files.filter((file) => file.format === 'module' || file.format === 'commonjs');
  for (const importer of importers) {
    const owner = graph.nodes.find((node) => {
      const root = node.nodeId === 'root' ? 'package/' : `closure/${node.nodeId}/package/`;
      return importer.path.startsWith(root);
    });
    if (owner === undefined) {
      continue;
    }
    const ownerRoot = owner.nodeId === 'root' ? 'package/' : `closure/${owner.nodeId}/package/`;
    for (const target of files.filter((file) => file.path.startsWith(ownerRoot))) {
      let specifier = path.posix.relative(path.posix.dirname(importer.path), target.path);
      if (!specifier.startsWith('.')) {
        specifier = `./${specifier}`;
      }
      for (const mode of ['import', 'require'] as const) {
        result.push({
          importer: importer.path,
          specifier,
          mode,
          conditionSetId: `${mode}-default`,
          target: target.path,
          targetDigest: target.digest,
          format: target.format,
        });
      }
    }
    for (const edge of graph.edges.filter(
      (candidate) =>
        candidate.consumerNodeId === owner.nodeId && candidate.targetNodeId !== undefined,
    )) {
      const dependency = nodeById.get(edge.targetNodeId!);
      if (dependency === undefined) {
        continue;
      }
      for (const mode of ['import', 'require'] as const) {
        const targetPath = entryOf(dependency, files, mode);
        const target = fileByPath.get(targetPath)!;
        result.push({
          importer: importer.path,
          specifier: edge.dependencyName,
          mode,
          conditionSetId: `${mode}-default`,
          target: target.path,
          targetDigest: target.digest,
          format: target.format,
        });
      }
    }
  }
  const unique = new Map<string, InstalledResolutionReceiptV1['resolutions'][number]>();
  for (const resolution of result) {
    const key = `${resolution.importer}\0${resolution.specifier}\0${resolution.mode}\0${resolution.conditionSetId}`;
    const existing = unique.get(key);
    if (existing !== undefined && existing.target !== resolution.target) {
      throw new TypeError(`Resolution key ${key} has conflicting targets.`);
    }
    unique.set(key, resolution);
  }
  return Object.freeze(
    [...unique.values()].sort((left, right) =>
      `${left.importer}\0${left.specifier}\0${left.mode}\0${left.conditionSetId}`.localeCompare(
        `${right.importer}\0${right.specifier}\0${right.mode}\0${right.conditionSetId}`,
      ),
    ),
  );
}

async function verifyObjectLayout(
  objectRoot: string,
  receipt: InstalledResolutionReceiptV1,
): Promise<void> {
  const rootEntries = await readdir(objectRoot, { withFileTypes: true });
  const allowedRoot = new Set(['package', 'closure', 'RESOLUTION.json', 'COMMITTED.json']);
  if (rootEntries.some((entry) => !allowedRoot.has(entry.name))) {
    throw new TypeError('Installed object contains an undeclared root entry.');
  }
  const expectedClosure = receipt.packages
    .filter((pkg) => pkg.nodeId !== receipt.rootNodeId)
    .map((pkg) => pkg.nodeId)
    .sort();
  const closureEntry = rootEntries.find((entry) => entry.name === 'closure');
  if (expectedClosure.length === 0) {
    if (closureEntry !== undefined) {
      throw new TypeError('Installed object contains an undeclared closure directory.');
    }
    return;
  }
  if (closureEntry?.isDirectory() !== true) {
    throw new TypeError('Installed object dependency closure is missing.');
  }
  const actualClosure = (await readdir(path.join(objectRoot, 'closure'), { withFileTypes: true }))
    .map((entry) => {
      if (!entry.isDirectory()) {
        throw new TypeError('Installed closure contains a non-directory node.');
      }
      return entry.name;
    })
    .sort();
  if (JSON.stringify(actualClosure) !== JSON.stringify(expectedClosure)) {
    throw new TypeError('Installed closure nodes do not match the receipt.');
  }
}

function closureDigestOf(files: InstalledResolutionReceiptV1['files']): string {
  return sha256(
    files
      .map((file) => `${file.path}\0${file.digest}\0${file.size}\0${file.executable ? 1 : 0}`)
      .join('\n'),
  );
}

function objectDigestOf(
  rootPackageDigest: string,
  closureDigest: string,
  resolutionReceiptDigest: string,
  target: InstalledObjectTarget,
): string {
  return sha256(
    JSON.stringify({
      algorithm: 'topos.installed-object.v2',
      rootPackageDigest,
      closureDigest,
      resolutionReceiptDigest,
      target,
    }),
  );
}

async function verifiedInventoryOf(
  objectRoot: string,
  receipt: InstalledResolutionReceiptV1,
): Promise<InstalledResolutionReceiptV1['files']> {
  const expected = new Map(receipt.files.map((file) => [file.path, file]));
  const files: InstalledResolutionReceiptV1['files'][number][] = [];
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const target = path.join(current, entry.name);
      if (entry.isDirectory()) {
        // eslint-disable-next-line no-await-in-loop -- verifier must enumerate every staged payload byte.
        await walk(target);
        continue;
      }
      const relative = path.relative(objectRoot, target).split(path.sep).join('/');
      const declared = expected.get(relative);
      const [bytes, info] = await Promise.all([readFile(target), lstat(target)]);
      if (declared === undefined || !info.isFile() || info.nlink !== 1) {
        throw new TypeError(`Installed object contains an undeclared or unsafe file: ${relative}.`);
      }
      files.push({
        path: relative,
        digest: sha256(bytes),
        size: bytes.byteLength,
        executable: (info.mode & 0o111) !== 0,
        format: declared.format,
      });
    }
  };
  for (const pkg of receipt.packages) {
    const packageRoot = path.join(objectRoot, ...pkg.root.split('/'));
    const [info, resolvedObject, resolvedPackage] = await Promise.all([
      lstat(packageRoot),
      realpath(objectRoot),
      realpath(packageRoot),
    ]);
    const relative = path.relative(resolvedObject, resolvedPackage);
    if (
      !info.isDirectory() ||
      relative === '..' ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      throw new TypeError(`Installed package root escapes its object: ${pkg.root}.`);
    }
    // eslint-disable-next-line no-await-in-loop -- package roots are disjoint and all must be enumerated.
    await walk(packageRoot);
  }
  return Object.freeze(files.sort((left, right) => left.path.localeCompare(right.path)));
}

export async function prepareInstalledDependencyClosure(
  sourceRoot: string,
  objectRoot: string,
  target: InstalledObjectTarget,
  options: PrepareInstalledDependencyClosureOptions = {},
): Promise<PreparedInstalledObject> {
  const graph = await captureInstalledDependencyGraph(sourceRoot, target);
  await options.afterGraphCapture?.();
  for (const node of graph.nodes) {
    const destination =
      node.nodeId === 'root'
        ? path.join(objectRoot, 'package')
        : path.join(objectRoot, 'closure', node.nodeId, 'package');
    // eslint-disable-next-line no-await-in-loop -- source identity is pinned before each payload copy.
    await assertSourceIdentity(node);
    // eslint-disable-next-line no-await-in-loop -- every package is copied and re-digested independently.
    await copyPayload(node.sourceRoot, destination);
  }
  await options.afterCopy?.(path.join(objectRoot, 'package'));
  for (const node of graph.nodes) {
    const destination =
      node.nodeId === 'root'
        ? path.join(objectRoot, 'package')
        : path.join(objectRoot, 'closure', node.nodeId, 'package');
    // eslint-disable-next-line no-await-in-loop -- source mutation is checked after all payload copies.
    // eslint-disable-next-line no-await-in-loop -- source identity must still match after the payload copy.
    await assertSourceIdentity(node);
    const [sourceDigest, copiedDigest] = await Promise.all([
      pluginPackageDigest(node.sourceRoot, { ignoredRootDirectories: ['node_modules'] }),
      pluginPackageDigest(destination),
    ]);
    if (sourceDigest !== node.payloadDigest || copiedDigest !== node.payloadDigest) {
      throw new TypeError(`Package ${node.manifest.name} changed while staging.`);
    }
  }
  await options.afterCopiedDigest?.();
  for (const node of graph.nodes) {
    // eslint-disable-next-line no-await-in-loop -- late path/inode substitution must fail before receipt publication.
    await assertSourceIdentity(node);
    // eslint-disable-next-line no-await-in-loop -- late source mutation must not survive receipt generation.
    if (
      (await pluginPackageDigest(node.sourceRoot, { ignoredRootDirectories: ['node_modules'] })) !==
      node.payloadDigest
    ) {
      throw new TypeError(`Package ${node.manifest.name} changed while staging.`);
    }
  }
  const files = await inventoryOf(objectRoot, graph);
  const packages = graph.nodes.map((node) => ({
    nodeId: node.nodeId,
    name: node.manifest.name,
    version: node.manifest.version,
    root: node.nodeId === 'root' ? 'package' : `closure/${node.nodeId}/package`,
    manifestDigest: node.manifestDigest,
  }));
  const nativeAddons = files
    .filter((file) => file.format === 'addon')
    .map((file) => ({ path: file.path, digest: file.digest, ...target }));
  const receiptSource = encodeInstalledResolutionReceipt({
    version: 1,
    algorithm: 'topos.installed-resolution.v1',
    rootNodeId: graph.root.nodeId,
    target,
    conditionSets: [
      { id: 'import-default', mode: 'import', conditions: ['default', 'import', 'node'] },
      { id: 'require-default', mode: 'require', conditions: ['default', 'node', 'require'] },
    ],
    files,
    packages,
    dependencyEdges: graph.edges,
    resolutions: resolutionsOf(graph, files),
    builtins: [],
    nativeAddons,
  });
  await writeFile(path.join(objectRoot, 'RESOLUTION.json'), receiptSource);
  const receipt = parseInstalledResolutionReceipt(receiptSource);
  const resolutionReceiptDigest = installedResolutionReceiptDigest(receiptSource);
  const closureDigest = closureDigestOf(files);
  const objectDigest = objectDigestOf(
    graph.root.payloadDigest,
    closureDigest,
    resolutionReceiptDigest,
    target,
  );
  const seal: InstalledObjectSealV2 = Object.freeze({
    version: 2,
    algorithm: 'topos.installed-object.v2',
    objectDigest,
    rootPackageDigest: graph.root.payloadDigest,
    closureDigest,
    resolutionReceiptDigest,
    target,
  });
  return Object.freeze({
    objectDigest,
    rootPackageDigest: graph.root.payloadDigest,
    closureDigest,
    resolutionReceiptDigest,
    receipt,
    seal,
  });
}

export async function verifyInstalledDependencyClosure(
  objectRoot: string,
  seal: InstalledObjectSealV2,
): Promise<InstalledResolutionReceiptV1> {
  const receiptPath = path.join(objectRoot, 'RESOLUTION.json');
  const receiptInfo = await lstat(receiptPath);
  if (!receiptInfo.isFile() || receiptInfo.nlink !== 1) {
    throw new TypeError('Installed resolution receipt is not an owned regular file.');
  }
  const source = await readFile(receiptPath, 'utf8');
  const receipt = parseInstalledResolutionReceipt(source);
  if (
    installedResolutionReceiptDigest(source) !== seal.resolutionReceiptDigest ||
    JSON.stringify(receipt.target) !== JSON.stringify(seal.target)
  ) {
    throw new TypeError('Installed resolution receipt does not match its seal.');
  }
  await verifyObjectLayout(objectRoot, receipt);
  const files = await verifiedInventoryOf(objectRoot, receipt);
  if (JSON.stringify(files) !== JSON.stringify(receipt.files)) {
    throw new TypeError('Installed object payload does not match its receipt inventory.');
  }
  const rootPackageDigest = await pluginPackageDigest(path.join(objectRoot, 'package'));
  const closureDigest = closureDigestOf(files);
  const objectDigest = objectDigestOf(
    rootPackageDigest,
    closureDigest,
    seal.resolutionReceiptDigest,
    seal.target,
  );
  if (
    !digestPattern.test(objectDigest) ||
    rootPackageDigest !== seal.rootPackageDigest ||
    closureDigest !== seal.closureDigest ||
    objectDigest !== seal.objectDigest ||
    path.basename(objectRoot) !== objectDigest.slice('sha256:'.length)
  ) {
    throw new TypeError('Installed object digest verification failed.');
  }
  return receipt;
}
