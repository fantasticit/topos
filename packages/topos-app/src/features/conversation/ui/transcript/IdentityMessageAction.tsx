import { useState } from 'react';
import { Button } from 'antd';
import { MessageCircle } from '@topos/ui/icons.js';
import { useSessionIdentity } from '../session-presentation-context.js';
import { useTaskRuntime } from '../tasks/TaskRuntime.js';

/** 消息动作由身份所有者声明；平台只验证目标会话并使用通用导航。 */
export function IdentityMessageAction({
  messageId,
  text,
}: {
  messageId: string;
  text: () => string;
}) {
  const action = useSessionIdentity()?.messageAction;
  const runtime = useTaskRuntime();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!action || !runtime.bridge) {
    return null;
  }
  return (
    <>
      <Button
        type="text"
        aria-label={action.title}
        disabled={busy}
        icon={<MessageCircle size={14} />}
        onClick={() => {
          setBusy(true);
          setError('');
          void runtime
            .bridge!.call('plugin.call', {
              pluginId: action.pluginId,
              method: action.method,
              params: {
                ...action.input,
                workspaceId: runtime.workspaceId,
                messageId,
                text: text().slice(0, 16384),
              },
            })
            .then(async (raw) => {
              const result = raw as { sessionId?: unknown; workspaceId?: unknown };
              if (
                typeof result.sessionId !== 'string' ||
                result.workspaceId !== runtime.workspaceId
              ) {
                throw new Error('invalid target');
              }
              await runtime.bridge!.call('session.resolve', {
                workspaceId: runtime.workspaceId,
                sessionId: result.sessionId,
              });
              runtime.open(runtime.workspaceId, result.sessionId);
            })
            .catch(() => setError('无法打开，请重试或重新打开对话。'))
            .finally(() => setBusy(false));
        }}
      />
      {error ? <span role="alert">{error}</span> : null}
    </>
  );
}
