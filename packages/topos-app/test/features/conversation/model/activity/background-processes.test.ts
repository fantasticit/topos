/**
 * 后台进程那一节的派生层。
 *
 * 这一层回答的全部问题是「摆哪几条、什么顺序、各自是什么状态、哪几条能停」。
 * 措辞与色值都不在这里编——前者取自 `@topos/ui` 的那张表，后者由 `data-tone` 落。
 *
 * **断言一律落在结构与判据上**，不落在具体写了哪几个字：把某一档的词从「已收走」改成
 * 「已停止」是一次正常的措辞改进，不该让任何一条用例变红。
 */
import { describe, expect, it } from 'vitest';

import {
  backgroundProcessViewOf,
  SETTLED_LIMIT,
  type BackgroundProcessSnapshot,
} from '@/features/conversation/model/activity/background-processes.js';

const NOW = 1_700_000_000_000;

function snap(over: Partial<BackgroundProcessSnapshot> = {}): BackgroundProcessSnapshot {
  return {
    id: 'bg_1',
    command: 'pnpm dev',
    status: 'running',
    startedAt: NOW - 60_000,
    ...over,
  };
}

describe('后台进程那一节摆什么', () => {
  it('一条都没有时，这一节一条都不摆——由调用方据此整节不渲染', () => {
    const view = backgroundProcessViewOf([], NOW);

    expect(view.items).toEqual([]);
    expect(view.runningCount).toBe(0);
  });

  it('运行中的排在终态前面，各自内部按起始时刻从新到旧', () => {
    const view = backgroundProcessViewOf(
      [
        snap({ id: 'a', status: 'exited', startedAt: NOW - 10_000 }),
        snap({ id: 'b', status: 'running', startedAt: NOW - 300_000 }),
        snap({ id: 'c', status: 'running', startedAt: NOW - 20_000 }),
      ],
      NOW,
    );

    expect(view.items.map((one) => one.id)).toEqual(['c', 'b', 'a']);
  });

  it('计数只数运行中的那几条——它回答的是「现在有几个进程在占着这台机器」', () => {
    const view = backgroundProcessViewOf(
      [
        snap({ id: 'a', status: 'running' }),
        snap({ id: 'b', status: 'exited' }),
        snap({ id: 'c', status: 'killed' }),
      ],
      NOW,
    );

    expect(view.runningCount).toBe(1);
  });

  it('终态最多摆几条由一处说了算，被省略的要数得出来', () => {
    const settled = Array.from({ length: SETTLED_LIMIT + 2 }, (_, at) =>
      snap({ id: `s${String(at)}`, status: 'exited', startedAt: NOW - at * 1_000 }),
    );

    const view = backgroundProcessViewOf(settled, NOW);

    expect(view.items).toHaveLength(SETTLED_LIMIT);
    expect(view.hiddenSettled).toBe(2);
  });

  it('运行中的一条都不省——它们正是用户要处置的那些', () => {
    const running = Array.from({ length: SETTLED_LIMIT + 5 }, (_, at) =>
      snap({ id: `r${String(at)}`, status: 'running', startedAt: NOW - at * 1_000 }),
    );

    const view = backgroundProcessViewOf(running, NOW);

    expect(view.items).toHaveLength(SETTLED_LIMIT + 5);
    expect(view.hiddenSettled).toBe(0);
  });

  it('只有运行中的那几条能停——终态的按钮点了什么都不会发生', () => {
    const view = backgroundProcessViewOf(
      [
        snap({ id: 'a', status: 'running' }),
        snap({ id: 'b', status: 'exited' }),
        snap({ id: 'c', status: 'killed' }),
        snap({ id: 'd', status: 'failed' }),
      ],
      NOW,
    );

    expect(view.items.filter((one) => one.running).map((one) => one.id)).toEqual(['a']);
  });

  it('命令原样带过来，一个字都不改写', () => {
    const command = 'pnpm --filter @topos/app dev --host 127.0.0.1 --port 5173';

    const view = backgroundProcessViewOf([snap({ command })], NOW);

    expect(view.items[0]?.command).toBe(command);
  });

  it('运行中的那几条说得出已经跑了多久——「空转」这个判断全靠它', () => {
    const view = backgroundProcessViewOf(
      [snap({ status: 'running', startedAt: NOW - 3 * 3_600_000 })],
      NOW,
    );

    expect(view.items[0]?.elapsedText).toBeTypeOf('string');
    // 判据是"它随已经跑了多久而变"，不是它写成什么样。
    const later = backgroundProcessViewOf(
      [snap({ status: 'running', startedAt: NOW - 3 * 3_600_000 })],
      NOW + 7_200_000,
    );
    expect(later.items[0]?.elapsedText).not.toBe(view.items[0]?.elapsedText);
  });

  it('终态的那几条不摆耗时——注册表没有记它什么时候收的场，算出来的数是假的', () => {
    const view = backgroundProcessViewOf([snap({ status: 'exited', exitCode: 0 })], NOW);

    expect(view.items[0]?.elapsedText).toBeUndefined();
  });

  it('退出码有就带上，没有就不摆一个空格子', () => {
    const withCode = backgroundProcessViewOf([snap({ status: 'exited', exitCode: 3 })], NOW);
    const withoutCode = backgroundProcessViewOf([snap({ status: 'exited' })], NOW);

    expect(withCode.items[0]?.exitCode).toBe(3);
    expect(withoutCode.items[0]?.exitCode).toBeUndefined();
  });

  it('被信号杀掉时退出码线上是 null——那不是「退出码 null」，而是没有退出码', () => {
    const view = backgroundProcessViewOf([snap({ status: 'killed', exitCode: null })], NOW);

    expect(view.items[0]?.exitCode).toBeUndefined();
  });

  it('收场原因只在出错那一档摆：别的档它只是把状态词再说一遍', () => {
    const failed = backgroundProcessViewOf(
      [snap({ status: 'failed', reason: '进程没能启动：ENOENT' })],
      NOW,
    );
    const killed = backgroundProcessViewOf([snap({ status: 'killed', reason: '已被收走' })], NOW);

    expect(failed.items[0]?.reason).toBe('进程没能启动：ENOENT');
    expect(killed.items[0]?.reason).toBeUndefined();
  });

  it('状态词与色调读同一个值，认不出的那一档也要各给一个，不能整条掉队', () => {
    const view = backgroundProcessViewOf([snap({ id: 'x', status: 'paused' })], NOW);

    expect(view.items.map((one) => one.id)).toEqual(['x']);
    expect(view.items[0]?.statusLabel).toBeTypeOf('string');
    expect(view.items[0]?.tone).toBeTypeOf('string');
    // 认不出的不算运行中：判据只有一处，而那一处说不出它在跑。
    expect(view.items[0]?.running).toBe(false);
  });
});
