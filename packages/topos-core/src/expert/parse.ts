/**
 * 专家配置的解析：一段 JSON 文本 → `ExpertConfig`（**声明**，不是事实）。
 *
 * 只有一条不可动摇的规则：
 *
 * > **读不出来就抛，绝不给一个兜底的默认专家。**
 *
 * 兜底是这里最危险的失败形态——专家配置决定的是工具面与文件效果模式，一个
 * 「解析失败就退回默认」的分支意味着：某天有人手滑改坏了 `researcher.json`，
 * 一个本该只读的调研派生运行会带着全套写入工具跑起来，而日志里一行异常都没有。
 * 因此本文件里**没有** try/catch 吞错，也没有任何字段的兜底值。
 *
 * 另一条界线：**这里不填缺省**。`mode` 缺省成 `read-only` 这件事只发生在
 * `resolve.ts` 一处——缺省若在两个地方各填一次，迟早有一处填成别的值，
 * 而两处都"看起来对"。
 */
import { CONFINED_SANDBOX_MODES, type ConfinedSandboxMode } from '../exec/index.js';

import { localizedListOf, localizedTextOf } from './localized.js';
import { ExpertError, MODEL_TIERS, type ExpertConfig, type ModelTier } from './types.js';

function invalid(message: string, cause?: unknown): ExpertError {
  return new ExpertError('expert-invalid', message, cause === undefined ? undefined : { cause });
}

function parseJson(text: string, name: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw invalid(`专家 ${name} 的配置不是合法 JSON。`, error);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw invalid(`专家 ${name} 的配置必须是一个 JSON 对象，收到：${typeof parsed}。`);
  }
  return parsed as Record<string, unknown>;
}

function requiredString(raw: Record<string, unknown>, field: string, name: string): string {
  const value = raw[field];
  if (typeof value !== 'string' || value.trim() === '') {
    return dieOnField(field, name, value);
  }
  return value;
}

function dieOnField(field: string, name: string, value: unknown): never {
  throw invalid(
    `专家 ${name} 的配置字段 ${field} 缺失或类型不对，收到：${JSON.stringify(value) ?? 'undefined'}。`,
  );
}

/** 字符串数组。**缺席与空表不是一回事**：前者由调用方决定要不要报错。 */
function stringArray(
  raw: Record<string, unknown>,
  field: string,
  name: string,
): readonly string[] | undefined {
  const value = raw[field];
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || item === '')) {
    return dieOnField(field, name, value);
  }
  // 去重但保留声明顺序：顺序是人写的（也是呈现给模型的顺序），重复只是手滑。
  return [...new Set(value as string[])];
}

/**
 * 词汇表字段：**类型不对与取值未知是两个 code**。
 *
 * `tier: 3` 是配置写坏了（`expert-invalid`），`tier: "genius"` 是引用了一个不存在的
 * 能力（`expert-unknown-capability`）。合成一个码，"我打错字了"与"我把结构写坏了"
 * 在诊断里就分不开了，而这两者的修法完全不同。
 */
function vocabularyField<T extends string>(
  raw: Record<string, unknown>,
  field: string,
  name: string,
  allowed: readonly T[],
): T | undefined {
  const value = raw[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    return dieOnField(field, name, value);
  }
  if (!(allowed as readonly string[]).includes(value)) {
    throw new ExpertError(
      'expert-unknown-capability',
      `专家 ${name} 声明了未知的 ${field}：${value}；可选：${allowed.join(' / ')}。`,
    );
  }
  return value as T;
}

/**
 * 硬要求与可选两栏**不许有交集**。
 *
 * 同一个名字写在两边是一句自相矛盾的话：既"没有它就别起我"，又"没有也能干活"。
 * 挑一边赢都不对——让可选赢，一次手滑就把一条硬要求悄悄降级了；让硬要求赢，
 * 那作者写在可选栏里的意思就白写了。因此当场拒绝。
 *
 * **读与写共用这一处**（`serialize.ts` 也调它）：写出去再让解析器报错是最坏的
 * 选择——用户看到的是"我建的专家用不了"，而现场早就不在了。
 */
