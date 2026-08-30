/**
 * 黑板的**数据形状**，与画它的组件分开。
 *
 * 分开不是为了整齐，是为了砍断一条真实的依赖边：`host-parse.ts` 只是把宿主回来的
 * JSON 认成界面的形状，它需要的只有 `emptyBoard` 与一个类型；而从 `TeamBoard.tsx`
 * 取它们，等于让「连宿主」这条路径顺带把整条组件链拖进来——
 * `TeamBoard → ProcessCard → MarkdownBody → Shiki + Mermaid`。
 *
 * 代价是实测的：`import('@/use-host.js')` 因此要花约 1.4 秒，而那正是客户端起来之后
 * 第一件要做的事。用例里它表现为偶发超时，产品里它表现为**开机先把 Mermaid 拉起来**
 * ——只为了把一个空对象造出来。
 */
export interface BoardEntry {
  readonly seq: number;
  readonly by: string;
  readonly topic: string;
  readonly content: string;
  readonly at: number;
}

export interface TeamBoardData {
  readonly topics: readonly string[];
  readonly entries: readonly BoardEntry[];
}

export function emptyBoard(): TeamBoardData {
  return { topics: [], entries: [] };
}
