import path from 'node:path';

import type { DocStore } from '@topos/core';
import { assertSafePathSegment, WORKFLOW_FILE_NAME } from '@topos/core';

import { HostError } from './errors.js';

export interface AssetPaths {
  readonly skills: string;
  readonly experts: string;
  readonly workflows: string;
}

export async function listNamedDirs(
  docs: DocStore,
  root: string,
  fileName: string,
): Promise<readonly string[]> {
  const keys = await docs.list(root);
  const names = new Set<string>();
  const suffix = `/${fileName}`;
  for (const key of keys) {
    if (!key.endsWith(suffix)) {
      continue;
    }
    const relative = path.posix.normalize(key.replaceAll('\\', '/'));
    const parts = relative.split('/');
    const file = parts[parts.length - 1];
    const name = parts[parts.length - 2];
    if (file === fileName && name !== undefined) {
      names.add(name);
    }
  }
  return [...names].sort();
}

export async function listNamedFiles(
  docs: DocStore,
  root: string,
  ext: string,
): Promise<readonly string[]> {
  const keys = await docs.list(root);
  return keys
    .filter((key) => key.endsWith(ext))
    .map((key) => path.basename(key, ext))
    .sort();
}

export async function readAsset(docs: DocStore, filePath: string): Promise<string> {
  const raw = await docs.read(filePath);
  if (raw === null) {
    throw new HostError('ASSET_NOT_FOUND', `资产不存在：${filePath}`);
  }
  return raw;
}

export async function writeSkill(
  docs: DocStore,
  paths: AssetPaths,
  name: string,
  body: string,
): Promise<void> {
  const safe = assertSafePathSegment(name, 'skill');
  await docs.write(path.join(paths.skills, safe, 'SKILL.md'), body);
}

export async function writeExpert(
  docs: DocStore,
  paths: AssetPaths,
  name: string,
  body: string,
): Promise<void> {
  const safe = assertSafePathSegment(name, 'expert');
  await docs.write(path.join(paths.experts, `${safe}.json`), body);
}

export async function writeWorkflow(
  docs: DocStore,
  paths: AssetPaths,
  name: string,
  body: string,
): Promise<void> {
  const safe = assertSafePathSegment(name, 'workflow');
  await docs.write(path.join(paths.workflows, safe, WORKFLOW_FILE_NAME), body);
}

export function skillPath(paths: AssetPaths, name: string): string {
  return path.join(paths.skills, assertSafePathSegment(name, 'skill'), 'SKILL.md');
}

export function expertPath(paths: AssetPaths, name: string): string {
  return path.join(paths.experts, `${assertSafePathSegment(name, 'expert')}.json`);
}

export function workflowPath(paths: AssetPaths, name: string): string {
  return path.join(paths.workflows, assertSafePathSegment(name, 'workflow'), WORKFLOW_FILE_NAME);
}
