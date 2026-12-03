/**
 * 知识库的模型工具面：`wiki_init` / `wiki_ingest` / `wiki_organize` / `wiki_status`。
 *
 * 读知识库**不需要工具**（design §5）：先读 `gen/index.md`、按链接钻页面、沿互链游走，
 * 用的是现成的文件读取与搜索。写 `gen/` 同样不需要——那一层是模型独占的，没有要兑现
 * 的约束。这里只剩四件真有约束要守的事。
 *
 * ## 三条裁决，逐条写在它们兑现的地方
 *
 * **一、`wiki_organize` 不整理，它只清点。**
 * `ToolContext` 上只有 `policy / resolver / fs / blobs / ledger / tempDirs? / agentHome? /
 * progress?`——**没有任何模型客户端**（core 的 `tools/types.ts`）。`modelClientOf` 吃的是
 * 已装配的 `RunContext + AgentConfig`，那是拦截器与 agent 扩展的位置，不是工具的。
 * 于是"把 raw 整理成 gen"这件事在这一层物理上做不到，本工具返回一份待办清单，
 * 真正动手的是主模型。**这句话必须同时出现在工具描述里**（{@link WIKI_ORGANIZE_NOT_AUTOMATIC}）：
 * 模型是先读描述再决定调不调它的，描述里但凡有一点"调了就有人整理"的暗示，
 * 它会调完就当这件事完了——而那正是知识库最伤人的失败形态：存进去了，问不出来。
 *
 * **二、`raw/` 只增不改由 `wiki_ingest` 兑现，而它只保证"经它写入时"。**
 * 绕过它有两条路，且第二条比第一条宽：通用的 `fs-write` / `fs-edit`（`wiki/` 在沙箱根
 * 之内，它们照样够得着），以及 `Bash`——core 的 `tools/types.ts` 明写文件工具与 `Bash`
 * 用**同一个** `writableRootsFor` 算可写根，一句重定向就过去了。所以本文件守的是
 * "**这件工具不会覆盖任何一份已有的源**"，不是"raw 不可改"。后一句是提示词节里的纪律，
 * 不是这里的保证，谁都不许把它写成保证（design §2 已把这条从立包理由上撤下）。
 *
 * **三、图片明确降级，不静默跳过。**
 * 图像理解是否可用由知识库拥有的扩展槽回答。宿主只注入通用槽访问面，既不认识
 * 图像插件，也不替插件解释模型绑定。
 * 没开时的行为是：字节照样进 `raw/`，但返回里说清**内容尚未读取**
 * （{@link WIKI_IMAGE_NOT_UNDERSTOOD_NOTE}）。静默存下来是最坏的一种：用户以为这张图
 * 已经被读过了，而知识库里关于它的一个字都没有。
 *
 * ## `ToolResult` 的三条纪律（`create-topos-plugin` 那份技能的原文）
 *
 *  1. **工具不抛错，工具返回结果**。业务失败是 `{ ok: false, output }`，模型据它换路；
 *     抛出去的异常会被循环裹成一句泛化的「工具失败」，把模型唯一能据以纠错的信息扔掉。
 *     只有构造期非法配置才该抛。
 *  2. **一律返回全文，不自己截断**。待整理清单再长也全列——超阈改写成预览是
 *     `tools.post-execute` 上那条溢出策略的事，工具各截一道会让策略卸载不干净。
 *  3. **`code` 是闭集**，判不准就整个不写。
 */
import type {
  Tool,
  ToolContext,
  ToolErrorCode,
  ToolExtension,
  ToolInputSchema,
  ToolResult,
} from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';
import {
  guardConfinedReadPath,
  guardWriteMode,
  guardWritePath,
  messageOf,
} from '@topos/core/tool-guard';

import { DEFAULT_SCHEMA, wikiLayout, type WikiLayout } from './layout.js';
import { wikiImageUnderstandingAvailable } from './image-understanding-slot.js';
import { surveyWiki } from './survey.js';
import {
  WIKI_GEN_DIR,
  WIKI_INDEX_FILE,
  WIKI_LOG_ENTRY_PREFIX,
  WIKI_LOG_FILE,
  WIKI_RAW_DIR,
  WIKI_SCHEMA_FILE,
  WikiError,
  type WikiErrorCode,
  type WikiLogAction,
  type WikiSurvey,
} from './types.js';

