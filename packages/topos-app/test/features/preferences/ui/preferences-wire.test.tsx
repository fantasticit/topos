import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppSettings } from '@/app/composition/AppSettings.js';
import { BuiltinToolsCenter } from '@/features/preferences/ui/BuiltinToolsCenter.js';
import { ShortcutRecorder } from '@/features/preferences/ui/ShortcutRecorder.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/app-shortcuts.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

describe('偏好真实设置注册与控制面接线', () => {
  it('从设置注册页面编辑默认，保存失败保留页内输入', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'desktop.task-preferences.read') {
        return { version: 1, revision: 1, defaultInstructions: '旧值', answerLanguage: 'input' };
      }
      throw new Error('disk');
    });
    const bridge = { call } as unknown as HostBridge;
    render(
      <AppSettings initialPane="personalization" dispatch={vi.fn()} pluginPlatform={{ bridge }} />,
    );
    await waitFor(() => expect(call).toHaveBeenCalledWith('desktop.task-preferences.read', {}));
    const input = (await screen.findByRole('textbox', {
      name: '默认工作指令',
    })) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: '新的工作要求' } });
    await act(async () => {
      fireEvent.submit(input.closest('form')!);
    });
    expect(call).toHaveBeenCalledWith('desktop.task-preferences.save', {
      expectedRevision: 1,
      patch: { defaultInstructions: '新的工作要求' },
    });
    expect(input.value).toBe('新的工作要求');
    expect(input.disabled).toBe(false);
  });
  it('工具操作携带当前作用域和正确版本，不修改其他作用域', async () => {
    const catalog = {
      userRevision: 2,
      workspaceRevision: 7,
      items: [
        {
          key: 'Read',
          title: '读取文件',
          description: '读取工作区内容',
          configurable: true,
          source: 'default',
          requestedEnabled: true,
          effectiveEnabled: true,
        },
      ],
    };
    const call = vi.fn(async (method: string) => (method === 'security.tools.list' ? catalog : {}));
    render(<BuiltinToolsCenter call={call} workspaceId="w1" visible />);
    await screen.findByRole('switch', { name: '读取文件' });
    const scope = screen.getByRole('combobox', { name: '设置范围' });
    fireEvent.mouseDown(scope);
    fireEvent.keyDown(scope, { key: 'ArrowDown', keyCode: 40 });
    fireEvent.keyDown(scope, { key: 'Enter', keyCode: 13 });
    fireEvent.click(screen.getByRole('switch', { name: '读取文件' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('security.tools.save', {
        workspaceId: 'w1',
        scope: 'workspace',
        expectedRevision: 7,
        key: 'Read',
        enabled: false,
      }),
    );
  });
  it('录键只改草稿，确认后才写入，冲突阻止提交', async () => {
    const change = vi.fn(async () => undefined);
    render(
      <ShortcutRecorder
        command={{ id: 'newTask', label: '新建任务' }}
        shortcuts={DEFAULT_APP_SHORTCUTS}
        onChange={change}
      />,
    );
    fireEvent.click(document.querySelector('[data-shortcut-field="newTask"]')!);
    const capture = await screen.findByRole('button', { name: '录入快捷键' });
    fireEvent.keyDown(capture, { key: 'p', code: 'KeyP', ctrlKey: true });
    expect(change).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(document.querySelector('[role="dialog"] [data-emphasis="primary"]')!);
    });
    expect(change).toHaveBeenCalledWith({ ...DEFAULT_APP_SHORTCUTS, newTask: 'modifier|KeyP' });
    fireEvent.click(document.querySelector('[data-shortcut-field="newTask"]')!);
    fireEvent.keyDown(await screen.findByRole('button', { name: '录入快捷键' }), {
      key: 'b',
      code: 'KeyB',
      ctrlKey: true,
    });
    await act(async () => {
      fireEvent.click(document.querySelector('[role="dialog"] [data-emphasis="primary"]')!);
    });
    expect(change).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });
});
