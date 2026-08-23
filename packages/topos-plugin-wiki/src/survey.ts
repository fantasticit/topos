/**
 * 勘察：`wiki_status` 与 `wiki_organize` 共吃的**那一份**事实。
 *
 * ## 读盘能力是参数，不是 import
 *
 * 本模块不 import `node:fs`。理由与 `layout.ts` 同一条（那里写了长的），外加一条只在
 * 这里成立的：**「盘上是这个样子」的每一种形态都要能在单测里确定地摆出来**——
 * 空的 `gen/`、只有空白的 `index.md`、一条格式不对的日志——而去找一台真长成那样的
 * 机器是不可能的。core 的 `tools/ports.ts` 把这件事说得很清楚，本模块照办：
 * 收一个 `WorkspaceFs` 的窄切片（只要 `exists` / `readFile` / `listFiles`）。
 *
 * 切片是刻意的，与 `plugin-memory` 的 `MemoryDocStore` 同一条：多要一个方法，
 * 就是将来换实现时多一份负担，而勘察根本不写盘。
 *
 * ## `initialized: false` 时其余字段是零值——它**不是**"没有源"
 *
 * 两者的 `rawCount` 都是 0，而用户的下一步完全相反：一个该把知识库建起来，
 * 一个该往里录入。合成一件事的现象是——第一次用的人看到"没有源"，
 * 以为自己存过的东西丢了。所以这条路上**一次盘都不读**：`wiki/` 都不在的时候
 * 去枚举它的子目录，得到的答案只可能是编的。
 *
 * ## 读不出来的东西一律抛，不静默跳过
 *
 * 枚举到了、读的时候炸了（竞态删除、权限），本模块让它抛出去。与 `plugin-memory`
 * 那条「坏记录显式报错」同一条理由：静默跳过会让"知识库莫名其妙少了几页"成为
 * 一种没人能靠读日志发现的事故。**唯一的例外是 `log.md` 里认不出的行**——
 * 那个文件的写者包括人，而它只影响一个契约上允许缺席的字段（见下）。
 */
import type { WorkspaceFs } from '@topos/core';

import type { WikiLayout } from './layout.js';
import {
  WIKI_LOG_ACTIONS,
  WIKI_LOG_ENTRY_PREFIX,
  WIKI_RAW_DIR,
  type WikiPendingSource,
  type WikiSurvey,
} from './types.js';

/** 勘察要的读盘面。窄切片，理由见文件头。 */
export type WikiSurveyFs = Pick<WorkspaceFs, 'exists' | 'readFile' | 'listFiles'>;

export interface WikiSurveyInput {
  readonly layout: WikiLayout;
  readonly fs: WikiSurveyFs;
}

/** 还没建时的那一份。**每次新造**：交出去的不是一份被谁改得动的共享常量。 */
function emptySurvey(): WikiSurvey {
  return {
    initialized: false,
    rawCount: 0,
    genCount: 0,
    hasIndex: false,
    hasLog: false,
    pending: [],
  };
}

/**
 * 绝对路径 → 相对 `wiki/` 的路径，分隔符一律 `/`。
 *
 * 结果形如 `raw/2026-08-23-某份源.md`，正是 `WikiPendingSource.path` 的契约，
 * **也是引用判据要在 `gen/` 里找的那个串**。分隔符归一是必须的：Windows 上枚举
 * 回来的是反斜杠，而模型在页面里写的引用是正斜杠，不归一则一条都对不上。
 */
function relativeToRaw(rawDir: string, absolutePath: string): string {
  const tail = absolutePath
    .slice(rawDir.length)
    .replace(/^[\\/]+/, '')
    .replace(/\\/g, '/');
  return `${WIKI_RAW_DIR}/${tail}`;
}

/** `log.md` 里的一条。`body` 含标题行本身——引用可能写在标题里，也可能写在正文里。 */
interface LogEntry {
  readonly date: string;
  readonly action: string;
  readonly body: string;
}

