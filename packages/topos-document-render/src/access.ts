/**
 * 交给插件的那一面：只有 `status` / `supports` / `render` 三个方法，`status()` 只答可用与否和
 * 那句给用户看的话——不带可执行文件路径与版本，`toPdf` / `peekPdf` / `refresh` 也不在上面。
 *
 * **这不是信任边界**：插件与组合根同进程、同信任级，真想绕过它的代码绕得过去。收窄的意义是
 * 让插件只依赖它该依赖的那几样，组合根换实现时插件不跟着变。
 */
import type { DocumentRenderStatus } from './status.js';
import type { DocumentRenderer, RenderRequest, RenderResult } from './renderer.js';

export interface DocumentRenderAccessView {
  status(): Promise<
    { readonly available: true } | { readonly available: false; readonly message: string }
  >;
  supports(name: string): boolean;
  render(request: RenderRequest): Promise<RenderResult>;
}

const views = new WeakMap<DocumentRenderer, DocumentRenderAccessView>();

function narrowed(status: DocumentRenderStatus) {
  return status.available
    ? ({ available: true } as const)
    : ({ available: false, message: status.message } as const);
}

/** 同一个渲染器永远答同一个视图（对象身份稳定，组合根可以断言「交的是同一个」）。 */
export function documentRenderAccessOf(renderer: DocumentRenderer): DocumentRenderAccessView {
  const existing = views.get(renderer);
  if (existing !== undefined) {
    return existing;
  }
  const view: DocumentRenderAccessView = Object.freeze({
    status: async () => narrowed(await renderer.status()),
    supports: (name: string) => renderer.supports(name),
    render: (request: RenderRequest) => renderer.render(request),
  });
  views.set(renderer, view);
  return view;
}
