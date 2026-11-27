import { useEffect, useState } from 'react';
import { ActionButton } from '@topos/ui/v6.js';

interface Readiness {
  readonly ready: boolean;
  readonly blockers: readonly string[];
}
const reasons: Readonly<Record<string, string>> = {
  running: '仍有任务正在执行',
  dispatching: '仍有任务正在启动',
  queued: '仍有输入等待执行',
  approval: '仍有操作等待确认',
  draft: '仍有内容尚未保存',
  'client-state-unknown': '尚未确认全部窗口状态',
  'background-state-unknown': '尚未确认后台服务状态',
  'participant-unavailable': '部分状态暂时无法读取',
  'participant-changed': '应用状态已变化，请重新检查',
};
/** 安装与维护共用宿主的忙碌判据；只查询，不执行退出或重启。 */
export function RestartReadinessNotice(props: {
  readonly active: boolean;
  readonly read: () => Promise<unknown>;
}) {
  const { active, read } = props;
  const [state, setState] = useState<Readiness>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    setState(undefined);
    setFailed(false);
    if (!active) {
      return;
    }
    void read().then(
      (value) => {
        if (!current) {
          return;
        }
        const result = value as Partial<Readiness> | null;
        if (typeof result?.ready !== 'boolean' || !Array.isArray(result.blockers)) {
          setFailed(true);
          return;
        }
        setState({
          ready: result.ready && result.blockers.length === 0,
          blockers: result.blockers,
        });
      },
      () => {
        if (current) {
          setFailed(true);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [active, read, revision]);
  if (!active) {
    return null;
  }
  return (
    <div>
      <p role="status">
        {failed ? '重启状态暂时无法确认，请恢复连接后重新检查。' : readinessText(state)}
      </p>
      <ActionButton emphasis="tool" onClick={() => setRevision((value) => value + 1)}>
        重新检查重启状态
      </ActionButton>
    </div>
  );
}
function readinessText(state: Readiness | undefined): string {
  if (state === undefined) {
    return '正在确认任务与未保存内容。';
  }
  if (state.ready) {
    return '当前未发现阻止重启的操作。实际重启前仍需重新确认应用状态。';
  }
  const details = [
    ...new Set(state.blockers.map((reason) => reasons[reason] ?? '部分操作尚未就绪')),
  ];
  return `暂不适合重启：${details.join('；')}。请处理后重新检查。`;
}
