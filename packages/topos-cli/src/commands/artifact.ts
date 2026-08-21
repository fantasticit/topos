/**
 * `topos artifact list|show|get` 与 `topos library`（`topos-artifacts` tasks 9.1 / 9.2 / 9.4）。
 *
 * 三条口径写在最前面，因为它们最容易被实现成"差不多"：
 *
 *  1. **「已过期清理」与「不存在」必须是两句不同的话。** 核心层为此专门留了墓碑，
 *     还给了两个不同的错误码；命令面把它们合并成一句"取不到"，那份设计当场作废——
 *     看到"不存在"的用户会去怀疑自己记错了标识，而真相是东西曾经在、按策略被清掉了。
 *     两句话都直接取自资料库的 `explainLookup`：**措辞不在这里另写一份**，
 *     否则第一次改口径就会有一处忘了改。
 *  2. **取回不走审批。** design D11 说的是"把产物导出到工作区之外需要审批"，
 *     针对的是**模型发起的**导出（`exportArtifact` 那条路）。这条命令是用户自己敲的，
 *     那一敲本身就是批准；再弹一次确认，只会训练人闭着眼睛按 y。
 *  3. **资料库是工作区级的。** 命令跟着 `TOPOS_WORKSPACE` / `ws use` 走同一套解析，
 *     不另开一份——两份解析必然漂移，而漂移的表现是"我明明产出了，list 却是空的"。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { ProcessContext, WorkspaceContext } from '@topos/core';
import {
  artifactLibraryFor,
  explainLookup,
  searchUserArtifacts,
  type ArtifactEntry,
  type ArtifactQuery,
} from '@topos/plugin-artifact';

import { EXIT_CODES } from '../exit-codes.js';

import {
  artifactDetail,
  artifactLine,
  EMPTY_LIST_HINT,
  EMPTY_SEARCH_HINT,
} from './artifact-format.js';
import type { ArtifactFilter } from './args.js';
import type { EnvTable } from './config.js';
import { loadSettings, resolveHome, resolveSettings } from './settings.js';
import { openProcess, openWorkspace } from './runtime.js';
import type { CliIo } from '../cli.js';

export interface ArtifactDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  /** 用户主目录（引导文件的落点）。**测试注入的就是它**，生产取 `os.homedir()`。 */
  readonly homedir?: string;
}

export type ArtifactAction =
  | { readonly action: 'list'; readonly filter: ArtifactFilter }
  | { readonly action: 'show'; readonly id: string }
  | { readonly action: 'get'; readonly id: string; readonly out: string | undefined };

interface Opened {
  readonly runtime: ProcessContext;
  readonly workspace: WorkspaceContext;
}

/**
 * 打开进程与工作区。**不自动创建工作区**（与 `ws use` 同规矩）：
 * 允许它凭空建一个，一次拼写错误就会得到一个空资料库外加一句"这里什么都没有"，
 * 而那句话是真的——只不过说的是另一个工作区。
 */
