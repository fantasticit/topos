/**
 * 把一个来源里的东西列成**给模型看的清单**：名字 + 一句话适用时机。
 *
 * ## 为什么必须有这个
 *
 * `28-skills.md` 一直在说"先看清单里的元数据（名字、适用时机），匹配了再用 `Skill`
 * 取正文"——而在此之前**根本没有清单**：`SkillSource.list()` 只给名字，`metadata`
 * 字段只参与缓存指纹（传输层不发它），`subagent_start` 的 `expert` 参数只写着
 * "专家名"。模型唯一能看到技能名的时机，是它**已经拼错了一个名字之后**那条报错。
 *
 * 于是装多少资产都是死的：模型不知道它们存在，也就永远不会去取。
 *
 * ## 清单里只放描述，不放正文
 *
 * 清单存在的意义是让模型**决定取不取**。把正文灌进去，"取"这一步就没有了，
 * 而每一份技能正文都会挤占上下文——那正是按名加载这套机制要避免的事。
 */
import type { ExpertSource } from '../expert/types.js';
import type { SkillSource } from '../tools/ports.js';

/** 一份 markdown 资产的 frontmatter 头。与提示词节共用同一种形状，但键不同。 */
const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const DESCRIPTION = /^description[ \t]*:[ \t]*(.+)$/m;

/**
 * 从一份资产正文里抠出描述。
 *
 * 抠不出来返回 `undefined`——**没有描述不等于不存在**。工作区里可能躺着一份用户
 * 手写的、没有 frontmatter 的技能，把它从清单里剔掉等于让它彻底消失。
 */
export function describeAsset(body: string): string | undefined {
  /*
   * **三类资产不是同一种文件格式**：技能与团队是带 frontmatter 的 markdown，
   * 专家是 JSON。只认其中一种的后果不报错，只是那一类的描述**整批消失**——
   * 清单里剩一排光秃秃的名字，而模型据以判断"该不该用"的正是描述。
   */
  const fromJson = describeJson(body);
  if (fromJson !== undefined) {
    return fromJson;
  }
  const matched = FRONTMATTER.exec(body);
  const block = matched?.[1] ?? body.slice(0, 512);
  const described = DESCRIPTION.exec(block)?.[1]?.trim();
  return described === undefined || described === '' ? undefined : described;
}

/** JSON 形态的资产（专家配置）。**解析不了不是错误**——那多半是 markdown。 */
function describeJson(body: string): string | undefined {
  if (!body.trimStart().startsWith('{')) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    // 坏掉的 JSON 在这里只是"没有描述"。报错是 `parseExpertConfig` 的职责，
    // 而一条坏配置不该让整份清单塌掉。
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return undefined;
  }
  const described = (parsed as { description?: unknown }).description;
  return typeof described === 'string' && described.trim() !== '' ? described.trim() : undefined;
}

/** 描述里的换行压平：一条一行是这份清单唯一的结构，冲散了模型就读不出边界。 */
function flatten(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export interface CatalogSource {
  load(name: string): Promise<string | null>;
  list(): Promise<readonly string[]>;
}

export interface CatalogOptions {
  /** 一个都没有时说的话。**不能是空串**——那会在提示词里留下一段没头没尾的空白。 */
  readonly empty?: string;
}

/**
 * 列成 `- 名字 —— 描述` 的清单。
 *
 * 某一条读不出来时**仍然列出它的名字**：一条坏掉的资产不该让整份清单塌掉，
 * 而那正是"清单突然变短"这类没有任何现象的故障。
 */
export async function catalogOf(
  source: CatalogSource,
  options: CatalogOptions = {},
): Promise<string> {
  const names = await source.list();
  if (names.length === 0) {
    return options.empty ?? '（当前一个都没有登记。）';
  }
  const rows = await Promise.all(
    names.map(async (name) => {
      const body = await source.load(name).catch(() => null);
      const described = body === null ? undefined : describeAsset(body);
      return described === undefined ? `- ${name}` : `- ${name} —— ${flatten(described)}`;
    }),
  );
  return rows.join('\n');
}

/** 技能清单。空表要说清楚：模型据此知道"不是我没找到，是真的没有"。 */
export function skillCatalogOf(skills: SkillSource): Promise<string> {
  return catalogOf(skills, { empty: '（这个工作区还没有登记任何技能。）' });
}

/** 专家清单。派子代理前模型得先知道有谁可派。 */
export function expertCatalogOf(experts: ExpertSource): Promise<string> {
  return catalogOf(experts, { empty: '（这个工作区还没有登记任何专家。）' });
}
