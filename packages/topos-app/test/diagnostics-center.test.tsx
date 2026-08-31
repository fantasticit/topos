import { render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { DiagnosticsCenter } from '@/DiagnosticsCenter';
import type { DoctorReport } from '@/observability-commands';

it('诊断面板渲染插件声明的摘要而非原始载荷，坏项不影响正常项', async () => {
  const presentation = { label: '目录检查', summary: '已发现 3 项', detail: '可继续运行' };
  const report: DoctorReport = {
    sandboxRemedy: '',
    facts: {
      endpoint: {
        configured: false,
        missing: [],
        reachable: undefined,
        detail: '',
        sources: {
          userId: 'default',
          workspaceId: 'default',
          baseUrl: 'default',
          apiKey: 'default',
          model: 'default',
        },
      },
      sandbox: {
        available: false,
        backend: undefined,
        enforcement: undefined,
        required: 'full',
        detail: '',
      },
      plugins: {
        fixture: {
          catalog: { presentation, secret: 'raw-payload-must-not-leak' },
          broken: { value: 1 },
        },
      },
    },
  };
  const { container } = render(
    <DiagnosticsCenter onCheck={async () => report} onInspect={vi.fn()} failedRuns={[]} />,
  );
  await waitFor(() =>
    expect(container.querySelectorAll('[data-plugin-diagnostic]')).toHaveLength(2),
  );
  const row = container.querySelector('[data-plugin-diagnostic="fixture:catalog"]');
  expect(row?.textContent).toContain(presentation.summary);
  expect(row?.textContent).toContain(presentation.detail);
  const broken = container.querySelector('[data-plugin-diagnostic="fixture:broken"]');
  expect(broken?.textContent).toContain('fixture:broken');
  expect(broken?.tagName).not.toBe('DETAILS');
  expect(broken?.querySelector('summary')).toBeNull();
  const summary = row!.querySelector('summary')!;
  expect((row as HTMLDetailsElement).open).toBe(false);
  const user = userEvent.setup();
  await user.click(summary);
  expect((row as HTMLDetailsElement).open).toBe(true);
  expect(row?.querySelector('[data-selectable]')?.textContent).toBe(presentation.detail);
  await user.click(summary);
  expect((row as HTMLDetailsElement).open).toBe(false);
  expect(screen.queryByText('raw-payload-must-not-leak', { exact: false })).toBeNull();
  expect(container.querySelectorAll('[data-plugin-diagnostic] pre')).toHaveLength(0);
});