/** `## [YYYY-MM-DD]` 里那个日期。认不出形状的**不当日期用**，理由见 `ingestedAtOf`。 */
const LOG_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 去掉 `## [` 之后那半截：`YYYY-MM-DD] <操作> | <标题>`。 */
const LOG_HEAD = /^([^\]]+)\]\s*([^|]*?)\s*\|/;

/**
 * **调用方已经判过前缀了**（`parseLog` 里那个 `startsWith`），这里不再判第二遍。
 *
 * 判两遍不是"更保险"：第二遍任何用例都摸不到（本函数未导出，唯一调用点就在那个
 * `if` 里面），于是它是一段**永远不会被执行、也永远不会被验证**的分支——覆盖率报告
 * 上一个盖不上的洞，而读代码的人会以为这里真有一条别的入口。
 */
function parseHead(line: string): Omit<LogEntry, 'body'> | undefined {
  const head = LOG_HEAD.exec(line.slice(WIKI_LOG_ENTRY_PREFIX.length));
  const date = head?.[1]?.trim() ?? '';
  const action = head?.[2] ?? '';
  if (!LOG_DATE.test(date) || !(WIKI_LOG_ACTIONS as readonly string[]).includes(action)) {
    return undefined;
  }
  return { date, action };
}

/**
 * 把 `log.md` 切成条目。
 *
 * **认不出的 `## [` 行既不报错也不归给上一条**：它就地终止上一条的正文。
 * 这是本文件里唯一一处容忍解析失败，因为 `log.md` 是人会去读、也会去改的文件
 * （design §7：它是唯一的人工复核入口），而解析失败在这里的后果只有
 * `ingestedAt` 缺席——那是契约上明写允许的值，不是一次事故。
 */
function parseLog(text: string): readonly LogEntry[] {
  const entries: LogEntry[] = [];
  let head: Omit<LogEntry, 'body'> | undefined;
  let lines: string[] = [];
  const flush = (): void => {
    if (head !== undefined) {
      entries.push({ ...head, body: lines.join('\n') });
    }
    head = undefined;
    lines = [];
  };
  for (const line of text.split('\n')) {
    if (line.startsWith(WIKI_LOG_ENTRY_PREFIX)) {
      flush();
      head = parseHead(line);
      lines = head === undefined ? [] : [line];
      continue;
    }
    if (head !== undefined) {
      lines.push(line);
    }
  }
  flush();
  return entries;
}

/**
 * 这份源是什么时候落进 `raw/` 的。
 *
 * 判据与 `pending` 是**同一条**（正文里出现这份源的相对路径），只是扫的文件不同：
 * 那边扫 `gen/` 的页面，这边扫 `log.md` 的条目。两处用同一条，是为了让
 * "为什么它还待整理、它又是哪天进来的"这两个问题有同一个答案来源。
 *
 * 三处刻意从严，因为**编一个时刻比没有时刻坏得多**——`log.md` 是唯一的人工复核入口，
 * 它一旦开始说假话，design §9 那条"用户读得出来"的赌注就没了：
 *
 *  - 只认 `ingest`：`organize` 说的是"整理过一次"，不是"它哪天进来的"；
 *  - 只认 `YYYY-MM-DD`：一行随手写的字不该被当成时刻交出去；
 *  - 一条都对不上就是 `undefined`，不拿当下的时间顶。
 *
 * 撞上多条时取**最早**的那条（`log.md` 是追加式，文件序即时间序）：`ingest` 问的是
 * 它落进来的时刻，后面那几条只是又提了它一次。
 */
function ingestedAtOf(entries: readonly LogEntry[], relativePath: string): string | undefined {
  return entries.find((entry) => entry.action === 'ingest' && entry.body.includes(relativePath))
    ?.date;
}

