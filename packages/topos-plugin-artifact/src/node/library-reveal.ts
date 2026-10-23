import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';

import { ControlError } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import type { ArtifactLibrary } from '../library/library.js';
import type { Artifact } from '../artifact/types.js';
import { deliveredPathOf, requireWorkspace } from './library-query.js';

async function sourceState(
  target: string,
  artifact: Artifact,
): Promise<'missing' | 'changed' | 'match'> {
  const file = await stat(target).catch(() => undefined);
  if (file?.isFile() !== true) {
    return 'missing';
  }
  if (file.size !== artifact.bytes) {
    return 'changed';
  }
  try {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(target)) {
      hash.update(chunk);
    }
    return hash.digest('hex') === artifact.digest ? 'match' : 'changed';
  } catch {
    return 'missing';
  }
}

export async function revealArtifact(
  context: PluginControlContext,
  library: ArtifactLibrary,
  workspaceId: string,
  id: string,
): Promise<{ readonly path: string; readonly selected: boolean }> {
  const lookup = await library.get(id);
  if (lookup.kind === 'missing') {
    throw new ControlError(
      'LIBRARY_MISSING',
      '资料库中没有这件产物，它可能从未生成或已被删除。请在「资料库」中确认后重试。',
      { rpcCode: -32004 },
    );
  }
  if (lookup.kind === 'cleaned') {
    throw new ControlError(
      'LIBRARY_CLEANED',
      '这份产物的内容已按保留策略清理，无法预览、下载或定位到对应版本。请重新生成后再打开文件位置。',
      { rpcCode: -32005 },
    );
  }
  const root = await requireWorkspace(context).rootOf(workspaceId);
  const target = deliveredPathOf(root, lookup.entry.artifact);
  const state = target === undefined ? 'missing' : await sourceState(target, lookup.entry.artifact);
  if (target === undefined || state === 'missing') {
    throw new ControlError(
      'ARTIFACT_SOURCE_MISSING',
      '原文件已不在记录的位置，无法在文件管理器中定位。快照仍可取回，请预览或下载当前产物。',
      { rpcCode: -32004 },
    );
  }
  if (state === 'changed') {
    throw new ControlError(
      'ARTIFACT_SOURCE_CHANGED',
      '原文件的内容已与这份产物不同，无法定位到对应版本。请预览或下载当前产物的快照。',
      { rpcCode: -32005 },
    );
  }
  if (context.nativeReveal === undefined) {
    throw new ControlError(
      'REVEAL_UNSUPPORTED',
      '当前宿主未提供打开文件位置的能力。请手动前往该工作区目录查看。',
    );
  }
  await context.nativeReveal.reveal(target, true);
  return { path: target, selected: true };
}
