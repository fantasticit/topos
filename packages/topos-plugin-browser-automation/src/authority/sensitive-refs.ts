/**
 * 敏感提交的预判表：按会话、标签页记最近一次快照给出的「编号 → 密码或银行卡」。
 *
 * 平台算审批是同步的（安全声明的 `userOnceOf` 与 `actionOf`），问浏览器是异步的，所以照
 * `session-sites.ts` 的做法在工具层缓存，快照（含动作的后置快照）一到就整表替换。
 *
 * 表里的键是带快照代次的对外编号，一个编号的结论一经记下不再改变：换了快照，旧编号就不在
 * 新表里，内核那边也会按过期拒绝。所以审批时查一次、执行时再查一次，对同一次调用得到的是
 * 同一个答案——这就是「这次按敏感放行过」交给内核的依据，不另判一次。
 */
import { submitGestureOf } from '../kernel/sensitive.js';
import type { BrowserAction, SubmitRisk, SubmitSensitivity } from '../kernel/types.js';

type SubmitTable = Readonly<Record<string, SubmitRisk>>;

export function createSensitiveRefs() {
  const sessions = new Map<string, Map<string, SubmitTable>>();

  return {
    /** 记下这个标签页最近一次快照的预判表，替换原来的。 */
    record(sessionId: string, tabId: string, submits: SubmitTable): void {
      let tabs = sessions.get(sessionId);
      if (tabs === undefined) {
        tabs = new Map();
        sessions.set(sessionId, tabs);
      }
      tabs.set(tabId, submits);
    },
    /** 这次动作若是敏感提交，给出原因；不是（或表里没有）则没有。 */
    submitOf(
      sessionId: string,
      tabId: string,
      action: BrowserAction,
    ): SubmitSensitivity | undefined {
      const gesture = submitGestureOf(action);
      if (gesture === undefined || action.ref === undefined) {
        return undefined;
      }
      return sessions.get(sessionId)?.get(tabId)?.[action.ref]?.[gesture];
    },
    forgetTab(sessionId: string, tabId: string): void {
      sessions.get(sessionId)?.delete(tabId);
    },
    endSession(sessionId: string): void {
      sessions.delete(sessionId);
    },
  };
}

export type SensitiveRefs = ReturnType<typeof createSensitiveRefs>;

/** 本插件进程内唯一的一份；会话结束时由生命周期清掉。 */
export const sensitiveRefs = createSensitiveRefs();
