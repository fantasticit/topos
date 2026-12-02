// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { EditorDialog } from '@topos/ui/v6.js';

const modal = vi.hoisted(() => ({ entered: (_open: boolean) => {} }));
vi.mock('@topos/ui/shared/ui/AppOverlay.js', () => ({
  AppModal: (props: { children: ReactNode; afterOpenChange(open: boolean): void }) => {
    modal.entered = props.afterOpenChange;
    return <>{props.children}</>;
  },
}));
afterEach(cleanup);

it('弹窗入场完成不移走用户已经放进编辑字段的焦点', () => {
  render(
    <EditorDialog open title="编辑" onClose={() => {}} onSubmit={async () => {}}>
      <input aria-label="首项" />
      <input aria-label="正在输入" />
    </EditorDialog>,
  );
  const editing = screen.getByRole('textbox', { name: '正在输入' });
  editing.focus();
  modal.entered(true);
  expect(document.activeElement).toBe(editing);
});
