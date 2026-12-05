/**
 * 在页面里执行的那一个函数：收集敏感判定要用的元素事实。驱动层把它整个交给浏览器执行，
 * 驱动库只序列化这一个函数，所以辅助函数都写在它里面，不得引用模块里的任何东西。
 * 这里只收集事实，判定在 `sensitive.ts`。
 */
import type { FieldFacts, SubmitFacts } from './driver.js';

export type InspectMode = 'field' | 'submit' | 'document';

/**
 * - `field`：这个元素自己的字段事实。
 * - `submit`：它在所在文档里的表单归属（见 `SubmitFacts`）。
 * - `document`：它所在文档里的全部字段。
 *
 * 字段指 `input`、`select`、`textarea`，穿过开放的影子树（封闭的看不见）。所属表单先看
 * 浏览器自己的表单关联（含 `form` 属性），没有再沿祖先找、穿过影子树的宿主：影子树里的
 * 字段不会被浏览器关联到外面的表单，但对用户而言它就在那张表单里。
 */
export function inspectInPage(
  element: Element,
  mode: InspectMode,
): FieldFacts | SubmitFacts | FieldFacts[] {
  const factsOf = (field: Element): FieldFacts => {
    const attr = (name: string) => field.getAttribute(name) ?? '';
    const labels = [...((field as HTMLInputElement).labels ?? [])].map(
      (label) => label.textContent ?? '',
    );
    return {
      tag: field.tagName.toLowerCase(),
      type: attr('type'),
      autocomplete: attr('autocomplete'),
      name: attr('name'),
      id: field.id,
      placeholder: attr('placeholder'),
      label: [...labels, attr('aria-label')].join(' ').trim(),
    };
  };
  if (mode === 'field') {
    return factsOf(element);
  }
  const fields: Element[] = [];
  const walk = (root: ParentNode) => {
    for (const node of root.querySelectorAll('*')) {
      if (node.matches('input, select, textarea')) {
        fields.push(node);
      }
      if (node.shadowRoot !== null) {
        walk(node.shadowRoot);
      }
    }
  };
  walk(element.ownerDocument);
  if (mode === 'document') {
    return fields.map(factsOf);
  }
  const formOf = (node: Element): HTMLFormElement | null => {
    const owned = (node as HTMLInputElement).form;
    if (owned instanceof HTMLFormElement) {
      return owned;
    }
    let current: Node | null = node;
    while (current !== null && !(current instanceof HTMLFormElement)) {
      current = current instanceof ShadowRoot ? current.host : current.parentNode;
    }
    return current;
  };
  const owning = (owner: HTMLFormElement | null) =>
    fields.filter((field) => formOf(field) === owner).map(factsOf);
  const form = formOf(element);
  return { form: form === null ? null : owning(form), loose: owning(null) };
}
