/**
 * **被撑成整张卡的那几颗 antd 文本按钮，必须挂着 `data-card-surface`。**
 *
 * 这是 `ui-material.css` 的
 * `:root .ant-btn-text[data-card-surface]:not(:disabled):not(.ant-btn-disabled):hover`
 * 读的那个接缝——没有它，文本按钮那一档 hover 弱底就会落在整张卡上，指针扫过时
 * 标题、描述、图标一起被压低一档（`rules/ux-design-principles.md` §2.3）。
 *
 * **这一条守的是接缝有没有接上，不是层叠的胜负。**
 * 谁也删不掉的那半边是 CSS：把 `ui-material.css` 里那条例外整段删掉，这条用例
 * 一个字都不会红——层叠只有真浏览器算得出来，而 jsdom 不算层叠（实测记在下面的
 * 交回说明里）。真正的判据是那次量到的数：hover 前后
 * `getComputedStyle(button).backgroundColor` 必须相等。
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { type ConnectorPort } from '@/features/connectors/model/connector-port';
import type { ConnectorDefinition } from '@/features/connectors/model/connector-types';
import { ConnectorCenter } from '@/features/connectors/ui/ConnectorCenter';
import { SkillCards } from '@/features/skill-catalog/ui/SkillCards';

afterEach(cleanup);

it('技能卡的正文按钮带着卡片面标记', () => {
  render(<SkillCards items={[{ name: 'demo', displayName: '示例技能' }]} onOpen={vi.fn()} />);
  const detail = screen.getByRole('button', { name: '查看示例技能' });
  expect(detail.getAttribute('data-card-surface')).toBe('true');
  // 同一张卡上那颗小的「使用」按钮是真的按钮，它**应该**吃那一档 hover 底。
  const use = document.querySelector('[data-use-skill]');
  expect(use?.getAttribute('data-card-surface') ?? null).toBeNull();
});

it('连接器目录卡带着卡片面标记', async () => {
  const definition: ConnectorDefinition = {
    id: 'demo',
    name: '示例连接器',
    description: '把外部消息接进任务。',
    auth: 'credentials',
    capabilities: {
      receiveTasks: true,
      reply: true,
      sendProactive: 'supported',
      groups: false,
    },
  };
  const port: ConnectorPort = {
    load: vi.fn().mockResolvedValue({
      catalog: [definition],
      connections: [],
      bindings: [],
      deliveries: [],
      workspaces: [],
    }),
    begin: vi.fn(),
    poll: vi.fn(),
    cancel: vi.fn(),
    configure: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    testSend: vi.fn(),
    retry: vi.fn(),
  };
  render(<ConnectorCenter port={port} />);
  const card = await screen.findByRole('button', { name: `查看${definition.name}连接器` });
  expect(card.getAttribute('data-card-surface')).toBe('true');
});
