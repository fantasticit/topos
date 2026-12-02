import { createContext, useContext, type ReactNode } from 'react';

/** 只提供挂载位置；身份、权限与数据由贡献者及既有公开契约拥有。 */
export interface ShellContributions {
  readonly beforeTasks?: ReactNode;
  readonly taskContent?: ReactNode;
  readonly afterTasks?: ReactNode;
  readonly footer?: ReactNode;
  readonly titlebar?: ReactNode;
}
const Contributions = createContext<ShellContributions>({});
export function ShellContributionsProvider(props: {
  readonly value: ShellContributions;
  readonly children: ReactNode;
}) {
  return <Contributions.Provider value={props.value}>{props.children}</Contributions.Provider>;
}
export function useShellContributions(): ShellContributions {
  return useContext(Contributions);
}