/**
 * 四件工具的名字与**顺序**。装配点、提示词节与用例都按这张表说话，
 * 散在各处的字面量必然分叉，而分叉的现象是提示词教模型去调一个不存在的工具。
 */
export const WIKI_TOOL_NAMES = [
  'wiki_init',
  'wiki_ingest',
  'wiki_organize',
  'wiki_status',
] as const;
export type WikiToolName = (typeof WIKI_TOOL_NAMES)[number];

/**
 * 图像理解那一块没开时，收录一张图片要说的话。
 *
 * **导出是刻意的**（与 `@topos/plugin-memory` 那几条同一理由：措辞可以改，改的是这个
 * 常量，用例比对的是常量本身而不是文案）。三段齐全：发生了什么（图片已存入）、
 * 为什么（能力未启用）、以及**它没有发生的那件事**（内容尚未读取）——少最后一段，
 * 这行字就等于骗了用户一次。
 */
export const WIKI_IMAGE_NOT_UNDERSTOOD_NOTE =
  '该图片已存入知识库，内容尚未读取。请在可读取图片的会话中处理图片内容。';

/** 图像理解开着时的对应一句：存下来了，但"读它"仍是单独的一步，不会自己发生。 */
export const WIKI_IMAGE_UNDERSTOOD_NOTE =
  '该图片已存入知识库，内容尚未读取。要把它纳入知识库，请先用图像理解工具读取这张图片，' +
  `再把要点写进 ${WIKI_GEN_DIR}/ 下的页面。`;

/**
 * `wiki_organize` 的自我说明。**同时出现在工具描述与返回值里**，两处一字不差。
 *
 * 写成常量是因为这是裁决一的落点：工具拿不到模型（见文件头），它整理不了。
 * 描述里少了这句，模型会以为调完就完事；返回值里少了这句，它会以为清单是给人看的。
 */
export const WIKI_ORGANIZE_NOT_AUTOMATIC =
  '本工具只清点，不整理。整理由你完成：' +
  `读 ${WIKI_RAW_DIR}/ 下的源，写或改 ${WIKI_GEN_DIR}/ 下的页面，` +
  `再更新 ${WIKI_GEN_DIR}/${WIKI_INDEX_FILE} 与 ${WIKI_GEN_DIR}/${WIKI_LOG_FILE}。` +
  `页面正文里写出源的路径（如 ${WIKI_RAW_DIR}/xxx.md）后，该源才不再列为待整理。`;

/**
 * `wiki_ingest` 每次都要说的那句。
 *
 * 「每次录入之后更新目录与时间线」**靠模型自觉，没有机器保证**（design §4）。
 * 本工具因此一个字都不往 `gen/` 里写：写了的话，同一件事就有了两个执行者
 * ——提示词节教模型写一遍，工具自己再写一遍，账本上出现两条一模一样的条目，
 * 而没有任何一处说得出是谁写的。它只把**格式正确的那一条**交给模型。
 */
export const WIKI_LOG_DISCIPLINE_NOTE = `本工具不更新 ${WIKI_GEN_DIR}/${WIKI_INDEX_FILE} 与 ${WIKI_GEN_DIR}/${WIKI_LOG_FILE}。`;

/** 还没建立知识库时的那句话。三段齐全，且指向一个此刻真的能执行的动作。 */
const NOT_INITIALIZED_ADVICE =
  '这个工作区还没有建立知识库（缺少 wiki/ 目录）。先调用 wiki_init 建立它，再重试本次操作。';

/** 文本源的落盘扩展名。源是 markdown，`gen/` 也是——两层同一种文件，人直接读得了。 */
const TEXT_EXTENSION = '.md';

/**
 * 认得的图片扩展名。**闭集**：认不出的一律按文本处理，也就是原样存进 `raw/`——
 * 那是最保守的结局（字节没丢），而多认一个扩展名的代价是对一份根本不是图片的东西
 * 说"图像理解未启用"，把模型引到一条不存在的路上。
 */
const IMAGE_EXTENSIONS: readonly string[] = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp'];

/** 撞名时最多往后找几个序号。找不完就如实拒绝，不覆盖、也不静默丢掉。 */
const MAX_NAME_ATTEMPTS = 99;

/** 文件名里保留的字符：字母、数字（`\p{L}` 含汉字）。其余一律折成连字符。 */
const NAME_KEEP = /[^\p{L}\p{N}]+/gu;

