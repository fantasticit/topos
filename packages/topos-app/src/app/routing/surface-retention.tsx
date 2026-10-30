import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';

/*
 * 插件界面统一保留层（design「App 侧保留机制」）。
 *
 * - **不设上限**：不按数量淘汰、不按时间释放。条目只在失效时作废：身份（槽位、插件、界面、包摘要）
 *   不再出现在可用集合里——插件停用、界面撤下、摘要变化——即卸载，承载器卸载时吊销会话。
 * - 工作区、会话这类上下文只决定「命中哪一条」，不作废旧条目：切回去直接命中。只有它们**已不存在**
 *   （删除、归档出清单）时，隐藏着的条目才释放（`SurfaceContextsProvider` 给出存在性）。
 * - 只认 manifest 字段与平台上下文，不认识任何具体插件。
 * - 续期由每个承载器自己的租约维持（隐藏的也续）；这里登记活着的会话，供页面关闭时吊销。
 */

export interface RetainedSurfaceSession {
  close(): void;
}

export interface SurfaceRetentionRegistry {
  register(session: RetainedSurfaceSession): () => void;
}

interface RetentionStore extends SurfaceRetentionRegistry {
  closeAll(): void;
}

const RegistryContext = createContext<RetentionStore | null>(null);

function createRetentionStore(): RetentionStore {
  const sessions = new Set<RetainedSurfaceSession>();
  return {
    register(session) {
      sessions.add(session);
      return () => {
        sessions.delete(session);
      };
    },
    closeAll() {
      for (const session of sessions) {
        session.close();
      }
    },
  };
}

/** 挂在工作台根部：登记全部活着的界面会话；窗口关闭（`pagehide`）时逐一吊销。 */
export function SurfaceRetentionProvider(props: { readonly children: ReactNode }) {
  const store = useMemo(createRetentionStore, []);
  useEffect(() => {
    const onPageHide = () => store.closeAll();
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, [store]);
  return <RegistryContext.Provider value={store}>{props.children}</RegistryContext.Provider>;
}

export function useSurfaceRetentionRegistry(): SurfaceRetentionRegistry | null {
  return useContext(RegistryContext);
}

/**
 * 平台此刻知道还存在的工作区与会话（`workspace.list` 与会话清单）。只在连上且开场完成后给；
 * 不给（`null`）即不按存在性释放任何条目——没连上时的「没列出」不等于「已删除」。
 */
export interface SurfaceContexts {
  readonly workspaces: ReadonlySet<string>;
  readonly sessions: ReadonlySet<string>;
  /** 会话清单已经列过的工作区；只有在这些工作区里，「清单里没有」才算会话已不存在。 */
  readonly listedWorkspaces: ReadonlySet<string>;
}

const ContextsContext = createContext<SurfaceContexts | null>(null);

export function SurfaceContextsProvider(props: {
  readonly value: SurfaceContexts | null;
  readonly children: ReactNode;
}) {
  return <ContextsContext.Provider value={props.value}>{props.children}</ContextsContext.Provider>;
}

/** 条目所在的上下文：工作区或会话已被删除（或归档出清单）时，隐藏着的条目即释放。 */
export interface RetentionContext {
  readonly workspaceId?: string | undefined;
  readonly sessionId?: string | undefined;
}

function contextGone(context: RetentionContext | undefined, known: SurfaceContexts): boolean {
  const workspaceId = context?.workspaceId;
  if (workspaceId === undefined || workspaceId === '') {
    return false;
  }
  if (!known.workspaces.has(workspaceId)) {
    return true;
  }
  const sessionId = context?.sessionId;
  return (
    sessionId !== undefined &&
    known.listedWorkspaces.has(workspaceId) &&
    !known.sessions.has(sessionId)
  );
}

export interface RetentionCandidate<T> {
  /** 统一键：身份 + 上下文（工作区、会话）。 */
  readonly key: string;
  /** 身份：槽位、插件、界面、包摘要。不在可用集合里即作废。 */
  readonly identity: string;
  readonly value: T;
  /**
   * 上下文还没确定（例如启动时工作区尚未选定）：同一身份在确定的上下文里成为当前条目时，这一条
   * 即释放，而不是作为一条「无工作区」的旧条目与之并存。
   */
  readonly transient?: boolean | undefined;
  /** 所在的工作区与会话；缺省即不随它们的删除释放。 */
  readonly context?: RetentionContext | undefined;
}

export interface RetainedSurface<T> {
  readonly key: string;
  readonly value: T;
  readonly visible: boolean;
}

interface StoredEntry<T> {
  readonly identity: string;
  readonly value: T;
  readonly transient: boolean;
  readonly context: RetentionContext | undefined;
}

/**
 * 只保留访问过的条目；当前条目（可以是一组，例如同一栏目里的几块）首次渲染即挂载。`candidates` 是此刻上下文下的候选（带最新的值）；
 * 上下文换了以后，旧上下文的条目沿用它最后一次的值隐藏着。`available` 缺省取候选的身份集合；
 * 上下文不影响身份的调用方（例如候选只列当前会话的）应传入完整的可用身份。
 */
export function useRetainedSurfaces<T>(
  activeKey: string | readonly string[] | undefined,
  candidates: readonly RetentionCandidate<T>[],
  available: ReadonlySet<string> = new Set(candidates.map((candidate) => candidate.identity)),
): readonly RetainedSurface<T>[] {
  const known = useContext(ContextsContext);
  const store = useRef(new Map<string, StoredEntry<T>>());
  // 渲染期只在已提交的那一份上派生新表，提交后才落回 ref：并发渲染丢弃的那一次不留痕迹。
  const entries = new Map(store.current);
  useLayoutEffect(() => {
    store.current = entries;
  });
  const active = new Set<string>(typeof activeKey === 'string' ? [activeKey] : (activeKey ?? []));
  for (const candidate of candidates) {
    if (active.has(candidate.key) || entries.has(candidate.key)) {
      entries.set(candidate.key, {
        identity: candidate.identity,
        value: candidate.value,
        transient: candidate.transient === true,
        context: candidate.context,
      });
    }
  }
  const activeIdentities = new Set(
    [...active].flatMap((key) => {
      const entry = entries.get(key);
      return entry === undefined || entry.transient ? [] : [entry.identity];
    }),
  );
  for (const [key, entry] of entries) {
    const hidden = !active.has(key);
    if (
      !available.has(entry.identity) ||
      (entry.transient && hidden && activeIdentities.has(entry.identity)) ||
      (hidden && known !== null && contextGone(entry.context, known))
    ) {
      entries.delete(key);
    }
  }
  return [...entries].map(([key, entry]) => ({
    key,
    value: entry.value,
    visible: active.has(key),
  }));
}

/** 保留条目的容器：不显示时隐藏且退出键盘与读屏，内容不卸载。 */
export function RetainedSurfaceFrame(props: {
  readonly visible: boolean;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={props.className}
      data-retained-surface={props.visible ? 'visible' : 'hidden'}
      hidden={!props.visible}
      inert={!props.visible}
    >
      {props.children}
    </div>
  );
}
