/**
 * 用户在界面上把哪些**能力块**关掉了。
 *
 * ## 为什么这份记的是「关掉的」而不是「开着的」
 *
 * 能力块与 core 同进程、同信任级、编译期就链接进来了，**缺省全开**，用户拨掉才关。
 * 记成一份启用白名单的话，缺省那一档就得靠"表是空的时候当成全开"来表达，而那句话
 * 在读的每一处都得再想一遍。名字里因此写死这件事（`disabled`）。
 *
 * 运行时装进来的**内核级插件**极性正相反（没有授信记录就不加载），但它那份账本不在
 * 这里——它落在 `<home>/users/plugin-trust.json`，由 core 的加载器写，且带内容摘要。
 * 两份不合并：一份是可来回拨的偏好，一份是一次带后果的授信。
 *
 * **判定不在这里**：谁压过谁、谁带着谁一起关，唯一的答案在 `host-capabilities.ts`。
 * 这一层只负责把那个集合存进去、读出来。
 */
import type { DocStore } from '@topos/core';

const DISABLED_KEY = 'capabilities/disabled.json';

/**
 * 用户关掉的那些。**读不出来即当作没关过**——这份文档不是安全边界（能力块本来就
 * 与 core 同信任级），坏掉时退回缺省全开比让宿主起不来强。
 */
export async function readDisabledCapabilities(docs: DocStore): Promise<ReadonlySet<string>> {
  const raw = await docs.read(DISABLED_KEY);
  if (raw === null) {
    return new Set();
  }
  const parsed = JSON.parse(raw) as { ids?: unknown };
  const ids = Array.isArray(parsed.ids)
    ? parsed.ids.filter((id): id is string => typeof id === 'string')
    : [];
  return new Set(ids);
}

export async function writeDisabledCapabilities(
  docs: DocStore,
  ids: ReadonlySet<string>,
): Promise<void> {
  await docs.write(DISABLED_KEY, JSON.stringify({ ids: [...ids].sort() }));
}
