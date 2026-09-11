/**
 * **两条 mdast 变换，都是为了"外部程序写的正文"这一档。**
 *
 * 转录里的 markdown 有一半不是人手写的文档，是模型与命令行程序的输出。CommonMark 那套
 * 排版规矩是给手写文档定的，其中两条落到这一档上就成了缺陷——这里各治一条。
 *
 * **改的是渲染，不是原文**：两条变换都只动语法树的形状，Agent 写下的字一个不改、一个不删。
 * 复制整段拿到的仍是原样那份文本。
 */

/**
 * mdast 节点的最小形状。
 *
 * **不从 `unified` / `mdast` 引类型**：那两个包是 `streamdown` 的传递依赖，不是本包的
 * 直接依赖，引进来等于把包边界押在别人的依赖树上。这里只用到三格，写全反而更难读。
 */
interface MarkdownNode {
  readonly type: string;
  readonly value?: string;
  children?: MarkdownNode[];
}

/** 一处软换行：行尾的空白连同换行本身。与 `remark-breaks` 同一条正则。 */
const SOFT_BREAK = /[\t ]*(?:\r?\n|\r)/gu;

/**
 * **单个换行渲染成真的换行。**
 *
 * CommonMark 把段落内的单个换行折成一个空格（"软换行"），因为手写文档常在 80 列处
 * 硬折行，而作者并不想在那里断句。**模型与命令行程序的输出没有这个前提**：它们的换行
 * 就是换行。
 *
 * 现场是一份 `Claude Code` 的执行卡，Agent 用一行 `════` 当分隔线、下一行写标题：
 *
 * ```text
 * ════════════════════════════════════
 * 【审查范围二：已知失败用例的定性】
 * ════════════════════════════════════
 * ```
 *
 * 折成空格之后这三行成了一个段落，屏幕上是「一截横线 + 标题字 + 又一截横线」挤在同一行、
 * 横线与汉字互相压着——横线的笔画在字高中部，读起来像是划掉了标题。
 *
 * 做法与 `remark-breaks` 一致：把 `text` 节点按换行切开，中间插 `break`（渲染成 `<br>`）。
 * **不自己引那个包**：它只有这十几行，而多一个依赖就多一处版本要跟。
 *
 * 围栏与行内代码不受影响——它们在 mdast 里是 `code` / `inlineCode`，值挂在 `value` 上、
 * 不是 `text` 节点，这个遍历根本走不到。
 */
export function remarkAgentLineBreaks(): (tree: MarkdownNode) => void {
  return (tree) => splitSoftBreaks(tree);
}

function splitSoftBreaks(node: MarkdownNode): void {
  if (node.children === undefined) {
    return;
  }
  const next: MarkdownNode[] = [];
  for (const child of node.children) {
    if (child.type === 'text' && typeof child.value === 'string') {
      next.push(...brokenText(child.value));
    } else {
      splitSoftBreaks(child);
      next.push(child);
    }
  }
  node.children = next;
}

function brokenText(value: string): MarkdownNode[] {
  const pieces: MarkdownNode[] = [];
  const find = new RegExp(SOFT_BREAK.source, 'gu');
  let start = 0;
  let match = find.exec(value);
  while (match !== null) {
    const head = value.slice(start, match.index);
    if (head !== '') {
      pieces.push({ type: 'text', value: head });
    }
    pieces.push({ type: 'break' });
    start = match.index + match[0].length;
    match = find.exec(value);
  }
  if (pieces.length === 0) {
    return [{ type: 'text', value }];
  }
  const tail = value.slice(start);
  if (tail !== '') {
    pieces.push({ type: 'text', value: tail });
  }
  return pieces;
}

/**
 * **空围栏不留在树上。**
 *
 * ```` ```\n``` ```` 会渲染出一整张代码块的壳，右上角带一枚可点的复制按钮——**而它没有
 * 任何内容可拷**。点它把一个空串写进剪贴板，用户既看不出发生了什么，也无从判断是
 * 自己点错了还是程序坏了。
 *
 * 这不是假想：外部程序的输出里空围栏很常见（一段命令没有回显、一次 diff 是空的）。
 *
 * 为什么在语法树这一层删、而不是在样式表里把按钮藏起来：`white-space` 那一档下
 * "只有空白"的节点 CSS 选不出来（`:empty` 对 `<code>` 里那个换行 `span` 不成立），
 * 而把按钮藏了壳还在，屏幕上留一个空框，问题只挪了个位置。
 */
export function remarkDropEmptyCode(): (tree: MarkdownNode) => void {
  return (tree) => dropEmptyCode(tree);
}

