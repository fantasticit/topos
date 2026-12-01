import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import {
  TaskSessionContext,
  useTaskRequest,
  type TaskSessionPort,
} from '@/features/conversation/ui/tasks/task-session-context.js';
afterEach(cleanup);
it('保留子树后会话请求按代次失效，全局请求不随查看任务失效', () => {
  let request: ReturnType<typeof useTaskRequest>;
  let connection: ReturnType<typeof useTaskRequest>;
  function Probe() {
    request = useTaskRequest();
    connection = useTaskRequest('connection');
    return null;
  }
  const surface = (sessionId: string) => (
    <TaskSessionContext.Provider
      value={
        {
          ref: { workspaceId: 'w', sessionId },
        } as TaskSessionPort
      }
    >
      <Probe />
    </TaskSessionContext.Provider>
  );
  const view = render(surface('a'));
  const first = request!;
  const global = connection!;
  expect(first.active()).toBe(true);
  view.rerender(surface('b'));
  expect(first.active()).toBe(false);
  expect(request!.active()).toBe(true);
  expect(global.active()).toBe(true);
  view.rerender(surface('a'));
  expect(first.active()).toBe(false);
  expect(request!.active()).toBe(true);
  view.unmount();
  expect(global.active()).toBe(false);
  expect(request!.active()).toBe(false);
});
