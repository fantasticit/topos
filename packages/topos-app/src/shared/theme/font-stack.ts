/**
 * 一个 CSS 标识符。家族名不加引号时，每一个空格分隔的段都得是这个形状。
 *
 * `OPPO Sans 4.0` 卡在第三段：`4.0` 以数字开头，不是标识符，于是**整条
 * `font-family` 声明当场作废**——不是这一个家族被跳过，是整条没了，然后静默
 * 回落到 UA 字体。用户报的「设了字体整个界面纹丝不动」就是它。
 */
const IDENTIFIER = /^-?[A-Za-z_\u00a0-\uffff][\w\-\u00a0-\uffff]*$/;

/**
 * 把用户（或主题）给的一串家族名拼成一条**浏览器收得下**的 `font-family`。
 *
 * ## 只给「不加引号就会被丢掉」的那些加引号
 *
 * 无脑全加会把今天好好的值改坏：`-apple-system` 不是一个真实存在的家族名，是
 * WebKit 认的关键字，包上引号就成了「找一个真叫 -apple-system 的字体」——找不到，
 * 静默回落。而它正是 `tokens.css` 里 `--font` 缺省串的第一项。
 *
 * 所以判据是**「它本来合不合法」**：合法的一个字节都不动，不合法的才包起来。
 * 这样今天能用的值在这条路上前后逐字节相同。
 *
 * 空串照原样返回：调用方靠「是不是空」决定撤不撤这一格，拼成 `""` 会让那一格
 * 变成一个找不到的家族，而不是"没设置"。
 */
export function cssFontStack(value: string): string {
  return value
    .split(',')
    .map((one) => one.trim())
    .filter((one) => one !== '')
    .map(quoteWhenNeeded)
    .join(', ');
}

function quoteWhenNeeded(family: string): string {
  if (isQuoted(family)) {
    return family;
  }
  if (family.split(/\s+/).every((part) => IDENTIFIER.test(part))) {
    return family;
  }
  /* 反斜杠要先转，否则后一步插进去的那些会被这一步再转一遍。 */
  return `"${family.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

function isQuoted(family: string): boolean {
  if (family.length < 2) {
    return false;
  }
  const head = family[0];
  return (head === '"' || head === "'") && family.endsWith(head);
}
