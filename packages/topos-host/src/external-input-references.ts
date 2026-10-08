import type { SessionContext } from '@topos/core';
import { materializePluginExternalInput } from '@topos/plugin-runtime';
import type { ToposHost } from './host.js';
import type { QueuedInput } from './types.js';
import { externalRuntimeIfOpen } from './external-agent-runtime.js';
import { externalFileReferences } from './external-file-references.js';

export interface ExternalInputReferences {
  readonly snapshot: NonNullable<QueuedInput['externalInputSnapshot']>;
  readonly deliveredText: string;
}

/** 把 Topos 引用转换成外部运行时可读的稳定交付文本。 */
export async function prepareExternalInputReferences(
  host: ToposHost,
  owner: SessionContext,
  sessionId: string,
  sourceText: string,
  userId: string,
  previous?: QueuedInput['externalInputSnapshot'],
): Promise<ExternalInputReferences> {
  /*
   * 插件转换每次都跑，哪怕文件副本快照命中：转换可能校验活的插件资产引用，而文件快照
   * 只保证已经复制的文件字节稳定，不能证明插件资产仍存在。平台只负责先转换、后复制，
   * 不解释任何插件文法。
   */
  const transformed = await materializePluginExternalInput(
    host.pluginContributions,
    owner,
    sourceText,
  );
  const deliveredText =
    previous?.sessionId === sessionId &&
    previous.workspaceId === owner.workspace.workspaceId &&
    previous.sourceText === sourceText
      ? previous.deliveredText
      : await externalFileReferences(
          owner,
          transformed,
          userId,
          externalRuntimeIfOpen(host)?.files,
        );
  return {
    deliveredText,
    snapshot: {
      sessionId,
      workspaceId: owner.workspace.workspaceId,
      sourceText,
      deliveredText,
    },
  };
}
