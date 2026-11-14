import { useEffect, useRef, useState } from 'react';
import { Alert } from 'antd';
import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import type { ExternalAgentPort, ExternalLog, ExternalTaskView } from '../model/types.js';
import { ExecutionLogTimeline } from './ExecutionLogTimeline.js';

export function ExternalExecutionLogs({
  active,
  port,
  sessionId,
  task,
}: {
  active: boolean;
  port: ExternalAgentPort;
  sessionId: string;
  task: ExternalTaskView;
}) {
  const [logs, setLogs] = useState<readonly ExternalLog[]>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [paging, setPaging] = useState(false);
  const [reading, setReading] = useState(false);
  const generation = useRef(0);
  const paginating = useRef(false);
  const taskId = task.id;

  useEffect(() => {
    if (!active) {
      return;
    }
    const current = ++generation.current;
    setReading(true);
    void port.logs(sessionId, taskId).then(
      (next) => {
        if (generation.current === current) {
          setLogs(next);
          setReading(false);
          setError('');
        }
      },
      (failure: unknown) => {
        if (generation.current === current) {
          setError(String(failure));
          setReading(false);
        }
      },
    );
    return () => {
      generation.current += 1;
    };
  }, [active, port, revision, sessionId, taskId]);

  const loadMore = async () => {
    if (paginating.current || reading || logs === undefined) {
      return;
    }
    paginating.current = true;
    setPaging(true);
    setError('');
    const current = generation.current;
    try {
      const next = await port.logs(sessionId, taskId, logs.at(-1)?.seq);
      if (generation.current === current) {
        setLogs([...logs, ...next]);
      }
    } catch (failure) {
      if (generation.current === current) {
        setError(String(failure));
      }
    } finally {
      paginating.current = false;
      setPaging(false);
    }
  };

  if (!active) {
    return null;
  }
  return (
    <div data-external-logs={taskId} aria-busy={reading || paging}>
      {error === '' ? null : (
        <Alert
          type="error"
          showIcon
          title="执行日志读取失败"
          description={error}
          action={
            !paging ? (
              <WaitButton
                waiting={reading}
                onClick={() => {
                  setRevision((one) => one + 1);
                }}
              >
                重试读取日志
              </WaitButton>
            ) : undefined
          }
        />
      )}
      {logs === undefined && error === '' ? <WaitSkeleton label="正在读取执行日志" /> : null}
      {logs === undefined ? null : (
        <ExecutionLogTimeline
          logs={logs}
          provider={task.profile.provider}
          taskStatus={task.status}
          busy={paging}
          disabled={reading}
          {...(logs.length === 0 ? {} : { onLoadMore: () => void loadMore() })}
        />
      )}
    </div>
  );
}
