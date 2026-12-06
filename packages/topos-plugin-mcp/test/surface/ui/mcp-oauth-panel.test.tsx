// @vitest-environment jsdom
/**
 * U31 授权那一节：五个状态各自可达，动作调对控制方法、把授权地址交给系统浏览器、等待中
 * 自己查到结局；连接卡在授权上时不再重复一份连接未通过的说明。只断言结构与调用，不断言文案。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadMcp } from '@/surface/data/mcp-commands.js';
import type { McpOAuthCommand } from '@/surface/model/mcp-port.js';
import type { McpOAuthView, McpServerRow } from '@/surface/model/mcp-types.js';
import { McpOAuthPanel, McpOAuthTag } from '@/surface/ui/McpOAuthPanel.js';
import { McpServerCard } from '@/surface/ui/McpServerCard.js';

afterEach(cleanup);

type OAuthCall = (command: McpOAuthCommand, id: string) => Promise<McpOAuthView>;

function Harness(props: {
  readonly initial: McpOAuthView;
  readonly oauth: OAuthCall;
  readonly openExternal?: (url: string) => Promise<unknown>;
}) {
  const [view, setView] = useState(props.initial);
  return (
    <div>
      <McpOAuthTag view={view} />
      <McpOAuthPanel
        serverId="linear"
        serverName="linear"
        view={view}
        port={{
          oauth: props.oauth,
          ...(props.openExternal === undefined ? {} : { openExternal: props.openExternal }),
        }}
        onChange={setView}
      />
    </div>
  );
}

const $ = (selector: string) => document.querySelector(selector);

describe('远程服务授权那一节', () => {
  it('需要授权：点授权调 authorize，把授权地址交给系统浏览器，进入等待', async () => {
    const oauth = vi.fn<OAuthCall>(async () => ({
      phase: 'waiting',
      url: 'http://127.0.0.1:9/authorize',
    }));
    const openExternal = vi.fn(async () => undefined);
    render(<Harness initial={{ phase: 'required' }} oauth={oauth} openExternal={openExternal} />);
    expect($('[data-mcp-oauth-tag="required"]')).not.toBeNull();

    fireEvent.click($('[data-mcp-oauth-authorize]')!);

    await waitFor(() => expect($('[data-mcp-oauth="waiting"]')).not.toBeNull());
    expect(oauth).toHaveBeenCalledWith('authorize', 'linear');
    expect(openExternal).toHaveBeenCalledWith('http://127.0.0.1:9/authorize');
    expect($('[data-mcp-oauth="waiting"] [role="status"]')).not.toBeNull();
    expect(document.activeElement).toBe($('[data-mcp-oauth-cancel]'));
  });

  it('等待中自己查到结局：授权完成后换成已授权与撤销', async () => {
    const oauth = vi.fn<OAuthCall>(async () => ({ phase: 'authorized' }));
    render(<Harness initial={{ phase: 'waiting', url: 'http://127.0.0.1:9/a' }} oauth={oauth} />);

    await waitFor(() => expect($('[data-mcp-oauth-revoke]')).not.toBeNull());
    expect(oauth).toHaveBeenCalledWith('status', 'linear');
    expect($('[data-mcp-oauth-tag="authorized"]')).not.toBeNull();
  });

  it('取消等待回到需要授权，焦点落在授权按钮上', async () => {
    const oauth = vi.fn<OAuthCall>(async () => ({ phase: 'required' }));
    render(<Harness initial={{ phase: 'waiting', url: 'http://127.0.0.1:9/a' }} oauth={oauth} />);

    fireEvent.click($('[data-mcp-oauth-cancel]')!);

    await waitFor(() => expect($('[data-mcp-oauth="required"]')).not.toBeNull());
    expect(oauth).toHaveBeenCalledWith('cancel', 'linear');
    expect(document.activeElement).toBe($('[data-mcp-oauth-authorize]'));
  });

  it('撤销授权调 revoke', async () => {
    const oauth = vi.fn<OAuthCall>(async () => ({ phase: 'required' }));
    render(<Harness initial={{ phase: 'authorized' }} oauth={oauth} />);

    fireEvent.click($('[data-mcp-oauth-revoke]')!);

    await waitFor(() => expect($('[data-mcp-oauth="required"]')).not.toBeNull());
    expect(oauth).toHaveBeenCalledWith('revoke', 'linear');
  });

  it('失败带出处地展示服务原文并可重新授权；过期可重新授权', () => {
    const oauth = vi.fn<OAuthCall>();
    const view = render(
      <Harness initial={{ phase: 'failed', detail: 'user denied' }} oauth={oauth} />,
    );
    expect($('[data-mcp-oauth="failed"] [role="alert"]')).not.toBeNull();
    expect($('[data-mcp-oauth-evidence]')?.textContent).toContain('user denied');
    expect($('[data-mcp-oauth-authorize]')).not.toBeNull();
    view.unmount();

    render(<Harness initial={{ phase: 'expired' }} oauth={oauth} />);
    expect($('[data-mcp-oauth="expired"] [role="status"]')).not.toBeNull();
    expect($('[data-mcp-oauth-authorize]')).not.toBeNull();
    expect($('[data-mcp-oauth-tag]')).toBeNull();
  });

  it('不接 OAuth 的服务器什么也不摆', () => {
    render(<Harness initial={{ phase: 'none' }} oauth={vi.fn<OAuthCall>()} />);
    expect($('[data-mcp-oauth]')).toBeNull();
    expect($('[data-mcp-oauth-tag]')).toBeNull();
  });
});

describe('服务卡片里的授权', () => {
  const server: McpServerRow = {
    id: 'linear',
    name: 'linear',
    enabled: false,
    toolApproval: 'ask',
    transport: 'streamable-http',
    url: { configured: true },
  };
  const failedTest = {
    ok: false,
    servers: [],
    tools: [],
    diagnostics: [{ serverId: 'linear', phase: 'connect', message: 'x' }],
  };
  const noop = async () => failedTest;
  const card = (oauth: McpOAuthView | undefined) => (
    <McpServerCard
      server={server}
      test={failedTest}
      oauth={oauth}
      oauthPort={{ oauth: vi.fn<OAuthCall>() }}
      onOAuthChange={() => undefined}
      onView={() => undefined}
      onOpenTools={() => undefined}
      onEdit={() => undefined}
      onEnabled={async () => undefined}
      onActivate={noop}
      onTest={noop}
      onRemove={async () => undefined}
    />
  );

  it('连接卡在授权上时只留授权那一节，不重复连接未通过的说明', () => {
    const view = render(card({ phase: 'required' }));
    expect($('[data-mcp-oauth="required"]')).not.toBeNull();
    expect($('[data-mcp-test-result]')).toBeNull();
    view.rerender(card(undefined));
    expect($('[data-mcp-test-result="failed"]')).not.toBeNull();
    expect($('[data-mcp-oauth]')).toBeNull();
  });

  it('读清单时带回各服务器的授权状态，无法识别的状态丢弃', async () => {
    const listing = await loadMcp({
      callControl: async () => ({
        version: 1,
        servers: [],
        oauth: { linear: 'required', other: 'bogus' },
      }),
    });
    expect(listing.oauth).toEqual({ linear: { phase: 'required' } });
  });
});
