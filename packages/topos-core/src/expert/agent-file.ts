/**
 * agent 定义的解析：一份 `agents/<name>.md` 的文本 → `AgentDefinition`。
 *
 * **正文就是这个 agent 的系统提示词**，而它的落点是「按名替换 `persona` 那一节」
 * （`prompt/override.ts`）。这一条决定了本文件的全部纪律——提示词层的失败形态
 * 与配置层不同，它**不响**：追加一节人格的结果是 order 5 的「你是 Topos」和
 * order 5x 的「你是 UI Designer」同时在场，两节 id 不同、order 合法、装配成功，
 * 现象只是「这个专家有时候像它、有时候不像」。因此这里与
 * `parseExpertConfig` / `parseTeamConfig` 一样：**读不出来就抛，绝不兜底。**
 *
 * ## 形态照 `TEAM.md`，不发明第三种文件格式
 *
 * frontmatter（`键: 值`，闭集，未知键当场报错）+ 正文。三条与兄弟模块逐字相同的
 * 纪律：格式是词法的不是自然语言的；未知键不得被静默忽略；这里不填缺省。
 *
 * ## 工具声明是需求，不是授权
 *
 * 闭集取的是实测分布（`third/` 下 49 份，44 份有 frontmatter）：
 * `description` 44 / `name` 43 / `maxTurns` 21 / `color` 21 / `vibe` 7 / `emoji` 7。
 * 「认得」与「产出字段」是两件事，本文件把它们分开：
 *
 * | 键 | 在闭集里 | 产出字段 | 为什么 |
 * | --- | --- | --- | --- |
 * | `name` | ✅ | ✅ | 它是谁。三处点名（`agentName` / `leadAgent` / `memberAgents`）认的就是它 |
 * | `description` | ✅ | ✅ | 它干什么。**模型面**，与 `ExpertConfig.description` 同一栏 |
 * | `tools` | ✅ | ✅ | 它需要什么；最终只能命中宿主本轮已经注册的工具 |
 * | `maxTurns` | ✅ | ❌ | **轮次预算是部署级决定**，见下 |
 * | `color` / `emoji` / `vibe` | ✅ | ❌ | **展示面的真相源是 `ExpertConfig` 那七栏**，见下 |
 *
 * **`maxTurns` 认而不产出**，理由与 `ExpertConfig.mode` 拒收 `danger-full-access`
 * 同构（`types.ts` 那段注释）：轮次上限就是这次召唤能烧多少钱的上限，而这份文件
 * 可以来自插件、来自专家市场。能在数据里写 `maxTurns: 200` 就等于这个上限没有。
 * **代价如实说**：作者写了 200，跑的是宿主的预算。这个方向的失败是看得见的
 * （「它干到一半停了」），反过来那个方向看不见（多烧的钱不会有任何提示）。
 *
 * **`color` / `emoji` / `vibe` 认而不产出**：这三样问的分别是「这位专家什么颜色」
 * 「头像是什么」「卡片上写哪句话」，而这三个问题 D1 已经各回答过一次——
 * `ExpertConfig` 的 `avatar` / `displayDescription` 那七栏，回退链唯一定义在
 * `display.ts`。在这里再收一份就是第二个真相源，而两个真相源必然漂移。
 * 顺带：`color: purple` 是一个来自别家词汇表的裸颜色字面量，本仓的颜色只许来自
 * 集中 token（`rules/frontend-theming.md`），收下它等于给自己开一个例外。
 * **代价同样如实说**：作者写了 `emoji: 🎨`，界面上不会有那个图标，且没有一处报错。
 *
 * `tools` 只进入 `optionalTools`：包能表达依赖，但不能凭空注册工具，也不能绕过宿主的
 * 能力开关、外部工具配置与沙箱。未安装的声明会被忽略，已注册的才进入派生运行。
 * `mode:` 仍拒收；沙箱模式是部署决定，不能由市场资产放宽。
 */
import { isSafePathSegment } from '../scope/paths.js';
import { PERSONA_SECTION_ID } from '../prompt/override.js';
import type { PromptSectionOverride } from '../prompt/override.js';

import { ExpertError } from './types.js';

/**
 * frontmatter 的闭集。**唯一真相**，错误信息也从这里取——只说"不认识这个键"
 * 帮不到作者，他要的下一步是"哦，叫 maxTurns"。
 */
export const AGENT_FRONTMATTER_KEYS = [
  'name',
  'description',
  'maxTurns',
  'color',
  'emoji',
  'vibe',
  'tools',
] as const;

/**
 * 一份 agent 定义。**只有这份文件自己的事实**，不含任何缺省、不含任何展示面回退。
 *
 * `source` 是它的文件路径：`personaOverrideOf` 要把它填进覆盖，而覆盖的来源会整份
 * 进 `system.prompt` 事件的 `sections`——「这一句人格是谁说的」靠它归因。
 */
export interface AgentDefinition {
  /** 文件路径。进 `system.prompt` 事件的 `sections`，遥测与排障靠它定位。 */
  readonly source: string;
  readonly name: string;
  /** 模型面的一句话。与 `ExpertConfig.description` 同一栏，不是给用户看的那句。 */
  readonly description: string;
  /** 包作者声明的工具需求；是否可用由宿主本轮注册表裁决。 */
  readonly tools: readonly string[];
  /** 正文原文（首尾空白已去）。**这就是这个 agent 的系统提示词。** */
  readonly body: string;
}

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const FIELD = /^([A-Za-z][A-Za-z0-9_-]*)[ \t]*:[ \t]*(.*)$/;

