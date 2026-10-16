/**
 * HTML → Markdown。
 *
 * ## 先量深度
 *
 * 转换在主线程上同步跑，嵌套极深的 HTML 会让它耗时陡增，工具级的超时计时器在同步代码里
 * 拦不住。所以先用一遍线性扫描量最大嵌套深度，超过 512 层就不转换，交回一句固定的话。
 * 扫描按标签计数：空元素、自闭合标签、以及闭合标签常被省略的那几种（`p`、`li`、`td`……）
 * 不计入深度——不然一个几百条 `<li>` 不写 `</li>` 的列表就会被误判。
 *
 * ## 再删看不见的
 *
 * 用户在浏览器里看不见的东西，模型也不该读到：脚本、样式、内嵌框架，带 `hidden` /
 * `aria-hidden="true"` 的元素、隐藏输入框、行内样式写着 `display:none` 或
 * `visibility:hidden|collapse` 的元素。网页里藏起来给模型看的「指令」正是这么藏的。
 *
 * 删除规则用 `addRule` 加在最前面，而不是 `remove()`：turndown 先套内置规则、最后才看
 * `remove` 表，一个带 `hidden` 的 `<p>` 会先被段落规则接走，`remove` 永远轮不到它。
 */
import TurndownService from 'turndown';
import { gfm } from '@joplin/turndown-plugin-gfm';

export const MAX_HTML_DEPTH = 512;
export const UNCONVERTIBLE_HTML = '[HTML 内容已省略：无法安全转换]';

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/** 闭合标签可省略的元素：不计入深度。 */
const OPTIONAL_CLOSE_TAGS = new Set([
  'p',
  'li',
  'dt',
  'dd',
  'tr',
  'td',
  'th',
  'thead',
  'tbody',
  'tfoot',
  'option',
  'optgroup',
  'colgroup',
  'rp',
  'rt',
]);

const DROPPED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'IFRAME',
  'OBJECT',
  'EMBED',
]);

/** 线性扫一遍，返回最大嵌套深度。 */
export function htmlDepth(html: string): number {
  const tag = /<(\/?)([a-zA-Z][\w:-]*)[^>]*?(\/?)>/gu;
  let depth = 0;
  let max = 0;
  for (const match of html.matchAll(tag)) {
    const name = (match[2] ?? '').toLowerCase();
    if (VOID_TAGS.has(name) || OPTIONAL_CLOSE_TAGS.has(name) || match[3] === '/') {
      continue;
    }
    if (match[1] === '/') {
      depth = Math.max(0, depth - 1);
      continue;
    }
    depth += 1;
    max = Math.max(max, depth);
  }
  return max;
}

interface ElementLike {
  readonly nodeName: string;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
}

/** 浏览器里看不见、或者本来就不是正文的元素。 */
export function isInvisible(node: ElementLike): boolean {
  if (DROPPED_TAGS.has(node.nodeName)) {
    return true;
  }
  if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') {
    return true;
  }
  if (node.nodeName === 'INPUT' && (node.getAttribute('type') ?? '').toLowerCase() === 'hidden') {
    return true;
  }
  const style = (node.getAttribute('style') ?? '').toLowerCase().replace(/\s+/gu, '');
  return (
    style.includes('display:none') ||
    style.includes('visibility:hidden') ||
    style.includes('visibility:collapse')
  );
}

function createConverter(): TurndownService {
  const service = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
  });
  service.use(gfm);
  service.addRule('invisible', {
    filter: (node) => isInvisible(node as unknown as ElementLike),
    replacement: () => '',
  });
  return service;
}

/** HTML 转 Markdown；嵌套过深时不转换，返回固定的一句。 */
export function htmlToMarkdown(html: string): string {
  if (htmlDepth(html) > MAX_HTML_DEPTH) {
    return UNCONVERTIBLE_HTML;
  }
  return createConverter().turndown(html).trim();
}
