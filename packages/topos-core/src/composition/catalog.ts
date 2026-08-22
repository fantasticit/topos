/**
 * 把一个来源里的东西列成**给模型看的清单**：名字 + 一句话适用时机。
 *
 * ## 为什么必须有这个
 *
 * 各家的能力节一直在说"先看清单里的元数据（名字、适用时机），匹配了再取正文"——
 * 而在此之前**根本没有清单**：来源的 `list()` 只给名字，`metadata` 字段只参与缓存
 * 指纹（传输层不发它），`subagent_start` 的 `expert` 参数只写着"专家名"。
 * 模型唯一能看到一个名字的时机，是它**已经拼错了一次之后**那条报错。
 *
 * 于是装多少资产都是死的：模型不知道它们存在，也就永远不会去取。
 *
 * ## 它**不再**整份进系统提示词
 *
 * 这份输出曾经整份插进 `66-subagent.md` / `56-skills.md`，也就是**每一轮请求都发**：
 * 实测专家那份 7,762 字符、技能那份 2,287 字符，两份占整份系统提示词的六成以上，
 * 而绝大多数轮次两样都用不上。判据因此改成：**提示词里只留「模型不知道就会做错事」
 * 的策略，「有什么可用」一律改成按需检索。**
 *
 * 于是本函数的调用点从"装配提示词"挪到了**工具执行**——`subagent_experts`，以及
 * 不给 `name` 的 `Skill`。提示词那两节各留一句说得出**数量**与**入口**的指针。
 *
 * ## 清单里只放描述，不放正文
 *
 * 清单存在的意义是让模型**决定取不取**。把正文灌进去，"取"这一步就没有了，
 * 而每一份技能正文都会挤占上下文——那正是按名加载这套机制要避免的事。
 */
import type { ExpertSource } from '../expert/types.js';

/** 一份 markdown 资产的 frontmatter 头。与提示词节共用同一种形状，但键不同。 */
const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const DESCRIPTION_KEY = /^description[ \t]*:[ \t]*(.*)$/;
/** YAML 的块标量记号：`|` / `>`，可带 `-` / `+` 的 chomping 后缀。 */
const BLOCK_SCALAR = /^[|>][-+]?$/;

/**
 * 从 frontmatter 里取 `description` 的**完整**值。
 *
 * `description` 的写法有三种，而只认第一种的代价全落在模型身上、一处都不报错：
 *
 * | 写法 | 只认单行时抠出来的 |
 * | --- | --- |
 * | `description: 一句话` | 对 |
 * | `description: \|`（正文缩进在下面几行） | **`\|` 这个记号本身** |
 * | `description: 半句`（下面缩进续行） | **只有前半句** |
 *
 * 随仓预制的 32 份自带技能里有 12 份是第二种——清单里那一行写着
 * `- ui-designer/frontend-dev —— |`，而模型据以判断"该不该取"的正是这句话。
 *
 * **续行的判据是缩进**，与 YAML 一致：下一个不缩进的行即另一个键，到此为止。
 * 块标量里允许夹空行（`impeccable` 的描述真有分段），普通续行遇空行即止。
 */
function describeFrontmatter(block: string): string | undefined {
  const lines = block.split(/\r?\n/);
  const at = lines.findIndex((line) => DESCRIPTION_KEY.test(line));
  if (at < 0) {
    return undefined;
  }
  const head = (DESCRIPTION_KEY.exec(lines[at] as string)?.[1] ?? '').trim();
  const scalar = BLOCK_SCALAR.test(head);
  const parts = scalar ? [] : [head];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() === '') {
      if (!scalar) {
        break;
      }
      continue;
    }
    if (!/^[ \t]/.test(line)) {
      break;
    }
    parts.push(line.trim());
  }
  const described = parts.join(' ').trim();
  return described === '' ? undefined : described;
}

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
  return describeFrontmatter(matched?.[1] ?? body.slice(0, 512));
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

/*
 * **技能清单搬去了 `@topos/plugin-skill`**（`skillCatalogOf`）。
 * 抠描述与列成一行那两半是**资产的通用形状**（专家那一批也用它），因此留在这里；
 * 「技能」这个概念本身不在 core 了，那一档的空表措辞跟着它自己的包走。
 */
/**
 * 专家清单。派子代理前模型得先知道有谁可派。
 *
 * **产线消费者是 `subagent_experts` 那个工具**（`@topos/plugin-subagent`），不再是
 * 提示词装配——见本文件头「它不再整份进系统提示词」。
 */
export function expertCatalogOf(experts: ExpertSource): Promise<string> {
  return catalogOf(experts, { empty: '（这个工作区还没有登记任何专家。）' });
}
