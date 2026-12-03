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
  actionTarget: HTMLSpanElement | null;
  replacing: boolean;
  available: boolean;
  ownsInput: (owner: object) => boolean;
  presentInput: (owner: object, active: boolean) => boolean;
  attachAction: (node: HTMLSpanElement | null) => void;
  attachReplacement: (node: HTMLDivElement | null) => void;
  attachMenu: (node: HTMLSpanElement | null) => void;
  attach: (node: HTMLSpanElement | null) => void;
}>({
  target: null,
  menuTarget: null,
  actionTarget: null,
  replacing: false,
  available: false,
  ownsInput: () => false,
  presentInput: () => false,
  attachAction: () => undefined,
  attachReplacement: () => undefined,
  attach: () => undefined,
  attachMenu: () => undefined,
});

export function ComposerToolbarProvider({ children }: { children: ReactNode }) {
  const [target, attach] = useState<HTMLSpanElement | null>(null);
  const [menuTarget, setMenuTarget] = useState<HTMLSpanElement | null>(null);
  const [actionTarget, setActionTarget] = useState<HTMLSpanElement | null>(null);
  const [actionDock, attachAction] = useState<HTMLSpanElement | null>(null);
  const [replacementDock, attachReplacement] = useState<HTMLDivElement | null>(null);
  const owner = useRef<object | null>(null);
  const [replacing, setReplacing] = useState(false);
  const ownsInput = useCallback((token: object) => owner.current === token, []);
  const presentInput = useCallback((token: object, active: boolean) => {
    if (active && owner.current !== null && owner.current !== token) {
      return false;
    }
    if (!active && owner.current !== token) {
      return false;
    }
    owner.current = active ? token : null;
    setReplacing(active);
    return true;
  }, []);
  const parking = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const host = parking.current?.ownerDocument.createElement('span');
    if (host) {
      parking.current?.append(host);
      setMenuTarget(host);
    }
    const actions = parking.current?.ownerDocument.createElement('span');
    if (actions) {
      parking.current?.append(actions);
      setActionTarget(actions);
    }
    return () => {
      host?.remove();
      actions?.remove();
    };
  }, []);
  useLayoutEffect(() => {
    const dock = replacing ? replacementDock : actionDock;
    if (actionTarget) {
      const focused = actionTarget.ownerDocument.activeElement;
      (dock ?? parking.current)?.append(actionTarget);
      if (dock && focused instanceof HTMLElement && actionTarget.contains(focused)) {
        focused.focus({ preventScroll: true });
      }
    }
  }, [actionTarget, actionDock, replacementDock, replacing]);
  const attachMenu = useCallback(
    (node: HTMLSpanElement | null) => {
      if (menuTarget) {
        (node ?? parking.current)?.append(menuTarget);
      }
    },
    [menuTarget],
  );
  return (
    <ComposerToolbarContext.Provider
      value={{
        target,
        attach,
        menuTarget,
        attachMenu,
        actionTarget,
        replacing,
        available: actionDock !== null || replacementDock !== null,
        ownsInput,
        presentInput,
        attachAction,
        attachReplacement,
      }}
    >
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

/** 同一个动作节点在工具栏和临时输入区之间移动，不重新挂载插件。 */
export function ComposerActionSlot() {
  const { attachAction } = useComposerToolbar();
  return <span ref={attachAction} data-composer-action-slot />;
}

export function ComposerReplacementSlot() {
  const { attachReplacement, replacing } = useComposerToolbar();
  return <div ref={attachReplacement} hidden={!replacing} data-composer-replacement />;
}