/** 读一批文件。顺序读：勘察是个状态查询，不值得为它把并发上限这件事引进来。 */
async function readAll(
  fs: WikiSurveyFs,
  paths: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>();
  for (const path of paths) {
    out.set(path, await fs.readFile(path));
  }
  return out;
}

/**
 * `gen/` 里除 `log.md` 之外的一切正文，拼起来当引用语料。
 *
 * **`log.md` 必须排除**：`wiki_ingest` 往那里写的条目本身就带着源的路径，把它算进
 * 语料的话每一份源在录入的同一秒就"被引用过了"，`pending` 从此恒为空——
 * 一条永远绿的判据与没有判据是一回事。
 *
 * `index.md` 反过来**必须算进去**：它是内容目录，"某一页出自哪份源"正当地写在那里。
 */
function citationCorpus(texts: ReadonlyMap<string, string>, logPath: string): readonly string[] {
  return [...texts].filter(([path]) => path !== logPath).map(([, text]) => text);
}

function isPresent(texts: ReadonlyMap<string, string>, path: string): boolean {
  return (texts.get(path) ?? '').trim() !== '';
}

/**
 * 勘察一次。
 *
 * `pending` 的判据是**引用**：`gen/`（除 `log.md`）里任何一处出现这份源的相对路径，
 * 就算它已经被整理进去了；一处都没有就是待整理。
 *
 * **为什么不按文件名主干配对**：一份源可以并进已有页面，多份源也可以合成一页
 * （`SCHEMA.md` 缺省就是这么写的），`raw/` 与 `gen/` 本来不是一一对应。按主干配对的话，
 * 被并进去的那份**永远**报待整理，而模型会一遍遍重整理同一份东西——一个不收敛的循环。
 *
 * **改名之后会怎样**（这条判据挑得起这个问题，主干判据挑不起）：
 *
 *  - **改 `raw/` 里那份源的名字**：所有引用当场对不上，它重新成为待整理。这是对的——
 *    盘上那些引用确实指向了一个不存在的文件，得有人去修，而这条判据让它看得见。
 *  - **改 `gen/` 里页面的名字、或把它挪进子目录**：判据不动。扫的是页面**正文里**的
 *    源路径，不是页面自己的文件名，所以整理成果不会因为一次重命名而凭空作废。
 *  - **代价说在前面**：判据依赖 `SCHEMA.md` 里"标出处"那条约定，而那份文件归用户改。
 *    他删掉那一条，此后每一份源都报待整理——**多报，不是漏报**。这个方向是有意选的：
 *    多报一份的代价是模型多看一眼，漏报一份的代价是这份源永远不进知识库，
 *    而 design §9④ 已经认账"没有任何人会去核对它"。
 */
export async function surveyWiki(input: WikiSurveyInput): Promise<WikiSurvey> {
  const { layout, fs } = input;
  if (!(await fs.exists(layout.root))) {
    return emptySurvey();
  }

  const rawFiles = await fs.listFiles(layout.raw);
  const genFiles = await fs.listFiles(layout.gen);
  const texts = await readAll(
    fs,
    genFiles.map((entry) => entry.path),
  );
  const corpus = citationCorpus(texts, layout.log);
  const logEntries = parseLog(texts.get(layout.log) ?? '');

  const pending: WikiPendingSource[] = [];
  for (const entry of rawFiles) {
    const path = relativeToRaw(layout.raw, entry.path);
    if (corpus.some((text) => text.includes(path))) {
      continue;
    }
    const ingestedAt = ingestedAtOf(logEntries, path);
    pending.push(ingestedAt === undefined ? { path } : { path, ingestedAt });
  }

  return {
    initialized: true,
    rawCount: rawFiles.length,
    // 两份账本不是页面：算进去的话，一个刚建好的知识库会报"已有两页"。
    genCount: genFiles.filter((entry) => entry.path !== layout.index && entry.path !== layout.log)
      .length,
    hasIndex: isPresent(texts, layout.index),
    hasLog: isPresent(texts, layout.log),
    pending,
  };
}
