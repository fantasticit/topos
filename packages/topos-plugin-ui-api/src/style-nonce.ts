/**
 * 宿主为每次界面文档响应签发一枚样式 nonce（CSP `style-src 'self' 'nonce-…'`），并以
 * `<meta property="csp-nonce" nonce="…">` 交给文档（design §12.6 裁定 2026-10-09）。
 *
 * 组件库的 CSS-in-JS 运行时、弹层的滚动锁等都用 `document.createElement('style')` 写样式；
 * 不带 nonce 就被 CSP 整套拦下。这里在文档层接手：此后**脚本创建**的每个 `<style>` 都盖上
 * 这枚 nonce，插件不必在各自的组件库配置里传它。解析器从标记里造出来的 `<style>` 不经这里，
 * 照旧被拦——那正是 nonce 要防的混入标记。能调用 `createElement` 的只有插件自己的脚本
 * （`script-src 'self'`），它本就读得到这枚 nonce，因此这层接手不扩大任何权限。
 */

interface NonceCarrier {
  readonly nonce?: string;
  getAttribute(name: string): string | null;
}

export interface StyleNonceDocument {
  querySelector(selector: string): NonceCarrier | null;
  createElement(tagName: string, options?: ElementCreationOptions): unknown;
}

const adopted = new WeakSet<object>();

function nonceOf(doc: StyleNonceDocument): string | undefined {
  const meta = doc.querySelector('meta[property="csp-nonce"]');
  // 浏览器对带 nonce 的元素做 nonce 隐藏：属性值读出来是空串，IDL 属性才是真值。
  const nonce = meta?.nonce || meta?.getAttribute('nonce') || '';
  return nonce === '' ? undefined : nonce;
}

/** 接手文档的样式 nonce；返回读到的 nonce，文档没有时返回 `undefined` 且什么都不改。 */
export function adoptDocumentStyleNonce(doc: StyleNonceDocument): string | undefined {
  const nonce = nonceOf(doc);
  if (nonce === undefined || adopted.has(doc)) {
    return nonce;
  }
  const create = doc.createElement;
  doc.createElement = function createElement(
    this: StyleNonceDocument,
    tagName: string,
    options?: ElementCreationOptions,
  ) {
    const element = create.call(this, tagName, options) as { localName?: string; nonce?: string };
    if (element.localName === 'style') {
      element.nonce = nonce;
    }
    return element;
  };
  adopted.add(doc);
  return nonce;
}