export function assertToolsDisjoint(
  tools: readonly string[],
  optionalTools: readonly string[] | undefined,
  name: string,
): void {
  if (optionalTools === undefined) {
    return;
  }
  const required = new Set(tools);
  const both = optionalTools.filter((tool) => required.has(tool));
  if (both.length > 0) {
    throw invalid(
      `专家 ${name} 把 ${both.join(' / ')} 同时写进了 tools 与 optionalTools；一个工具要么是硬要求，要么可有可无，不能两者都是。`,
    );
  }
}

/**
 * 展示面那七栏（`topos-expert-market` D1）。
 *
 * **与运行时判据分开读**，两条理由：
 *
 *  1. 它们全是可选的、全走 `localized.ts` 那条 `{en, zh}` 降级，而 `tools` / `mode`
 *     那几样一个字都不许松——混在一起读，迟早有人把宽容的读法用到严格的字段上。
 *  2. 缺省一个都不填在这里。`displayDescription` 回退到 `description`、`profession`
 *     回退到专家名，只发生在 `display.ts` 一处——本文件那条「这里不填缺省」的纪律
 *     对展示面同样成立，而且更要紧：回退填两遍，两遍会在不同的时候各自变。
 */
function displayFields(raw: Record<string, unknown>, name: string): Partial<ExpertConfig> {
  const text = (field: string): string | undefined =>
    localizedTextOf(raw[field], `专家 ${name} 的 ${field}`);
  const list = (field: string): readonly string[] | undefined =>
    localizedListOf(raw[field], `专家 ${name} 的 ${field}`);

  const displayName = text('displayName');
  const profession = text('profession');
  const displayDescription = text('displayDescription');
  const avatar = text('avatar');
  const category = text('category');
  const tags = list('tags');
  const quickPrompts = list('quickPrompts');

  return {
    ...(displayName === undefined ? {} : { displayName }),
    ...(profession === undefined ? {} : { profession }),
    ...(displayDescription === undefined ? {} : { displayDescription }),
    ...(avatar === undefined ? {} : { avatar }),
    ...(tags === undefined ? {} : { tags }),
    ...(quickPrompts === undefined ? {} : { quickPrompts }),
    ...(category === undefined ? {} : { category }),
  };
}

/**
 * 解析一份专家配置。
 *
 * `expectedName` **必填**且必须与配置里的 `name` 一致。文件名即专家名，两者不符时
 * 报错而不是任选其一：静默以文件名为准，会让一份被复制粘贴后忘了改名的配置
 * 悄悄顶替另一个专家；静默以内容为准，则"按名字取到的东西不是这个名字的"。
 */
export function parseExpertConfig(text: string, expectedName: string): ExpertConfig {
  const raw = parseJson(text, expectedName);

  const name = requiredString(raw, 'name', expectedName);
  if (name !== expectedName) {
    throw invalid(`专家配置自称 ${name}，但它登记的名字是 ${expectedName}；两者必须一致。`);
  }

  const description = requiredString(raw, 'description', name);

  const tools = stringArray(raw, 'tools', name);
  if (tools === undefined) {
    // 白名单缺席**不等于**"全都给"。这条是整份配置里最不能宽容的字段。
    return dieOnField('tools', name, undefined);
  }

  // **缺席与空表在这里是一回事**（都表示"没有可选工具"），因此不像 `tools` 那样
  // 对缺席报错：可选栏本来就可以不写。
  const optionalTools = stringArray(raw, 'optionalTools', name);
  assertToolsDisjoint(tools, optionalTools, name);

  const tier = vocabularyField<ModelTier>(raw, 'tier', name, MODEL_TIERS);
  // **只认受限的两档**：`danger-full-access` 在配置文件里根本声明不出来，
  // 写了它得到的是一条 `expert-unknown-capability`，而不是一个不受限的专家。
  // 不受限执行是部署级决定，不是数据能表达的东西（见 `types.ts` 的 `mode` 注释）。
  const mode = vocabularyField<ConfinedSandboxMode>(raw, 'mode', name, CONFINED_SANDBOX_MODES);

  return Object.freeze({
    description,
    name,
    tools,
    ...displayFields(raw, name),
    ...(optionalTools === undefined ? {} : { optionalTools }),
    ...(tier === undefined ? {} : { tier }),
    ...(mode === undefined ? {} : { mode }),
  });
}
