/**
 * 延迟加载能力（`openspec/changes/topos-deferred-capabilities`）：组、激活判据与加载工具。
 *
 * ## 为什么延迟工具一开始就在可执行全集里
 *
 * 审批闸门、工具类别、展示回执、展示物化恢复，全都在运行开始时**按工具名快照**
 * （`composition/agent.ts`）。延迟工具若展开时才加入全集，这些快照里就没有它——卡片缺元数据、
 * 审批按未知工具裁决。于是全集照旧，只让「广告给模型的那张表」成为可变子集
 * （循环侧见 `loop/tool-advertising.ts`）。
 *
 * ## 组是纯数据
 *
 * core 不认识任何具体插件：组只有键、标题、摘要、所有者、工具名与节 id。来源今天是组合根
 * 从插件 manifest 汇总，日后可以是运行贡献追加（每台按需连接的外部服务器一组）。
 */
import type { LoopToolDeferral, ToolCallOutcome } from '../loop/index.js';
import type { Tool, ToolInputSchema, ToolResult } from '../tools/types.js';
import { toolFailure } from '../tools/types.js';

import { CompositionError } from './errors.js';

/** 一组可延迟加载的能力。 */
export interface DeferredToolGroup {
  /** 组名短词：进加载工具的入参枚举与会话日志。 */
  readonly key: string;
  readonly title: string;
  /** 索引行里的一句话。 */
  readonly summary: string;
  /** 所有者（插件 id）。只认 `tool.owner` 与节的 `owner` 等于它的那些。 */
  readonly owner: string;
  readonly toolNames: readonly string[];
  /** 所有者提示词目录里的节 id。 */
  readonly sectionIds: readonly string[];
}

/** 平台的加载工具名。领域中性：它加载的是「能力」，不认识任何一组。 */
export const LOAD_CAPABILITY_TOOL_NAME = 'load_capability';

/** 本次运行里真正激活的一组：所有者在最终工具表里确有的那几件工具。 */
export interface ActiveDeferredGroup {
  readonly group: DeferredToolGroup;
  readonly toolNames: readonly string[];
}

export interface DeferralOptions {
  /** 有专家白名单的运行不延迟（D3）。 */
  readonly whitelisted: boolean;
  /** 系统提示词由宿主自己写的运行不延迟：没有索引行，模型无从知道有什么可加载。 */
  readonly systemPrompt: boolean;
}

export function assertUniqueGroupKeys(groups: readonly DeferredToolGroup[]): void {
  const seen = new Map<string, string>();
  for (const group of groups) {
    const owner = seen.get(group.key);
    if (owner !== undefined) {
      throw new CompositionError(
        'DEFERRED_GROUP_KEY_CONFLICT',
        `DEFERRED_GROUP_KEY_CONFLICT：延迟加载组 ${group.key} 同时由 ${owner} 与 ${group.owner} 声明。`,
      );
    }
    seen.set(group.key, group.owner);
  }
}

/**
 * 哪些组在本次运行激活。**判据只看最终工具表**（白名单裁剪之后）：该组的所有者在表上
 * 至少还有一件组内工具。零工具即不激活——「某种状态下插件不贡献这批工具」由插件自己的
 * 贡献逻辑决定，延迟机制不读任何插件标志，判据因此各自唯一。
 */
export function activeDeferredGroups(
  tools: readonly Tool[],
  groups: readonly DeferredToolGroup[],
  options: DeferralOptions,
): readonly ActiveDeferredGroup[] {
  assertUniqueGroupKeys(groups);
  if (options.whitelisted || !options.systemPrompt) {
    return [];
  }
  return groups.flatMap((group) => {
    const toolNames = tools
      .filter((tool) => tool.owner === group.owner && group.toolNames.includes(tool.name))
      .map((tool) => tool.name);
    return toolNames.length === 0 ? [] : [{ group, toolNames }];
  });
}

function namesOf(input: unknown): readonly unknown[] | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const names = (input as Record<string, unknown>).names;
  return Array.isArray(names) ? names : undefined;
}

function inputSchemaOf(active: readonly ActiveDeferredGroup[]): ToolInputSchema {
  return {
    type: 'object',
    properties: {
      names: {
        type: 'array',
        minItems: 1,
        items: { type: 'string', enum: active.map(({ group }) => group.key) },
        description: '索引里括号内的名称。',
      },
    },
    required: ['names'],
  };
}

