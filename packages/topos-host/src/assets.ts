import path from 'node:path';

import type { DocStore, ExpertSource } from '@topos/core';
import {
  assertSafePathSegment,
  describeAsset,
  expertDisplayOf,
  parseExpertConfig,
} from '@topos/core';

export interface AssetPaths {
  readonly experts: string;
}

/**
 * 界面那份专家清单里的一条。
 *
 * **`description` 这一栏装的是用户面那句话**（`displayDescription`，没写就逐字回退到
 * `description`）——`topos-expert-market` D1 的整条裁决在这里兑现：给模型的那句
 * 「只读，不改动任何文件」要写清边界，而卡片上放不下三个分句。
 *
 * 字段名**没跟着改成 `displayDescription`**：这一栏在协议上就是"这条资产的一句话
 * 说明"，扩展能力与专家共用同一个形状，改名等于让界面按种类分两套读法。
 */
export interface ListedExpert {
  readonly name: string;
  readonly description?: string;
  readonly displayName?: string;
  readonly profession?: string;
  readonly avatar?: string;
  readonly tags?: readonly string[];
  readonly quickPrompts?: readonly string[];
  readonly category?: string;
}

/**
 * 专家清单，**带展示面**。
 *
 * 两条降级，都不是可有可无的：
 *
 *  1. **读不出正文** → 只列名字。一份坏掉的资产不该让整份清单塌掉，
 *     那正是"清单突然变短"这类没有任何现象的故障。
 *  2. **解析不过** → 退回抠描述那条老路（`describeAsset`）。用户手写的、缺 `tools`
 *     的半份配置在界面上仍要看得见——**看得见才改得动**，与流程那一路同一条理由。
 */
export async function listExpertsForUi(source: ExpertSource): Promise<ListedExpert[]> {
  const names = await source.list();
  // 串行读会让一个装了几十份专家的工作区每次开面板都卡住——它们之间没有依赖。
  return Promise.all(
    names.map(async (name) => {
      const body = await source.load(name).catch(() => null);
      return body === null ? { name } : listedExpertOf(name, body);
    }),
  );
}

function listedExpertOf(name: string, body: string): ListedExpert {
  let display;
  try {
    display = expertDisplayOf(parseExpertConfig(body, name));
  } catch {
    const described = describeAsset(body);
    return described === undefined ? { name } : { name, description: described };
  }
  return {
    description: display.displayDescription,
    displayName: display.displayName,
    name,
    profession: display.profession,
    // 空表不发：`tags: []` 在界面上与"有标签但一条都没有"同形，而后者画得出一块空白。
    ...(display.tags.length === 0 ? {} : { tags: display.tags }),
    ...(display.quickPrompts.length === 0 ? {} : { quickPrompts: display.quickPrompts }),
    ...(display.avatar === undefined ? {} : { avatar: display.avatar }),
    ...(display.category === undefined ? {} : { category: display.category }),
  };
}

export async function writeExpert(
  docs: DocStore,
  paths: AssetPaths,
  name: string,
  body: string,
): Promise<void> {
  const safe = assertSafePathSegment(name, 'expert');
  await docs.write(path.join(paths.experts, `${safe}.json`), body);
}
