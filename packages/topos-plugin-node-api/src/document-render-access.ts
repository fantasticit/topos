/**
 * 文档渲染平台资源（`openspec/changes/topos-office-render` design §四 方案 A）。
 *
 * **格式无关**：接口里没有任何扩展名或可执行文件名，插件只问 `supports(name)`。实现由组合根
 * 具体化（`@topos/document-render`），经 `PluginRunContext.documentRender` 交给在
 * `platformNeeds.documentRender` 里申请了它的运行贡献；没申请的拿不到。
 *
 * **这不是信任边界**：插件与组合根同进程、同信任级。组合根交来的是一个只露这三个方法的
 * 收窄视图，`status()` 不带可执行文件路径——收窄是为了依赖面干净，不是为了防谁。
 */

export type DocumentRenderAccessStatus =
  | { readonly available: true }
  | {
      readonly available: false;
      /** 面向用户的一句话：发生了什么 + 下一步。 */
      readonly message: string;
    };

export interface DocumentRenderAccessRequest {
  /** 原文件名（只用来认格式）。 */
  readonly name: string;
  readonly bytes: Uint8Array;
  /** 从 1 起的页码；缺省为前 `maxPages` 页。 */
  readonly pages?: readonly number[] | undefined;
  readonly maxPages: number;
  /** 长边像素；实现会夹到自己的上下限。 */
  readonly longEdge?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface DocumentRenderAccessPage {
  readonly page: number;
  /** 页图的绝对路径（在数据根的缓存目录里，不在工作区里）。 */
  readonly path: string;
  readonly width: number;
  readonly height: number;
}

export interface DocumentRenderAccessResult {
  readonly totalPages: number;
  readonly pages: readonly DocumentRenderAccessPage[];
}

export interface DocumentRenderAccess {
  status(): Promise<DocumentRenderAccessStatus>;
  supports(name: string): boolean;
  /** 失败抛 `Error`，消息可直接转述。 */
  render(request: DocumentRenderAccessRequest): Promise<DocumentRenderAccessResult>;
}