/** 名字长度上限。太长的标题会撞上各文件系统的单段上限，那是一次谁都没预料到的写入失败。 */
const MAX_NAME_LENGTH = 60;

export interface WikiToolsOptions {
  /** 当前运行是否有可用的图像理解提供方；只供本包装配与用例注入。 */
  readonly imageUnderstanding?: boolean | undefined;
  /**
   * "现在"。**注入是为了让日志条目可测**：固定墙钟 sleep 不算等待，而一条
   * 带今天日期的账本条目只有把时钟拿在手上才断言得了。
   */
  readonly now?: (() => Date) | undefined;
}

/** 本包自己的错误码翻成工具失败码。两档都是**调用方自己能改对的**，故一律 `invalid-input`。 */
const WIKI_ERROR_TO_TOOL: Readonly<Record<WikiErrorCode, ToolErrorCode>> = {
  'not-initialized': 'invalid-input',
  'invalid-input': 'invalid-input',
};

/**
 * 本包那几档翻成一次工具失败。**闭集在这里兑现**。
 *
 * 从前"还没建立知识库"这一档是直接写 `toolFailure('invalid-input', …)` 的：
 * `not-initialized` 有档位、有专属的那句话，却在通往模型的那条路上**一句话都说不上**
 * ——闭集于是成了摆设，改掉它的映射对模型看到的东西没有任何影响。走这个口子之后，
 * 两件工具的失败码由 `WIKI_ERROR_TO_TOOL` 说了算，改映射当场生效。
 */
function wikiFailure(code: WikiErrorCode, message: string): ToolResult {
  return toolFailure(WIKI_ERROR_TO_TOOL[code], message);
}

/**
 * 任何一次非预期故障翻成工具失败。**不抛**：抛出去只会被裹成一句泛化的「工具失败」，
 * 模型看不到自己错在哪，只会用同样的参数再试一次。
 */
function failureOf(error: unknown, fallback: ToolErrorCode): ToolResult {
  if (error instanceof WikiError) {
    return toolFailure(WIKI_ERROR_TO_TOOL[error.code] ?? fallback, error.message);
  }
  return toolFailure(fallback, `知识库访问失败：${messageOf(error)}`);
}

/**
 * 本地日期，形如 `2026-08-22`。
 *
 * **取本地日不取 UTC**：`log.md` 是给人读的时间线，而"昨天晚上录进去的那份"在用户的
 * 日历上就是昨天。UTC 会让西半球的傍晚落成明天的日期，没有任何一处解释得了。
 */
