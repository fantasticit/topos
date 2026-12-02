import { createContext, useContext, useState, type ReactNode } from 'react';

/** 对话子视图把低频操作挂回同一顶栏，不另占正文行。 */
const ConversationHeaderContext = createContext<{
  compact: boolean;
  menuTarget: HTMLDivElement | null;
  attachMenu: (node: HTMLDivElement | null) => void;
  target: HTMLDivElement | null;
  attach: (node: HTMLDivElement | null) => void;
}>({
  compact: false,
  menuTarget: null,
  attachMenu: () => undefined,
  target: null,
  attach: () => undefined,
});

export function ConversationHeaderProvider({
  children,
  compact = false,
}: {
  children: ReactNode;
  compact?: boolean;
}) {
  const [menuTarget, attachMenu] = useState<HTMLDivElement | null>(null);
  const [target, attach] = useState<HTMLDivElement | null>(null);
  return (
    <ConversationHeaderContext.Provider value={{ target, attach, compact, menuTarget, attachMenu }}>
      {children}
    </ConversationHeaderContext.Provider>
  );
}

export const useConversationHeader = () => useContext(ConversationHeaderContext);
