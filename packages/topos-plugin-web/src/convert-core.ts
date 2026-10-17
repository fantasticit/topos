/**
 * HTML → Markdown 的转换本体。**在 worker 线程里跑**（`convert.ts` 起线程、配硬超时）。
 *
 * 本文件只许引第三方包、不许引本包的相对模块：worker 按文件地址直接加载它，在用例里加载的是
 * 源码（Node 原生剥类型），相对 `.js` 引用在那里解析不到。
 *
 * ## 两道深度检查
 *
 * turndown 按 DOM 递归转换，嵌套几千层就会同步卡住数十秒、最后栈溢出；domino 解析这种输入
 * 本身也慢（两万层 `<div/>` 实测 13 秒以上）。所以：
 *
 *  1. **解析前**线性扫一遍标签（`htmlDepth`），做一道便宜的初筛，不追求与解析器一致：非空
 *     元素写成 `<div/>` 照样算打开（HTML 里那个斜杠对非空元素不起作用）；闭合标签只关掉栈里
 *     确有的同名元素，多余的闭合标签不减深度。闭合标签常被省略的那几种（`p`、`li`、`td`……）
 *     不计入，不然几百条不写 `</li>` 的列表会被误判。超过 512 层直接不转换；
 *  2. **解析后**在 DOM 上**迭代**（不递归）量一次真实深度（`domDepth`），超限同样不转换。
 *     这一道兜住扫描与解析器理解不一致的写法。
 *
 * 两道都过了才交给 turndown；即便如此，`convert.ts` 仍给整段转换配硬超时，主线程不会被卡住。
 *
 * ## 删掉的东西
 *
 * 只删两类：几种标签（`script`、`style`、`noscript`、`template`、`iframe`、`object`、
 * `embed`），以及**标记层面**声明为隐藏的元素——`hidden` 属性、`aria-hidden="true"`、隐藏
 * 输入框、行内样式里的 `display:none` / `visibility:hidden|collapse`。由外部样式表、脚本或
 * 定位手段隐藏的内容删不掉，模型仍会读到。
 *
 * 删除规则用 `addRule` 加在最前面，而不是 `remove()`：turndown 先套内置规则、最后才看
 * `remove` 表，一个带 `hidden` 的 `<p>` 会先被段落规则接走，`remove` 永远轮不到它。
 */
import domino from '@mixmark-io/domino';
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

/** 解析前的便宜初筛：线性扫描记开着的元素，返回最大深度（超过上限即停）。 */
export function htmlDepth(html: string): number {
  const tag = /<(\/?)([a-zA-Z][\w:-]*)[^>]*>/gu;
  const open: string[] = [];
  let max = 0;
  for (const match of html.matchAll(tag)) {
    const name = (match[2] ?? '').toLowerCase();
    if (VOID_TAGS.has(name) || OPTIONAL_CLOSE_TAGS.has(name)) {
      continue;
    }
    if (match[1] === '/') {
      const at = open.lastIndexOf(name);
      if (at >= 0) {
        open.length = at;
      }
      continue;
    }
    open.push(name);
    max = Math.max(max, open.length);
    if (max > MAX_HTML_DEPTH) {
      return max;
    }
  }
  return max;
}

interface NodeLike {
  readonly nodeType: number;
  readonly firstChild: NodeLike | null;
  readonly nextSibling: NodeLike | null;
}

/** 解析后的 DOM 上迭代量最大元素深度；超过 `limit` 即停。 */
export function domDepth(root: NodeLike, limit: number = MAX_HTML_DEPTH): number {
  const stack: [NodeLike, number][] = [[root, 0]];
  let max = 0;
  while (stack.length > 0) {
    const [node, depth] = stack.pop() as [NodeLike, number];
    max = Math.max(max, depth);
    if (max > limit) {
      return max;
    }
    for (let child = node.firstChild; child !== null; child = child.nextSibling) {
      if (child.nodeType === 1) {
        stack.push([child, depth + 1]);
      }
    }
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

/** 纯文本平级段落按小批交给 turndown，避免它反复扫描已经拼好的全部正文。 */
function convertFlatParagraphs(root: TurndownService.Node): string | null {
  const paragraphs: string[] = [];
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === 3 && node.nodeValue !== null && /^[\t\n\f\r ]*$/u.test(node.nodeValue)) {
      continue;
    }
    const element = node as Element & { readonly outerHTML?: string };
    const text = node.firstChild;
    if (
      node.nodeType !== 1 ||
      node.nodeName !== 'P' ||
      element.attributes.length !== 0 ||
      text?.nodeType !== 3 ||
      text.nextSibling !== null ||
      !text.nodeValue ||
      text.nodeValue.trim() !== text.nodeValue ||
      typeof element.outerHTML !== 'string'
    ) {
      return null;
    }
    paragraphs.push(element.outerHTML);
  }
  if (paragraphs.length < 512) {
    return null;
  }
  const converter = createConverter();
  const chunks: string[] = [];
  for (let at = 0; at < paragraphs.length; at += 256) {
    chunks.push(converter.turndown(paragraphs.slice(at, at + 256).join('')).trim());
  }
  return chunks.join('\n\n');
}

/** 同步转换：两道深度检查都过了才交给 turndown。由 worker 调用。 */
export function convertHtml(html: string): string {
  if (htmlDepth(html) > MAX_HTML_DEPTH) {
    return UNCONVERTIBLE_HTML;
  }
  const document = domino.createDocument(html);
  const root = document.body ?? document.documentElement;
  if (root === null || domDepth(root as unknown as NodeLike) > MAX_HTML_DEPTH) {
    return UNCONVERTIBLE_HTML;
  }
  const flat = convertFlatParagraphs(root as unknown as TurndownService.Node);
  return (
    flat ??
    createConverter()
      .turndown(root as unknown as TurndownService.Node)
      .trim()
  );
}