async function open(deps: ArtifactDeps): Promise<Opened> {
  const runtime = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    env: deps.env,
  });
  try {
    const config = await resolveSettings(runtime, deps.env);
    const workspace = await openWorkspace(runtime, {
      userId: config.userId,
      workspaceId: config.workspaceId,
      createIfMissing: false,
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

function queryOf(filter: ArtifactFilter): ArtifactQuery {
  return {
    // 已清理的墓碑**默认列出来**：「此产物已过期清理」本身就是用户要看到的信息，
    // 藏起来只会让他以为自己记错了。
    includeCleaned: true,
    includeHistory: filter.history,
    ...(filter.runId === undefined ? {} : { runId: filter.runId }),
    ...(filter.artifactKind === undefined
      ? {}
      : { kind: filter.artifactKind as ArtifactQuery['kind'] }),
    ...(filter.label === undefined ? {} : { labels: [filter.label] }),
  };
}

function printList(
  entries: readonly ArtifactEntry[],
  deps: ArtifactDeps,
  emptyHint: string,
): number {
  if (entries.length === 0) {
    deps.io.out(emptyHint);
    return EXIT_CODES.OK;
  }
  for (const entry of entries) {
    deps.io.out(artifactLine(entry));
  }
  return EXIT_CODES.OK;
}

/** 取一份摘录。**接缝永不抛异常**，没有提供方时返回降级形态，这里因此没有失败分支。 */
async function excerptOf(opened: Opened, entry: ArtifactEntry): Promise<string | undefined> {
  if (entry.status === 'cleaned') {
    // 内容已经不在了，读它只会得到一个存储层的报错——而"为什么没有摘录"这一问
    // 的答案不在预览接缝那儿，在墓碑上。
    return undefined;
  }
  return (await opened.runtime.preview.preview(entry.artifact)).preview?.excerpt;
}

async function showCommand(opened: Opened, id: string, deps: ArtifactDeps): Promise<number> {
  const lookup = await artifactLibraryFor(opened.workspace).get(id);
  if (lookup.kind === 'missing') {
    deps.io.err(explainLookup(lookup));
    return EXIT_CODES.USAGE;
  }
  const lines = artifactDetail({
    entry: lookup.entry,
    excerpt: await excerptOf(opened, lookup.entry),
    // 已清理时**详情照常出**：元数据还在，用户要能认出"当初那份是什么"。
    cleaned: lookup.kind === 'cleaned' ? explainLookup(lookup) : undefined,
  });
  for (const line of lines) {
    deps.io.out(line);
  }
  return EXIT_CODES.OK;
}

async function getCommand(
  opened: Opened,
  spec: { readonly id: string; readonly out: string | undefined },
  deps: ArtifactDeps,
): Promise<number> {
  const lookup = await artifactLibraryFor(opened.workspace).get(spec.id);
  if (lookup.kind !== 'available') {
    // 「已过期清理」与「不存在」在这里分道扬镳，且两句话都由资料库给出。
    deps.io.err(explainLookup(lookup));
    return EXIT_CODES.USAGE;
  }
  const artifact = lookup.entry.artifact;
  const content = await artifactLibraryFor(opened.workspace).fetch(spec.id);
  // 名称可能带层级（收录时它就是相对输出目录的路径），父目录要先建出来；
  // 名称里的 `..` 由核心在发布时就拒了，因此这里 join 出来的路径落不到别处。
  const target = path.resolve(spec.out ?? '.', artifact.name);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
  deps.io.out(`已取回 ${artifact.name} → ${target}（${content.byteLength} 字节）`);
  return EXIT_CODES.OK;
}

async function runOpened(
  spec: ArtifactAction,
  opened: Opened,
  deps: ArtifactDeps,
): Promise<number> {
  if (spec.action === 'list') {
    const entries = await artifactLibraryFor(opened.workspace).search(queryOf(spec.filter));
    return printList(entries, deps, EMPTY_LIST_HINT);
  }
  if (spec.action === 'show') {
    return showCommand(opened, spec.id, deps);
  }
  return getCommand(opened, spec, deps);
}

/**
 * 失败一律走码 2：这几条命令**不发起任何模型调用**，因此它们的失败在退出码的
 * 语义上与参数错误同一档——脚本据此判断"这次没跑模型"，而不是"运行失败了"。
 */
function failed(error: unknown, deps: ArtifactDeps): number {
  deps.io.err(error instanceof Error ? error.message : String(error));
  return EXIT_CODES.USAGE;
}

export async function artifactCommand(spec: ArtifactAction, deps: ArtifactDeps): Promise<number> {
  let opened: Opened;
  try {
    opened = await open(deps);
  } catch (error: unknown) {
    return failed(error, deps);
  }
  try {
    return await runOpened(spec, opened, deps);
  } catch (error: unknown) {
    return failed(error, deps);
  } finally {
    close(opened);
  }
}

/**
 * `topos library [--search <q>]`：资料库浏览。
 *
 * 与 `artifact list` 是**同一份数据的两种问法**，不是两套实现：前者是"这次跑出了什么"
 * （带筛选、默认只看最新一环），后者是"我攒下了什么"（含墓碑，按名称/标签检索）。
 */
export async function libraryCommand(
  search: string | undefined,
  deps: ArtifactDeps,
  all = false,
): Promise<number> {
  const query = { includeCleaned: true, ...(search === undefined ? {} : { text: search }) };
  const emptyHint = search === undefined ? EMPTY_LIST_HINT : EMPTY_SEARCH_HINT;
  if (all) {
    return libraryAcrossWorkspaces(query, deps, emptyHint);
  }
  let opened: Opened;
  try {
    opened = await open(deps);
  } catch (error: unknown) {
    return failed(error, deps);
  }
  try {
    return printList(await artifactLibraryFor(opened.workspace).search(query), deps, emptyHint);
  } catch (error: unknown) {
    return failed(error, deps);
  } finally {
    close(opened);
  }
}

/**
 * 跨**所有**工作空间的那一档。
 *
 * 与桌面端的 `library.search-all` 走同一个 `searchUserArtifacts`——两端各写一份遍历
 * 的话，"我做过什么"这一问在两个客户端里会给出不同的答案。
 *
 * 不开工作区：这一问与当前选中哪个空间无关，先去开一个反而会在没选过工作区的
 * 机器上报 `WORKSPACE_NOT_FOUND`。
 */
async function libraryAcrossWorkspaces(
  query: ArtifactQuery,
  deps: ArtifactDeps,
  emptyHint: string,
): Promise<number> {
  const settings = await loadSettings(deps.env, depsOf(deps));
  const runtime = openProcess({ home: settings.home, env: deps.env });
  try {
    const found = await searchUserArtifacts(runtime, settings.userId, query);
    if (found.length === 0) {
      deps.io.out(emptyHint);
      return EXIT_CODES.OK;
    }
    for (const entry of found) {
      // 带上出处：不带的话总览里两个同名文件没有任何办法分辨。
      deps.io.out(`[${entry.workspaceId}] ${artifactLine(entry)}`);
    }
    return EXIT_CODES.OK;
  } catch (error: unknown) {
    return failed(error, deps);
  } finally {
    runtime.dispose();
  }
}

/** 把命令层的依赖转成引导文件那一套要的形状。 */
function depsOf(deps: ArtifactDeps): { homedir?: string } {
  return deps.homedir === undefined ? {} : { homedir: deps.homedir };
}
