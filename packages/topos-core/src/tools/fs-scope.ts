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

/**
 * 写入类工具 `path` 与 `scope` 两格的 schema 片段，按**有没有可写的运行时根**出两种形状。
 *
 * **没有可写根时 `scope` 不进 schema**（照 `runInBackground` 那条样板：缺省一个都不接，
 * 不接的结果是字段不出现，而不是出现了却每次被拒）。命令行那一侧从不开放运行时可写根，
 * 此前 `scope=runtime` 摆在表上，模型照着填就撞 `guardRuntimeWritePath` 的空表拒绝。
 * 有可写根时把**实际的根**渲染进描述——「如某个数据子目录」是某个宿主的概念，根的路径才是事实。
 */
export function writeSchemaFields(roots: readonly string[]): ToolInputSchema['properties'] {
  if (roots.length === 0) {
    return {
      path: { description: '文件路径，可相对可绝对；相对路径以工作区根为基准。', type: 'string' },
    };
  }
  return {
    path: {
      description: '文件路径，可相对可绝对；相对路径以所选 scope 的根为基准。',
      type: 'string',
    },
    scope: {
      description:
        `写哪一片：${FS_SCOPES.join(' / ')}，缺省 workspace。` +
        `runtime 只写得进这几个目录：${roots.join('、')}。`,
      enum: [...FS_SCOPES],
      type: 'string',
    },
  };
}

/** 工具描述里关于 `scope=runtime` 的那半句：没有可写根时一个字都不说。 */
export function runtimeScopeNote(roots: readonly string[]): string {
  return roots.length === 0 ? '' : '缺省写工作区；scope=runtime 写开放的运行时目录。';
}

/**
 * 读哪一片 / 写哪一片。写了个不认识的值即入参错误——静默按缺省跑等于替模型改了它的意图，
 * 而在写这条路上，那意味着它以为在改开放目录里的文件、实际改了工作区里的同名文件。
 */
export function runtimeScopeField(input: unknown): FsScope | null {
  const raw = stringField(input, 'scope');
  if (raw === undefined) {
    return 'workspace';
  }
  return (FS_SCOPES as readonly string[]).includes(raw) ? (raw as FsScope) : null;
}
