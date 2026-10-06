import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

import { pluginPackageDigest } from './installed-discovery.js';
import type { InstalledObjectTarget } from './installed-object-format.js';

export interface InstalledPackageManifest {
  readonly name: string;
  readonly version: string;
  readonly type?: 'module' | 'commonjs';
  readonly main?: string;
  readonly exports?: unknown;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly optionalDependencies: Readonly<Record<string, string>>;
  readonly peerDependencies: Readonly<Record<string, string>>;
  readonly optionalPeers: ReadonlySet<string>;
  readonly os?: readonly string[];
  readonly cpu?: readonly string[];
}

export interface InstalledGraphNode {
  readonly nodeId: string;
  readonly sourceRoot: string;
  readonly resolvedRoot: string;
  readonly sourceDevice: number;
  readonly sourceInode: number;
  readonly payloadDigest: string;
  readonly manifestDigest: string;
  readonly manifest: InstalledPackageManifest;
}

export interface InstalledGraphEdge {
  readonly consumerNodeId: string;
  readonly dependencyName: string;
  readonly kind: 'dependency' | 'optional' | 'peer';
  readonly targetNodeId?: string;
  readonly omitted?: 'not-installed' | 'target-mismatch';
}

export interface CapturedInstalledGraph {
  readonly root: InstalledGraphNode;
  readonly nodes: readonly InstalledGraphNode[];
  readonly edges: readonly InstalledGraphEdge[];
}

interface DependencyDeclaration {
  readonly name: string;
  readonly range: string;
  readonly kind: 'dependency' | 'optional' | 'peer';
  readonly optional: boolean;
}

