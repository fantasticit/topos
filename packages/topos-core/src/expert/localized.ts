/**
 * 展示面字段的读法：一个值可能是 `"调研员"`，也可能是 `{ en: "Researcher", zh: "调研员" }`。
 *
 * ## 为什么这个文件存在
 *
 * **本轮不做 i18n**（`topos-expert-market` 已知口子第一条）：本仓今天没有语言协商
 * 基建，为几个展示字段引入一套语言层，收益不抵复杂度。schema 因此只收 `string`。
 *
 * 但真实产物里那些字段**全是 `{en, zh}` 对象**。「schema 只收 string」若落成
 * `String(value)`，第一个把外面的清单导进来的人会在卡片上看到 `[object Object]`——
 * 一种不抛异常、只在屏幕上现形、而且看起来像是"数据坏了"的坏。
 *
 * 于是把它做成一条**明确的降级**，而不是一次隐式的强制转换。
 *
 * ## 降级的次序，以及为什么是这个次序
 *
 *  1. **`zh`**——本仓的对话语言是中文（CLAUDE.md 顶层约定），这一条不用猜；
 *  2. **`en`**——实物里唯一另一支保证存在的语言；
 *  3. **声明顺序里第一个非空字符串值**——一份只写了 `{ ja: … }` 的清单不该整片变空，
 *     那与"没写这个字段"是两件事，而后者有它自己的回退（见 `display.ts`）。
 *
 * **三条都取不出东西时抛，不静默变空。** `{}` 与 `{ count: 3 }` 是这个字段**写坏了**，
 * 不是"没写"——静默当成没写，作者会以为自己填了，而屏幕上是回退值，没有任何一处
 * 会告诉他这件事。这与本包"读不出来就抛，绝不兜底"是同一条。
 *
 * ## 形状是加法的
 *
 * 将来真要做 i18n 时，把返回值从 `string` 放宽到 `{ text, lang }`、或者让调用方递进来
 * 一个偏好语言，都只动这一个文件——**没有第二处在解释这些对象**，这正是它单独成文
 * 的理由。
 */
import { ExpertError } from './types.js';

/** 降级的偏好次序。**顺序即裁决**，改它就是改这条裁决。 */
const PREFERRED_LANGS = ['zh', 'en'] as const;

function invalid(message: string): ExpertError {
  return new ExpertError('expert-invalid', message);
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * 一个展示面字段的文本值。
 *
 * 缺席（`undefined` / `null`）返回 `undefined`——**"没写"是正常状态**，由调用方按
 * 自己的回退链处置；能取到值就返回 trim 过的那一份；**写了却取不出东西就抛**。
 */
export function localizedTextOf(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const direct = nonEmpty(value);
  if (direct !== undefined) {
    return direct;
  }
  if (typeof value === 'string') {
    // 空串与"没写"在展示面上是同一件事：卡片按长度决定画不画，一个空串画出来是一块空白。
    return undefined;
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw invalid(
      `${label} 只收一行文本，或 { en, zh } 这样的双语对象；收到：${JSON.stringify(value)}`,
    );
  }
  return degradeObject(value as Record<string, unknown>, label);
}

/**
 * 从一个双语对象里降级出一个值。
 *
 * **不接受"一个都取不出"**：那意味着这份清单里这个字段是坏的，而它的现象只是
 * 卡片上少一行——没有任何地方会报错，也就没有人会去修它。
 */
function degradeObject(record: Record<string, unknown>, label: string): string {
  for (const lang of PREFERRED_LANGS) {
    const preferred = nonEmpty(record[lang]);
    if (preferred !== undefined) {
      return preferred;
    }
  }
  for (const key of Object.keys(record)) {
    const fallback = nonEmpty(record[key]);
    if (fallback !== undefined) {
      return fallback;
    }
  }
  throw invalid(
    `${label} 是一个取不出任何文本的对象：${JSON.stringify(record)}；` +
      `双语字段至少要有一支写着东西——不要就整个字段不给，而不是给一个空的`,
  );
}

/**
 * 一串展示面文本（`tags` / `quickPrompts`）。**逐项走同一条降级**。
 *
 * 缺席返回 `undefined`（与 `localizedTextOf` 同规矩）；不是数组就抛——
 * 把 `tags: "UI"` 静默当成一条标签，等于替作者决定他写的是什么。
 */
export function localizedListOf(value: unknown, label: string): readonly string[] | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw invalid(`${label} 必须是一张表；收到：${JSON.stringify(value)}`);
  }
  const items = value.map((item, index) => {
    const text = localizedTextOf(item, `${label} 的第 ${index + 1} 项`);
    if (text === undefined) {
      // 表里的一个空位与"没写这张表"不是一回事：前者是手滑，静默丢掉它会让
      // 三条标签变成两条，而作者数不出少了哪一条。
      throw invalid(`${label} 的第 ${index + 1} 项是空的；不要就把它删掉，而不是留一个空位`);
    }
    return text;
  });
  // 去重但保留声明顺序：顺序是人写的（也是卡片上的顺序），重复只是手滑。
  return [...new Set(items)];
}
