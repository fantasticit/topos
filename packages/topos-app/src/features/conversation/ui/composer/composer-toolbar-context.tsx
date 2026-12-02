import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

/** 输入扩展统一放入工具栏；承载器常驻，数据上报不改变入口位置。 */
const ComposerToolbarContext = createContext<{
  target: HTMLSpanElement | null;
  menuTarget: HTMLSpanElement | null;
  attachMenu: (node: HTMLSpanElement | null) => void;
  attach: (node: HTMLSpanElement | null) => void;
}>({ target: null, menuTarget: null, attach: () => undefined, attachMenu: () => undefined });

export function ComposerToolbarProvider({ children }: { children: ReactNode }) {
  const [target, attach] = useState<HTMLSpanElement | null>(null);
  const [menuTarget, setMenuTarget] = useState<HTMLSpanElement | null>(null);
  const parking = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const host = parking.current?.ownerDocument.createElement('span');
    if (host) {
      parking.current?.append(host);
      setMenuTarget(host);
    }
    return () => host?.remove();
  }, []);
  const attachMenu = useCallback(
    (node: HTMLSpanElement | null) => {
      if (menuTarget) {
        (node ?? parking.current)?.append(menuTarget);
      }
    },
    [menuTarget],
  );
  return (
    <ComposerToolbarContext.Provider value={{ target, attach, menuTarget, attachMenu }}>
      {children}
      <span ref={parking} hidden inert />
    </ComposerToolbarContext.Provider>
  );
}

export const useComposerToolbar = () => useContext(ComposerToolbarContext);

export function ComposerToolbarSlot() {
  const { attach } = useComposerToolbar();
  return <span ref={attach} data-composer-input-actions />;
}

/** 扩展入口收进添加菜单；移动同一个挂载节点，关闭菜单不卸载插件及其草稿。 */
export function ComposerMenuSlot() {
  const { attachMenu } = useComposerToolbar();
  return <span ref={attachMenu} data-composer-menu-actions />;
}
