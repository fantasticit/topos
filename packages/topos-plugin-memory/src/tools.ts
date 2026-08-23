/**
 * 记忆的模型工具面：`memory_write` / `memory_search` / `memory_remove`。
 *
 * 四条纪律：
 *
 *  1. **写入必须显式，且只有这一条路。** spec 的 MUST NOT 是「系统不得在每轮对话后
 *     自动提取事实并写入长期记忆」——落到代码上，本文件里的 `memory_write` 是整个
 *     运行时里唯一会往长期记忆写字节的地方（注入那条路上的端口只有 `list`）。
 *     自动提取是成本黑洞：写进去的内容不可预测、不可审计，错了会污染此后所有会话。
 *  2. **拒绝走返回值通道，不抛异常**（`tools/types.ts` 的铁律）。存储层抛出来的
 *     `MemoryError` 在这里被翻成一个带码的失败结果——抛出去的话，循环只会把它裹成
 *     一句泛化的「工具失败」，模型看不到自己错在哪，只会用同样的参数再试一次。
 *  3. **不自己截断输出**（P4 §1）。检索结果原样返回，超阈由 `tools.post-execute` 上的
 *     溢出策略处理；`no-self-truncation` 审计会扫这个文件。检索层自己的条数上限是
 *     另一回事，它**如实说明**（`MEMORY_SEARCH_MORE_NOTE`），不静默切掉。
 *  4. **判定不在这里。** 跨工作区读取被拒是存储层那一处判定（`memory/store.ts`），
 *     本模块只把它翻成一次工具拒绝。判两遍必然漂移出两套结论。
 *
 * 两处刻意的取舍：
 *
 * - **写入的作用域缺省是 `workspace`。** 用户级跨工作区、长期有效，模型随手写一条
 *   就会污染此后**所有**工作区的会话，因此它必须被显式点名；会话级又活不过本次会话，
 *   拿它当缺省等于让这个工具默认什么都没留下。工作区级是唯一既长期有效、又有边界的一级。
 * - **`source` 由运行时定死为 `model`，不进入参模式。** 它是溯源字段：让模型能填
 *   `user`，等于让它伪造"这是用户说的"，而用户此后再也分不清哪条是自己写的。
 *   这个字段同时是 `memory_remove` 的判据——它必须伪造不了，删除的边界才立得住。
 */
import type { Tool, ToolErrorCode, ToolInputSchema, ToolResult } from '@topos/core';
import { fieldOf, stringField, toolFailure } from '@topos/core/extension';

import { searchMemory } from './search.js';
import {
  MEMORY_SCOPES,
  MemoryError,
  type MemoryHit,
  type MemoryRecord,
  type MemoryScope,
} from './types.js';

/** 三件套的名字。它们要一份记忆存储，装配点在组合根——不给配置即整块不装。 */
export const MEMORY_TOOL_NAMES = ['memory_write', 'memory_search', 'memory_remove'] as const;
export type MemoryToolName = (typeof MEMORY_TOOL_NAMES)[number];

/**
 * 检索层条数上限生效时的提示。
 *
 * **导出是刻意的**：静默截断会让"没检索到"（该换个词）与"被切掉了"（该缩小范围）
 * 长得一模一样，而这两件事的处置完全相反。措辞可以改，改的是这个常量。
 */
export const MEMORY_SEARCH_MORE_NOTE = '（还有更多命中未列出：缩小查询范围，或把 limit 调大。）';

/**
 * 检索结果里的来源标注。**导出同样是刻意的**（理由同上一条：措辞可以改，改的是常量）。
 *
 * 标它是因为删除有边界：不标，模型要判断某一条删不删得掉就只能真去调一次
 * `memory_remove` 看它拒不拒——那是白白浪费一次调用，而且失败还会污染上下文。
 */
export const MEMORY_SOURCE_MARK_OWN = '你记的·可删';
export const MEMORY_SOURCE_MARK_KEPT = '用户维护·删不了';

