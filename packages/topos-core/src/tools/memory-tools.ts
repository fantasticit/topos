/**
 * 记忆的模型工具面：`memory_write` / `memory_search`。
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
 */
import { MEMORY_SCOPES, type MemoryScope } from '../session/types.js';
import { MemoryError, type MemoryHit, type MemoryRecord } from '../memory/types.js';
import { searchMemory } from '../memory/search.js';

import {
  fieldOf,
  stringField,
  toolFailure,
  type Tool,
  type ToolErrorCode,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';

/** 两件套的名字。它们要一份记忆存储，装配点在组合根——不给配置即整块不装。 */
export const MEMORY_TOOL_NAMES = ['memory_write', 'memory_search'] as const;
export type MemoryToolName = (typeof MEMORY_TOOL_NAMES)[number];

/**
 * 检索层条数上限生效时的提示。
 *
 * **导出是刻意的**：静默截断会让"没检索到"（该换个词）与"被切掉了"（该缩小范围）
 * 长得一模一样，而这两件事的处置完全相反。措辞可以改，改的是这个常量。
 */
export const MEMORY_SEARCH_MORE_NOTE = '（还有更多命中未列出：缩小查询范围，或把 limit 调大。）';

/**
 * 本模块要的存储面：写一条、读一个作用域的全部。
 *
 * 刻意不要整个 `MemoryStore`：`remove` 用不上——**删记忆不给模型**。它删掉的东西
 * 没有第二份，而用户手工编辑那条等价路径始终在（spec 明写）。
 */
export interface MemoryToolStore {
  write(record: {
    readonly scope: MemoryScope;
    readonly text: string;
    readonly tags?: readonly string[] | undefined;
    readonly source?: 'model' | 'user' | undefined;
  }): Promise<MemoryRecord>;
  list(scope: MemoryScope): Promise<readonly MemoryRecord[]>;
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

      try {
        const record = await options.store.write({
          // 缺省落工作区级：长期有效但有边界。用户级必须显式点名。
          scope: scope ?? 'workspace',
          text,
          ...(tags === undefined ? {} : { tags }),
          // 溯源由运行时定死，模型伪造不了"这是用户说的"。
          source: 'model',
        });
        return {
          ok: true,
          output: `已记住 [${record.id}]（${record.scope} 级）：${record.text}`,
        };
      } catch (error) {
        return failureOf(error, 'write-failed');
      }
    },
  };
}

/** 一条命中的渲染。**带解释**：不可解释的检索没法排障，也没法让用户知道该改哪一条。 */
function describeHit(hit: MemoryHit): string {
  const record = hit.record;
  const tags =
    record.tags === undefined || record.tags.length === 0 ? '' : ` #${record.tags.join(' #')}`;
  return `- [${record.id}] (${record.scope}，命中：${hit.matched.join('、')}) ${record.text}${tags}`;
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

export function createMemoryTools(options: MemoryToolsOptions): readonly Tool[] {
  return [writeTool(options), searchTool(options)];
}
