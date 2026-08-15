/**
 * `topos ws list|use|new`（tasks 5.6）。
 *
 * 选中的工作区**落在 `AGENT_HOME` 里的一份小文档上**，走的是 `DocStore` 接缝，
 * 不是自己 `writeFile`：core 的 design D4 明写"运行时任何地方不得直接写 AGENT_HOME"，
 * 命令行虽不在 core 里，但绕过接缝写它自己的状态，第一个换存储后端的部署就会发现
 * 有一份文件凭空留在了本地盘上。
 *
 * 优先级：**环境变量压过选中项**。`TOPOS_WORKSPACE` 是一次性的显式指定，
 * `ws use` 是持久的默认值；反过来的话，一条设了环境变量的命令会跑到别的工作区去。
 */
import { listWorkspaceIds } from '@topos/core';
import type { ProcessContext } from '@topos/core';

import { EXIT_CODES } from '../exit-codes.js';

import { DEFAULT_WORKSPACE_ID, ENV_KEYS, readConfig, type EnvTable } from './config.js';
import { openProcess, openWorkspace } from './runtime.js';
import { scaffoldWorkspace } from './scaffold.js';
import type { CliIo } from '../cli.js';

/** 命令行自己的状态文档。**不进 core 的布局**——它是宿主的东西，不是运行时的。 */
export const SELECTION_DOC_KEY = 'cli/selection.json';

export interface WsDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
}

export type WsAction =
  { readonly action: 'list' } | { readonly action: 'use' | 'new'; readonly workspaceId: string };

interface Selection {
  readonly workspaceId?: unknown;
}

/** 读选中项。文档不存在、坏了、字段不是字符串——一律当作"没选过"。 */
export async function readSelection(runtime: ProcessContext): Promise<string | undefined> {
  const raw = await runtime.docs.read(SELECTION_DOC_KEY);
  if (raw === null) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw) as Selection;
    return typeof parsed.workspaceId === 'string' ? parsed.workspaceId : undefined;
  } catch {
    // 状态文档坏了不该让命令挂掉：它只是个默认值，重新 `ws use` 一次即可。
    return undefined;
  }
}

/**
 * 本次该用哪个工作区：显式环境变量 > 选中项 > 内置默认。
 *
 * 判据是"谁说得更近"：环境变量是这一条命令上的话，选中项是上一次的话。
 */
export async function resolveWorkspaceId(runtime: ProcessContext, env: EnvTable): Promise<string> {
  const explicit = env[ENV_KEYS.workspace];
  if (explicit !== undefined && explicit.trim() !== '') {
    return explicit.trim();
  }
  return (await readSelection(runtime)) ?? DEFAULT_WORKSPACE_ID;
}

async function listCommand(runtime: ProcessContext, deps: WsDeps): Promise<number> {
  const config = readConfig(deps.env);
  const ids = await listWorkspaceIds(runtime, config.userId);
  const current = await resolveWorkspaceId(runtime, deps.env);
  if (ids.length === 0) {
    deps.io.out(`用户 ${config.userId} 名下还没有工作区；用 topos ws new <id> 建一个。`);
    return EXIT_CODES.OK;
  }
  for (const id of ids) {
    deps.io.out(`${id === current ? '*' : ' '} ${id}`);
  }
  return EXIT_CODES.OK;
}

async function newCommand(
  runtime: ProcessContext,
  deps: WsDeps,
  workspaceId: string,
): Promise<number> {
  const config = readConfig(deps.env);
  const workspace = await openWorkspace(runtime, {
    userId: config.userId,
    workspaceId,
    createIfMissing: true,
  });
  try {
    const scaffolded = await scaffoldWorkspace(workspace);
    deps.io.out(`已就绪：${workspace.workspaceId}（沙箱根 ${workspace.scope.root}）`);
    if (scaffolded.length > 0) {
      deps.io.out(`样例：${scaffolded.join('、')}`);
    }
    return EXIT_CODES.OK;
  } finally {
    workspace.dispose();
  }
}

/**
 * 选中一个工作区。**必须先确认它存在**：
 * 允许 `use` 一个不存在的 id，等于把一次拼写错误存成持久的默认值。
 */
async function useCommand(
  runtime: ProcessContext,
  deps: WsDeps,
  workspaceId: string,
): Promise<number> {
  const config = readConfig(deps.env);
  const workspace = await openWorkspace(runtime, {
    userId: config.userId,
    workspaceId,
    createIfMissing: false,
  });
  workspace.dispose();
  await runtime.docs.write(SELECTION_DOC_KEY, JSON.stringify({ workspaceId }));
  deps.io.out(`已选中：${workspaceId}`);
  return EXIT_CODES.OK;
}

export async function wsCommand(spec: WsAction, deps: WsDeps): Promise<number> {
  const config = readConfig(deps.env);
  const runtime = openProcess({ home: config.home, env: deps.env });
  try {
    if (spec.action === 'list') {
      return await listCommand(runtime, deps);
    }
    if (spec.action === 'new') {
      return await newCommand(runtime, deps, spec.workspaceId);
    }
    return await useCommand(runtime, deps, spec.workspaceId);
  } catch (error: unknown) {
    deps.io.err(error instanceof Error ? error.message : String(error));
    return EXIT_CODES.USAGE;
  } finally {
    runtime.dispose();
  }
}
