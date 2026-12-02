import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ComposerPlus } from '@/features/conversation/ui/composer/ComposerPlus.js';
import { slashPicks } from '@/features/launchpad/model/slash-picker.js';

afterEach(cleanup);
it('贡献来源仍能从添加子菜单选择，并同时进入斜杠候选', async () => {
  const onPick = vi.fn();
  const source = {
    owner: 'fixture',
    source: 'assets',
    title: '可用能力',
    mentionKind: 'asset',
    candidates: [{ id: 'one', label: '能力甲', owner: 'fixture', source: 'assets' }],
  };
  render(<ComposerPlus extensions={[source]} onPickExtension={onPick} />);
  fireEvent.click(screen.getByRole('button', { name: '添加' }));
  fireEvent.click(await screen.findByRole('button', { name: /可用能力/u }));
  fireEvent.click(await screen.findByRole('button', { name: /能力甲/u }));
  expect(onPick).toHaveBeenCalledOnce();
  const picks = slashPicks({ needle: '', experts: [], extensions: [source] });
  expect(picks.some((pick) => pick.kind === 'extension' && pick.id === 'one')).toBe(true);
});
