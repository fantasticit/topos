/**
 * **「用默认应用打开」这件事，由装配点交下来。**
 *
 * 与 `ExternalLinkProvider` 同一个形状：能不能交给系统默认应用，是**宿主环境**的事实
 * （桌面壳里有，浏览器里没有）。文件预览栏散在对话检视、工作区文件浏览器与插件的
 * 文件页里，一层层往下传会漏，而漏传不会报错——只是那枚按钮悄悄不在。
 *
 * 不给（或没有 provider）表示**这个环境下做不到**，预览栏据此不摆那个入口。
 * 打开失败（系统里没有能打开这类文件的应用、类型被拒）以 rejection 交回调用方。
 */
import { createContext, useContext, type ReactNode } from 'react';

export interface DefaultAppFile {
  /** 文件名；壳只取最后一段，并按扩展名决定放不放行。 */
  readonly name: string;
  readonly bytes: Uint8Array;
}

export type DefaultAppOpener = (file: DefaultAppFile) => Promise<void>;

const DefaultAppOpenerContext = createContext<DefaultAppOpener | undefined>(undefined);

export function DefaultAppOpenerProvider(props: {
  readonly open: DefaultAppOpener | undefined;
  readonly children: ReactNode;
}) {
  return (
    <DefaultAppOpenerContext.Provider value={props.open}>
      {props.children}
    </DefaultAppOpenerContext.Provider>
  );
}

export function useDefaultAppOpener(): DefaultAppOpener | undefined {
  return useContext(DefaultAppOpenerContext);
}
