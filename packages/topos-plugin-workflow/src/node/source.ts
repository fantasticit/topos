/**
 * `WorkflowSource` 的 Node 实现：流程正文来自 `<workspace>/workflows/<name>/WORKFLOW.md`。
 *
 * 与技能来源同形态，但多一件必须说清的事：**`list()` 读了整个文件，却只交出元数据**。
 * 这不是省事，是渐进加载的兑现点——几十个流程的正文全灌进初始上下文，上下文还没
 * 开始干活就没了。因此这里调的是 `parseWorkflowMeta` 而不是 `parseWorkflowTemplate`：
 * 前者的返回值里出现任何一个正文字符都是 bug，用例对此有专门断言。
 *
 * 三处看起来像判定的地方：
 *
 *  1. **流程名要过安全片段校验。** 一个没被拦住的 `../../` 会让「按名取流程」变成
 *     「按路径读任意文件」，而流程名来自模型的一次工具调用。校验复用
 *     `src/scope/paths.ts` 那一份，不在这里另写——两套路径判定必然漂移。
 *  2. **目录不存在返回空表 / null，而不是抛错。** 「这个工作区还没有流程」是正常状态。
 *  3. **frontmatter 坏掉时那一份不可用，其余照常加载，并留下一条诊断。** 这条与上一条
 *     刻意不同：静默跳过的现象是"我写的流程模型看不见"，与"我还没写"无法区分，所以
 *     不许静默；但让它抛出去也不行——一份坏模板打死整次发现，等于为了让一个错误可见
 *     把其余流程全弄没了（tasks 8.6）。**降级换来的可见性由诊断兑现**：`diagnose()`
 *     枚举得到、`onDiagnostic` 在发现时就推一份出来。
 *
 *     降级只在**发现**阶段。`workflow_start` 真去实例化坏模板时照旧硬失败——那条路
 *     调的是 `load()` + `parseWorkflowTemplate`，本文件一个字都没替它兜。
 *     `load()` 也仍然不解析：它交的是原文，报错留给解析器。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { isSafePathSegment } from '@topos/core';

import {
  mergeWorkflowDiagnostics,
  toWorkflowDiagnostic,
  type WorkflowDiagnostic,
} from '../diagnostics.js';
import { parseWorkflowTemplate } from '../parse.js';
import type { WorkflowMeta, WorkflowName, WorkflowSource } from '../types.js';

/** Workflow owner 拥有的工作区目录与正文文件名；Core 中同名字节仅是 legacy 兼容。 */
export const WORKFLOW_DIRECTORY_NAME = 'workflows';
export const WORKFLOW_FILE_NAME = 'WORKFLOW.md';

/** Workflow owner 由工作区根派生自己的模板目录。 */
export function workflowRootOf(workspaceDir: string): string {
  return path.join(workspaceDir, WORKFLOW_DIRECTORY_NAME);
}

export interface NodeWorkflowSourceOptions {
  /** 流程根目录，由 `workflowRootOf(workspace.scope.dir)` 派生。 */
  readonly dir: string;
  /** 正文文件名，缺省 `WORKFLOW.md`。 */
  readonly fileName?: string | undefined;
  /**
   * 发现阶段的诊断出口：**启动时就把坏模板说出来**，不必等谁想起来去查。
   *
   * 只在 `list()` 里推（那是"发现"发生的时刻）；`diagnose()` 是拉取，不重复推送，
   * 否则一次 doctor 会在启动日志里再刷一遍同样的话。
   */
  readonly onDiagnostic?: ((diagnostic: WorkflowDiagnostic) => void) | undefined;
}

/**
 * `WorkflowSource` 加一个 `diagnose()`。
 *
 * **不动 `src/workflow/types.ts` 里的 `WorkflowSource`**：那个接口是模型工具面与
 * 别的宿主共用的契约，为一个 Node 侧的扫描细节给它加方法，等于让每个实现（含测试里
 * 那些两行的替身）都得回答"你的诊断呢"。诊断是**扫描目录**才有的概念——内存里的
 * 替身根本无从产生。所以扩展留在实现这一侧，需要它的人按这个更窄的类型去接。
 */
