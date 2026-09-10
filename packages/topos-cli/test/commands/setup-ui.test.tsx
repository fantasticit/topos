import os from 'node:os';
import path from 'node:path';
import type { ReactElement } from 'react';
import { expect, it, vi } from 'vitest';

import { SETUP_FIELDS, type SetupValues } from '@/commands/setup.js';

/**
 * 向导的生产挂载。
 *
 * 它自己不做校验，但它决定了三件用户看得见的事：**填满六格才落定**、
 * **填错的那一格不推进且把错误回灌给界面**、**放弃（Ctrl+C 卸载）落定成 undefined
 * 而不是半份配置**。第三条尤其要有人守：把它写成落定成已填的那部分，
 * 用户会得到一份写了一半的配置，而下一条命令才报错。
 *
 * ink 的 `render` 在这里被替身接管——真实现要摸 stdout 与 raw mode，
 * 而上面那三条与终端无关。替身只记住最后一次画出去的节点。
 */

const harness = vi.hoisted(() => {
  interface FakeInstance {
    node: unknown;
    unmounts: number;
    readonly exit: () => void;
    rerender(next: unknown): void;
    unmount(): void;
    waitUntilExit(): Promise<void>;
  }
  const created: FakeInstance[] = [];
  return { created };
});

vi.mock('ink', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    render: (node: unknown) => {
      let release!: () => void;
      const exited = new Promise<void>((resolve) => {
        release = () => resolve();
      });
      const instance = {
        node,
        unmounts: 0,
        exit: () => release(),
        rerender(next: unknown) {
          instance.node = next;
        },
        unmount() {
          instance.unmounts += 1;
        },
        waitUntilExit: () => exited,
      };
      harness.created.push(instance);
      return instance;
    },
  };
});

const { inkWizardRunner } = await import('@/commands/setup-ui.js');

const DEFAULTS: SetupValues = {
  userId: 'default-user',
  home: path.join(os.tmpdir(), 'topos-wizard-default'),
  workspaceId: 'default-space',
  baseUrl: 'http://127.0.0.1:11434/v1',
  apiKey: '',
  model: 'default-model',
};

function latest(): (typeof harness.created)[number] {
  const instance = harness.created.at(-1);
  if (instance === undefined) {
    throw new Error('向导没有挂载任何界面');
  }
  return instance;
}

function wizardProps(): {
  readonly index: number;
  readonly values: Readonly<Record<string, string>>;
  readonly error?: string;
  onSubmit(text: string): void;
} {
  return (latest().node as ReactElement).props as ReturnType<typeof wizardProps>;
}

const submit = (text: string): void => {
  wizardProps().onSubmit(text);
};

it('六格全部收满后，向导以收到的值落定并交还终端', async () => {
  const home = path.join(os.tmpdir(), 'topos-wizard-home');
  const pending = inkWizardRunner(SETUP_FIELDS, { defaults: DEFAULTS, ascii: true });

  submit('operator');
  submit(home);
  submit('research');
  submit('http://127.0.0.1:8080/v1');
  // 密钥留空：按缺省语义即"保持不变"，不该因此停在这一格。
  submit('');
  submit('claude-opus-4');

  await expect(pending).resolves.toEqual({
    userId: 'operator',
    home,
    workspaceId: 'research',
    baseUrl: 'http://127.0.0.1:8080/v1',
    apiKey: '',
    model: 'claude-opus-4',
  });
  expect(latest().unmounts).toBe(1);

  // 落定之后终端才退出（ink 卸载在前、`waitUntilExit` 在后）：这一次不算放弃，
  // 已经交还的值不得被改写，界面也不该再被动第二次。
  latest().exit();
  /*
   * **这里不再断 `pending` 的值。** 它在上一行之前就已经 settle，而 settled promise 的值
   * JS 保证改不了——`resolves.toMatchObject(...)` 在任何实现下都是绿的，复审实测过：
   * 删掉一次性落定闸门之后，红的是下面那条 `unmounts`，不是那条恒真的。
   *
   * 有区分力的就是下面那一条：**界面不被动第二次**。闸门去掉之后它会变成 2。
   * 为「落定只发生过一次」另加一个计数需要给产线代码开一个口——不值得为一条断言
   * 改产线形状，何况这一条已经把同一个缺陷照出来了。
   *
   * **`await pending` 不是在断言，是在让位。** `exit()` 只是让 `exited` 落定，
   * 而 `waitUntilExit().then(() => finish(undefined))` 的回调此刻还排在微任务队列里；
   * 不让位的话下一行就在同一个同步段跑完，`unmounts` 当然还是 1——**变异会活下来**。
   * 这一点是复审实测出来的：先前那行恒真断言的 `await` 才是承重的那一半，
   * 我把它连同断言一起删掉了，于是「一次性落定闸门」在这个包里一度无人守。
   */
  await pending;
  expect(latest().unmounts).toBe(1);
});

it('填错的一格停在原地并把失败原因回灌给界面，改对后才前进', async () => {
  const pending = inkWizardRunner(SETUP_FIELDS, { defaults: DEFAULTS, ascii: true });
  try {
    submit('bad/segment');
    expect(wizardProps().index).toBe(0);
    expect(wizardProps().error).not.toBe(undefined);

    submit('operator');
    expect(wizardProps().index).toBe(1);
    expect(wizardProps().error).toBe(undefined);
    expect(wizardProps().values.userId).toBe('operator');
  } finally {
    latest().exit();
    await pending;
  }
});

it('中途放弃时落定成"没有配置"，而不是已经填过的那半份', async () => {
  const pending = inkWizardRunner(SETUP_FIELDS, { defaults: DEFAULTS, ascii: true });
  submit('operator');
  submit(path.join(os.tmpdir(), 'topos-wizard-abandoned'));

  latest().exit();

  await expect(pending).resolves.toBe(undefined);
});
