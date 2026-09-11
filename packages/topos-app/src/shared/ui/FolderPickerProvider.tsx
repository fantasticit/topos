/**
 * **「挑一个本机目录」这件事，由装配点交下来。**
 *
 * 与 `ExternalLinkProvider` 同一条理由与同一个形状：能不能挑、怎么挑，是**宿主环境**
 * 的事实（桌面壳里有原生选择器，浏览器里没有），而需要它的组件散在三处——
 * 「新建工作区」、输入框里的「打开本地文件夹」、以及 Agent 配置里的工作目录。
 * 一层层往下传的话，中间每一层都得多认识一个它自己用不上的名字，而**漏传不会报错**：
 * 结局是那一处的按钮悄悄消失，屏幕上没有一处说得出为什么。
 *
 * **值只有一个，且已经是"这台机器上该用哪一条"的答案**（原生优先、浏览器降级）。
 * 交两条下来、让每个消费方自己挑，等于把同一条裁决抄三遍——抄三遍的东西不会被改三遍。
 *
 * 不给（或没有 provider）表示**这个环境下挑不了目录**，消费方据此不摆那个入口。
 */
import { createContext, useContext, type ReactNode } from 'react';

export type FolderPicker = () => Promise<string | undefined>;

const FolderPickerContext = createContext<FolderPicker | undefined>(undefined);

export function FolderPickerProvider(props: {
  readonly pick: FolderPicker | undefined;
  readonly children: ReactNode;
}) {
  return (
    <FolderPickerContext.Provider value={props.pick}>{props.children}</FolderPickerContext.Provider>
  );
}

export function useFolderPicker(): FolderPicker | undefined {
  return useContext(FolderPickerContext);
}
