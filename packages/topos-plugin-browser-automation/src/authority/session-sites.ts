/**
 * 会话与站点：内核的站点闸门问的就是这里。
 *
 * 审批只在平台闸门发生，这里不记「本会话批准过哪些站点」。每次工具调用进来时带着平台
 * 这一次放行的那一个站点，执行期间闸门只放行它；页面去了别的站点，内容就不返回，模型
 * 要对新站点再发起一次调用，由平台按它自己的规则决定问不问。这样用户在审批卡上选的
 * 范围（本次、本会话、工作区）就是实际生效的范围，工具侧没有第二份记忆。
 *
 * 另记每个标签页最近一次看到的站点：平台算审批目标是同步的，而问浏览器是异步的。
 */
import type { OriginGate, TabView } from '../kernel/types.js';

interface SessionState {
  /**
   * 标签页最近一次看到的站点；不是 http / https 页面时为 null。按最近一次被单独看到的先后排列，
   * 最后一个就是智能体最近在用的那个标签页（U30 的实时画面取它）。
   */
  readonly tabs: Map<string, string | null>;
  /** 正在执行的那次调用获准访问的站点。 */
  granted: string | undefined;
  /** 本会话调用队列的队尾。 */
  tail: Promise<unknown>;
}

export function createSessionSites() {
  const sessions = new Map<string, SessionState>();

  const stateOf = (sessionId: string): SessionState => {
    let state = sessions.get(sessionId);
    if (state === undefined) {
      state = { tabs: new Map(), granted: undefined, tail: Promise.resolve() };
      sessions.set(sessionId, state);
    }
    return state;
  };

  const gate: OriginGate = (visit) =>
    visit.origin !== null && sessions.get(visit.sessionId)?.granted === visit.origin;

  return {
    gate,
    /**
     * 以「只许访问 `origin`」执行一次调用。同一会话的调用在这里排队：闸门按会话认放行的
     * 站点，两次调用交错就会用错对方的那一个。`origin` 不给即这次调用不许拿任何页面内容。
     */
    withGrant<T>(sessionId: string, origin: string | undefined, run: () => Promise<T>): Promise<T> {
      const state = stateOf(sessionId);
      const result = state.tail.then(async () => {
        state.granted = origin;
        try {
          return await run();
        } finally {
          state.granted = undefined;
        }
      });
      state.tail = result.catch(() => undefined);
      return result;
    },
    /** 记下标签页此刻所在的站点。 */
    observe(sessionId: string, tab: TabView): void {
      const known = stateOf(sessionId).tabs;
      known.delete(tab.id);
      known.set(tab.id, tab.origin);
    },
    /** 用一次列举的结果整体替换：已经不在的标签页随之忘掉，还在的保持原来的先后。 */
    observeAll(sessionId: string, tabs: readonly TabView[]): void {
      const known = stateOf(sessionId).tabs;
      const listed = new Map(tabs.map((tab) => [tab.id, tab.origin]));
      for (const id of [...known.keys()]) {
        if (!listed.has(id)) {
          known.delete(id);
        }
      }
      for (const [id, origin] of listed) {
        known.set(id, origin);
      }
    },
    /** 智能体最近在用的标签页；本会话没有已知的标签页时没有。 */
    lastTabOf(sessionId: string): string | undefined {
      return [...(sessions.get(sessionId)?.tabs.keys() ?? [])].at(-1);
    },
    forgetTab(sessionId: string, tabId: string): void {
      sessions.get(sessionId)?.tabs.delete(tabId);
    },
    /** 标签页最近一次看到的站点；`undefined` 表示没见过这个标签页。 */
    originOfTab(sessionId: string, tabId: string): string | null | undefined {
      return sessions.get(sessionId)?.tabs.get(tabId);
    },
    endSession(sessionId: string): void {
      sessions.delete(sessionId);
    },
  };
}

export type SessionSites = ReturnType<typeof createSessionSites>;

/** 本插件进程内唯一的一份；各用户的内核共用它，会话标识本身不重复。 */
export const sessionSites = createSessionSites();