function sha256(value: string): string {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`;
}

function plainRecord(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${name} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function stringMap(value: unknown, name: string): Readonly<Record<string, string>> {
  if (value === undefined) {
    return Object.freeze({});
  }
  const record = plainRecord(value, name);
  const result: Record<string, string> = {};
  for (const key of Object.keys(record).sort()) {
    const range = record[key];
    if (key === '' || key.includes('\0') || typeof range !== 'string' || range === '') {
      throw new TypeError(`${name} contains an invalid dependency declaration.`);
    }
    Object.defineProperty(result, key, { value: range, enumerable: true });
  }
  return Object.freeze(result);
}

function stringArray(value: unknown, name: string): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || item === '')) {
    throw new TypeError(`${name} must be a string array.`);
  }
  return Object.freeze([...value]);
}

async function manifestOf(
  root: string,
): Promise<{ manifest: InstalledPackageManifest; digest: string }> {
  const source = await readFile(path.join(root, 'package.json'), 'utf8');
  const raw = plainRecord(JSON.parse(source), 'package.json');
  if (
    typeof raw.name !== 'string' ||
    raw.name === '' ||
    typeof raw.version !== 'string' ||
    raw.version === ''
  ) {
    throw new TypeError('package.json must declare name and version.');
  }
  if (raw.type !== undefined && raw.type !== 'module' && raw.type !== 'commonjs') {
    throw new TypeError('package.json type is unsupported.');
  }
  if (raw.main !== undefined && typeof raw.main !== 'string') {
    throw new TypeError('package.json main is invalid.');
  }
  const peerMeta =
    raw.peerDependenciesMeta === undefined
      ? {}
      : plainRecord(raw.peerDependenciesMeta, 'peerDependenciesMeta');
  const optionalPeers = new Set<string>();
  for (const [name, metadata] of Object.entries(peerMeta)) {
    if (plainRecord(metadata, `peerDependenciesMeta.${name}`).optional === true) {
      optionalPeers.add(name);
    }
  }
  const os = stringArray(raw.os, 'os');
  const cpu = stringArray(raw.cpu, 'cpu');
  return {
    manifest: Object.freeze({
      name: raw.name,
      version: raw.version,
      ...(raw.type === undefined ? {} : { type: raw.type }),
      ...(raw.main === undefined ? {} : { main: raw.main }),
      ...(raw.exports === undefined ? {} : { exports: raw.exports }),
      dependencies: stringMap(raw.dependencies, 'dependencies'),
      optionalDependencies: stringMap(raw.optionalDependencies, 'optionalDependencies'),
      peerDependencies: stringMap(raw.peerDependencies, 'peerDependencies'),
      optionalPeers: Object.freeze(optionalPeers),
      ...(os === undefined ? {} : { os }),
      ...(cpu === undefined ? {} : { cpu }),
    }),
    digest: sha256(source),
  };
}

function targetAllows(values: readonly string[] | undefined, actual: string): boolean {
  if (values === undefined) {
    return true;
  }
  const denied = values.includes(`!${actual}`);
  const positive = values.filter((value) => !value.startsWith('!'));
  return !denied && (positive.length === 0 || positive.includes(actual));
}

function versionParts(value: string): readonly [number, number, number] | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/u.exec(value);
  return match === null ? undefined : [Number(match[1]), Number(match[2]), Number(match[3])];
}

function caretSatisfies(
  actual: readonly [number, number, number],
  requested: readonly [number, number, number],
  atLeast: boolean,
): boolean {
  const [major, minor, patch] = actual;
  const [requiredMajor, requiredMinor, requiredPatch] = requested;
  if (requiredMajor > 0) {
    return atLeast && major === requiredMajor;
  }
  if (requiredMinor > 0) {
    return atLeast && major === 0 && minor === requiredMinor;
  }
  return atLeast && major === 0 && minor === 0 && patch === requiredPatch;
}

function versionSatisfies(version: string, range: string): boolean {
  if (range === '*' || range === 'latest' || range === version) {
    return true;
  }
  const actual = versionParts(version);
  const requested = versionParts(range.slice(1));
  if (actual === undefined || requested === undefined) {
    return false;
  }
  const [major, minor, patch] = actual;
  const [requiredMajor, requiredMinor, requiredPatch] = requested;
  const atLeast =
    major > requiredMajor ||
    (major === requiredMajor &&
      (minor > requiredMinor || (minor === requiredMinor && patch >= requiredPatch)));
  if (range.startsWith('^')) {
    return caretSatisfies(actual, requested, atLeast);
  }
  return range.startsWith('~') && atLeast && major === requiredMajor && minor === requiredMinor;
}

function safeDependencyName(name: string): boolean {
  return /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/iu.test(name);
}

async function dependencyRootOf(
  consumerRoot: string,
  name: string,
  snapshotRoot: string,
): Promise<string | undefined> {
  if (!safeDependencyName(name)) {
    throw new TypeError(`Dependency name ${name} is unsafe.`);
  }
  let current = consumerRoot;
  for (;;) {
    const candidate = path.join(current, 'node_modules', ...name.split('/'));
    try {
      const info = await lstat(candidate);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new TypeError(`Dependency ${name} is not an owned directory.`);
      }
      const [resolvedSnapshot, resolvedCandidate] = await Promise.all([
        realpath(snapshotRoot),
        realpath(candidate),
      ]);
      const relative = path.relative(resolvedSnapshot, resolvedCandidate);
      if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new TypeError(`Dependency ${name} escapes the installation snapshot.`);
      }
      return candidate;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
    if (path.resolve(current) === path.resolve(snapshotRoot)) {
      return undefined;
    }
    const parent = path.dirname(current);
    if (parent === current || !path.resolve(parent).startsWith(path.resolve(snapshotRoot))) {
      return undefined;
    }
    current = parent;
  }
}

function declarationsOf(manifest: InstalledPackageManifest): readonly DependencyDeclaration[] {
  const optionalNames = new Set(Object.keys(manifest.optionalDependencies));
  return [
    ...Object.entries(manifest.dependencies)
      .filter(([name]) => !optionalNames.has(name))
      .map(([name, range]) => ({ name, range, kind: 'dependency' as const, optional: false })),
    ...Object.entries(manifest.optionalDependencies).map(([name, range]) => ({
      name,
      range,
      kind: 'optional' as const,
      optional: true,
    })),
    ...Object.entries(manifest.peerDependencies).map(([name, range]) => ({
      name,
      range,
      kind: 'peer' as const,
      optional: manifest.optionalPeers.has(name),
    })),
  ].sort((left, right) =>
    `${left.name}\0${left.kind}`.localeCompare(`${right.name}\0${right.kind}`),
  );
}

function capturedGraphOf(
  root: InstalledGraphNode,
  byRoot: ReadonlyMap<string, InstalledGraphNode>,
  edges: InstalledGraphEdge[],
): CapturedInstalledGraph {
  return Object.freeze({
    root,
    nodes: Object.freeze([...byRoot.values()].sort((a, b) => a.nodeId.localeCompare(b.nodeId))),
    edges: Object.freeze(
      edges.sort((a, b) =>
        `${a.consumerNodeId}\0${a.dependencyName}\0${a.kind}`.localeCompare(
          `${b.consumerNodeId}\0${b.dependencyName}\0${b.kind}`,
        ),
      ),
    ),
  });
}

export async function captureInstalledDependencyGraph(
  sourceRoot: string,
  target: InstalledObjectTarget,
): Promise<CapturedInstalledGraph> {
  const byRoot = new Map<string, InstalledGraphNode>();
  const byId = new Map<string, string>();
  const edges: InstalledGraphEdge[] = [];
  const visit = async (root: string, rootNode: boolean): Promise<InstalledGraphNode> => {
    const [resolved, sourceInfo] = await Promise.all([realpath(root), lstat(root)]);
    if (!sourceInfo.isDirectory() || sourceInfo.isSymbolicLink()) {
      throw new TypeError(`Package root is not an owned directory: ${root}.`);
    }
    const existing = byRoot.get(resolved);
    if (existing !== undefined) {
      return existing;
    }
    const [{ manifest, digest: manifestDigest }, payloadDigest] = await Promise.all([
      manifestOf(root),
      pluginPackageDigest(root, { ignoredRootDirectories: ['node_modules'] }),
    ]);
    const baseNodeId = rootNode ? 'root' : `p_${payloadDigest.slice(-24)}`;
    let nodeId = baseNodeId;
    for (let suffix = 2; byId.has(nodeId) && byId.get(nodeId) !== resolved; suffix += 1) {
      nodeId = `${baseNodeId}_${suffix}`;
    }
    const node = Object.freeze({
      nodeId,
      sourceRoot: root,
      resolvedRoot: resolved,
      sourceDevice: sourceInfo.dev,
      sourceInode: sourceInfo.ino,
      payloadDigest,
      manifestDigest,
      manifest,
    });
    byRoot.set(resolved, node);
    byId.set(nodeId, resolved);
    for (const declaration of declarationsOf(manifest)) {
      // eslint-disable-next-line no-await-in-loop -- each edge resolves against its exact consumer ancestry.
      const dependencyRoot = await dependencyRootOf(root, declaration.name, sourceRoot);
      if (dependencyRoot === undefined) {
        if (!declaration.optional) {
          throw new TypeError(`Required dependency ${declaration.name} is not installed.`);
        }
        edges.push({
          consumerNodeId: nodeId,
          dependencyName: declaration.name,
          kind: declaration.kind,
          omitted: 'not-installed',
        });
        continue;
      }
      // eslint-disable-next-line no-await-in-loop -- edge version and target are captured before recursion.
      const dependencyManifest = await manifestOf(dependencyRoot);
      if (!versionSatisfies(dependencyManifest.manifest.version, declaration.range)) {
        throw new TypeError(
          `Dependency ${declaration.name} does not satisfy ${declaration.range}.`,
        );
      }
      const supported =
        targetAllows(dependencyManifest.manifest.os, target.platform) &&
        targetAllows(dependencyManifest.manifest.cpu, target.arch);
      if (!supported) {
        if (!declaration.optional) {
          throw new TypeError(
            `Required dependency ${declaration.name} does not support this target.`,
          );
        }
        edges.push({
          consumerNodeId: nodeId,
          dependencyName: declaration.name,
          kind: declaration.kind,
          omitted: 'target-mismatch',
        });
        continue;
      }
      // eslint-disable-next-line no-await-in-loop -- recursion preserves nested package ownership.
      const dependency = await visit(dependencyRoot, false);
      if (!versionSatisfies(dependency.manifest.version, declaration.range)) {
        throw new TypeError(`Dependency ${declaration.name} changed its declared version.`);
      }
      if (
        !targetAllows(dependency.manifest.os, target.platform) ||
        !targetAllows(dependency.manifest.cpu, target.arch)
      ) {
        throw new TypeError(`Dependency ${declaration.name} changed its target declaration.`);
      }
      edges.push({
        consumerNodeId: nodeId,
        dependencyName: declaration.name,
        kind: declaration.kind,
        targetNodeId: dependency.nodeId,
      });
    }
    return node;
  };
  const root = await visit(sourceRoot, true);
  return capturedGraphOf(root, byRoot, edges);
}
