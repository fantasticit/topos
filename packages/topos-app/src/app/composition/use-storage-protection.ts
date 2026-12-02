import { useEffect, useRef } from 'react';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { UiSession } from '@/features/conversation/model/index.js';

/** 当前窗口只有一个输入坞；切换后已卸载的输入不宣称仍有可恢复草稿。 */
export function useStorageProtection(input: {
  readonly bridge: HostBridge | undefined;
  readonly workspaceId: string;
  readonly sessionId: string | null;
  readonly sessions: readonly UiSession[];
  readonly complete: boolean;
  readonly report: (message: string) => void;
}) {
  const source = useRef(crypto.randomUUID());
  const sequence = useRef(0);
  const pending = useRef(Promise.resolve());
  const report = useRef(input.report);
  report.current = input.report;
  const refs = input.sessions
    .filter((session) => session.sessionId === input.sessionId || session.presentation?.pinned)
    .map((session) => ({ workspaceId: input.workspaceId, sessionId: session.sessionId }));
  // 保留当前尚未进入清单的任务；不能用目录同步的空窗撤销保护。
  if (input.sessionId && !refs.some((ref) => ref.sessionId === input.sessionId)) {
    refs.push({ workspaceId: input.workspaceId, sessionId: input.sessionId });
  }
  const snapshot = JSON.stringify({ complete: input.complete, refs });
  useEffect(() => {
    const bridge = input.bridge;
    if (bridge === undefined) {
      return;
    }
    let active = true;
    void bridge.closed?.then(() => {
      active = false;
    });
    const params = {
      ...JSON.parse(snapshot),
      source: source.current,
      revision: ++sequence.current,
    };
    // 同一窗口严格顺序发布，旧写盘不能在新快照之后覆盖持久保护。
    pending.current = pending.current.then(async () => {
      if (!active) {
        return;
      }
      try {
        await bridge.call('storage.protection.publish', params);
      } catch {
        if (active) {
          report.current('任务保留状态尚未同步。请恢复连接后重新扫描，期间请勿清理任务历史。');
        }
      }
    });
    return () => {
      active = false;
    };
  }, [input.bridge, snapshot]);
}
