import { createContext, useContext, type ReactNode } from 'react';

/**
 * **「文件列表那一页」叫什么，由平台从插件清单取，不在平台源码里写死。**
 *
 * 平台文案里凡要指路到那一页（「其余文件在……中查看」），一律读这一格：
 * 值是该页面在清单里声明的标题；没有插件登记文件来源、或来源声明的页面不在目录里时为
 * `undefined`，调用方据此**整句降级为不含指引的句子**，不去猜一个名字。
 */
const FilePageTitleContext = createContext<string | undefined>(undefined);

export function FilePageTitleProvider(props: {
  readonly title: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <FilePageTitleContext.Provider value={props.title}>
      {props.children}
    </FilePageTitleContext.Provider>
  );
}

export function useFilePageTitle(): string | undefined {
  return useContext(FilePageTitleContext);
}

/** 把页面标题写成句子里的引用；没有标题返回 `undefined`。 */
export function quotedPageTitle(title: string | undefined): string | undefined {
  return title === undefined ? undefined : `「${title}」`;
}