/** 一次运行的延迟状态：激活组、已展开集合、送达用的节正文与加载工具。 */
export interface DeferralRuntime {
  readonly active: readonly ActiveDeferredGroup[];
  readonly tool: Tool;
  /** 系统提示词装配时按同一份上下文渲染好的节正文，按组名。 */
  deliver(bodies: ReadonlyMap<string, string>): void;
  /** 运行开始时从历史推导出的已展开组（会话级，D2）。 */
  restore(expanded: Iterable<string>): void;
  /** 当前应当广告给模型的工具名：全集里除去尚未展开的组内工具。 */
  advertised(all: readonly Tool[]): readonly string[];
  loopDeferral(all: readonly Tool[]): LoopToolDeferral;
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

function loadTool(
  byKey: ReadonlyMap<string, ActiveDeferredGroup>,
  bodies: () => ReadonlyMap<string, string>,
  expanded: Set<string>,
): Tool {
  const active = [...byKey.values()];
  return Object.freeze({
    name: LOAD_CAPABILITY_TOOL_NAME,
    kind: 'other',
    // 卡片只显示标题（D4）：不配摘要，组名这种内部标识不上屏。
    uiPresentation: Object.freeze({ title: '加载能力', icon: 'package-open', tone: 'slate' }),
    description: '加载系统提示词索引里列出的能力。加载后其工具从下一步起可用，使用说明随结果返回。',
    inputSchema: inputSchemaOf(active),
    security: Object.freeze({ effect: 'read' }),
    async execute(input: unknown): Promise<ToolResult> {
      const names = namesOf(input);
      const unknown = (names ?? []).filter((name) => typeof name !== 'string' || !byKey.has(name));
      if (names === undefined || names.length === 0 || unknown.length > 0) {
        return toolFailure(
          'invalid-input',
          `能力名称无效：${unknown.map(String).join('、') || '未提供'}。` +
            `可加载的名称：${[...byKey.keys()].join('、')}。`,
        );
      }
      const sections = [...new Set(names as readonly string[])].map((key) => {
        const group = byKey.get(key) as ActiveDeferredGroup;
        const already = expanded.has(key);
        expanded.add(key);
        return outputOf(group, bodies().get(key), already);
      });
      return { ok: true, output: sections.join('\n\n') };
    },
  });
}

function refusalOf(byKey: ReadonlyMap<string, ActiveDeferredGroup>, name: string) {
  const owner = [...byKey.values()].find((active) => active.toolNames.includes(name));
  return owner === undefined
    ? undefined
    : `工具 ${name} 属于按需加载的能力「${owner.group.title}」，本步尚不可用：` +
        `先调用 ${LOAD_CAPABILITY_TOOL_NAME} 并传入 ${owner.group.key}，其工具从下一步起可用。`;
}

/**
 * 造一次运行的延迟状态。没有激活组时返回 `undefined`——调用方据此一行不改地走今天的路。
 */
export function createDeferralRuntime(
  active: readonly ActiveDeferredGroup[],
): DeferralRuntime | undefined {
  if (active.length === 0) {
    return undefined;
  }
  const byKey = new Map(active.map((entry) => [entry.group.key, entry]));
  const expanded = new Set<string>();
  let bodies: ReadonlyMap<string, string> = new Map();
  const tool = loadTool(byKey, () => bodies, expanded);

  const hidden = (): ReadonlySet<string> =>
    new Set(active.flatMap((entry) => (expanded.has(entry.group.key) ? [] : entry.toolNames)));
  const advertised = (all: readonly Tool[]): readonly string[] => {
    const hiddenNames = hidden();
    return all.map((one) => one.name).filter((name) => !hiddenNames.has(name));
  };

  return Object.freeze({
    active,
    tool,
    deliver(next: ReadonlyMap<string, string>) {
      bodies = next;
    },
    restore(keys: Iterable<string>) {
      for (const key of keys) {
        if (byKey.has(key)) {
          expanded.add(key);
        }
      }
    },
    advertised,
    loopDeferral(all: readonly Tool[]): LoopToolDeferral {
      return {
        advertised: advertised(all),
        advertise: (outcome: ToolCallOutcome, input: unknown) =>
          outcome.name === LOAD_CAPABILITY_TOOL_NAME && outcome.result.ok
            ? (namesOf(input) ?? []).flatMap((key) =>
                typeof key === 'string' ? (byKey.get(key)?.toolNames ?? []) : [],
              )
            : [],
        refusal: (name: string) => refusalOf(byKey, name),
      };
    },
  });
}