function dateOf(now: Date): string {
  const month = `${now.getMonth() + 1}`.padStart(2, '0');
  const day = `${now.getDate()}`.padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/** 路径的最后一段。**不 import `node:path`**，理由与 `layout.ts` 一字不差。 */
function baseNameOf(target: string): string {
  const cut = Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\'));
  return cut < 0 ? target : target.slice(cut + 1);
}

/** 扩展名（含点、已小写）；没有就是空串。首字符是点的隐藏文件不算有扩展名。 */
function extensionOf(target: string): string {
  const base = baseNameOf(target);
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}

/**
 * 标题折成文件名的那一段。**白名单**：只留字母数字与汉字，其余全折成连字符。
 *
 * 黑名单（"把 `/` 和 `..` 去掉"）在这里是错的判据——它要求穷举所有会出事的字符，
 * 而白名单反过来：没被想到的字符默认出不去。落点因此永远是 `raw/` 下的一段，
 * 模型给的标题里带什么都一样。**这不是唯一一道**：写之前还要过 `guardWritePath`。
 */
function slugOf(title: string): string {
  const folded = title.replace(NAME_KEEP, '-').replace(/^-+|-+$/gu, '');
  const clipped = folded.slice(0, MAX_NAME_LENGTH).replace(/-+$/u, '');
  return clipped === '' ? '未命名' : clipped;
}

/** 待整理清单的正文。**全列，不截断**（纪律二）。 */
function renderPending(survey: WikiSurvey): readonly string[] {
  return survey.pending.map((one) =>
    one.ingestedAt === undefined ? `- ${one.path}` : `- ${one.path}（收录于 ${one.ingestedAt}）`,
  );
}

/** 两件清点工具共用的现状摘要。**共用一份实现**：两处各写一遍必然给出两套说法。 */
function renderSurvey(survey: WikiSurvey): readonly string[] {
  return [
    `源 ${survey.rawCount} 份，页面 ${survey.genCount} 页，待整理 ${survey.pending.length} 份。`,
    `${WIKI_GEN_DIR}/${WIKI_INDEX_FILE}：${survey.hasIndex ? '已有内容' : '尚无内容'}；` +
      `${WIKI_GEN_DIR}/${WIKI_LOG_FILE}：${survey.hasLog ? '已有内容' : '尚无内容'}。`,
  ];
}

/**
 * 勘察一次，顺带算出三层的落点。
 *
 * **"建立了没有"只判一次，判据在 `surveyWiki`**（`WikiSurvey.initialized`）。
 * 这里再写一份 `exists(schema)` 的话，两处迟早给出不同的答案，而不一样的那天
 * 现象是：清点说"还没建立"，录入却写进去了。
 */
async function inspect(context: ToolContext): Promise<{
  readonly layout: WikiLayout;
  readonly survey: WikiSurvey;
}> {
  const layout = wikiLayout(context.policy.workspaceRoot);
  return { layout, survey: await surveyWiki({ fs: context.fs, layout }) };
}

const NO_INPUT_SCHEMA: ToolInputSchema = { properties: {}, type: 'object' };

const INGEST_SCHEMA: ToolInputSchema = {
  properties: {
    content: {
      description:
        '源的完整正文（直接粘进对话的文字用这个）。与 path 二选一，不能同时给。' +
        '正文原样落盘，不做任何改写——它是真相来源。',
      type: 'string',
    },
    path: {
      description:
        '工作区里一份已有文件的路径（图片用这个）。与 content 二选一，不能同时给。' +
        '文件按字节原样复制进知识库，原文件不动。PDF 尚不支持。',
      type: 'string',
    },
    title: {
      description: '这份源的标题。它同时决定落盘的文件名，也是时间线条目里的那一句。',
      type: 'string',
    },
  },
  required: ['title'],
  type: 'object',
};

function initTool(): Tool {
  return {
    description:
      '在当前工作区建立知识库：写入约定文件 SCHEMA.md，以及 gen/ 下的 index.md 与 log.md。' +
      '**幂等**——已经存在的文件一个都不会被覆盖，重复调用是安全的。' +
      'raw/ 目录在第一次调用 wiki_ingest 时落出来。' +
      '动知识库之前先读一遍 SCHEMA.md：页面粒度、命名与写作风格以那份文件为准。',
    inputSchema: NO_INPUT_SCHEMA,
    name: 'wiki_init',
    uiPresentation: { title: '建立知识库', tone: 'blue', icon: 'list-tree' },
    async execute(_input: unknown, context: ToolContext): Promise<ToolResult> {
      const denied = guardWriteMode(context.policy, 'wiki_init');
      if (denied !== undefined) {
        return denied;
      }
      let layout: WikiLayout;
      try {
        layout = wikiLayout(context.policy.workspaceRoot);
      } catch (error) {
        return failureOf(error, 'invalid-input');
      }
      /*
       * 两份账本**建出来就是空的**，不预填任何标题行：`WikiSurvey.hasIndex` 的判据是
       * "有且非空"，预填一行会让一个从没被写过的目录报"已有内容"。
       */
      const planned = [
        { at: WIKI_SCHEMA_FILE, contents: DEFAULT_SCHEMA, path: layout.schema },
        { at: `${WIKI_GEN_DIR}/${WIKI_INDEX_FILE}`, contents: '', path: layout.index },
        { at: `${WIKI_GEN_DIR}/${WIKI_LOG_FILE}`, contents: '', path: layout.log },
      ];
      const created: string[] = [];
      const kept: string[] = [];
      for (const one of planned) {
        const guarded = guardWritePath(context, one.path);
        if (guarded.kind === 'rejected') {
          return guarded.result;
        }
        try {
          // **幂等的落点就是这一判**：在了就一个字节都不动，用户改过的约定不会被覆盖回去。
          if (await context.fs.exists(guarded.path)) {
            kept.push(one.at);
            continue;
          }
          await context.fs.writeFile(guarded.path, one.contents);
        } catch (error) {
          return failureOf(error, 'write-failed');
        }
        created.push(one.at);
      }
      return {
        ok: true,
        output: [
          created.length === 0
            ? '知识库已经建立过，本次没有新建任何文件。'
            : `知识库已建立，新建：${created.join('、')}。`,
          kept.length === 0 ? undefined : `已存在、未改动：${kept.join('、')}。`,
          `下一步：读 ${WIKI_SCHEMA_FILE}，按其中的约定组织 ${WIKI_GEN_DIR}/ 下的页面。`,
        ]
          .filter((line): line is string => line !== undefined)
          .join('\n'),
      };
    },
  };
}

/** 一份读进内存、还没落盘的源。 */
interface PendingSource {
  readonly bytes: Uint8Array;
  readonly extension: string;
  readonly isImage: boolean;
}

type SourceOutcome =
  | { readonly kind: 'ready'; readonly source: PendingSource }
  | { readonly kind: 'rejected'; readonly result: ToolResult };

/**
 * 把入参解析成一份待落盘的源。
 *
 * **PDF 就在这里被拒**（design §8：不做）。不试图解析：解析 PDF 要么引一个依赖，
 * 要么把二进制当文本读——后者会往 `raw/` 里落一坨乱码，而"源是真相来源"这句话
 * 从那一刻起就不成立了。返回的话说得出下一步（自己提取正文再用 content 收录）。
 */
async function readSource(context: ToolContext, input: unknown): Promise<SourceOutcome> {
  const content = stringField(input, 'content');
  const from = stringField(input, 'path');
  if (content !== undefined && from !== undefined) {
    return reject('content 与 path 只能给一个：正文直接给 content，工作区里已有的文件给 path。');
  }
  if (content === undefined && from === undefined) {
    return reject('要收录什么得说出来：正文给 content，工作区里已有的文件给 path。');
  }
  if (content !== undefined) {
    if (content.trim() === '') {
      return reject('content 是这份源的完整正文，不能为空。');
    }
    return {
      kind: 'ready',
      source: {
        bytes: new TextEncoder().encode(content),
        extension: TEXT_EXTENSION,
        isImage: false,
      },
    };
  }
  const extension = extensionOf(from ?? '');
  if (extension === '.pdf') {
    return reject('PDF 不支持。请先把正文提取成文字，再用 content 收录。');
  }
  const guarded = guardConfinedReadPath(context, from);
  if (guarded.kind === 'rejected') {
    return { kind: 'rejected', result: guarded.result };
  }
  try {
    /*
     * **按字节读，不按 UTF-8**：图片经 UTF-8 往返之后每一个非法字节序列都会变成替换
     * 字符，出去的已经不是原来那张图，而且没有任何一处会报错（core 的 `WorkspaceFs`
     * 把 `readBytes` 与 `readFile` 分成两个方法，写的就是这条理由）。
     */
    const bytes = await context.fs.readBytes(guarded.path);
    return {
      kind: 'ready',
      source: {
        bytes,
        extension: extension === '' ? TEXT_EXTENSION : extension,
        isImage: IMAGE_EXTENSIONS.includes(extension),
      },
    };
  } catch (error) {
    return { kind: 'rejected', result: failureOf(error, 'read-failed') };
  }
}

function reject(message: string): SourceOutcome {
  return { kind: 'rejected', result: toolFailure('invalid-input', message) };
}

type LandingOutcome =
  | { readonly kind: 'landed'; readonly at: string; readonly renamed: boolean }
  | { readonly kind: 'rejected'; readonly result: ToolResult };

/**
 * 把一份源落进 `raw/`，**绝不覆盖**（裁决二在本文件里的落点）。
 *
 * 撞名的处置是"改用带序号的新名"而不是整条失败：同一天收两份同名的源是完全正常的事，
 * 拒掉它等于逼模型自己去编一个不重样的标题——而它编出来的名字没有任何规律，
 * 用户此后在 `raw/` 里认不出哪份是哪份。
 *
 * **`exists` 与 `writeBytes` 之间有一道竞态**，如实写下来：`WorkspaceFs` 没有"不存在
 * 才写"这种原子操作，两次调用之间有人往那个名字上写了东西的话，这里会覆盖它。
 * 现实里那个"有人"只能是同一个工作区里的另一个 agent 或用户本人，概率不为零。
 * 要根治得给端口加一条排他创建，那是 core 的事，记在这里免得下一个人以为它已经解决了。
 */
async function landSource(
  context: ToolContext,
  layout: WikiLayout,
  base: string,
  source: PendingSource,
): Promise<LandingOutcome> {
  for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt += 1) {
    const name = `${base}${attempt === 1 ? '' : `-${attempt}`}${source.extension}`;
    const guarded = guardWritePath(context, `${layout.raw}/${name}`);
    if (guarded.kind === 'rejected') {
      return { kind: 'rejected', result: guarded.result };
    }
    try {
      if (await context.fs.exists(guarded.path)) {
        continue;
      }
      await context.fs.writeBytes(guarded.path, source.bytes);
    } catch (error) {
      return { kind: 'rejected', result: failureOf(error, 'write-failed') };
    }
    /*
     * **刻意不 `context.ledger.markRead`**（与产物那条路不同）。登记它等于替模型把
     * "先读后写"的门槛拆掉，而 `raw/` 恰恰是那道门槛最该在的地方：这一层只增不改，
     * 顺手让 `Edit` 不必先读就改得动它，方向是反的。
     */
    return { at: `${WIKI_RAW_DIR}/${name}`, kind: 'landed', renamed: attempt > 1 };
  }
  return {
    kind: 'rejected',
    result: toolFailure(
      'write-failed',
      `${WIKI_RAW_DIR}/ 下已经有 ${MAX_NAME_ATTEMPTS} 份同名的源，没有再往下编号，什么都没写。` +
        '请换一个更能区分的标题重试。',
    ),
  };
}

