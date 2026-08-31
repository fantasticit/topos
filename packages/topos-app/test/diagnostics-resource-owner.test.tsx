import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { DiagnosticsPickerModal } from '@/DiagnosticsPickerModal.js';

afterEach(cleanup);

it('不同 owner 的同名资源独立选择，选择结果保留 owner 边界', async () => {
  const onConfirm = vi.fn();
  const resources = ['alpha', 'beta'].map((owner) => ({
    owner,
    resourceId: 'same',
    label: owner,
    detail: '',
    sessionRefs: [],
  }));
  render(
    <DiagnosticsPickerModal
      open
      onClose={() => undefined}
      onConfirm={onConfirm}
      onLoad={async () => ({ resources, sessions: [], unreadableWorkspaces: [] })}
    />,
  );
  await waitFor(() =>
    expect(document.querySelectorAll('[data-diagnostics-picker-resource]')).toHaveLength(2),
  );
  const check = document.querySelector('[data-diagnostics-picker-resource] input');
  if (check === null) {
    throw new Error('缺少资源选择框');
  }
  fireEvent.click(check);
  const confirm = document.querySelector('[data-diagnostics-picker-confirm]');
  if (confirm === null) {
    throw new Error('缺少导出按钮');
  }
  fireEvent.click(confirm);
  expect(onConfirm).toHaveBeenCalledWith({ plugins: { alpha: ['same'] }, sessionIds: [] });
});
