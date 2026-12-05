import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { ComposerEditorHandle } from './ComposerEditor.js';
import type { RequestCall } from '@/shared/lib/request-call.js';
import { useTaskRequest } from '../tasks/task-session-context.js';

interface Route {
  revision: number;
  value: { enabled: boolean; profileIds: string[] };
}
/** 仅为当前空闲会话生成建议；作用域、历史、路由或草稿变化即撤销旧请求。 */
export function usePromptRecommendation(input: {
  editor: RefObject<ComposerEditorHandle | null>;
  ready: boolean;
  draft: string;
  locked: boolean;
  replacing: boolean;
  busy: boolean | undefined;
  placeholder: string | undefined;
}) {
  const available =
    input.ready &&
    input.draft === '' &&
    !input.locked &&
    !input.replacing &&
    !input.busy &&
    input.placeholder === undefined;
  const { runtime, session, call, active } = useTaskRequest();
  const workspaceId = session?.ref.workspaceId;
  const sessionId = session?.ref.sessionId;
  const phase = session?.phase;
  const history = useMemo(
    () => JSON.stringify(session?.rows.map(({ id, seq, text }) => [id, seq, text]) ?? []),
    [session?.rows],
  );
  const [revision, setRevision] = useState(0);
  const [suggestion, setSuggestion] = useState<{ scope: string; text: string }>();
  useEffect(
    () =>
      runtime.bridge?.subscribe((event) => {
        if (
          event.type === 'catalog' ||
          (event.type === 'task.history.changed' &&
            event.ref.workspaceId === workspaceId &&
            event.ref.sessionId === sessionId)
        ) {
          setRevision((value) => value + 1);
        }
      }),
    [runtime.bridge, workspaceId, sessionId],
  );
  const route = useRecommendationRoute(call, sessionId, revision);
  const enabled = route?.value?.enabled === true && route.value.profileIds.length > 0;
  const scope = JSON.stringify([workspaceId, sessionId, history, route?.revision, revision]);
  useEffect(() => {
    setSuggestion(undefined);
    if (
      !available ||
      !enabled ||
      phase !== 'idle' ||
      !workspaceId ||
      !sessionId ||
      history === '[]'
    ) {
      return;
    }
    let current = true;
    const requestId = crypto.randomUUID();
    void call('auxiliary.generate', {
      workspaceId,
      sessionId,
      purpose: 'prompt-recommendation',
      requestId,
    }).then(
      (raw) => {
        const result = raw as { status: string; result?: string };
        if (current && active() && result.status === 'completed' && result.result?.trim()) {
          setSuggestion({ scope, text: result.result.trim() });
        }
      },
      () => undefined,
    );
    return () => {
      current = false;
      void call('auxiliary.cancel', { requestId }).catch(() => undefined);
    };
  }, [available, enabled, phase, workspaceId, sessionId, history, scope, call, active]);
  const text =
    available && enabled && phase === 'idle' && suggestion?.scope === scope
      ? suggestion.text
      : undefined;
  return {
    text,
    onKey: (event: KeyboardEvent) => acceptSuggestion(event, input.editor.current, text),
  };
}
function acceptSuggestion(
  event: KeyboardEvent,
  editor: ComposerEditorHandle | null,
  text: string | undefined,
): boolean {
  if (
    event.key !== 'Tab' ||
    event.shiftKey ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.isComposing ||
    !text ||
    editor?.serialized() !== ''
  ) {
    return false;
  }
  event.preventDefault();
  editor.setText(text);
  editor.focus('end');
  return true;
}

function useRecommendationRoute(
  call: RequestCall,
  sessionId: string | undefined,
  revision: number,
) {
  const [route, setRoute] = useState<Route>();
  useEffect(() => {
    let current = true;
    setRoute(undefined);
    if (sessionId) {
      void call('auxiliary.route.get', { purpose: 'prompt-recommendation' }).then(
        (value) => {
          if (current) {
            setRoute(value as Route);
          }
        },
        () => undefined,
      );
    }
    return () => {
      current = false;
    };
  }, [call, sessionId, revision]);
  return route;
}
