import { Suspense, useLayoutEffect, useReducer } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { dispatchEnvelope } from '@/app/bootstrap/envelope-priority.js';
import type { LiveAction } from '@/app/composition/live-state.js';
import type { AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';

afterEach(cleanup);

it('历史渲染尚未提交时，attach 就绪状态不能越过它显示空正文', async () => {
  let release!: () => void;
  let available = false;
  const suspended = new Promise<void>((resolve) => {
    release = () => {
      available = true;
      resolve();
    };
  });
  const commits: Array<{ frames: boolean; ready: boolean }> = [];
  let receive!: (envelope: AgentEnvelope) => void;
  function Fixture() {
    const [state, dispatch] = useReducer(
      (previous: { frames: boolean; ready: boolean }, action: LiveAction) => {
        if (action.type !== 'envelope') {
          return previous;
        }
        return {
          frames: previous.frames || action.envelope.type === 'frames',
          ready: previous.ready || action.envelope.type === 'status',
        };
      },
      { frames: false, ready: false },
    );
    receive = (envelope) => dispatchEnvelope(envelope, dispatch);
    useLayoutEffect(() => {
      commits.push(state);
    }, [state]);
    if (state.frames && !available) {
      throw suspended;
    }
    return <div data-ready={state.ready} />;
  }
  render(
    <Suspense fallback={null}>
      <Fixture />
    </Suspense>,
  );
  act(() => receive({ type: 'frames', sessionId: 's', replay: true, frames: [] }));
  act(() => receive({ type: 'status', sessionId: 's', phase: 'idle', pending: [] }));
  expect(commits.some((state) => state.ready && !state.frames)).toBe(false);
  await act(async () => release());
  expect(commits.at(-1)).toEqual({ frames: true, ready: true });
});