function dropEmptyCode(node: MarkdownNode): void {
  if (node.children === undefined) {
    return;
  }
  node.children = node.children.filter(
    (child) => child.type !== 'code' || (child.value ?? '').trim() !== '',
  );
  for (const child of node.children) {
    dropEmptyCode(child);
  }
}

/**
 * 地址里**允许继续**的字符：RFC 3986 那张表（unreserved + reserved + `%`）。
 *
 * 判据写成"什么能继续"而不是"什么要停"，是**改了一版之后的结果**：第一版列的是
 * 要停的字符（星号、CJK 标点、汉字、全角形式），实测漏了最常见的那一个——
 * 「——」是 U+2014，坐落在通用标点区，既不是 CJK 标点也不是全角形式。
 * 截图里那句之所以还是断对了，只是因为它前面恰好有一对星号先把它截住了。
 *
 * **反过来列就没有这种漏**：非 ASCII 一律不属于这张表，未编码地出现在自动链接里
 * 几乎总是正文。
 *
 * `*` **故意不在表里**（它在 RFC 里其实合法）：模型爱写
 * `**http://127.0.0.1:5641/?doc=deck**`，而 GFM 的自动链接只在**空白**处收手，
 * 于是右边那对星号连同后面的字一起进了 `href`。星号出现在真实地址里的概率，
 * 远低于它是一对 markdown 强调符的概率。
 *
 * `_` 与 `~` **留在表里**：它们既合法又常见（`~user`、`a_b`），照第一版那样截掉是
 * 制造新缺陷。
 *
 * **代价如实记**：一个真的带未编码中文路径的地址会被截短（`http://x/文档` → `http://x/`）。
 * 那种地址在 markdown 里本来就该写成 `<http://x/文档>` 或 `[标题](http://x/文档)`——
 * 两种写法都不走自动链接这条路，**这条变换碰不到它们**。
 */
const URL_SAFE = /[A-Za-z0-9\-._~:/?#[\]@!$&'()+,;=%]/u;

/**
 * **自动链接别把后面的正文吃进去。**
 *
 * 实测（`remark-gfm@4`）：
 *
 * ```text
 * 编辑器已启动：**http://127.0.0.1:56417/?doc=ai-ppt-direction-deck**——这是本次 PPT 的在线编辑地址。
 * ```
 *
 * 解析出来的 `href` 是 `http://127.0.0.1:56417/?doc=ai-ppt-direction-deck**——这是本次`。
 * 屏幕上那一整段连同中文一起是蓝的、带下划线，而**点下去打不开**——地址是错的。
 *
 * GFM 的自动链接规则只剥尾部的 ASCII 标点（`?!.,:*_~` 那一小撮），它对全角标点与汉字
 * 一无所知，而中文正文里"地址后面紧跟一句话、中间没有空格"是常态。
 *
 * 做法：只动**自动链接**（`link` 节点的地址与它自己的文字逐字相同——那是自动链接的定义），
 * 把从第一个越界字符起的尾巴**切回文本节点**，接在链接后面。
 * **写成 `[标题](地址)` 或 `<地址>` 的那些一个字都不动**：它们的文字与地址本来就不同。
 */
export function remarkTrimAutolinks(): (tree: MarkdownNode) => void {
  return (tree) => trimAutolinks(tree);
}

/** 地址从哪个字符起不再是地址：第一个不在 {@link URL_SAFE} 里的位置；没有就回 `-1`。 */
function stopAt(url: string): number {
  for (let at = 0; at < url.length; at += 1) {
    if (!URL_SAFE.test(url.charAt(at))) {
      return at;
    }
  }
  return -1;
}

/** 这个 `link` 是不是自动链接：文字与地址逐字相同。 */
function autolinkTextOf(node: MarkdownNode): string | undefined {
  const only = node.children?.length === 1 ? node.children[0] : undefined;
  if (only?.type !== 'text' || typeof only.value !== 'string') {
    return undefined;
  }
  return only.value === (node as { url?: string }).url ? only.value : undefined;
}

function trimAutolinks(node: MarkdownNode): void {
  if (node.children === undefined) {
    return;
  }
  const next: MarkdownNode[] = [];
  for (const child of node.children) {
    if (child.type !== 'link') {
      trimAutolinks(child);
      next.push(child);
      continue;
    }
    const text = autolinkTextOf(child);
    const at = text === undefined ? -1 : stopAt(text);
    if (text === undefined || at <= 0) {
      next.push(child);
      continue;
    }
    const link = child as MarkdownNode & { url?: string };
    link.url = text.slice(0, at);
    link.children = [{ type: 'text', value: text.slice(0, at) }];
    next.push(link);
    // 切下来的尾巴**一个字都不丢**：它变回正文，接在链接后面。
    next.push({ type: 'text', value: text.slice(at) });
  }
  node.children = next;
}
