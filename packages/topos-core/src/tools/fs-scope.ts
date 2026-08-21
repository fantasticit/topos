/**
 * 读写工具共用的 **`scope` 这一个字段**：写哪一片、以及它的入参校验。
 *
 * 单独一个文件，是因为 `Read` / `Write` / `Edit` 三个工具必须对同一个字面量给出
 * 同一种解读。各写一遍的话，某天有人给其中一个加了第三个取值，另外两个会把它
 * 当成"不认识的值"——而三者的错误分支恰好都是 `invalid-input`，从外面看不出差别。
 */
import type { ToolInputSchema } from './types.js';
import type { RuntimeWriteAccess } from './guard.js';
import { stringField } from './types.js';

export const FS_SCOPES = ['workspace', 'runtime'] as const;

export type FsScope = (typeof FS_SCOPES)[number];

export interface FsWriteOptions {
  /**
   * 模型可写的运行时目录，由组合根从 `runtimeWritableRoots` 那一份配置派生。
   *
   * **缺省不给即那条路一律拒绝**（fail-closed）：不给就没有任何路径写得通，
   * 而不是悄悄退回工作区边界去写一个同名文件。
   */
  readonly runtimeWrite?: RuntimeWriteAccess | undefined;
}

/** `scope` 字段的 schema 片段。三个工具共用一份描述，模型才不会以为它们各不相同。 */
export function writeScopeSchema(): ToolInputSchema['properties'] {
  return {
    scope: {
      description:
        `写哪一片：${FS_SCOPES.join(' / ')}，缺省 workspace。` +
        'runtime 是运行时自己那片目录里**被显式开放出来的那几个**（如主题）；' +
        '捆绑的运行时、插件产物、会话日志与配置不在其中，改不得。',
      enum: [...FS_SCOPES],
      type: 'string',
    },
  };
}

/**
 * 读哪一片 / 写哪一片。写了个不认识的值即入参错误——静默按缺省跑等于替模型改了它的意图，
 * 而在写这条路上，那意味着它以为在改主题、实际改了工作区里的同名文件。
 */
export function runtimeScopeField(input: unknown): FsScope | null {
  const raw = stringField(input, 'scope');
  if (raw === undefined) {
    return 'workspace';
  }
  return (FS_SCOPES as readonly string[]).includes(raw) ? (raw as FsScope) : null;
}
