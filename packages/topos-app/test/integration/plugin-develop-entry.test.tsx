/**
 * **「开发插件」这个入口。**
 *
 * 它不是一个跳转到文档的链接：点下去要把 `create-topos-plugin` 那份技能**选进
 * 对话框**，然后由 AI 照着它把插件写出来。走的是已有的技能选择那条路
 * （`placeMention` → 编辑器插一个 `skill` 芯片），不另造一条。
 *
 * 三条判据：
 *
 *  1. 点它交出去的是**那一份技能的标识**，不是一句提示语——提示语会被用户改掉，
 *     而技能是靠标识装载的。
 *  2. 点完之后**离开插件页**，落到有输入框的那一屏。停在插件页上的话，用户看不见
 *     自己刚刚选中了什么，只会再点一次。
 *  3. 芯片真的进了编辑器，且**只进一次**——重复插入会让同一份技能被装载两遍。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { PLUGIN_DEV_SKILL } from '@/features/capabilities/data/plugin-dev.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';

afterEach(() => {
  cleanup();
});

describe('选中一份技能到对话框', () => {
  it('还没有会话时落到起始页——那一屏有输入框，插件页没有', () => {
    const next = reduceApp(initialState(), { type: 'compose-skill', skill: PLUGIN_DEV_SKILL });

    expect([next.route, next.pendingSkill]).toEqual(['launchpad', PLUGIN_DEV_SKILL]);
  });

  it('已经在一条会话里时落回转录，而不是把人踢回起始页', () => {
    const state = { ...initialState(), currentSessionId: 's1', route: 'connectors' as const };

    expect(reduceApp(state, { type: 'compose-skill', skill: PLUGIN_DEV_SKILL }).route).toBe(
      'transcript',
    );
  });

  it('消费掉之后那一格清空——不清空的话每次重渲染都会再插一枚芯片', () => {
    const state = { ...initialState(), pendingSkill: PLUGIN_DEV_SKILL };

    expect(reduceApp(state, { type: 'compose-skill', skill: '' }).pendingSkill).toBe('');
  });
});

describe('输入框接住那一份技能', () => {
  it('挂着待插技能时编辑器里出现它的芯片，并回报已经消费', async () => {
    const dispatch = vi.fn();
    render(
      <AppComposer
        workspaceId="w1"
        sandboxMode="workspace-write"
        placement="launchpad"
        dispatch={dispatch}
        pendingSkill={PLUGIN_DEV_SKILL}
      />,
    );

    await vi.waitFor(() => {
      expect(document.querySelector(`[data-mention-id="${PLUGIN_DEV_SKILL}"]`)).not.toBeNull();
    });
    expect(dispatch.mock.calls).toEqual([[{ type: 'compose-skill', skill: '' }]]);
  });

  it('没有待插技能时一枚芯片都不插', () => {
    const dispatch = vi.fn();
    render(
      <AppComposer
        workspaceId="w1"
        sandboxMode="workspace-write"
        placement="launchpad"
        dispatch={dispatch}
      />,
    );

    expect(document.querySelectorAll('[data-mention-kind="skill"]').length).toBe(0);
    expect(dispatch.mock.calls).toEqual([]);
  });
});

/**
 * **两处字面量必须指同一份东西。**
 *
 * 按钮交出去的是一个标识，而真正被装载的是包自带技能目录里的那个目录名。改了一边
 * 没改另一边的后果是：按钮照常摆着，点下去插进一枚芯片，而那枚芯片装载不到任何
 * 东西——模型只会当它不存在，**没有任何一处报错**。
 */
describe('那份技能真的存在', () => {
  it('包自带技能目录里有它，且 frontmatter 里的 name 与按钮交出去的标识逐字相同', async () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const body = await readFile(
      path.resolve(
        here,
        '..',
        '..',
        '..',
        'topos-plugin-skill',
        'assets',
        'skills',
        PLUGIN_DEV_SKILL,
        'SKILL.md',
      ),
      'utf8',
    );

    expect(body).toContain(`name: ${PLUGIN_DEV_SKILL}`);
    expect(body).toMatch(/\ndescription: \S/);
  });
});
