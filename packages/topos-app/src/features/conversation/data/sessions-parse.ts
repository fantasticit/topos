import { type UiSession } from '@/features/conversation/model/session.js';
import { pendingRequestsOf } from '@/platform/host/contracts/pending-request.js';
import { asRows } from '@/shared/lib/parse-rows.js';
import type { SummonRef } from '@topos/core/protocol';

function summonOf(value: unknown): SummonRef | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { kind, id } = value as { kind?: unknown; id?: unknown };
  if ((kind !== 'expert' && kind !== 'team') || typeof id !== 'string' || id.trim() === '') {
    return undefined;
  }
  return { kind, id };
}

export function asSessions(value: unknown): UiSession[] {
  return asRows(value).flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as {
      sessionId?: unknown;
      hasExternalTasks?: unknown;
      workspaceId?: unknown;
      phase?: unknown;
      pendingRequests?: unknown;
      createdAt?: unknown;
      title?: unknown;
      assistantName?: unknown;
      assistantIcon?: unknown;
      summon?: unknown;
      engine?: { agent?: unknown; project?: unknown };
    };
    if (typeof item.sessionId !== 'string' || typeof item.workspaceId !== 'string') {
      return [];
    }
    const summon = summonOf(item.summon);
    return [
      {
        ...(typeof item.assistantName === 'string' && item.assistantName
          ? { assistantName: item.assistantName }
          : {}),
        ...(typeof item.assistantIcon === 'string' ? { assistantIcon: item.assistantIcon } : {}),
        sessionId: item.sessionId,
        ...(item.hasExternalTasks === true ? { hasExternalTasks: true } : {}),
        workspaceId: item.workspaceId,
        ...(typeof item.engine?.agent === 'string' && typeof item.engine.project === 'string'
          ? { engine: { agent: item.engine.agent, project: item.engine.project } }
          : {}),
        phase: typeof item.phase === 'string' ? (item.phase as UiSession['phase']) : 'idle',
        pendingRequests: pendingRequestsOf(item.pendingRequests),
        /*
         * **不是数字就当没有**，不拿 0 顶上：0 会把这条任务钉死在时间轴的开头，
         * 于是一条刚建的任务排到列表最下面——而那正是这一位要治的病。
         */
        ...(typeof item.createdAt === 'number' ? { createdAt: item.createdAt } : {}),
        /*
         * **空串当没有**：缺席的意思是"这条还没有标题"，界面据此摆占位文案；一个空串
         * 走下去会让侧栏那一行变成一片空白，而屏幕上没有任何东西说得出为什么。
         */
        ...(typeof item.title === 'string' && item.title !== '' ? { title: item.title } : {}),
        ...(summon === undefined ? {} : { summon }),
      },
    ];
  });
}

export function asSession(value: unknown): UiSession {
  const [first] = asSessions([value]);
  if (first === undefined) {
    throw new Error(
      '后台服务返回的会话数据格式无法识别。这通常是应用与后台服务版本不一致所致，请重启应用。',
    );
  }
  return first;
}
