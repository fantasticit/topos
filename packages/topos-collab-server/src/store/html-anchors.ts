import { randomUUID } from 'node:crypto';

import { parse } from 'parse5';

const BLOCKS = new Set([
  'main',
  'article',
  'section',
  'aside',
  'header',
  'footer',
  'div',
  'p',
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'td',
  'th',
  'figure',
  'figcaption',
]);

interface HtmlNode {
  readonly tagName?: string;
  readonly attrs?: readonly { readonly name: string; readonly value: string }[];
  readonly sourceCodeLocation?: { readonly startTag?: { readonly endOffset: number } };
  readonly childNodes?: readonly HtmlNode[];
}

export function hasHtmlAnchor(html: string, nodeId: string): boolean {
  const document = parse(html) as HtmlNode;
  const visit = (node: HtmlNode): boolean =>
    node.attrs?.some(
      (attribute) => attribute.name === 'data-topos-node-id' && attribute.value === nodeId,
    ) === true || node.childNodes?.some(visit) === true;
  return visit(document);
}

/** 只在原始开标签插入属性，不重新序列化页面或改动脚本与格式。 */
export function anchorHtml(html: string): string {
  const document = parse(html, { sourceCodeLocationInfo: true }) as HtmlNode;
  const insertionOffsets: number[] = [];
  const visit = (node: HtmlNode): void => {
    if (
      node.tagName !== undefined &&
      BLOCKS.has(node.tagName) &&
      !node.attrs?.some((attribute) => attribute.name === 'data-topos-node-id') &&
      node.sourceCodeLocation?.startTag !== undefined
    ) {
      insertionOffsets.push(node.sourceCodeLocation.startTag.endOffset);
    }
    for (const child of node.childNodes ?? []) {
      visit(child);
    }
  };
  visit(document);
  let output = html;
  for (const end of insertionOffsets.sort((a, b) => b - a)) {
    const closing = html[end - 2] === '/' ? end - 2 : end - 1;
    output = `${output.slice(0, closing)} data-topos-node-id="${randomUUID()}"${output.slice(closing)}`;
  }
  return output;
}
