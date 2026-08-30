/**
 * 插件斜杠命令在桌面端的**通道**：提交路径上把命令拦下来，不发给模型。
 *
 * 这条通道此前不存在——`AppComposer` 的提交分支从来不调 `resolveSlash`，全仓只有
 * `skillCapsuleOf` 与用例引它。所以这份用例守的不是一个分支，是一整条路：
 *
 *  1. `send` 命令：发出去的是**展开后的正文**，命令本身不进模型历史；
 *  2. `insert` 命令：**一个字都不发**，只把正文填进输入框；
 *  3. 未注册的斜杠输入：**照原样发出去**，不许被静默吞掉（`repl/commands.ts` 的铁律）；
 *  4. 历史渲染**与当时的命令表无关**：同一条历史在装 / 不装某插件时长得一样。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { registerCommands, disposeCommands } from '@/../test/fixtures/composer-commands.js';
import { AppComposer } from '@/AppComposer.js';
import { UserMessage } from '@/UserMessage.js';
import type { SlashCommand } from '@/slash.js';

afterEach(() => {
  cleanup();
  disposeCommands();
});

const deploy: SlashCommand = {
  name: 'deploy',
  summary: '将当前分支发布到指定环境',
  argHint: '<环境>',
  action: { kind: 'send', template: '将当前分支发布到 {args} 环境' },
};

const brief: SlashCommand = {
  name: 'brief',
  summary: '起草一份简报',
  action: { kind: 'insert', template: '请基于以下要点起草简报：' },
};

/** 透传型命令：不带参数敲它，`{args}` 代入空串，整条模板展开成空。 */
const echo: SlashCommand = {
  name: 'echo',
  summary: '把这段话原样交给模型',
  action: { kind: 'send', template: '{args}' },
};

const stub: SlashCommand = {
  name: 'stub',
  summary: '填一段模板进输入框',
  action: { kind: 'insert', template: '{args}' },
};

function mount(options: {
  commands?: readonly SlashCommand[];
  assets?: readonly { kind: 'skill'; id: string; workspaceId: string }[];
  sent: string[];
}): void {
  if (options.assets !== undefined) {
    registerCommands(options.assets);
  }
  render(
    <AppComposer
      workspaceId="w1"
      sandboxMode="workspace-write"
      placement="launchpad"
      dispatch={() => undefined}
      commands={options.commands ?? []}
      reservedCommandNames={options.assets?.map((asset) => asset.id)}
      onSend={(payload) => options.sent.push(payload.text)}
    />,
  );
}

/** 表单真正会提交的那一格。**读的是它而不是编辑器**：提交路径读的就是这一格。 */
function hiddenText(): string {
  return (document.querySelector('[name="text"]') as HTMLInputElement | null)?.value ?? '';
}

async function typeComposer(
  user: ReturnType<typeof userEvent.setup>,
  text: string,
): Promise<HTMLElement> {
  const started = Date.now();
  let node: HTMLElement | null = null;
  while (Date.now() - started <= 5_000) {
    node = document.querySelector('[data-composer-input]');
    if (node !== null) {
      break;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
  if (node === null) {
    throw new Error('composer input missing');
  }
  node.focus();
  await user.keyboard(text);
  return node;
}

describe('提交路径上的命令拦截', () => {
  it('send 命令：发出去的是展开后的正文，命令本身没进去', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    mount({ commands: [deploy], sent });
    await typeComposer(user, '/deploy prod');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => {
      expect(sent).toEqual(['将当前分支发布到 prod 环境']);
    });
  });

  it('insert 命令：一个字都不发，正文落进输入框', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    mount({ commands: [brief], sent });
    await typeComposer(user, '/brief 要点一');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => {
      expect(hiddenText()).toBe('请基于以下要点起草简报： 要点一');
    });
    expect(sent).toEqual([]);
  });

  it('未注册的斜杠输入照原样发出去', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    mount({ commands: [deploy], sent });
    await typeComposer(user, '/nothing here');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => {
      expect(sent).toEqual(['/nothing here']);
    });
  });

  /**
   * **展开成空串时，用户刚敲完的那一句不许被吞掉。**
   *
   * 这是整条通道上最坏的一种坏法，且两条动作各坏各的：`send` 会把 `text: ''` 交给
   * `onSend`——**一条空消息发给了模型，而他敲的字没了**；`insert` 会让 ProseMirror
   * 抛 `RangeError: Empty text nodes are not allowed`，tiptap 内部接住之后**什么都
   * 没发生**，输入框原样留着，唯一的痕迹是一行控制台告警。
   *
   * 断言落在 `sent` 上而不是"有没有抛错"：前者对着"送出去一条空消息"是有区分力的。
   */
  it('展开成空串的 send 命令：发出去的是他敲的那一行，不是一条空消息', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    mount({ commands: [echo], sent });
    await typeComposer(user, '/echo ');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => {
      expect(sent).toEqual(['/echo ']);
    });
  });

  it('展开成空串的 insert 命令：同样发出去，输入框不会卡在原地', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    mount({ commands: [stub], sent });
    /*
     * 末尾那个空格不是排版：`slashNeedle` 一见空白才收清单，不带它的话 Meta+Enter
     * 落在清单的"选中这一条"上，根本走不到提交路径。
     */
    await typeComposer(user, '/stub ');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => {
      expect(sent).toEqual(['/stub ']);
    });
  });

  /**
   * 撞名裁决：**技能是用户自己装的，优先级更高**。同名时命令整条不装，于是那一句
   * 落回既有的技能那条路——按普通输入发出去。
   */
  it('与已安装技能同名的命令不拦截', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    mount({
      commands: [deploy],
      assets: [{ kind: 'skill', id: 'deploy', workspaceId: 'w1' }],
      sent,
    });
    await typeComposer(user, '/deploy prod');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => {
      expect(sent).toEqual(['/deploy prod']);
    });
  });
});

describe('/ 清单里的命令一档', () => {
  it('撞名的那条命令在清单上也不出现，同名技能照旧出现', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    mount({
      commands: [deploy],
      assets: [{ kind: 'skill', id: 'deploy', workspaceId: 'w1' }],
      sent,
    });
    await typeComposer(user, '/');
    expect([
      document.querySelector('[data-slash-section="commands"]'),
      document.querySelector('[data-command-id="deploy"]'),
    ]).toEqual([null, expect.anything()]);
  });

  it('选中一条命令只把它填进输入框，不发送', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    mount({ commands: [deploy], sent });
    await typeComposer(user, '/dep');
    const row = document.querySelector(
      '[data-slash-section="commands"] [data-asset-id="deploy"]',
    ) as HTMLElement;
    await user.click(row);
    await waitFor(() => {
      expect(hiddenText()).toBe('/deploy ');
    });
    expect(sent).toEqual([]);
  });
});

describe('历史渲染与命令表无关', () => {
  /**
   * 转录里那条历史消息与输入框在**同一屏**上：输入框认得 `/deploy` 是命令，而历史
   * 里那一句仍要按「未注册即技能」渲染成技能芯片。两者一旦共用一张表，同一条历史在
   * 装 / 不装某插件时就会渲染成两样，且不会有任何一处报错。
   */
  it('装着同名命令时，历史里的 /deploy prod 仍是技能芯片', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    render(<UserMessage text="/deploy prod" />);
    mount({ commands: [deploy], sent });
    await typeComposer(user, '/deploy prod');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => {
      expect(sent).toEqual(['将当前分支发布到 prod 环境']);
    });
    expect(
      document.querySelector('[data-mention-kind="skill"][data-mention-id="deploy"]'),
    ).not.toBeNull();
  });
});
