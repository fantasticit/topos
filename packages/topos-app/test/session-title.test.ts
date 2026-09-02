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
  /**
   * **取第一句，不取最新那句。**
   *
   * 这条规格是被换掉的，不是被放宽的。从前取的是 `users.at(-1)`，而后台服务现在会在
   * `session.list` 里带上标题（日志第一句用户消息，见 `session-list-title.test.ts`）——
   * 两者并存时，同一张列表上打开过的那条按"最近说了什么"命名、没打开过的按"这条任务
   * 是什么"命名：用户每说一句侧栏就改一次名，重启之后它又跳回第一句。
   *
   * 挑第一句是因为标题回答的是**这条任务是干什么的**，那是它被建出来的理由。
   */
  it('有转录时用第一句用户话，不用会话 id', () => {
    expect(
      sessionTitleOf(
        session('08fcce62-9835-447d-ad55-3157f5aa0001'),
        userTurns('第一问', '最新那句'),
      ),
    ).toBe('第一问');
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

/**
 * **没打开过的那些任务也得有名字。**
 *
 * 界面从前给列表里每一条会话都 `attach`，于是每条都有转录，标题就从转录里取。订阅
 * 收窄到"用户打开的那一条"之后（`use-session-attach.ts`），其余那些没有转录了——
 * 整屏写的都是占位文案。答案改由后台服务在 `session.list` 里带上（第一句用户说的话），
 * 这一档就是它落到标题上的那一步。
 */
describe('后台服务给的标题', () => {
  it('没有转录时用它，而不是退到占位文案', () => {
    const listed: UiSession = { ...session('s1'), title: '帮我把季度报告整理出来' };

    expect(sessionTitleOf(listed, emptyTranscript())).toBe('帮我把季度报告整理出来');
  });

  /**
   * **转录仍然压过它。** 打开着的那条会话里，用户刚说的话比日志里那句旧的更贴近他
   * 眼前在做的事；而这一位存在的全部理由是"还没打开的那些"。
   */
  /**
   * 手上有转录时以转录为准。**两者本来就该是同一句**——都是第一句用户话；这一档真正
   * 兜住的是**刚建的那条会话**：用户刚发出第一句，后台服务还没重新列过，`title` 此刻
   * 是空的，而转录里那一句已经到了。
   */
  it('有转录时以转录为准', () => {
    const listed: UiSession = { ...session('s1'), title: '日志里那句' };

    expect(sessionTitleOf(listed, userTurns('刚说的那句'))).toBe('刚说的那句');
  });

  it('本地草稿排在它后面——草稿是还没发出去的那句，不是这条任务是什么', () => {
    const listed: UiSession = { ...session('s1', '本地草稿'), title: '日志里那句' };

    expect(sessionTitleOf(listed, emptyTranscript())).toBe('日志里那句');
  });
});
