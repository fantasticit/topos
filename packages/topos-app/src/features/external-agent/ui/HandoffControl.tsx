import { Button } from 'antd';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';

export function HandoffControl(props: {
  port: ExternalAgentPort;
  task: ExternalTaskView;
  sessionId: string;
  busy: boolean;
  perform: (action: () => Promise<void>) => Promise<void>;
  refresh: () => void | Promise<void>;
}) {
  const pause = props.port.pauseHandoffs;
  if (!pause) {
    return null;
  }
  return (
    <Button
      disabled={props.busy || props.port.connected?.() === false}
      onClick={() =>
        void props.perform(async () => {
          await pause(props.sessionId, props.task.id, !props.task.handoffsPaused);
          await props.refresh();
        })
      }
    >
      {props.task.handoffsPaused ? '恢复交接' : '暂停交接'}
    </Button>
  );
}
