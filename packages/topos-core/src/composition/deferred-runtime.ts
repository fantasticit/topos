/**
 * 一次运行的延迟加载状态：激活组、已展开集合、送达用的节正文与加载工具
 * （`openspec/changes/topos-deferred-capabilities`）。
 *
 * ## 「已加载」以循环的广告集合为准
 *
 * 工具执行时只做一件事：把节正文写进结果，并记下「这一组的正文这一次真的送达了」。
 * 一组算展开，是循环在结果落日志之后调 `advertise` 的那一刻——那时工具才真的进表。
 * 执行时就记成已加载的话，同一步里的第二次加载会被答成「已加载」，而它的工具其实还不在表上。
 *
 * ## 前置拦截器替换结果（`substitute`）时不广告
 *
 * 替换意味着加载工具根本没执行，节正文没有进历史。此时若照样广告，模型拿到的是一批没读过
 * 使用说明的工具——正是延迟加载要避免的那种「表上有、却不知道怎么用」。所以只认「正文这次
 * 确实送达过」的组；替换掉的那次调用什么都不展开，模型下一次再加载即可。
 */
import type { LoopToolDeferral, ToolCallOutcome } from '../loop/index.js';
import type { PromptSection } from '../prompt/index.js';
import type { Tool, ToolInputSchema, ToolResult } from '../tools/types.js';
import { toolFailure } from '../tools/types.js';

import {
  LOAD_CAPABILITY_TOOL_NAME,
  type ActiveDeferredGroup,
  type DeferredGroupFallback,
} from './deferred-tools.js';

export interface RestoredExpansions {
  readonly advertised: ReadonlySet<string>;
  readonly documented: ReadonlySet<string>;
}

export interface DeferralRuntime {
  /** 当前仍激活的组（防御检查会把节缺席的组降回常驻）。 */
  readonly active: readonly ActiveDeferredGroup[];
  readonly tool: Tool;
  /** 系统提示词装配前调：所有者目录里缺节的组退回常驻，返回原因。 */
  demoteMissingSections(sections: readonly PromptSection[]): readonly DeferredGroupFallback[];
  /** 系统提示词装配时按同一份上下文渲染好的节正文，按组名。 */
  deliver(bodies: ReadonlyMap<string, string>): void;
  /**
   * 运行开始时从历史推导出的展开状态（会话级，D2）。两件事分开给：`advertised` 是从第一步起就
   * 摆上表的组，`documented` 是使用说明已在历史里的组（前者包含后者）。只靠「历史里有组内工具
   * 调用」恢复的组在表上、说明却不在历史里，再加载一次仍要送达正文。
   *
   * `previousOrder` 是上一张工具表的顺序：恢复出来的组内工具按它排在表尾，新运行首步的表因此与
   * 上一次运行最后一步的表一致。
   */
  restore(restored: RestoredExpansions, previousOrder?: readonly string[]): void;
  /** 当前应当广告给模型的工具名。 */
  advertised(all: readonly Tool[]): readonly string[];
  loopDeferral(all: readonly Tool[]): LoopToolDeferral;
}

function namesOf(input: unknown): readonly unknown[] | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const names = (input as Record<string, unknown>).names;
  return Array.isArray(names) ? names : undefined;
}

function outputOf(active: ActiveDeferredGroup, body: string | undefined, already: boolean): string {
  const heading = `## ${active.group.title}`;
  if (already) {
    return `${heading}\n已加载，其工具已在工具表中。`;
  }
  const tools = `可用工具（从下一步起）：${active.toolNames.join('、')}`;
  return body === undefined || body === ''
    ? `${heading}\n${tools}`
    : `${heading}\n${body}\n\n${tools}`;
}

interface State {
  byKey: Map<string, ActiveDeferredGroup>;
  bodies: ReadonlyMap<string, string>;
  /** 在表上的组：循环确认过的展开，含从历史恢复的。 */
  readonly expanded: Set<string>;
  /** 使用说明已在模型历史里的组（「已加载」只对它们说）。 */
  readonly documented: Set<string>;
  /** 正文在本次运行里确实写进过工具结果的组。 */
  readonly delivered: Set<string>;
  previousOrder: readonly string[];
}

function inputSchemaOf(state: State): ToolInputSchema {
  return {
    type: 'object',
    properties: {
      names: {
        type: 'array',
        minItems: 1,
        items: { type: 'string', enum: [...state.byKey.keys()] },
        description: '索引里括号内的名称。',
      },
    },
    required: ['names'],
  };
}

function execute(state: State, input: unknown): ToolResult {
  const names = namesOf(input);
  const unknown = (names ?? []).filter(
    (name) => typeof name !== 'string' || !state.byKey.has(name),
  );
  if (names === undefined || names.length === 0 || unknown.length > 0) {
    return toolFailure(
      'invalid-input',
      `能力名称无效：${unknown.map(String).join('、') || '未提供'}。` +
        `可加载的名称：${[...state.byKey.keys()].join('、')}。`,
    );
  }
  const sections = [...new Set(names as readonly string[])].map((key) => {
    const group = state.byKey.get(key) as ActiveDeferredGroup;
    const already = state.documented.has(key);
    if (!already) {
      state.delivered.add(key);
    }
    return outputOf(group, state.bodies.get(key), already);
  });
  return { ok: true, output: sections.join('\n\n') };
}

