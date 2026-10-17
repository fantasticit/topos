// @vitest-environment jsdom
/**
 * 配置页（S-DR-02）的行为：状态块按渲染器状态分档、「重新检测」重读状态、保存被拒时不改已存值。
 * 端口是替身；判的是数据属性与调用，不判措辞。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DocumentRenderSettingsSaveResult, DocumentRenderSettingsView } from '@/settings.js';
import type { DocumentRenderSettingsPort } from '@/surface/settings-port.js';
import { DocumentRenderSettings } from '@/surface/ui/DocumentRenderSettings.js';

afterEach(cleanup);

const MISSING: DocumentRenderSettingsView = {
  executablePath: null,
  status: { available: false, reason: 'not-installed', message: '尚未找到。' },
  minimumVersion: '26.2',
};
const FOUND: DocumentRenderSettingsView = {
  executablePath: null,
  status: { available: true, version: '26.8', executable: '/opt/lo/program/soffice' },
  minimumVersion: '26.2',
};

function portWith(
  initial: DocumentRenderSettingsView,
  overrides: Partial<DocumentRenderSettingsPort> = {},
): DocumentRenderSettingsPort {
  return {
    read: vi.fn(async () => initial),
    save: vi.fn(async (): Promise<DocumentRenderSettingsSaveResult> => initial),
    redetect: vi.fn(async () => initial),
    openDownloadPage: vi.fn(async () => undefined),
    ...overrides,
  };
}

function statusKind(container: HTMLElement): string | undefined {
  return (
    container.querySelector<HTMLElement>('[data-document-render-status]')?.dataset
      .documentRenderStatus ?? undefined
  );
}

describe('「文档渲染」配置页', () => {
  it('可用 → 状态块为可用档，不给下载与重新检测', async () => {
    const { container } = render(<DocumentRenderSettings port={portWith(FOUND)} />);

    await waitFor(() => expect(statusKind(container)).toBe('available'));
    expect(container.querySelector('[data-document-render-redetect]')).toBeNull();
    expect(container.querySelector('[data-document-render-download]')).toBeNull();
  });

  it('未安装 → 「重新检测」调端口并按新状态重画', async () => {
    const redetect = vi.fn(async () => FOUND);
    const { container } = render(<DocumentRenderSettings port={portWith(MISSING, { redetect })} />);

    await waitFor(() => expect(statusKind(container)).toBe('not-installed'));
    const button = container.querySelector<HTMLElement>('[data-document-render-redetect]');
    await userEvent.click(button!);

    expect(redetect).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(statusKind(container)).toBe('available'));
  });

  it('下载页走端口（系统浏览器），打不开时给出行内提示', async () => {
    const openDownloadPage = vi.fn(async () => Promise.reject(new Error('blocked')));
    const { container } = render(
      <DocumentRenderSettings port={portWith(MISSING, { openDownloadPage })} />,
    );

    await waitFor(() => expect(statusKind(container)).toBe('not-installed'));
    await userEvent.click(container.querySelector<HTMLElement>('[data-document-render-download]')!);

    expect(openDownloadPage).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(container.querySelector('[data-document-render-download-failed]')).not.toBeNull(),
    );
  });

  it('保存被拒 → 标出被拒原因；保存成功 → 状态块跟着答复更新', async () => {
    const save = vi
      .fn<DocumentRenderSettingsPort['save']>()
      .mockResolvedValueOnce({ ...MISSING, rejected: 'not-absolute' })
      .mockResolvedValueOnce({ ...FOUND, executablePath: '/opt/lo/program/soffice' });
    const { container } = render(<DocumentRenderSettings port={portWith(MISSING, { save })} />);

    await waitFor(() => expect(statusKind(container)).toBe('not-installed'));
    const input = screen.getByRole('textbox');
    await userEvent.type(input, 'relative/soffice');
    await userEvent.click(container.querySelector<HTMLElement>('[data-document-render-save]')!);

    expect(save).toHaveBeenLastCalledWith('relative/soffice');
    await waitFor(() =>
      expect(
        container.querySelector<HTMLElement>('[data-document-render-path-problem]')?.dataset
          .documentRenderPathProblemSource,
      ).toBe('rejected'),
    );

    await userEvent.clear(input);
    await userEvent.type(input, '/opt/lo/program/soffice');
    await userEvent.click(container.querySelector<HTMLElement>('[data-document-render-save]')!);

    await waitFor(() => expect(statusKind(container)).toBe('available'));
  });

  it('读取失败 → 错误态带重试；重试成功后进入正常页', async () => {
    const read = vi
      .fn<DocumentRenderSettingsPort['read']>()
      .mockRejectedValueOnce(new Error('暂时无法读取。'))
      .mockResolvedValueOnce(FOUND);
    const { container } = render(<DocumentRenderSettings port={portWith(FOUND, { read })} />);

    await waitFor(() =>
      expect(container.querySelector('[data-document-render-settings-error]')).not.toBeNull(),
    );
    await userEvent.click(screen.getByRole('button'));

    expect(read).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(statusKind(container)).toBe('available'));
  });

  it('已保存的路径无效 → 状态块为路径无效档，输入框下标出已保存值的问题', async () => {
    const invalid: DocumentRenderSettingsView = {
      executablePath: '/missing/soffice',
      problem: 'not-executable',
      status: { available: false, reason: 'configured-invalid', message: '路径不可用。' },
      minimumVersion: '26.2',
    };
    const { container } = render(<DocumentRenderSettings port={portWith(invalid)} />);

    await waitFor(() => expect(statusKind(container)).toBe('configured-invalid'));
    expect(
      container.querySelector<HTMLElement>('[data-document-render-path-problem]')?.dataset
        .documentRenderPathProblemSource,
    ).toBe('saved');
  });

  it('重新检测失败 → 行内说明，状态块不变', async () => {
    const redetect = vi.fn(async () => Promise.reject(new Error('检测失败。')));
    const { container } = render(<DocumentRenderSettings port={portWith(MISSING, { redetect })} />);

    await waitFor(() => expect(statusKind(container)).toBe('not-installed'));
    await userEvent.click(container.querySelector<HTMLElement>('[data-document-render-redetect]')!);

    await waitFor(() =>
      expect(container.querySelector('[data-document-render-redetect-failed]')).not.toBeNull(),
    );
    expect(statusKind(container)).toBe('not-installed');
  });

  it('清空 → 以 null 保存（恢复自动查找）并标出已保存', async () => {
    const saved: DocumentRenderSettingsView = {
      ...FOUND,
      executablePath: '/opt/lo/program/soffice',
    };
    const save = vi.fn<DocumentRenderSettingsPort['save']>(async () => FOUND);
    const { container } = render(<DocumentRenderSettings port={portWith(saved, { save })} />);

    await waitFor(() => expect(statusKind(container)).toBe('available'));
    await userEvent.click(container.querySelector<HTMLElement>('[data-document-render-clear]')!);

    expect(save).toHaveBeenCalledWith(null);
    await waitFor(() =>
      expect(container.querySelector('[data-document-render-saved]')).not.toBeNull(),
    );
  });

  it('保存失败（非被拒）→ 行内说明', async () => {
    const save = vi.fn(async () => Promise.reject(new Error('')));
    const { container } = render(<DocumentRenderSettings port={portWith(MISSING, { save })} />);

    await waitFor(() => expect(statusKind(container)).toBe('not-installed'));
    await userEvent.type(screen.getByRole('textbox'), '/opt/lo/program/soffice');
    await userEvent.click(container.querySelector<HTMLElement>('[data-document-render-save]')!);

    await waitFor(() =>
      expect(container.querySelector('[data-document-render-save-failed]')).not.toBeNull(),
    );
  });
});
