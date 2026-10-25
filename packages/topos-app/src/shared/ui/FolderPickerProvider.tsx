/**
 * **「挑一个本机目录」这件事，由装配点交下来。**
 *
 * 与 `ExternalLinkProvider` 同一条理由与同一个形状：能不能挑、怎么挑，是**宿主环境**
 * 的事实（桌面壳里有原生选择器，浏览器里没有），而需要它的组件散在三处——
 * 「新建工作区」、输入框里的「打开本地文件夹」、以及 Agent 配置里的工作目录。
 * 一层层往下传的话，中间每一层都得多认识一个它自己用不上的名字，而**漏传不会报错**：
 * 结局是那一处的按钮悄悄消失，屏幕上没有一处说得出为什么。
 *
 * **选择来源只有一处裁决**（原生优先、浏览器降级）。两个回调仅在原生调用失败
 * 时不同：旧入口按取消处理，需展示错误的调用方则接收 rejection。
 *
 * 不给（或没有 provider）表示**这个环境下挑不了目录**，消费方据此不摆那个入口。
 */
import { createContext, useContext, type ReactNode } from 'react';

export type FolderPicker = () => Promise<string | undefined>;

const FolderPickerContext = createContext<FolderPicker | undefined>(undefined);
const FolderPickerWithErrorContext = createContext<FolderPicker | undefined>(undefined);

export function FolderPickerProvider(props: {
  readonly pick: FolderPicker | undefined;
  readonly pickWithError?: FolderPicker | undefined;
  readonly children: ReactNode;
}) {
  return (
    <FolderPickerContext.Provider value={props.pick}>
      <FolderPickerWithErrorContext.Provider value={props.pickWithError}>
        {props.children}
      </FolderPickerWithErrorContext.Provider>
    </FolderPickerContext.Provider>
  );
}

export function useFolderPicker(): FolderPicker | undefined {
  return useContext(FolderPickerContext);
}

export function useFolderPickerWithError(): FolderPicker | undefined {
  return useContext(FolderPickerWithErrorContext);
}