/**
 * 收录一张图片之后要说的那句话；不是图片就没有这一句。
 *
 * **两种情形都要说话**（裁决三）：没开时说"内容尚未读取"，开着时说"读它是单独的一步"。
 * 开着就什么都不说是错的——图像理解那一块开着不等于这张图**已经**被读过，
 * 而模型会按"没消息就是好消息"往下走。
 */
function imageNoteOf(
  source: PendingSource,
  imageUnderstanding: boolean,
  context: ToolContext,
): string | undefined {
  if (!source.isImage) {
    return undefined;
  }
  if (context.imageInput === true && context.availableTools?.some((tool) => tool.name === 'Read')) {
    return `该图片已存入知识库，内容尚未读取。用 Read 查看图片，再把要点写进 ${WIKI_GEN_DIR}/ 下的页面。`;
  }
  const readerAvailable =
    context.availableTools?.some((tool) => tool.referencedInputModalities?.includes('image')) ??
    imageUnderstanding;
  return readerAvailable ? WIKI_IMAGE_UNDERSTOOD_NOTE : WIKI_IMAGE_NOT_UNDERSTOOD_NOTE;
}

/** 时间线条目。格式固定，`grep "^## \[" log.md | tail -5` 取得出最近几条（design §7）。 */
function logEntryOf(now: Date, action: WikiLogAction, title: string, at: string): string {
  return `${WIKI_LOG_ENTRY_PREFIX}${dateOf(now)}] ${action} | ${title}\n- 源：${at}`;
}

