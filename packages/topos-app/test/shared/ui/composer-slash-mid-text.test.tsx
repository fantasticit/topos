import { createAvatarSource } from '@/platform/host/avatar-source.js';
/**
 * **正文后面敲 `/` 同样要唤得起清单。**
 *
 * ## 实测的坏形态
 *
 * 输入框里已经有字（"adsds "），再敲 `/`，清单一动不动。根因是 `slashNeedle` 的判据
 * 是 `draft.startsWith('/')` 且全文不许有空白——**`/` 只在整条草稿的开头才算数**。
 * 而同一个输入框里的 `@` 从来就支持词中触发，两个触发字符在同一格里行为不一样，
 * 用户只会以为技能与专家这条路坏了。
 *
 * ## 这份用例守的三件事
 *
 * 判据一律落在装起来的输入框上，而不是 `slashNeedle` 那个纯函数上（那一层另有用例）：
 * 针认出来了、清单也画出来了，插入那一步照样可能把用户的正文吃掉——中间隔着
 * `insertMention` 怎么定位那根针、以及命令那一档该不该列，两处各能独立地错。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { slashPicks } from '@/features/skill-catalog/model/slash-picker.js';
import type { SlashCommand } from '@/shared/lib/slash.js';
import { AgentAvatarProvider } from '@/shared/ui/AgentAvatar.js';

afterEach(() => {
  cleanup();
});

const deploy: SlashCommand = {
  name: 'deploy',
  summary: '发布当前分支',
  argHint: '<环境>',
  action: { kind: 'send', template: '将当前分支发布到 {args} 环境' },
};

function mount(sent: string[]): void {
  render(
    <AppComposer
      workspaceId="w1"
      sandboxMode="workspace-write"
      placement="launchpad"
      dispatch={() => undefined}
      assets={[{ kind: 'skill', id: 'research', workspaceId: 'w1' }]}
      commands={[deploy]}
      onSend={(payload) => sent.push(payload.text)}
    />,
  );
}

async function composerInput(): Promise<HTMLElement> {
  const started = Date.now();
  while (Date.now() - started <= 5_000) {
    const node = document.querySelector('[data-composer-input]') as HTMLElement | null;
    if (node !== null) {
      return node;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
  throw new Error('composer input missing');
}

/**
 * **`/` 那个面板上也要有脸。**
 *
 * 它此前没有，而且不是漏接了一处——`/` 走的是 `SlashPicker`，与召唤那个下拉
 * （`SummonPicker`）是**两个组件**；只按名字接了后者的话，屏幕上「召唤面板有头像、
 * `/` 里没有」，而两处列的是同一批人。
 */
describe('/ 面板上的头像', () => {
  it('召唤那一档带着卡上的头像引用，其余档不带', async () => {
    const card = {
      kind: 'expert' as const,
      id: 'ui-designer',
      lead: 'ui-designer',
      members: [],
      skills: [],
      source: 'package' as const,
      avatar: 'avatars/expert.png',
    };
    const picks = slashPicks({
      skills: [{ kind: 'skill', id: 'research', workspaceId: 'w1' }],
      experts: [],
      summonExperts: [card],
      needle: '',
    });

    const summoned = picks.find((one) => one.kind === 'summon-expert');
    expect(summoned?.avatar).toEqual({ id: 'ui-designer', path: 'avatars/expert.png' });
    // 技能那一行没有脸，也**不许**顺手按名去查：技能名与专家名是两个命名空间。
    expect(picks.find((one) => one.kind === 'skill')?.avatar).toBeUndefined();
  });

  it('面板真的把那张脸画出来了，而不是只把引用算了出来', async () => {
    const user = userEvent.setup();
    render(
      <AgentAvatarProvider
        source={createAvatarSource({
          call: async () => ({ mediaType: 'image/png', bytes: 'iVBORw0KGgo=' }),
        } as never)}
      >
        <AppComposer
          workspaceId="w1"
          sandboxMode="workspace-write"
          placement="launchpad"
          dispatch={() => undefined}
          assets={[]}
          summon={{
            experts: [
              {
                kind: 'expert',
                id: 'ui-designer',
                lead: 'ui-designer',
                members: [],
                skills: [],
                source: 'package',
                avatar: 'avatars/expert.png',
              },
            ],
            teams: [],
            summoned: null,
          }}
          onSend={() => undefined}
        />
      </AgentAvatarProvider>,
    );
    const input = await composerInput();
    await user.click(input);
    await user.keyboard('/');

    await waitFor(() => {
      expect(
        document.querySelector('[data-slash-menu] [data-agent-avatar="image"]'),
      ).not.toBeNull();
    });
  });
});

describe('正文后面的 /', () => {
  it('已经有文字时敲 /，清单照样出来', async () => {
    const user = userEvent.setup();
    mount([]);
    const input = await composerInput();
    await user.click(input);
    await user.keyboard('adsds /');

    await waitFor(() => {
      expect(document.querySelector('[data-slash-menu]')).not.toBeNull();
    });
    expect(document.querySelector('[data-asset-id="research"]')).not.toBeNull();
  });

  /**
   * **选中之后，前面那段字一个不少，那根针整个不见。**
   *
   * 少了后半条，输入框里会留下 `adsds /re` 加一枚芯片——那三个字符会原样发给模型。
   */
  it('选中一项，前面的正文留着，针被整枚吃掉', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    mount(sent);
    const input = await composerInput();
    await user.click(input);
    await user.keyboard('adsds /re');
    await waitFor(() => {
      expect(document.querySelector('[data-asset-id="research"]')).not.toBeNull();
    });
    await user.click(document.querySelector('[data-asset-id="research"]')!);

    await waitFor(() => {
      expect(document.querySelector('[data-mention-kind="skill"]')).not.toBeNull();
    });
    await user.click(document.querySelector('[data-composer-send="send"]')!);
    expect(sent[0]).toBe('adsds @skill{research}');
  });

  /**
   * **命令那一档只在行首列。**
   *
   * 命令是在提交那一下被拦的，而 `resolveSlash` 要求整行以 `/` 开头——`adsds /deploy`
   * 是一句普通消息。列出来的话，用户选中它会走 `setText('/deploy ')` 把整条草稿换掉：
   * 他前面写的字没了，而屏幕上没有一处说明为什么。
   *
   * 两半必须都在：只断言"正文后面列不出"的话，一个把命令整档删掉的实现照样全绿。
   */
  it('行首的 / 列得出命令，正文后面的 / 列不出', async () => {
    const user = userEvent.setup();
    mount([]);
    const input = await composerInput();
    await user.click(input);

    await user.keyboard('/dep');
    await waitFor(() => {
      expect(document.querySelector('[data-slash-section="commands"]')).not.toBeNull();
    });

    await user.keyboard('{Backspace}{Backspace}{Backspace}{Backspace}');
    await user.keyboard('adsds /dep');
    await waitFor(() => {
      expect(document.querySelector('[data-slash-menu]')).not.toBeNull();
    });
    expect(document.querySelector('[data-slash-section="commands"]')).toBeNull();
  });
});