export interface NodeWorkflowSource extends WorkflowSource {
  /** 本次扫描里所有不可用的流程。**每次调用重扫**，不缓存——缓存会让"我刚修好了"读到旧账。 */
  diagnose(): Promise<readonly WorkflowDiagnostic[]>;
}

interface ScanResult {
  readonly metas: readonly WorkflowMeta[];
  readonly diagnostics: readonly WorkflowDiagnostic[];
}

export function createNodeWorkflowSource(options: NodeWorkflowSourceOptions): NodeWorkflowSource {
  const fileName = options.fileName ?? WORKFLOW_FILE_NAME;

  const readBody = async (name: WorkflowName): Promise<string | null> => {
    if (!isSafePathSegment(name)) {
      return null;
    }
    try {
      return await readFile(path.join(options.dir, name, fileName), 'utf8');
    } catch {
      // 「没有这个流程」与「这份模板读不出来」在调用方那一侧的处置是同一个：换一个名字。
      // 区分二者需要一条它无从利用的信息，代价是每个调用方都得处理一种新的失败形态。
      return null;
    }
  };

  const scan = async (): Promise<ScanResult> => {
    let entries;
    try {
      entries = await readdir(options.dir, { withFileTypes: true });
    } catch {
      return { diagnostics: [], metas: [] };
    }
    // 先排序再读：列表进提示词与错误信息，顺序随文件系统变会让两次运行看起来不一样，
    // 而"哪一份坏模板先被诊断"也会跟着飘。
    const names = entries
      .filter((entry) => entry.isDirectory() && isSafePathSegment(entry.name))
      .map((entry) => entry.name)
      .sort();

    const metas: WorkflowMeta[] = [];
    const diagnostics: WorkflowDiagnostic[] = [];
    for (const name of names) {
      const text = await readBody(name);
      if (text === null) {
        // 目录里没有 WORKFLOW.md 就不是流程，这**不是诊断**：与技能来源同规矩，
        // 「这个工作区还没有流程」是正常状态。把它报成毛病，每个新工作区一启动就一屏噪音。
        continue;
      }
      try {
        // **整份校验，只交出元数据。** 用 `parseWorkflowTemplate` 而不是 `parseWorkflowMeta`：
        // 正文里把 `[必经]` 拼成 `[必须]` 的模板，frontmatter 是好的，于是它照样上榜——
        // 模型选中、`workflow_start` 才炸。那等于把「未知标记不得静默忽略」这条纪律
        // 推迟到运行时才兑现，而它本可以在启动时就说出来。文件反正已经整份读进来了，
        // 多解析一遍只花 CPU，**返回值仍只有 meta**，正文一个字都不进上下文。
        metas.push(parseWorkflowTemplate(text, name).meta);
      } catch (error) {
        // 逐份隔离：这一份不可用，循环继续。抛出去的话，字典序在它后面的流程一个都发现不了。
        diagnostics.push(
          toWorkflowDiagnostic({
            error,
            source: path.join(options.dir, name, fileName),
            workflow: name,
          }),
        );
      }
    }
    return { diagnostics, metas: Object.freeze(metas) };
  };

  return Object.freeze({
    load: readBody,

    async diagnose(): Promise<readonly WorkflowDiagnostic[]> {
      return mergeWorkflowDiagnostics((await scan()).diagnostics);
    },

    async list(): Promise<readonly WorkflowMeta[]> {
      const { diagnostics, metas } = await scan();
      for (const diagnostic of diagnostics) {
        // 出口没接就只剩 `diagnose()` 拉得到——这是宿主的取舍，不在这里替它决定往哪打印。
        options.onDiagnostic?.(diagnostic);
      }
      return metas;
    },
  });
}