function ingestTool(options: WikiToolsOptions): Tool {
  const now = options.now ?? ((): Date => new Date());
  const imageUnderstanding = options.imageUnderstanding === true;
  return {
    description:
      `把一份新的源收进知识库的 ${WIKI_RAW_DIR}/ 目录。正文用 content 给，` +
      '工作区里已有的文件（含图片）用 path 给，两者二选一。' +
      `${WIKI_RAW_DIR}/ 只增不改：本工具不会覆盖任何一份已有的源，` +
      '撞上同名时这一份会落在带序号的新名字上，返回里说清用的是哪个名字。' +
      'PDF 尚不支持。收录之后请按返回里给出的条目自行更新目录与时间线。',
    inputSchema: INGEST_SCHEMA,
    name: 'wiki_ingest',
    uiPresentation: { title: '收录资料', tone: 'blue', icon: 'download' },
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const denied = guardWriteMode(context.policy, 'wiki_ingest');
      if (denied !== undefined) {
        return denied;
      }
      const title = stringField(input, 'title');
      if (title === undefined || title.trim() === '') {
        return toolFailure('invalid-input', 'title 必须是非空字符串——这份源叫什么得说出来。');
      }
      let layout: WikiLayout;
      try {
        const inspected = await inspect(context);
        if (!inspected.survey.initialized) {
          return wikiFailure('not-initialized', NOT_INITIALIZED_ADVICE);
        }
        layout = inspected.layout;
      } catch (error) {
        return failureOf(error, 'read-failed');
      }
      const outcome = await readSource(context, input);
      if (outcome.kind === 'rejected') {
        return outcome.result;
      }
      const landed = await landSource(
        context,
        layout,
        `${dateOf(now())}-${slugOf(title.trim())}`,
        outcome.source,
      );
      if (landed.kind === 'rejected') {
        return landed.result;
      }
      const imageNote = imageNoteOf(outcome.source, imageUnderstanding, context);
      return {
        ok: true,
        output: [
          `已收录：${landed.at}（${outcome.source.bytes.length} 字节）。`,
          landed.renamed
            ? `知识库里已经有同名的源，那一份未被改动；这一份落在 ${landed.at}。`
            : undefined,
          imageNote,
          `${WIKI_LOG_DISCIPLINE_NOTE}请把下面这一条追加到 ${WIKI_GEN_DIR}/${WIKI_LOG_FILE}，并在 ${WIKI_GEN_DIR}/${WIKI_INDEX_FILE} 里补上对应的一行：`,
          logEntryOf(now(), 'ingest', title.trim(), landed.at),
        ]
          .filter((line): line is string => line !== undefined)
          .join('\n'),
      };
    },
  };
}

