/**
 * **一张图片是"插图"还是"行内元素"，看它在原文里独不独占一段。**
 *
 * ## 判据为什么是位置
 *
 * markdown 没有 `<figure>` 这种说法，**作者唯一能表达的意图就是摆放位置**：把图片夹在
 * 一行文字或一串同伴中间，说的就是"它是这一行的一部分"（GitHub README 顶上那排
 * shields.io 徽章、一句话中间的小图标、单元格里的状态点）；让它独占一段，说的才是
 * "这是一张要单独看的图"。
 *
 * - **不按尺寸判**：尺寸要等图片下载完才知道，据此换布局意味着每张图先按一种形态画、
 *   再跳成另一种，而一张加载失败的图还会因此改变自己的布局。解析期拿不到的事实不进判据。
 * - **不按域名判**：`img.shields.io` 是一份特例清单——自建徽章服务不认，同一个 CDN 上的
 *   真插图会被误伤。
 *
 * 包在链接里的那一档一并认（`[![封面](…)](…)` 独占一段仍是插图）：链接是作者给图片加的
 * **动作**，不是内容，不该改变"它是不是一张要单独看的图"。
 *
 * ## 为什么判在这里，而不是在语法树上、也不是在选择器里
 *
 * 两条都实测走不通：
 *
 *  1. **语法树**：在 mdast 上写 `data.hProperties['data-md-image']` 传不到 DOM——
 *     Streamdown 的 `rehype-sanitize` 会把 `data-*` 与 `className` 一并抹掉
 *     （白名单里的 `title` 活得下来，这两个不行）。
 *  2. **纯 CSS**：`p > img:only-child` 里的 `:only-child` **只数元素、不数文本节点**，
 *     于是「构建状态 ![status](…) 目前正常。」这一段里的图片会被误判成插图——
 *     它确实是那一段唯一的元素子节点，可它左右都是字。
 *
 * 所以判据落在这里：`components.p` 拿得到 Streamdown 那棵 hast 树上的段落节点，
 * 文本节点一个不少。
 */

interface HastNode {
  readonly type?: string;
  readonly tagName?: string;
  readonly value?: string;
  readonly children?: readonly HastNode[];
}

/** 这一段的全部内容就是一张图片（允许外面包一层链接）。 */
export function isFigureParagraph(node: unknown): boolean {
  const only = loneChild(node);
  if (only === undefined) {
    return false;
  }
  return only.tagName === 'img' || (only.tagName === 'a' && loneChild(only)?.tagName === 'img');
}

/**
 * 唯一那个有内容的子节点。
 *
 * **忽略只有空白的文本节点**：行尾那个空格、软换行留下的那一个，都不该让一张插图
 * 降级成行内图。有实字的文本节点则一律算数——它正是"这一行还有别的内容"的证据。
 */
function loneChild(node: unknown): HastNode | undefined {
  const children = (node as HastNode | null | undefined)?.children;
  if (!Array.isArray(children)) {
    return undefined;
  }
  const meaningful = children.filter(
    (child) => child.type !== 'text' || (child.value ?? '').trim() !== '',
  );
  return meaningful.length === 1 ? meaningful[0] : undefined;
}
