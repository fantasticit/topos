// @vitest-environment jsdom
import { createRef, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AutomationEditorPage } from '@/surface/ui/AutomationEditorPage.js';
import { AutomationWebhook, type AutomationWebhookHandle } from '@/surface/ui/AutomationWebhook.js';
import {
  emptyAutomationDraft,
  type AutomationDraft,
  type AutomationTaskFields,
} from '@/surface/model/automation-draft.js';
import type { AutomationControlBridge } from '@/surface/data/automation-types.js';

afterEach(cleanup);

interface ReadShape {
  enabled?: boolean;
  port?: number;
  lan?: boolean;
  server?: Record<string, unknown>;
  lastCalledAt?: number | null;
  rejected?: { missing: number; mismatch: number };
  recent?: unknown[];
}

function bridgeOf(read: ReadShape = {}) {
  const port = read.port ?? 47310;
  const call = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
    if (method === 'automation.webhook.read') {
      return {
        taskId: params?.taskId,
        enabled: read.enabled ?? true,
        settings: { port, lan: read.lan ?? false },
        server: read.server ?? { status: 'listening', port, host: '127.0.0.1' },
        activity: {
          lastCalledAt: read.lastCalledAt ?? null,
          rejected: read.rejected ?? { missing: 0, mismatch: 0 },
          recent: read.recent ?? [],
        },
      };
    }
    if (method === 'automation.webhook.secret') {
      return { secret: 'secret-value-1' };
    }
    return { ok: true };
  });
  return { call } satisfies AutomationControlBridge;
}

const methodsOf = (bridge: ReturnType<typeof bridgeOf>) =>
  bridge.call.mock.calls.map(([method]) => method);

function EditorFixture(props: {
  draft: AutomationDraft;
  existing: boolean;
  bridge?: AutomationControlBridge;
  submit: (fields: AutomationTaskFields) => Promise<AutomationTaskFields | null>;
  close?: () => void;
}) {
  const [draft, onChange] = useState(props.draft);
  return (
    <AutomationEditorPage
      editing={{
        taskId: 'hook-task',
        draft,
        onChange,
        existing: props.existing,
        saved: props.existing,
        onClose: props.close ?? vi.fn(),
        onSubmit: props.submit,
      }}
      onClosed={vi.fn()}
      error=""
      context={{
        models: [
          {
            id: 'configured',
            channelId: 'local',
            displayName: '本机模型',
            channelDisplayName: '本机连接',
            remoteModelId: 'local-model',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: [],
          },
        ],
        skills: [],
        summons: [],
        workspaces: [],
        onConfigureModel: vi.fn(),
        onManageSkills: vi.fn(),
        bridge: props.bridge,
      }}
    />
  );
}

const baseDraft = (): AutomationDraft => ({
  ...emptyAutomationDraft('UTC'),
  name: '构建通知',
  prompt: '检查构建结果',
});

it('新建任务选 Webhook：不读取地址密钥、不摆时区与生效区间，保存出 webhook 触发', async () => {
  const bridge = bridgeOf();
  const submit = vi.fn(async (fields: AutomationTaskFields) => fields);
  const { container } = render(
    <EditorFixture draft={baseDraft()} existing={false} bridge={bridge} submit={submit} />,
  );
  expect(container.querySelector('[data-automation-webhook]')).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Webhook' }));
  expect(container.querySelector('[data-automation-webhook="unsaved"]')).not.toBeNull();
  expect(container.querySelector('[data-automation-schedule="webhook"]')).not.toBeNull();
  expect(screen.queryByRole('combobox', { name: /时区/u })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '创建自动化' }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(submit.mock.calls[0]?.[0]).toMatchObject({ trigger: { kind: 'webhook' } });
  expect(bridge.call).not.toHaveBeenCalled();
});

it('已保存的 Webhook 任务：地址带端口与任务标识，端口与局域网改动随保存写回', async () => {
  const bridge = bridgeOf({ port: 47310 });
  const submit = vi.fn(async (fields: AutomationTaskFields) => fields);
  const close = vi.fn();
  render(
    <EditorFixture
      draft={{ ...baseDraft(), triggerKind: 'webhook' }}
      existing
      bridge={bridge}
      submit={submit}
      close={close}
    />,
  );
  const url = (await screen.findByRole('textbox', { name: '请求地址' })) as HTMLInputElement;
  expect(url.value).toBe('http://127.0.0.1:47310/hooks/hook-task');
  fireEvent.change(screen.getByRole('textbox', { name: '端口' }), { target: { value: '48000' } });
  fireEvent.click(screen.getByRole('switch', { name: '允许局域网内其他设备访问' }));
  fireEvent.click(document.querySelector('[data-automation-save]')!);
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(bridge.call).toHaveBeenCalledWith('automation.webhook.settings.save', {
    port: 48000,
    lan: true,
  });
});

