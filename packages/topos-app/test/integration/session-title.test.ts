import { describe, expect, it } from 'vitest';

import { sessionTitleOf, titledSessions } from '@/features/conversation/model/session-title.js';
import { type UiSession } from '@/features/conversation/model/session.js';
import { emptyTranscript } from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';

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
   * **它压过转录那一档。**
   *
   * 两者多数时候是同一句（都是第一句用户话），但**转录会残缺、日志不会**：
   * `replayHistory` 内存里有帧就不投影日志，于是刷新界面 / 重连之后拿到的转录可能
   * 只剩后半段（下面那一节把这个形态单独钉住）。这一档是从日志读的，不受那道闸影响。
   *
   * 转录那一档真正兜住的是**刚建的那条会话**：后台服务还没重新列过，`title` 此刻是空的。
   */
  it('压过转录那一档——转录会残缺，日志不会', () => {
    const listed: UiSession = { ...session('s1'), title: '日志里那句' };

    expect(sessionTitleOf(listed, userTurns('刚说的那句'))).toBe('日志里那句');
  });

  it('本地草稿排在它后面——草稿是还没发出去的那句，不是这条任务是什么', () => {
    const listed: UiSession = { ...session('s1', '本地草稿'), title: '日志里那句' };

    expect(sessionTitleOf(listed, emptyTranscript())).toBe('日志里那句');
  });
});

/**
 * **转录残缺时，后台服务那句要赢。**
 *
 * `replayHistory` 有一道闸：内存里有帧就不投影日志（`host.ts`，它自己记着这个口子）。
 * 于是有一种真实形态——会话是上一个后台服务进程里建的，今天重启后用户打开它（这一次
 * 走日志投影，转录完整）、又发了一句；随后刷新界面 / 开第二个窗口 / socket 重连，新
 * 监听器 attach 时内存里已经有帧，这道闸跳过日志投影，**这个客户端拿到的转录只剩今天
 * 那几轮**。
 *
 * 此时转录里的"第一句"是今天那句中间话，而后台服务给的才是这条任务真正的第一句。
 * 档序因此是 `title` 在前：它是从日志读的，不受这道闸影响。
 */
describe('转录只剩后半段时', () => {
  it('以后台服务给的那句为准，不拿中间话当标题', () => {
    const listed: UiSession = { ...session('s1'), title: '帮我把季度报告整理出来' };

    expect(sessionTitleOf(listed, userTurns('把第三章改成表格'))).toBe('帮我把季度报告整理出来');
  });

  /**
   * **刚建的那条会话仍然靠转录。** 它此刻没有 `title`——后台服务还没重新列过，或者
   * 日志里还没有 `user.message`。这一档正是为它留的，把 `title` 提到前面不影响它。
   */
  it('后台服务还没给标题时，用转录里那句', () => {
    expect(sessionTitleOf(session('s1'), userTurns('刚发出去的第一句'))).toBe('刚发出去的第一句');
  });
});

/*
 * **同一条任务、同一个标题，就得是同一个对象。**
 *
 * 侧栏的任务行是 `memo` 过的，靠的是 `session` 的身份。这一步每次渲染都现造一份
 * `{ ...session, preview }` 的话，任何一条会话的任何一帧都会让全部任务行重画——
 * 那正是「任务较多时整个 app 页面也卡」的一半根因（另一半见 `SidebarSessionRow`）。
 */
describe('派生结果的身份', () => {
  it('输入与标题都没变时，两次调用给出同一个对象', () => {
    const sessions = [session('s1'), session('s2', '整理周报')];
    const transcripts = { s1: userTurns('帮我改个 bug') };
    const first = titledSessions(sessions, transcripts);
    const second = titledSessions(sessions, { s1: userTurns('帮我改个 bug') });
    expect(second[0]).toBe(first[0]);
    expect(second[1]).toBe(first[1]);
  });

  it('标题变了就给新对象，界面才看得到变化', () => {
    const sessions = [session('s1')];
    const first = titledSessions(sessions, {});
    const second = titledSessions(sessions, { s1: userTurns('帮我改个 bug') });
    expect(second[0]).not.toBe(first[0]);
    expect(second[0]?.preview).toBe('帮我改个 bug');
  });
});
