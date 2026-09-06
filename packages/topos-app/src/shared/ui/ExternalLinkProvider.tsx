import { createContext, useContext, type ReactNode } from 'react';
export type ExternalLinkOpener = (href: string) => void;
const ExternalLinkContext = createContext<ExternalLinkOpener | undefined>(undefined);
export function ExternalLinkProvider(props: {
  readonly open: ExternalLinkOpener | undefined;
  readonly children: ReactNode;
}) {
  return (
    <ExternalLinkContext.Provider value={props.open}>{props.children}</ExternalLinkContext.Provider>
  );
}
export function useExternalLinkOpener(): ExternalLinkOpener | undefined {
  return useContext(ExternalLinkContext);
}