/**
 * 本模块要的存储面：写一条、读一个作用域的全部、删一条。
 *
 * **删除当初刻意不给模型**，那段论证今天仍然成立：删掉的东西没有第二份，而用户
 * 手工编辑那条等价路径始终在（spec 明写），所以「模型没有 `remove`」不等于删不了。
 * 变的不是这条论证，是**范围**——现在给的是它的一半，边界由 `source` 划：
 *
 * - **要开的理由不是清存量**（存量实测只有几条）。写入去重拦得住「完全重复」与
 *   「包含关系」，但拦不住**「内容过时」**那一类：新旧文本不同、也不互相包含，
 *   于是一条条攒下去，且每次检索都被翻出来喂给模型。被治的是**持续累积**。
 * - **只删 `source === 'model'` 的**。工具面写入时来源由运行时定死为 `model`
 *   （模型伪造不了），而存储层把没有 id 的一行按人手写的处理、来源记为 `user`
 *   ——于是「模型自己写的」是一个可判定的谓词，不靠猜。
 * - **不给删用户的**：用户手写的东西他自己知道在哪、改起来一句话的事；而
 *   「这条过时了」恰恰是模型最容易判错的地方，判错一次，用户的原话就没了。
 */
export interface MemoryToolStore {
  write(record: {
    readonly scope: MemoryScope;
    readonly text: string;
    readonly tags?: readonly string[] | undefined;
    readonly source?: 'model' | 'user' | undefined;
  }): Promise<MemoryRecord>;
  list(scope: MemoryScope): Promise<readonly MemoryRecord[]>;
  /** 物理删一条（存储层保证：与用户手工删掉那一行是同一件事，没有墓碑）。 */
  remove(scope: MemoryScope, id: string): Promise<boolean>;
}

export interface MemoryToolsOptions {
  readonly store: MemoryToolStore;
}

const SCOPE_LIST = MEMORY_SCOPES.join(' / ');

const WRITE_SCHEMA: ToolInputSchema = {
  properties: {
    scope: {
      description:
        `记在哪一级：${SCOPE_LIST}。缺省 workspace（本工作区长期有效）。` +
        'user 跨所有工作区且长期有效，只有确实是用户本人的长期偏好才用它；' +
        'session / run 随对应作用域消亡。',
      type: 'string',
    },
    tags: { description: '标签，逗号分隔。检索时可据此收窄。', type: 'string' },
    text: {
      description: '要记住的那句话。写成日后单独读也读得懂的完整陈述——它会脱离当前对话被检索出来。',
      type: 'string',
    },
  },
  required: ['text'],
  type: 'object',
};

const SEARCH_SCHEMA: ToolInputSchema = {
  properties: {
    limit: { description: '最多返回几条。缺省十条。', type: 'number' },
    scope: { description: `只查某一级：${SCOPE_LIST}。缺省四级一起查。`, type: 'string' },
    tags: { description: '标签，逗号分隔。要求全部命中。', type: 'string' },
    text: { description: '查什么。关键词检索，中英文都可以。', type: 'string' },
  },
  required: ['text'],
  type: 'object',
};

const REMOVE_SCHEMA: ToolInputSchema = {
  properties: {
    id: {
      description: '要删的那条记忆的标识，取自 memory_search 结果里方括号中的那一串。',
      type: 'string',
    },
  },
  required: ['id'],
  type: 'object',
};

/**
 * 存储层的拒绝翻成工具失败。
 *
 * `scope-forbidden` 与 `invalid-input` 都是**调用方自己能改对的**（换个作用域、
 * 换个说法），故落 `invalid-input`；`corrupt-record` 不是——盘上的数据坏了，
 * 模型换什么参数都没用，它该知道这是读取失败而不是自己写错了。
 */
const MEMORY_ERROR_TO_TOOL: Readonly<Record<string, ToolErrorCode>> = {
  'invalid-input': 'invalid-input',
  'scope-forbidden': 'invalid-input',
  'corrupt-record': 'read-failed',
};

function failureOf(error: unknown, fallback: ToolErrorCode): ToolResult {
  if (error instanceof MemoryError) {
    return toolFailure(MEMORY_ERROR_TO_TOOL[error.code] ?? fallback, error.message);
  }
  // 非预期的故障（盘满、权限）同样不许抛：模型看得见的只有正文，它据此决定要不要换路。
  const message = error instanceof Error ? error.message : String(error);
  return toolFailure(fallback, `记忆存储访问失败：${message}`);
}

