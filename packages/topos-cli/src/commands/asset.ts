/**
 * `topos expert list|show` 与 `topos workflow list|show`。
 *
 * 补这两组命令的理由是**三端不一致**：桌面端两样都看得见（宿主有 `expert.list/read`、
 * `workflow.list/read`），命令行却一个都没有。同一个工作区，用户在界面上看得到自己的
 * 专家与流程，在终端里遍寻不着，于是他只能猜"是不是没装上"。
 *
 * ## 只有 list 与 show，没有 add / remove
 *
 * `skill` 有 `add`（从本地目录或 git 装）与 `remove`，因为技能有"第三方写的一段指令"
 * 这层含义，装它是一次需要用户拍板的引入。专家与流程没有"市场"这一说——它们是用户
 * 自己写的两种文件（一份 JSON、一份 markdown）。给它们一个安装器，等于替一件用编辑器
 * 就能做完的事发明一套包管理。
 *
 * ## 取数：**必须走工作区上下文的来源，不许自己扫目录**
 *
 * 专家是三层叠起来的（包自带 → 用户级 `<home>/experts` → 工作区级），而模型那一侧读的
 * 正是 `workspace.experts`。自己扫工作区目录不会报错，它只会让命令行**比模型少看见
 * 一大批**：包自带的五个专家、用户装的那些，一个都不显示。桌面宿主刚犯过这个错。
 *
 * ## 例外：流程列表**扫目录**，且这条例外是刻意的
 *
 * `workspace.workflows.list()` 会整份校验并**过滤掉解析不了的模板**。对模型那是对的
 * （选中一份坏的只会在 `workflow_start` 才炸），对命令行**正好相反**：用户得看得见
 * 那份坏的才改得动它。这与桌面宿主 `workflow.list` 是同一条裁决，两端因此答案一致。
 *
 * 过滤掉的东西这里换成**诊断**（走 stderr）：既列出名字，又说得出它为什么不可用。
 * 名字留在 stdout，是为了 `topos workflow list | grep` 仍然只拿到名字。
 */
import path from 'node:path';

import {
  isSafePathSegment,
  WORKFLOW_FILE_NAME,
  type ProcessContext,
  type WorkspaceContext,
} from '@topos/core';
/*
 * 流程的解析与诊断**搬去了 `@topos/plugin-workflow`**。
 *
 * 命令行仍然要它们：`topos workflow list` 的全部价值就是「坏模板也列出来，
 * 并说得出它哪儿不对」，而那句原话只有解析器给得出。名字与目录布局
 * （`WORKFLOW_FILE_NAME`）仍从核心来——那是地基，插件没装的时候路径照样在。
 */
import {
  formatWorkflowDiagnostics,
  parseWorkflowTemplate,
  toWorkflowDiagnostic,
  type WorkflowDiagnostic,
} from '@topos/plugin-workflow';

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
 * 打开进程与工作区。**不存在就建**（与 `skill list` 同规矩，与 `artifact` 相反）。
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

/** 盘上**真实存在**的流程目录：`<ws>/workflows/<名>/WORKFLOW.md`。坏模板也在里面。 */
async function scanWorkflowNames(opened: Opened): Promise<readonly string[]> {
  const root = opened.workspace.scope.paths.workflows;
  const keys = await opened.runtime.docs.list(root);
  const names = new Set<string>();
  for (const key of keys) {
    const parts = key.replaceAll('\\', '/').split('/');
    const name = parts[parts.length - 2];
    if (parts[parts.length - 1] === WORKFLOW_FILE_NAME && name !== undefined) {
      names.add(name);
    }
  }
  return [...names].sort();
}

/** 按名字读一份模板的原文。名字不合法直接当"没有"——那是从"按名取"到"按路径读"的口子。 */
async function readWorkflow(opened: Opened, name: string): Promise<string | null> {
  if (!isSafePathSegment(name)) {
    return null;
  }
  const file = path.join(opened.workspace.scope.paths.workflows, name, WORKFLOW_FILE_NAME);
  /*
   * **读失败要往外抛，不许伪装成"没有这份"。**
   *
   * 权限不对、文件坏了的时候吞成 `null`，`workflow show x` 会说「没有名为 x 的
   * 流程；可选：… x …」——名字既在可选清单里又说不存在。而这个诊断路径存在的
   * 全部理由就是"用户得看得见那份坏的才改得动它"。
   */
  return opened.runtime.docs.read(file);
}

/**
 * 每一份模板解析一遍，坏的那份留一条诊断。
 *
 * 解析结果本身丢掉不用：这里要的不是元数据（那是模型那一侧的事），而是
 * **「这一份能不能用」以及不能用时的原话**。原话里带着拼错的键名与认识的键清单，
 * 那是人唯一能据以自救的信息。
 */
async function diagnoseWorkflows(
  opened: Opened,
  names: readonly string[],
): Promise<readonly WorkflowDiagnostic[]> {
  const found: WorkflowDiagnostic[] = [];
  for (const name of names) {
    const body = await readWorkflow(opened, name);
    if (body === null) {
      continue;
    }
    try {
      parseWorkflowTemplate(body, name);
    } catch (error) {
      found.push(
        toWorkflowDiagnostic({
          error,
          source: path.join(opened.workspace.scope.paths.workflows, name, WORKFLOW_FILE_NAME),
          workflow: name,
        }),
      );
    }
  }
  return found;
}

async function runWorkflow(spec: AssetAction, opened: Opened, deps: AssetDeps): Promise<number> {
  const names = await scanWorkflowNames(opened);
  if (spec.action === 'list') {
    const code = printNames(
      names,
      deps,
      `这个工作区还没有流程；流程是 ${opened.workspace.scope.paths.workflows}/<名>/${WORKFLOW_FILE_NAME}。`,
    );
    for (const line of formatWorkflowDiagnostics(await diagnoseWorkflows(opened, names))) {
      // 诊断走 stderr：清单本身要能被管道原样吃掉，而"这一份坏了"是给人看的。
      deps.io.err(line);
    }
    return code;
  }
  const body = await readWorkflow(opened, spec.name);
  return body === null ? missing(deps, '流程', spec.name, names) : printBody(deps, body);
}

/**
 * 失败一律走码 2：这两组命令**不发起任何模型调用**，因此它们的失败在退出码的语义上
 * 与参数错误同一档——脚本据此判断"这次没跑模型"，而不是"运行失败了"。
 */
async function runAsset(
  kind: 'expert' | 'workflow',
  spec: AssetAction,
  deps: AssetDeps,
): Promise<number> {
  let opened: Opened;
  try {
    opened = await open(deps);
  } catch (error: unknown) {
    deps.io.err(error instanceof Error ? error.message : String(error));
    return EXIT_CODES.USAGE;
  }
  try {
    return kind === 'expert'
      ? await runExpert(spec, opened, deps)
      : await runWorkflow(spec, opened, deps);
  } catch (error: unknown) {
    deps.io.err(error instanceof Error ? error.message : String(error));
    return EXIT_CODES.USAGE;
  } finally {
    close(opened);
  }
}

export function expertCommand(spec: AssetAction, deps: AssetDeps): Promise<number> {
  return runAsset('expert', spec, deps);
}

export function workflowCommand(spec: AssetAction, deps: AssetDeps): Promise<number> {
  return runAsset('workflow', spec, deps);
}
