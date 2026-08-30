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
 * 读不出来时那条痕往哪去。**缺省写 `process.stderr`**（与本包别处的非致命故障同一个
 * 落点，后台服务那一路它还会被 `captureStderr` 接进轮转日志）；注入只为用例——
 * 不许让用例去劫持进程真正的 stderr。
 */
export type CapabilityStateReport = (line: string) => void;

const REPORT_TO_STDERR: CapabilityStateReport = (line) => void process.stderr.write(line);

/**
 * 用户关掉的那些。**读不出来即当作没关过**——这份文档不是安全边界（能力块本来就
 * 与 core 同信任级），坏掉时退回缺省全开比让宿主起不来强。
 *
 * ## 「读不出来」那一档必须有出口
 *
 * 上面那句话此前只写在注释里：实现是一句**裸的 `JSON.parse`**，于是手工改坏这份文档
 * 的后果不是"退回全开"，而是每一个读它的调用点当场抛——列能力块的控制面、每一轮
 * 装配、调度循环每一拍。注释与实现对同一件事给了相反的答案。
 *
 * 补上 `try` 之后立刻有第二个问题：**一句什么都不说的 `catch` 会把这份文档坏掉这件事
 * 抹干净**。用户在界面上关掉的那几块会安静地全部回来，而没有任何一处说得出为什么。
 * 因此退回缺省的同时留一行痕，落点由调用方决定（缺省 stderr）。
 */
export async function readDisabledCapabilities(
  docs: DocStore,
  report: CapabilityStateReport = REPORT_TO_STDERR,
): Promise<ReadonlySet<string>> {
  try {
    const raw = await docs.read(DISABLED_KEY);
    if (raw === null) {
      return new Set();
    }
    const parsed = JSON.parse(raw) as { ids?: unknown };
    const ids = Array.isArray(parsed.ids)
      ? parsed.ids.filter((id): id is string => typeof id === 'string')
      : [];
    return new Set(ids);
  } catch (error: unknown) {
    report(
      `[topos-host] 无法读取能力块的启用偏好，本次按「未停用任何能力块」处理：${String(error)}\n`,
    );
    return new Set();
  }
}

export async function writeDisabledCapabilities(
  docs: DocStore,
  ids: ReadonlySet<string>,
): Promise<void> {
  await docs.write(DISABLED_KEY, JSON.stringify({ ids: [...ids].sort() }));
}
