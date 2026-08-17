import { describe, expect, it } from 'vitest';

import { sessionTitleOf, titledSessions } from '@/session-title.js';
import type { UiSession } from '@/app-state.js';
import { emptyTranscript, type TranscriptState } from '@/transcript-model.js';

const session = (id: string, preview?: string): UiSession => ({
  sessionId: id,
  workspaceId: 'w1',
  phase: 'idle',
  pendingRequests: [],
  ...(preview === undefined ? {} : { preview }),
});

function userTurns(...texts: string[]): TranscriptState {
  return {
    ...emptyTranscript(),
    rows: texts.map((text, index) => ({
      id: `u${index}`,
      kind: 'text' as const,
      frozen: true,
      role: 'user' as const,
      text,
      seq: index + 1,
    })),
  };
}

describe('任务列表标题', () => {
  it('有转录时用最新一条用户话，不用会话 id', () => {
    expect(
      sessionTitleOf(
        session('08fcce62-9835-447d-ad55-3157f5aa0001'),
        userTurns('第一问', '最新那句'),
      ),
    ).toBe('最新那句');
  });

  it('没有用户行时才退回 preview；再没有也不把会话 id 当标题', () => {
    expect(sessionTitleOf(session('s1', '本地草稿'), emptyTranscript())).toBe('本地草稿');
    const untitled = sessionTitleOf(session('s1'), emptyTranscript());
    expect(untitled).not.toBe('s1');
    expect(untitled.length).toBeGreaterThan(0);
    expect(sessionTitleOf(session('other-id'), emptyTranscript())).toBe(untitled);
  });

  it('titledSessions 把标题写回 preview，供侧栏画', () => {
    const titled = titledSessions([session('s1'), session('s2', '旧')], {
      s1: userTurns('帮我写一份报告'),
    });
    expect(titled.map((item) => item.preview)).toEqual(['帮我写一份报告', '旧']);
  });
});