function organizeTool(): Tool {
  return {
    description: `开始整理前调用：返回还没有整理进 ${WIKI_GEN_DIR}/ 的源作为待办清单，并报告目录与时间线的状态；知识库未建立时失败。${WIKI_ORGANIZE_NOT_AUTOMATIC}`,
    inputSchema: NO_INPUT_SCHEMA,
    name: 'wiki_organize',
    uiPresentation: { title: '整理知识库', tone: 'blue', icon: 'notebook-pen' },
    async execute(_input: unknown, context: ToolContext): Promise<ToolResult> {
      let survey: WikiSurvey;
      try {
        survey = (await inspect(context)).survey;
      } catch (error) {
        return failureOf(error, 'read-failed');
      }
      if (!survey.initialized) {
        /*
         * 与 `wiki_status` 刻意不同：清点回答"现在是什么样"，"还没建立"是一个合法答案；
         * 本工具回答"接下来该整理什么"，前提不在就是一次拒绝——回一份空清单会让模型
         * 以为没有东西要整理。
         */
        return wikiFailure('not-initialized', NOT_INITIALIZED_ADVICE);
      }
      const pending = renderPending(survey);
      return {
        ok: true,
        output: [
          ...renderSurvey(survey),
          pending.length === 0 ? '没有待整理的源。' : '待整理的源：',
          ...pending,
          WIKI_ORGANIZE_NOT_AUTOMATIC,
        ].join('\n'),
      };
    },
  };
}

function statusTool(): Tool {
  return {
    description:
      '只读体检，知识库未建立时也可调用：报告源与页面各有多少、目录与时间线写了没有、' +
      '以及哪些源还没有整理进来。不改任何文件。',
    inputSchema: NO_INPUT_SCHEMA,
    name: 'wiki_status',
    uiPresentation: { title: '查看知识库', tone: 'blue', icon: 'file-search' },
    async execute(_input: unknown, context: ToolContext): Promise<ToolResult> {
      let survey: WikiSurvey;
      try {
        survey = (await inspect(context)).survey;
      } catch (error) {
        return failureOf(error, 'read-failed');
      }
      if (!survey.initialized) {
        // "还没建立"是现状的一种，不是失败——但要说得出下一步。
        return { ok: true, output: NOT_INITIALIZED_ADVICE };
      }
      const pending = renderPending(survey);
      return {
        ok: true,
        output: [
          ...renderSurvey(survey),
          ...(pending.length === 0 ? ['没有待整理的源。'] : ['还没有整理进来的源：', ...pending]),
        ].join('\n'),
      };
    },
  };
}

/**
 * 四件工具。**顺序与 {@link WIKI_TOOL_NAMES} 一致**。
 *
 * 不吃 `RunContext`：本包的一切都从 `ToolContext` 上来（工作区根、文件访问、边界判定）。
 */
export function createWikiTools(options: WikiToolsOptions = {}): readonly Tool[] {
  return [initTool(), ingestTool(options), organizeTool(), statusTool()];
}

/**
 * 工具贡献。是否启用由目录运行时裁决；本插件被激活时始终兑现自己声明的四件工具。
 */
export function wikiToolExtension(): ToolExtension {
  return ({ config: host }): readonly Tool[] => {
    return createWikiTools({ imageUnderstanding: wikiImageUnderstandingAvailable(host) });
  };
}