it('端口与局域网未改动时保存不重启监听；端口非法时标为无效且不写回', async () => {
  const bridge = bridgeOf();
  const ref = createRef<AutomationWebhookHandle>();
  render(<AutomationWebhook ref={ref} bridge={bridge} taskId="hook-task" />);
  const port = await screen.findByRole('textbox', { name: '端口' });
  await ref.current!.commit();
  expect(methodsOf(bridge)).not.toContain('automation.webhook.settings.save');
  // 四位数但低于 1024：特权端口，必须被拒。
  fireEvent.change(port, { target: { value: '1000' } });
  expect(port.getAttribute('aria-invalid')).toBe('true');
  await ref.current!.commit();
  expect(methodsOf(bridge)).not.toContain('automation.webhook.settings.save');
});

it('密钥默认掩码，显示时才取原文；重置确认后换新并重新读取', async () => {
  const bridge = bridgeOf();
  const { container } = render(<AutomationWebhook bridge={bridge} taskId="hook-task" />);
  const secret = (await screen.findByRole('textbox', { name: '密钥' })) as HTMLInputElement;
  expect(secret.dataset.automationWebhookSecret).toBe('masked');
  expect(secret.value).not.toBe('secret-value-1');
  expect(methodsOf(bridge)).not.toContain('automation.webhook.secret');
  fireEvent.click(screen.getByRole('button', { name: '显示密钥' }));
  await waitFor(() => expect(secret.value).toBe('secret-value-1'));
  expect(secret.dataset.automationWebhookSecret).toBe('shown');

  fireEvent.click(container.querySelector('[data-automation-webhook-reset]')!);
  const confirm = await waitFor(() => {
    const found = document.querySelector('[data-automation-webhook-reset-confirm]');
    expect(found).not.toBeNull();
    return found as HTMLElement;
  });
  const readsBefore = methodsOf(bridge).filter((one) => one === 'automation.webhook.read').length;
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(methodsOf(bridge).filter((one) => one === 'automation.webhook.read').length).toBe(
      readsBefore + 1,
    ),
  );
  expect(bridge.call).toHaveBeenCalledWith('automation.webhook.reset-secret', {
    taskId: 'hook-task',
  });
  expect(secret.dataset.automationWebhookSecret).toBe('masked');
});

it('端口被占用时给出错误区并把端口标为无效；局域网打开时不再说明仅限本机', async () => {
  const bridge = bridgeOf({ lan: true, server: { status: 'port-in-use', port: 47310 } });
  const { container } = render(<AutomationWebhook bridge={bridge} taskId="hook-task" />);
  const port = await screen.findByRole('textbox', { name: '端口' });
  expect(container.querySelector('[data-automation-webhook-error="port-in-use"]')).not.toBeNull();
  expect(port.getAttribute('aria-invalid')).toBe('true');
  expect(container.querySelector('[data-automation-webhook-scope="local"]')).toBeNull();
});

it('仅本机监听时有范围说明；无调用为空态；拒绝按原因分行，点开列出时间与来源；停用有说明', async () => {
  const bridge = bridgeOf({
    enabled: false,
    lastCalledAt: null,
    rejected: { missing: 1, mismatch: 2 },
    recent: [
      { at: 1, reason: 'mismatch', remote: '127.0.0.1' },
      { at: 2, reason: 'mismatch', remote: '127.0.0.2' },
      { at: 3, reason: 'missing', remote: '127.0.0.3' },
    ],
  });
  const { container } = render(<AutomationWebhook bridge={bridge} taskId="hook-task" />);
  await screen.findByRole('textbox', { name: '端口' });
  expect(container.querySelector('[data-automation-webhook-scope="local"]')).not.toBeNull();
  expect(container.querySelector('[data-automation-webhook-last="never"]')).not.toBeNull();
  expect(container.querySelector('[data-automation-webhook-disabled]')).not.toBeNull();
  const rows = screen.getAllByRole('button', { expanded: false });
  expect(rows).toHaveLength(2);
  fireEvent.click(rows[0]!);
  expect(rows[0]!.getAttribute('aria-expanded')).toBe('true');
  expect(container.querySelectorAll('li')).toHaveLength(2);
});

it('读取失败显示可重试的错误态，重试后恢复', async () => {
  const bridge = bridgeOf();
  bridge.call.mockRejectedValueOnce(new Error('offline'));
  const { container } = render(<AutomationWebhook bridge={bridge} taskId="hook-task" />);
  await waitFor(() =>
    expect(container.querySelector('[data-automation-webhook="failed"]')).not.toBeNull(),
  );
  fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
  await waitFor(() =>
    expect(container.querySelector('[data-automation-webhook="saved"]')).not.toBeNull(),
  );
});
