import { Button } from '@topos/ui/controls.js';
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
      title="仅暂停后续自动交接，不会停止正在执行的任务"
      disabled={props.busy || props.port.connected?.() === false}
      onClick={() =>
        void props.perform(async () => {
          await pause(props.sessionId, props.task.id, !props.task.handoffsPaused);
          await props.refresh();
        })
      }
    >
      {props.task.handoffsPaused ? '恢复自动交接' : '暂停自动交接'}
    </Button>
  );
}
