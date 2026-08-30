import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SummonChip } from '@/ui/SummonChip.js';
import { SummonPicker } from '@/ui/SummonPicker.js';
import { SummonDetail } from '@/ui/SummonDetail.js';
import { ComposerSendButton } from '@/ui/ComposerSendButton.js';
import { ExpertCardPreview } from '@/ui/AssetPreview.js';
import { asSummonCatalog } from '@/ui/summon-catalog.js';
afterEach(cleanup);
const cards = asSummonCatalog({
  experts: [
    { id: 'a', lead: 'reviewer', avatar: 'a.png' },
    { id: 'b', lead: 'researcher' },
  ],
}).experts;
it('芯片开关、外部关闭、搜索、选择及取消都保留原引用', () => {
  const port = {
    experts: cards,
    teams: [],
    summoned: { kind: 'expert' as const, id: 'a' },
    onOpen: vi.fn(),
    onClear: vi.fn(),
    onSummon: vi.fn(),
  };
  const view = render(<SummonChip summon={port} />);
  const chip = () => view.container.querySelector('[data-summon-chip]')!;
  fireEvent.click(chip());
  expect(port.onOpen).toHaveBeenCalledOnce();
  fireEvent.pointerDown(chip());
  expect(view.container.querySelector('[data-summon-panel]')).not.toBeNull();
  fireEvent.change(view.container.querySelector('[data-summon-search]')!, {
    target: { value: 'b' },
  });
  fireEvent.click(view.container.querySelector('[data-summon-menu] [data-summon-id="b"]')!);
  expect(port.onSummon).toHaveBeenCalledWith({ kind: 'expert', id: 'b' });
  expect(view.container.querySelector('[data-summon-panel]')).toBeNull();
  fireEvent.click(chip());
  fireEvent.click(view.container.querySelector('[data-summon-clear]')!);
  expect(port.onClear).toHaveBeenCalledOnce();
  fireEvent.click(chip());
  fireEvent.pointerDown(document.body);
  expect(view.container.querySelector('[data-summon-panel]')).toBeNull();
  fireEvent.click(chip());
  fireEvent.click(chip());
  expect(view.container.querySelector('[data-summon-panel]')).toBeNull();
  view.rerender(
    <SummonChip
      summon={{ ...port, summoned: { kind: 'team', id: 'missing' }, onClear: undefined }}
    />,
  );
  expect(chip().getAttribute('data-summon-id')).toBe('missing');
  view.rerender(<SummonChip summon={{ ...port, summoned: null }} />);
  expect(view.container.querySelector('[data-summon-chip]')).toBeNull();
});
it('空选择器检索和浏览回调保留，回车不提交外部表单', () => {
  const query = vi.fn(),
    browse = vi.fn();
  const view = render(
    <SummonPicker
      cards={[]}
      summoned={null}
      query="none"
      onQuery={query}
      onPick={vi.fn()}
      onBrowse={browse}
      nested
    />,
  );
  fireEvent.change(view.container.querySelector('input')!, { target: { value: 'changed' } });
  expect(query).toHaveBeenCalledWith('changed');
  expect(fireEvent.keyDown(view.container.querySelector('input')!, { key: 'Enter' })).toBe(false);
  fireEvent.click(view.container.querySelector('[data-summon-browse]')!);
  expect(browse).toHaveBeenCalledOnce();
});
it('团队详情保留成员身份、主理人、空开场选择和关闭', () => {
  const card = asSummonCatalog({
    teams: [
      {
        id: 'team',
        lead: 'lead',
        members: ['lead', 'member'],
        people: {
          lead: { displayName: 'Leader', profession: 'Chief', role: 'leader', avatar: 'lead.png' },
          member: { displayName: 'Member' },
        },
        skills: [],
      },
    ],
  }).teams[0]!;
  const summon = vi.fn(),
    close = vi.fn();
  render(<SummonDetail card={card} onSummon={summon} onClose={close} />);
  expect(
    document.querySelector('[data-summon-member="lead"]')?.hasAttribute('data-summon-lead'),
  ).toBe(true);
  expect(document.querySelectorAll('[data-summon-member]')).toHaveLength(2);
  fireEvent.click(document.querySelector('[data-summon-do]')!);
  expect(summon).toHaveBeenCalledWith({ kind: 'team', id: 'team' }, '');
  expect(close).toHaveBeenCalledOnce();
});
it('发送按钮模式切换调用对应动作，禁用时不执行', () => {
  const send = vi.fn(),
    stop = vi.fn();
  const view = render(<ComposerSendButton busy={false} onSend={send} onStop={stop} />);
  fireEvent.click(view.container.querySelector('button')!);
  expect(send).toHaveBeenCalledOnce();
  view.rerender(<ComposerSendButton busy onSend={send} onStop={stop} />);
  fireEvent.click(view.container.querySelector('button')!);
  expect(stop).toHaveBeenCalledOnce();
  view.rerender(
    <ComposerSendButton busy={false} disabled sendShortcut="enter" onSend={send} onStop={stop} />,
  );
  fireEvent.click(view.container.querySelector('button')!);
  expect(send).toHaveBeenCalledOnce();
});
it('专家预览保留工具档位模式与额外字段，畸形文档降级', () => {
  const view = render(
    <ExpertCardPreview
      body={JSON.stringify({
        name: 'reviewer',
        description: 'desc',
        tools: ['read'],
        tier: 'strong',
        mode: 'read-only',
        extra: true,
      })}
    />,
  );
  expect(view.container.querySelector('[data-expert-tool="read"]')).not.toBeNull();
  expect(view.container.querySelector('[data-expert-tier="strong"]')).not.toBeNull();
  expect(view.container.querySelector('[data-expert-mode="read-only"]')).not.toBeNull();
  expect(view.container.querySelector('[data-expert-extra="extra"]')).not.toBeNull();
  view.rerender(<ExpertCardPreview body="invalid" />);
  expect(view.container.querySelector('[data-asset-preview]')).toBeNull();
  view.rerender(<ExpertCardPreview body="{}" />);
  expect(view.container.querySelector('[data-expert-tier]')).toBeNull();
});