function invalid(message: string): ExpertError {
  return new ExpertError('expert-invalid', message);
}

/** 文件名主干即 agent 名。`/a/b/ui-designer.md` → `ui-designer`。 */
function nameFromSource(source: string): string {
  const file = source.split(/[\\/]/).pop() ?? source;
  return file.endsWith('.md') ? file.slice(0, -3) : file;
}

function parseFields(block: string, source: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const line of block.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) {
      continue;
    }
    const matched = FIELD.exec(trimmed);
    if (matched === null) {
      // 嵌套 YAML（`displayName:` 底下缩进的 `en:` / `zh:`）与多行折叠正文都落在这里。
      // 本轮不做 i18n，也不做多行值——**抛**，而不是把半截值当成全部读进来。
      throw invalid(
        `agent 定义 ${source} 的 frontmatter 解析不了这一行：${trimmed}；只支持 键: 值 形式`,
      );
    }
    const key = matched[1] as string;
    assertKnownKey(key, source);
    if (fields.has(key)) {
      throw invalid(
        `agent 定义 ${source} 的 frontmatter 里 ${key} 出现了两次；哪一份算数没人答得出`,
      );
    }
    fields.set(key, (matched[2] as string).trim());
  }
  return fields;
}

function assertKnownKey(key: string, source: string): void {
  if (!(AGENT_FRONTMATTER_KEYS as readonly string[]).includes(key)) {
    throw invalid(
      `agent 定义 ${source} 的 frontmatter 出现不认识的键 ${key}；只认：` +
        `${AGENT_FRONTMATTER_KEYS.join(' / ')}——其中 maxTurns / color / emoji / vibe 认得但不生效` +
        '（轮次预算由宿主定，展示面由专家配置定），拼错一个字则会丢掉真正生效的那一项',
    );
  }
}

function requiredField(fields: ReadonlyMap<string, string>, key: string, source: string): string {
  const value = fields.get(key);
  if (value === undefined || value === '') {
    throw invalid(`agent 定义 ${source} 的 ${key} 缺失或为空；它是这份定义的必填项`);
  }
  return value;
}

function toolsOf(fields: ReadonlyMap<string, string>, source: string): readonly string[] {
  const raw = fields.get('tools');
  if (raw === undefined) {
    return Object.freeze([]);
  }
  const unwrapped = raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
  const tools = unwrapped
    .split(',')
    .map((one) => one.trim().replace(/^(['"])(.*)\1$/, '$2'))
    .filter((one) => one !== '');
  if (tools.length === 0) {
    throw invalid(`agent 定义 ${source} 的 tools 已声明却没有任何工具名`);
  }
  const duplicate = tools.find((tool, index) => tools.indexOf(tool) !== index);
  if (duplicate !== undefined) {
    throw invalid(`agent 定义 ${source} 的 tools 重复声明了 ${duplicate}`);
  }
  return Object.freeze(tools);
}

/**
 * 解析一份 agent 定义。
 *
 * **名字取自 frontmatter，但必须与文件名主干一致**——与 `parseExpertConfig` /
 * `parseTeamConfig` 逐字相同的理由：静默以文件名为准，会让一份复制粘贴后忘了改名的
 * 定义悄悄顶替另一个 agent；静默以内容为准，则"按名字取到的东西不是这个名字的"。
 */
export function parseAgentDefinition(source: string, text: string): AgentDefinition {
  const matched = FRONTMATTER.exec(text);
  if (matched === null) {
    throw invalid(`agent 定义 ${source} 缺少 frontmatter；它必须自报 name 与 description`);
  }
  const fields = parseFields(matched[1] as string, source);

  const name = requiredField(fields, 'name', source);
  const expected = nameFromSource(source);
  if (name !== expected) {
    throw invalid(`agent 定义自称 ${name}，但它的文件名是 ${expected}；两者必须一致`);
  }
  if (!isSafePathSegment(name)) {
    // 这个名字会被三处点名（`agentName` / `leadAgent` / `memberAgents`）按名去取文件。
    // 一个没被拦住的 `../../` 会把"按名取定义"变成"按路径读任意文件"。
    throw invalid(
      `agent 定义 ${source} 的 name 不是合法的名字：${JSON.stringify(name)}；不得含路径分隔符或首尾空白`,
    );
  }
  const description = requiredField(fields, 'description', source);
  const tools = toolsOf(fields, source);

  const body = text.slice(matched[0].length).trim();
  if (body === '') {
    // 正文为空 = 这个 agent 没有人格。它会去替换掉宿主那一节，结果是**两边都没有**。
    throw invalid(`agent 定义 ${source} 的正文是空的；正文就是它的系统提示词，不能缺`);
  }

  return Object.freeze({ source, name, description, tools, body });
}

/**
 * 一份定义 → 一份覆盖。**`id` 恒为 `persona`，调用方指定不了**。
 *
 * 能指定就等于在白名单之外又开了一条按名替换的路，而白名单那份显式常量的全部
 * 意义就是「加一个可覆盖 id 必须是一次显式改动」。
 */
export function personaOverrideOf(definition: AgentDefinition): PromptSectionOverride {
  return { id: PERSONA_SECTION_ID, source: definition.source, body: definition.body };
}
