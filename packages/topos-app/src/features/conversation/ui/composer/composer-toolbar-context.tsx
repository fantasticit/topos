import { createContext, useContext, useState, type ReactNode } from 'react';

/** 输入扩展统一放入工具栏；承载器常驻，数据上报不改变入口位置。 */
const ComposerToolbarContext = createContext<{
  target: HTMLSpanElement | null;
  attach: (node: HTMLSpanElement | null) => void;
}>({ target: null, attach: () => undefined });

export function ComposerToolbarProvider({ children }: { children: ReactNode }) {
  const [target, attach] = useState<HTMLSpanElement | null>(null);
  return (
    <ComposerToolbarContext.Provider value={{ target, attach }}>
      {children}
    </ComposerToolbarContext.Provider>
  );
}

export const useComposerToolbar = () => useContext(ComposerToolbarContext);

export function ComposerToolbarSlot() {
  const { attach } = useComposerToolbar();
  return <span ref={attach} data-composer-input-actions />;
}
