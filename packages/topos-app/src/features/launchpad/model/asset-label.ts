/**
 * 一行资产在清单里**叫什么**。
 *
 * ## 为什么要有这一处
 *
 * 后台早就把展示面报上来了——`expert.list` 回的每一条都带着 `displayName`（内置那批
 * 是人名，如「寇豆码」）、`profession`（「开发工程师」）与一句短描述（`assets.ts` 的
 * `listedExpertOf` 走的正是 `expertDisplayOf`）。而 `/` 唤起的那份清单一直显示的是
 * **文件名**（`engineer`、`product-director`）：用户读到的是一排标识符，而那些字段
 * 一个都没上屏。
 *
 * ## 「人名 · 职业」两级都要
 *
 * 只写人名，一列「寇豆码、白舍……」里找不到"那个写代码的"；只写职业，专家的人格设定
 * 整个丢掉，而召唤目录页那两档摆的正是人名（大字 `displayName`、小字 `profession`）
 * ——同一位专家在两个入口叫不同的名字，用户没有办法把他们对上。
 *
 * 目录页有两行可用，`/` 这一列只有一行，因此用间隔号把两级并在一行里。
 */

/** 人名与职业之间的分隔。**间隔号不是连字符**：它连的是同一个人的两种称呼。 */
const JOIN = ' · ';

function cleaned(text: string | undefined): string {
  return (text ?? '').trim();
}

/**
 * 「人名 · 职业」。
 *
 * 三条边界，每一条都对应一种真实的资产形态：
 *
 *  - **两者相同只写一次**。用户自己写的专家常常两栏填同一个词，`寇豆码 · 寇豆码`
 *    这种重复是噪音。
 *  - **缺一写另一个**，不留一个孤零零的间隔号。没有职业栏的资产走的就是这条路。
 *  - **两者都缺退到标识**（`fallback`，即文件名）。**不是空字符串**——一行没有名字的
 *    条目在清单里点得到、看不见，那比露出标识糟得多。
 */
export function personLabelOf(parts: {
  readonly displayName?: string | undefined;
  readonly profession?: string | undefined;
  readonly fallback: string;
}): string {
  const name = cleaned(parts.displayName);
  const profession = cleaned(parts.profession);
  if (name !== '' && profession !== '' && name !== profession) {
    return `${name}${JOIN}${profession}`;
  }
  const single = name === '' ? profession : name;
  return single === '' ? parts.fallback : single;
}