/** 作用域解析。`null` = 给了但不认识，与"没给"必须分开。 */
function parseScope(input: unknown): MemoryScope | undefined | null {
  const raw = stringField(input, 'scope');
  if (raw === undefined) {
    return undefined;
  }
  return (MEMORY_SCOPES as readonly string[]).includes(raw) ? (raw as MemoryScope) : null;
}

/**
 * 标签解析。入参是**逗号分隔的字符串**而不是数组：工具入参的模式只声明到字段这一层，
 * 数组在多数端点上会被模型填成各种形状。落进存储的仍然是结构化的字符串数组。
 */
function parseTags(input: unknown): readonly string[] | undefined {
  const raw = fieldOf(input, 'tags');
  if (raw === undefined || raw === null || raw === '') {
    return undefined;
  }
  const parts = Array.isArray(raw) ? raw.map((one) => String(one)) : String(raw).split(/[,，、]/u);
  const tags = parts.map((one) => one.trim()).filter((one) => one !== '');
  return tags.length === 0 ? undefined : tags;
}

/**
 * 去重比对用的规范化形式。
 *
 * 先 NFKC 再小写再去掉所有空白：中文输入法产出的全角 `ｐ` 与半角 `p`、句中多打的
 * 一个空格，都不是新事实。**与 `memory/search.ts` 的分词同一个规范化前缀**
 * （NFKC + 小写），两处对"同一个字"的判断因此不会分叉。
 */
function normalizeForDedup(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
}

/** 一次去重比对的结论：撞上的是谁，以及新的那条是不是把它包住了。 */
interface DedupVerdict {
  readonly record: MemoryRecord;
  /** 真 = 新的把旧的包住了（说得更多），假 = 新的没带来任何新信息。 */
  readonly widens: boolean;
}

/**
 * 「这件事记过没有」。
 *
 * 判据是**规范化后相等或互相包含**，刻意不引入任何相似度分数：记忆是用户拿文本
 * 编辑器直接改的东西，他必须看得懂某一条为什么没被写进去，而一个阈值说不清
 * ——0.83 相似为什么就算同一条？包含关系则一句话讲得完，且没有可调参数会随版本漂移。
 *
 * 两个方向的处置不同，这是本函数存在的全部理由：
 *  - 新的**被**旧的包含（说得更少）→ 一个字的新信息都没带来，跳过；
 *  - 新的**包含**旧的（说得更多）→ 照写，但要把那条已被覆盖的旧条目点出来，
 *    否则库里同时躺着详略两版，检索时它们互相挤名额。
 *
 * **按作用域各论各的**：调用方只传本次要写的那一级。工作区级记过不该挡住用户级
 * ——那是两段寿命、两个可见范围，同一句话在两级上并存是有意义的。
 */
function findDuplicate(records: readonly MemoryRecord[], text: string): DedupVerdict | undefined {
  const incoming = normalizeForDedup(text);
  if (incoming === '') {
    return undefined;
  }
  for (const record of records) {
    const existing = normalizeForDedup(record.text);
    if (existing === '') {
      continue;
    }
    if (existing.includes(incoming)) {
      return { record, widens: false };
    }
    if (incoming.includes(existing)) {
      return { record, widens: true };
    }
  }
  return undefined;
}

