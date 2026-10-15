import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import { WorkspaceMonitor } from './WorkspaceMonitor.js';

/**
 * 「任务监控」页签里的「Agent 运行」分区正文（design §23.15 S-APP-11b）：本会话有外部任务才有内容。
 * 浮动的「Agent 运行」入口随迁移删除（用户裁决，2026-10-08）。
 */
export function ExternalTasks(props: {
  port: ExternalAgentPort;
  tasks: readonly ExternalTaskView[];
  sessionId: string;
  onOpen: (sessionId: string) => void;
  onInspect: (sessionId: string, taskId: string) => void;
}) {
  const currentTasks = props.tasks.filter((task) => task.ownerSessionId === props.sessionId);
  if (!currentTasks.length) {
    return null;
  }
  return (
    <WorkspaceMonitor
      port={props.port}
      tasks={props.tasks}
      sessionId={props.sessionId}
      onOpen={props.onOpen}
      onInspect={props.onInspect}
    />
  );
}