function loadTool(state: State): Tool {
  return {
    name: LOAD_CAPABILITY_TOOL_NAME,
    kind: 'other',
    // 卡片只显示标题（D4）：不配摘要，组名这种内部标识不上屏。
    uiPresentation: Object.freeze({ title: '加载能力', icon: 'package-open', tone: 'slate' }),
    description: '加载系统提示词索引里列出的能力。加载后其工具从下一步起可用，使用说明随结果返回。',
    // 现算：防御检查可能在装配系统提示词时把某组降回常驻，枚举要跟着收窄。
    get inputSchema(): ToolInputSchema {
      return inputSchemaOf(state);
    },
    security: Object.freeze({ effect: 'read' }),
    execute: async (input: unknown) => execute(state, input),
  };
}

function refusalOf(state: State, name: string): string | undefined {
  const owner = [...state.byKey.values()].find((active) => active.toolNames.includes(name));
  return owner === undefined
    ? undefined
    : `工具 ${name} 属于按需加载的能力「${owner.group.title}」，本步尚不可用：` +
        `先调用 ${LOAD_CAPABILITY_TOOL_NAME} 并传入 ${owner.group.key}，其工具从下一步起可用。`;
}

function advertisedOf(state: State, all: readonly Tool[]): readonly string[] {
  const groups = [...state.byKey.values()];
  const deferred = new Set(groups.flatMap((entry) => entry.toolNames));
  const base = all
    .map((one) => one.name)
    .filter((name) => !deferred.has(name))
    .filter((name) => groups.length > 0 || name !== LOAD_CAPABILITY_TOOL_NAME);
  const order = new Map(state.previousOrder.map((name, index) => [name, index]));
  const position = (name: string): number => order.get(name) ?? Number.MAX_SAFE_INTEGER;
  const restored = all
    .map((one) => one.name)
    .filter((name) =>
      groups.some((g) => state.expanded.has(g.group.key) && g.toolNames.includes(name)),
    )
    .map((name, index) => ({ name, index }))
    .sort((left, right) => position(left.name) - position(right.name) || left.index - right.index)
    .map(({ name }) => name);
  return [...base, ...restored];
}

function demote(
  state: State,
  sections: readonly PromptSection[],
): readonly DeferredGroupFallback[] {
  const fallbacks: DeferredGroupFallback[] = [];
  for (const [key, entry] of state.byKey) {
    const missing = entry.group.sectionIds.find(
      (id) => !sections.some((section) => section.owner === entry.group.owner && section.id === id),
    );
    if (missing !== undefined) {
      state.byKey.delete(key);
      fallbacks.push({
        key,
        owner: entry.group.owner,
        reason: `引用的节 ${missing} 不在本次装配的提示词目录里`,
      });
    }
  }
  return fallbacks;
}

/** 造一次运行的延迟状态。没有激活组时返回 `undefined`——调用方据此一行不改地走今天的路。 */
export function createDeferralRuntime(
  active: readonly ActiveDeferredGroup[],
): DeferralRuntime | undefined {
  if (active.length === 0) {
    return undefined;
  }
  const state: State = {
    byKey: new Map(active.map((entry) => [entry.group.key, entry])),
    bodies: new Map(),
    expanded: new Set(),
    documented: new Set(),
    delivered: new Set(),
    previousOrder: [],
  };
  const tool = loadTool(state);
  return {
    get active() {
      return [...state.byKey.values()];
    },
    tool,
    demoteMissingSections: (sections) => demote(state, sections),
    deliver(next: ReadonlyMap<string, string>) {
      state.bodies = next;
    },
    restore(restored: RestoredExpansions, previousOrder: readonly string[] = []) {
      for (const key of state.byKey.keys()) {
        if (restored.advertised.has(key) || restored.documented.has(key)) {
          state.expanded.add(key);
        }
        if (restored.documented.has(key)) {
          state.documented.add(key);
        }
      }
      state.previousOrder = previousOrder;
    },
    advertised: (all) => advertisedOf(state, all),
    loopDeferral(all: readonly Tool[]): LoopToolDeferral {
      return {
        advertised: advertisedOf(state, all),
        advertise: (outcome: ToolCallOutcome, input: unknown) => {
          if (outcome.name !== LOAD_CAPABILITY_TOOL_NAME || !outcome.result.ok) {
            return [];
          }
          return (namesOf(input) ?? []).flatMap((key) => {
            const entry = typeof key === 'string' ? state.byKey.get(key) : undefined;
            if (entry === undefined || !state.delivered.has(entry.group.key)) {
              return [];
            }
            state.expanded.add(entry.group.key);
            state.documented.add(entry.group.key);
            return entry.toolNames;
          });
        },
        refusal: (name: string) => refusalOf(state, name),
      };
    },
  };
}