function writeTool(options: MemoryToolsOptions): Tool {
  return {
    description:
      '把一件值得跨会话记住的事写进记忆。**只有你显式调用它，记忆才会变**——' +
      '系统不会替你从对话里自动提取事实。写之前先想清楚：这条日后单独读得懂吗？它会长期成立吗？',
    inputSchema: WRITE_SCHEMA,
    name: 'memory_write',
    async execute(input: unknown): Promise<ToolResult> {
      const text = stringField(input, 'text');
      if (text === undefined || text.trim() === '') {
        return toolFailure('invalid-input', 'text 必须是非空字符串——记忆的正文不能为空。');
      }
      const scope = parseScope(input);
      if (scope === null) {
        return toolFailure('invalid-input', `scope 只能是 ${SCOPE_LIST}。`);
      }
      const tags = parseTags(input);
      // 缺省落工作区级：长期有效但有边界。用户级必须显式点名。
      const target: MemoryScope = scope ?? 'workspace';

      try {
        /*
         * **写之前先查，由工具自己做。** 写成一句提示词的话，模型忘了就没了，
         * 而且事后分不清是它没遵守还是机制坏了。代价是一次同级列举——记忆是
         * 几百条量级的具名小文档，这与检索本来就要做的事同一个开销。
         */
        const duplicate = findDuplicate(await options.store.list(target), text);
        if (duplicate !== undefined && !duplicate.widens) {
          // **说出"已跳过"**：那句话是事后能从会话日志里查到的证据，
          // 也是模型判断该不该换个说法的唯一依据。
          return {
            ok: true,
            output:
              `已跳过（记忆里已有）：[${duplicate.record.id}]（${duplicate.record.scope} 级）` +
              `${duplicate.record.text}。它已经覆盖了你要写的内容，未新增条目。` +
              '这条若已过时，请写一条把过时之处说清楚的新记忆，并在正文里点明它更正了哪一条。',
          };
        }
        const record = await options.store.write({
          scope: target,
          text,
          ...(tags === undefined ? {} : { tags }),
          // 溯源由运行时定死，模型伪造不了"这是用户说的"。
          source: 'model',
        });
        return {
          ok: true,
          output:
            `已写入 [${record.id}]（${record.scope} 级）：${record.text}` +
            `${
              duplicate === undefined
                ? ''
                : `。注意：它包住了既有记忆 [${duplicate.record.id}]（${duplicate.record.text}）；` +
                  '那一条仍在库里，两条会一起被检索出来。'
            }`,
        };
      } catch (error) {
        return failureOf(error, 'write-failed');
      }
    },
  };
}

/**
 * 「这条是模型自己写的吗」——`memory_remove` 的唯一判据，也是检索结果那个标注的判据。
 *
 * 判据是**白名单**（等于 `model` 才算），不是黑名单（只挡 `user`）：用户手工加的一行
 * 若自带 id 却没写 `source`，存储层解析出来的来源是 `undefined`——黑名单会把它判成
 * 可删，而它恰恰是用户的东西。来源不明就不动，这一侧宁可少删。
 */
function isModelWritten(record: MemoryRecord): boolean {
  return record.source === 'model';
}

/** 一条命中的渲染。**带解释**：不可解释的检索没法排障，也没法让用户知道该改哪一条。 */
function describeHit(hit: MemoryHit): string {
  const record = hit.record;
  const tags =
    record.tags === undefined || record.tags.length === 0 ? '' : ` #${record.tags.join(' #')}`;
  const mark = isModelWritten(record) ? MEMORY_SOURCE_MARK_OWN : MEMORY_SOURCE_MARK_KEPT;
  return (
    `- [${record.id}] (${record.scope}，${mark}，命中：${hit.matched.join('、')}) ` +
    `${record.text}${tags}`
  );
}

function searchTool(options: MemoryToolsOptions): Tool {
  return {
    description:
      '在记忆里检索。缺省四级一起查（user / workspace / session / run），' +
      '因此你不必先猜某件事当初记在哪一级。',
    inputSchema: SEARCH_SCHEMA,
    name: 'memory_search',
    async execute(input: unknown): Promise<ToolResult> {
      const raw = fieldOf(input, 'text');
      if (typeof raw !== 'string') {
        return toolFailure('invalid-input', 'text 必须是字符串——要查什么得说出来。');
      }
      const scope = parseScope(input);
      if (scope === null) {
        return toolFailure('invalid-input', `scope 只能是 ${SCOPE_LIST}。`);
      }
      const limitRaw = fieldOf(input, 'limit');
      if (limitRaw !== undefined && (typeof limitRaw !== 'number' || !Number.isFinite(limitRaw))) {
        return toolFailure('invalid-input', 'limit 必须是数字。');
      }
      const tags = parseTags(input);
      const scopes = scope === undefined ? MEMORY_SCOPES : [scope];

      let records: MemoryRecord[];
      try {
        records = [];
        for (const one of scopes) {
          records.push(...(await options.store.list(one)));
        }
      } catch (error) {
        return failureOf(error, 'read-failed');
      }

      const result = searchMemory(records, {
        text: raw,
        ...(tags === undefined ? {} : { tags }),
        ...(limitRaw === undefined ? {} : { limit: limitRaw }),
      });
      if (result.hits.length === 0) {
        // 空结果是正常状态（"还没有记忆"），不是失败——回一句明话，模型才知道该自己想办法。
        return { ok: true, output: '没有匹配的记忆。' };
      }
      // 全文返回，**不自己截断**：超阈时由 `tools.post-execute` 上的溢出策略处理。
      const lines = result.hits.map(describeHit);
      return {
        ok: true,
        output: result.truncated
          ? [...lines, MEMORY_SEARCH_MORE_NOTE].join('\n')
          : lines.join('\n'),
      };
    },
  };
}

