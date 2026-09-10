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
