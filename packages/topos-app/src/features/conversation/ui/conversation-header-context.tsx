import { createContext, useContext, useState, type ReactNode } from 'react';

/** 对话子视图把低频操作挂回同一顶栏，不另占正文行。 */
const ConversationHeaderContext = createContext<{
  target: HTMLDivElement | null;
  attach: (node: HTMLDivElement | null) => void;
}>({ target: null, attach: () => undefined });

export function ConversationHeaderProvider({ children }: { children: ReactNode }) {
  const [target, attach] = useState<HTMLDivElement | null>(null);
  return (
    <ConversationHeaderContext.Provider value={{ target, attach }}>
      {children}
    </ConversationHeaderContext.Provider>
  );
}

export const useConversationHeader = () => useContext(ConversationHeaderContext);
