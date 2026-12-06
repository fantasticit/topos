/**
 * Word 预览的数据那一半：docx → 只读 HTML → **消毒后的节点**。
 *
 * mammoth 只按语义转出段落、标题、列表、表格与图片，排版细节（字体、页眉页脚、
 * 文本框等）转不出来；它为此报的警告就是「部分格式无法在此显示」的依据。
 *
 * ## 为什么还要再消毒一遍
 *
 * 转出来的 HTML 出自一份来路不明的文件：超链接的地址、图片的来源都是文件里写的。
 * 这里按白名单重建——只留排版用得上的标签与属性，链接拆成纯文字（桌面壳里
 * 页面内的链接无处可去，且地址不可信），图片只认内嵌的位图数据。
 * 结果以**节点**交出去，不再经 `innerHTML` 二次解析，免得序列化往返改变结构。
 */
type MammothModule = typeof import('mammoth');

export interface DocxPreview {
  readonly nodes: readonly Node[];
  /** 转换时有内容被省略或近似处理。 */
  readonly degraded: boolean;
}

const KEPT_TAGS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'sub',
  'sup',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'br',
  'hr',
  'img',
  'blockquote',
  'pre',
  'code',
]);

/** 连同内容一起丢掉的标签：它们的内容不是正文，留下文字也只会是噪音或代码。 */
const DROPPED_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'template',
  'noscript',
  'link',
  'meta',
  'base',
  'form',
  'input',
  'textarea',
  'select',
  'button',
]);

const SPAN_PATTERN = /^[1-9]\d{0,2}$/u;
const IMAGE_SOURCE_PATTERN = /^data:image\/(?:png|jpeg|gif|webp|bmp);base64,[a-z0-9+/=\s]*$/iu;

function keptAttribute(tag: string, name: string, value: string): boolean {
  if ((tag === 'td' || tag === 'th') && (name === 'colspan' || name === 'rowspan')) {
    return SPAN_PATTERN.test(value);
  }
  if (tag === 'img' && name === 'src') {
    return IMAGE_SOURCE_PATTERN.test(value);
  }
  return tag === 'img' && name === 'alt';
}

function clean(parent: Element): void {
  for (const child of [...parent.childNodes]) {
    if (child.nodeType === 3) {
      continue;
    }
    if (child.nodeType !== 1) {
      child.remove();
      continue;
    }
    const element = child as Element;
    const tag = element.tagName.toLowerCase();
    if (DROPPED_TAGS.has(tag)) {
      element.remove();
      continue;
    }
    clean(element);
    if (!KEPT_TAGS.has(tag)) {
      element.replaceWith(...element.childNodes);
      continue;
    }
    for (const attribute of [...element.attributes]) {
      if (!keptAttribute(tag, attribute.name.toLowerCase(), attribute.value)) {
        element.removeAttribute(attribute.name);
      }
    }
    if (tag === 'img' && !element.hasAttribute('src')) {
      element.remove();
    }
  }
}

/** 解析在惰性文档里进行：脚本不执行、图片不加载，直到节点被挂进页面。 */
export function sanitizedDocxNodes(html: string): Node[] {
  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  clean(parsed.body);
  return [...parsed.body.childNodes];
}

function mammothOf(module: MammothModule | { default: MammothModule }): MammothModule {
  return 'default' in module ? module.default : module;
}

export async function loadDocxPreview(bytes: Uint8Array): Promise<DocxPreview> {
  const mammoth = mammothOf(await import('mammoth'));
  const arrayBuffer = bytes.slice().buffer;
  /*
   * 浏览器版只认 `arrayBuffer`，Node 版（用例环境）只认 `buffer`；两个都给，
   * 各取所需。
   */
  const input = { arrayBuffer, buffer: arrayBuffer } as unknown as Parameters<
    MammothModule['convertToHtml']
  >[0];
  const result = await mammoth.convertToHtml(input);
  return {
    nodes: sanitizedDocxNodes(result.value),
    degraded: result.messages.length > 0,
  };
}
