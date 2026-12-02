import type { SessionContext } from '@topos/core';

import type { ExternalFileLibrary } from '../../file-library.js';
import { externalFileReferences } from './file-references.js';

/** 提交时形成的交付文本快照：排队放行与队列编辑时，正文未变就复用同一份文件副本。 */
export interface ExternalInputSnapshot {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly sourceText: string;
  readonly deliveredText: string;
}

export interface ExternalInputReferences {
  readonly snapshot: ExternalInputSnapshot;
  readonly deliveredText: string;
}

/** 把 Topos 引用转换成外部运行时可读的稳定交付文本。 */
export async function prepareExternalInputReferences(
  owner: SessionContext,
  sourceText: string,
  options: {
    readonly userId: string;
    readonly files: ExternalFileLibrary | undefined;
    /** 平台的插件输入转换（与主模型同一份）；本插件不解释其它插件的文法。 */
    readonly transformInput: (text: string) => Promise<string>;
    readonly previous?: ExternalInputSnapshot | undefined;
  },
): Promise<ExternalInputReferences> {
  /*
   * 插件转换每次都跑，哪怕文件副本快照命中：转换可能校验活的插件资产引用，而文件快照
   * 只保证已经复制的文件字节稳定，不能证明插件资产仍存在。先转换、后复制。
   */
  const transformed = await options.transformInput(sourceText);
  const previous = options.previous;
  const deliveredText =
    previous?.sessionId === owner.sessionId &&
    previous.workspaceId === owner.workspace.workspaceId &&
    previous.sourceText === sourceText
      ? previous.deliveredText
      : await externalFileReferences(owner, transformed, options.userId, options.files);
  return {
    deliveredText,
    snapshot: {
      sessionId: owner.sessionId,
      workspaceId: owner.workspace.workspaceId,
      sourceText,
      deliveredText,
    },
  };
}

/** 排队私有状态里取回快照；形状不对就当没有（重新复制，而不是信一份坏数据）。 */
export function snapshotOf(value: unknown): ExternalInputSnapshot | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  return ['sessionId', 'workspaceId', 'sourceText', 'deliveredText'].every(
    (key) => typeof raw[key] === 'string',
  )
    ? (raw as unknown as ExternalInputSnapshot)
    : undefined;
}
