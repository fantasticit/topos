import { Button } from 'antd';
import type { Turn } from '../types.js';
import type { CompanionPort } from './port.js';

export function ProcessDisclosure({ turn, port }: { turn: Turn; port: CompanionPort }) {
  return (
    <details>
      <summary>
        {turn.startedAt && turn.settledAt
          ? `已工作 ${Math.max(1, Math.round((turn.settledAt - turn.startedAt) / 1000))}s · `
          : ''}
        处理记录
      </summary>
      {turn.steps.map((step) => (
        <p key={step.inputId}>
          <span>{stepStatus(step.status)}</span>{' '}
          <Button size="small" onClick={() => void port.openSession(step.sessionId)}>
            查看执行记录
          </Button>
        </p>
      ))}
    </details>
  );
}

function stepStatus(status: string) {
  const labels: Record<string, string> = {
    completed: '已完成',
    failed: '执行失败',
    cancelled: '已停止',
    queued: '排队中',
    submitting: '提交中',
    running: '执行中',
    uncertain: '需要核对',
  };
  return labels[status] ?? '需要核对';
}
