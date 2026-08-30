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
import { mkdir } from 'node:fs/promises';
import os from 'node:os';

import { assertSafePathSegment, defaultWorkspaceRoot, listWorkspaceIds } from '@topos/core';
import type { ProcessContext } from '@topos/core';

import { EXIT_CODES } from '../exit-codes.js';

import { DEFAULT_WORKSPACE_ID, ENV_KEYS, readConfig, type EnvTable } from './config.js';
import { openProcess, openWorkspace } from './runtime.js';
import { resolveHome } from './settings.js';
import { scaffoldWorkspace } from './scaffold.js';
import type { CliIo } from '../cli.js';

/** 命令行自己的状态文档。**不进 core 的布局**——它是宿主的东西，不是运行时的。 */
export const SELECTION_DOC_KEY = 'cli/selection.json';

export interface WsDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  /**
   * 用户主目录（`~`）。新建工作空间的缺省落点 `~/topos/<id>` 从它算。
   *
   * **测试必须显式给**：不给就取 `os.homedir()`，用例会真的在开发者的主目录下
   * 建出目录。这不是假设——`@topos/core` 自己推缺省落点的那一版就是这么把
   * 十二条用例弄红的。
   */
  readonly homedir?: string | undefined;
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

/** 非空才算数：空串是"没设"，不是"设成了空的"。 */
function nonBlank(value: string | undefined): string | undefined {
  return value !== undefined && value.trim() !== '' ? value.trim() : undefined;
}

async function newCommand(
  runtime: ProcessContext,
  deps: WsDeps,
  workspaceId: string,
): Promise<number> {
  const config = readConfig(deps.env);
  /*
   * **缺省落在 `~/topos/<id>`**：那是用户实际干活的目录。`.topos` 是配置与审计链
   * 的地方，是个隐藏目录，用户在文件管理器里找不到自己的东西。
   *
   * 与桌面端同一个落点：两个宿主建出来的工作空间不该一个在 `~/topos/`、
   * 一个在 `.topos` 深处，那样命令行里建的东西在桌面端的文件选择器里根本找不到。
   */
  /*
   * 用户主目录按 `deps > env.HOME > os.homedir()` 取。
   *
   * **`env.HOME` 这一层不是可有可无的**：它让用例把主目录指到临时目录，而
   * `os.homedir()` 是个隐式全局，忘了隔离就会真的在开发者的 `~` 下建目录——
   * 这事踩过两次，第二次留下二十个空目录。`resolveStartup` 用的是同一条链。
   */
  const homedir = deps.homedir ?? nonBlank(deps.env.HOME) ?? os.homedir();
  /*
   * **先校验，再动盘。**
   *
   * 校验此前藏在 `openWorkspace` 里面，而 `mkdir` 排在它前面：
   * `topos ws new ../../../../tmp/pwn` 会先把整棵目录树真的建出来，再报
   * 「不是合法的路径段」退 2。`defaultWorkspaceRoot` 的注释写着「`id` 已经过
   * 安全片段校验」——它假定调用方验过，而调用方没验。
   */
  assertSafePathSegment(workspaceId, '工作空间标识');
  const root = defaultWorkspaceRoot(homedir, workspaceId);
  // 目录要真的建出来：登记一个不存在的路径，用户按提示去找会扑空。
  await mkdir(root, { recursive: true });
  const workspace = await openWorkspace(runtime, {
    userId: config.userId,
    workspaceId,
    createIfMissing: true,
    root,
  });
  try {
    const scaffolded = await scaffoldWorkspace(workspace, { env: deps.env });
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
  /*
   * **数据根走 `resolveHome`，不是只认 `TOPOS_HOME`。**
   *
   * `ws` 此前是唯一不认引导文件的命令：用户在 `topos init` 里把数据根填成
   * `/data/topos` 之后，`topos run` 用新的，而 `topos ws list` 去 `~/.topos` 找、
   * 报零个工作空间，`ws use` 还把选择写进错的那棵树——选择看着成功了，
   * 而 `run` 永远看不到它。
   */
  const runtime = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }) ?? config.home,
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    env: deps.env,
  });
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
