import { existsSync, statSync } from 'node:fs';

import { ControlError } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import type { ArtifactLibrary } from '../library/library.js';
import { deliveredPathOf, requireWorkspace } from './library-query.js';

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
  const root = await requireWorkspace(context).rootOf(workspaceId);
  const target = deliveredPathOf(root, lookup.entry.artifact);
  if (target === undefined || !existsSync(target) || !statSync(target).isFile()) {
    throw new ControlError(
      'ARTIFACT_SOURCE_MISSING',
      '原文件已不在记录的位置，无法在文件管理器中定位。资料库仍保存着文件快照，请在「我的文件」中预览或下载。',
      { rpcCode: -32004 },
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