/**
 * 按标识找那条记忆，四级都找。**入参只有 `id`**：作用域是记忆的属性，不是模型该记住的
 * 东西——它手上只有检索结果里那一串标识，再要它答对作用域，多出来的只有猜错一次的机会。
 * 代价是一次四级列举，与 `memory_search` 每次要做的事同一个开销。
 */
async function findById(store: MemoryToolStore, id: string): Promise<MemoryRecord | undefined> {
  for (const scope of MEMORY_SCOPES) {
    const hit = (await store.list(scope)).find((record) => record.id === id);
    if (hit !== undefined) {
      return hit;
    }
  }
  return undefined;
}

/**
 * 拒绝的正文。**说清为什么**，不是一句干巴巴的失败：模型据它决定下一步做什么，
 * 而这两种拒绝的下一步完全相反——一个是「换个标识」，一个是「别再试，去问用户」。
 */
function refuseRemoval(record: MemoryRecord): ToolResult {
  const whose =
    record.source === 'user'
      ? '这条是用户自己写的'
      : '这条来源不明（不是本运行时写下的，多半是用户手工加的一行）';
  return toolFailure(
    'invalid-input',
    `不能删 [${record.id}]（${record.scope} 级）：${whose}——${record.text}。` +
      '你只删得掉自己写下的记忆。要改它请让用户动手：他知道那句话在哪个文件的哪一行，' +
      '而「这条过时了」正是最容易判错的地方。换个标识再试没有用，别重试。',
  );
}

/**
 * 删一条。先按标识找到它、判来源，再按**同一个标识**删。
 *
 * 「查的时候是这条、删的时候变成另一条」在这里不成立，因为两类标识不会互换：
 * 生成的标识（`mem-…`）绑内容，而人手写那一行拿到的是按位置得出的（`memory.jsonl#3`），
 * 后者一律来源为 `user` 或不明，在 `remove` 之前就被挡下了——真正走到删除那一步的
 * 只有前者。删除引起的行号平移因此改不到任何一个"删得掉"的标识。
 */
function removeTool(options: MemoryToolsOptions): Tool {
  return {
    description:
      '删掉一条**你自己写下的**记忆。用户手写的那些删不了——那是他的东西。' +
      '发现某条已经过时：先删掉它，再写一条新的；只写新的会让两条一起被检索出来，互相打架。',
    inputSchema: REMOVE_SCHEMA,
    name: 'memory_remove',
    async execute(input: unknown): Promise<ToolResult> {
      const id = stringField(input, 'id');
      if (id === undefined || id.trim() === '') {
        return toolFailure('invalid-input', 'id 必须是非空字符串——要删哪一条得说出来。');
      }
      let record: MemoryRecord | undefined;
      try {
        record = await findById(options.store, id);
      } catch (error) {
        return failureOf(error, 'read-failed');
      }
      if (record === undefined) {
        // **不静默成功**：「删了个不存在的」与「删成功了」对模型是两回事——
        // 后者会让它以为清干净了，而那条过时记忆下次照样被检索出来。
        return toolFailure(
          'invalid-input',
          `没有标识为 ${id} 的记忆，什么都没删。先 memory_search 一次，标识取自结果里的方括号。`,
        );
      }
      if (!isModelWritten(record)) {
        return refuseRemoval(record);
      }
      try {
        const removed = await options.store.remove(record.scope, id);
        if (!removed) {
          // 查到与删掉之间它消失了（用户正好在编辑那个文件）。如实说，不冒充成功。
          return toolFailure('write-failed', `[${id}] 在这次删除之前就已经不在了，什么都没删。`);
        }
        return { ok: true, output: `已删除 [${id}]（${record.scope} 级）：${record.text}` };
      } catch (error) {
        return failureOf(error, 'write-failed');
      }
    },
  };
}

export function createMemoryTools(options: MemoryToolsOptions): readonly Tool[] {
  return [writeTool(options), searchTool(options), removeTool(options)];
}
