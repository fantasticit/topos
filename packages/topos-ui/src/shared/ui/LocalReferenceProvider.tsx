import { createContext, useContext, type ReactNode } from 'react';

/**
 * 解析器对一条本地引用的判定。
 *
 * - `file`：可以打开；`path` 是给用户看的那一份（可访问名、悬停提示）。
 * - `unavailable`：不可打开；`reason` 是三段式说明（发生了什么 / 为什么 / 下一步），用作悬停提示。
 */
export type LocalReferenceVerdict =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'unavailable'; readonly reason: string };

/**
 * 正文里的本地引用怎么判、怎么开，**由宿主环境注入**（design.md D2，topos-workspace-file-links）。
 *
 * 与 `ExternalLinkProvider` 同一个形状：`@topos/ui` 只认识「本地引用」这个通用概念，不认识工作区。
 * 桌面界面在会话视图那一层注入（那里同时拿得到工作区与右栏）；插件页面等没有注入的地方，
 * 本地引用一律降成文字加原路径——不摆点了没反应的东西。
 *
 * - `resolve` 同步，渲染时调用：决定画成文件链接还是降级档；
 * - `open` 点击时调用：有些判定只有宿主做得了（例如绝对路径在不在工作区里），宿主拒绝时回
 *   `unavailable`，链接原地转为降级档。
 */
export interface LocalReferenceResolver {
  readonly resolve: (raw: string) => LocalReferenceVerdict;
  readonly open: (raw: string) => Promise<LocalReferenceVerdict>;
}

const LocalReferenceContext = createContext<LocalReferenceResolver | undefined>(undefined);

export function LocalReferenceProvider(props: {
  readonly resolver: LocalReferenceResolver | undefined;
  readonly children: ReactNode;
}) {
  return (
    <LocalReferenceContext.Provider value={props.resolver}>
      {props.children}
    </LocalReferenceContext.Provider>
  );
}

export function useLocalReferenceResolver(): LocalReferenceResolver | undefined {
  return useContext(LocalReferenceContext);
}
