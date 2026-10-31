/**
 * 正文里的「本地引用」：没有协议、不以 `#` 或 `//` 开头的链接与图片地址。
 *
 * **为什么在 rehype 链里、`sanitize` 之后、`harden` 之前**（design.md D2，topos-workspace-file-links）：
 *
 *  - 到组件那一层时 `harden` 已经动过手：`out/a.png` 被拦成「[blocked]」，`../a.png` 被改写成
 *    `/a.png`——越界信息已经丢了，组件判不出来；
 *  - 放在 `sanitize` 之前要给它放行新标签；放在之后，正文里手写的 `<local-ref>` 原始 HTML 会先被
 *    `sanitize` 删掉，伪造不出来；
 *  - `harden` 只看 `a` / `img`，改成自定义元素之后它不再碰这些引用，其余地址照旧两道闸都过。
 *
 * 这一层**不判越界**：`../`、绝对路径、`~` 一律原样带着走，是不是工作区里的文件、能不能打开，
 * 由注入的解析器决定（`LocalReferenceProvider`）。`@topos/ui` 不认识工作区。
 */

import { localReferencePathOf } from '../lib/local-reference-path.js';

/** 自定义元素名。组件表按这个键接管它（`MarkdownBody`）。 */
export const LOCAL_REFERENCE_TAG = 'local-ref';

/** 用到的那一小截 hast：本包不依赖 `@types/hast`，只描述这里读写的字段。 */
export interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

export function isLocalReference(url: unknown): url is string {
  return (
    typeof url === 'string' &&
    url.trim() !== '' &&
    !url.startsWith('#') &&
    !url.startsWith('//') &&
    !SCHEME.test(url)
  );
}

function decoded(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

function basenameOf(raw: string): string {
  return localReferencePathOf(raw).split('/').filter(Boolean).at(-1) ?? raw;
}

function imageText(node: HastNode, raw: string): HastNode {
  const alt = typeof node.properties?.alt === 'string' ? node.properties.alt : '';
  return { type: 'text', value: alt.trim() === '' ? basenameOf(raw) : alt };
}

function asLocalReference(node: HastNode, kind: 'link' | 'image', url: string): void {
  const raw = decoded(url);
  if (kind === 'image') {
    node.children = [imageText(node, raw)];
  }
  node.tagName = LOCAL_REFERENCE_TAG;
  node.properties = { dataLocalRef: raw, dataKind: kind };
}

function visit(node: HastNode, insideLink: boolean): void {
  const children = node.children ?? [];
  children.forEach((child, index) => {
    if (child.type !== 'element') {
      return;
    }
    if (child.tagName === 'img' && isLocalReference(child.properties?.src)) {
      if (insideLink) {
        // 链接里包着的本地图片：可点元素里不能再嵌一个可点元素，降成它的文字。
        children[index] = imageText(child, decoded(child.properties.src));
        return;
      }
      asLocalReference(child, 'image', child.properties.src);
      return;
    }
    const isLink = child.tagName === 'a';
    if (isLink && isLocalReference(child.properties?.href)) {
      asLocalReference(child, 'link', child.properties.href);
    }
    visit(child, insideLink || isLink);
  });
}

/** rehype 插件：无协议的 `a` / `img` 改成 `local-ref`，带解码后的原始路径与种类。 */
export function rehypeLocalReferences() {
  return (tree: HastNode): void => {
    visit(tree, false);
  };
}
