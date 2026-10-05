/**
 * `topos expert list|show`。
 *
 * 补这组命令的理由是**三端不一致**：桌面端看得见专家，命令行却没有。同一个工作区，
 * 用户在界面上看得到自己的专家，在终端里遍寻不着，于是只能猜"是不是没装上"。
 *
 * ## 只有 list 与 show，没有 add / remove
 *
 * 插件资产命令可自行贡献安装与移除动作，因为第三方资产有独立生命周期，
 * 这层含义，装它是一次需要用户拍板的引入。专家没有"市场"这一说——它是用户自己写的
 * JSON 文件。给它一个安装器，等于替一件用编辑器就能做完的事发明一套包管理。
 *
 * ## 取数：**必须走工作区上下文的来源，不许自己扫目录**
 *
 * 专家是三层叠起来的（包自带 → 用户级 `<home>/experts` → 工作区级），而模型那一侧读的
 * 正是 `workspace.experts`。自己扫工作区目录不会报错，它只会让命令行**比模型少看见
 * 一大批**：包自带的五个专家、用户装的那些，一个都不显示。桌面宿主刚犯过这个错。
 *
 */
import type { ProcessContext, WorkspaceContext } from '@topos/core';

import { EXIT_CODES } from '../exit-codes.js';

import type { EnvTable } from './config.js';
import { openProcess, openWorkspace } from './runtime.js';
import { resolveHome, resolveSettings } from './settings.js';
import type { CliIo } from '../cli.js';

export interface AssetDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  /** 用户主目录（引导文件的落点）。**测试注入的就是它**，生产取 `os.homedir()`。 */
  readonly homedir?: string;
}

export type AssetAction =
  { readonly action: 'list' } | { readonly action: 'show'; readonly name: string };

interface Opened {
  readonly runtime: ProcessContext;
  readonly workspace: WorkspaceContext;
}

/**
 * 打开进程与工作区。**不存在就建**（与插件资产列表同规矩，与 `artifact` 相反）。
 *
 * 判据是这两条命令读的东西**不只属于工作区**：包自带那五个专家在一台全新机器上
 * 也该看得见，而为了列一次清单先报一句「工作区不存在」，是最没用的一种失败。
 */
async function open(deps: AssetDeps): Promise<Opened> {
  const runtime = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    env: deps.env,
  });
  try {
    const settings = await resolveSettings(runtime, deps.env, { homedir: deps.homedir });
    const workspace = await openWorkspace(runtime, {
      userId: settings.userId,
      workspaceId: settings.workspaceId,
      createIfMissing: true,
    });
    return { runtime, workspace };
  } catch (error) {
    runtime.dispose();
    throw error;
  }
}

function close(opened: Opened): void {
  opened.workspace.dispose();
  opened.runtime.dispose();
}

function printNames(names: readonly string[], deps: AssetDeps, emptyHint: string): number {
  if (names.length === 0) {
    deps.io.out(emptyHint);
    return EXIT_CODES.OK;
  }
  // 排序在这一层：叠加来源交出的顺序是"工作区的在前"，那是给模型的顺序，
  // 而人在终端里找一个名字靠的是字典序。
  for (const name of [...names].sort()) {
    deps.io.out(name);
  }
  return EXIT_CODES.OK;
}

/**
 * 「没有这个名字」**必须带上可选项**。
 *
 * 拼错一个名字时，可选项是人与模型唯一能自救的信息（`ExpertError` 专门留了
 * `available` 字段就是为此）。只说"没有这个专家"等于让对方继续猜，
 * 而猜的下一步多半是再拼错一次。
 */
function missing(
  deps: AssetDeps,
  kind: string,
  name: string,
  available: readonly string[],
): number {
  deps.io.err(
    `没有名为 ${name} 的${kind}；可选：${
      available.length === 0 ? '（一个都没有登记）' : [...available].sort().join(' / ')
    }。`,
  );
  return EXIT_CODES.USAGE;
}

/** 正文原样交出，只吃掉末尾那个换行——`io.out` 自己补一个，否则每次都多一行空白。 */
function printBody(deps: AssetDeps, body: string): number {
  deps.io.out(body.replace(/\r?\n$/u, ''));
  return EXIT_CODES.OK;
}

async function runExpert(spec: AssetAction, opened: Opened, deps: AssetDeps): Promise<number> {
  const experts = opened.workspace.experts;
  if (spec.action === 'list') {
    return printNames(
      await experts.list(),
      deps,
      `一个专家都没有；专家是 ${opened.workspace.scope.paths.experts}/<名>.json 这样一份配置。`,
    );
  }
  const body = await experts.load(spec.name);
  return body === null
    ? missing(deps, '专家', spec.name, await experts.list())
    : printBody(deps, body);
}

/**
 * 失败一律走码 2：这组命令**不发起任何模型调用**，因此它的失败在退出码的语义上
 * 与参数错误同一档——脚本据此判断"这次没跑模型"，而不是"运行失败了"。
 */
async function runAsset(spec: AssetAction, deps: AssetDeps): Promise<number> {
  let opened: Opened;
  try {
    opened = await open(deps);
  } catch (error: unknown) {
    deps.io.err(error instanceof Error ? error.message : String(error));
    return EXIT_CODES.USAGE;
  }
  try {
    return await runExpert(spec, opened, deps);
  } catch (error: unknown) {
    deps.io.err(error instanceof Error ? error.message : String(error));
    return EXIT_CODES.USAGE;
  } finally {
    close(opened);
  }
}

export function expertCommand(spec: AssetAction, deps: AssetDeps): Promise<number> {
  return runAsset(spec, deps);
}
