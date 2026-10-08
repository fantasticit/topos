import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  AGENT_HOME_DIRNAME,
  AGENT_HOME_ENV_VAR,
  createAgentHomeLayout,
  formatEventSegmentName,
  resolveAgentHome,
} from '@/scope/home';

const HOME = path.join(path.sep, 'home', 'alice');

describe('scope/home AGENT_HOME 解析', () => {
  it('默认落在用户主目录下的 .topos', () => {
    expect(resolveAgentHome({ env: {}, homedir: HOME })).toBe(path.join(HOME, AGENT_HOME_DIRNAME));
  });

  it('不传 homedir 时取当前用户主目录', () => {
    expect(resolveAgentHome({ env: {} })).toBe(path.join(os.homedir(), AGENT_HOME_DIRNAME));
  });

  it('环境变量覆盖默认位置', () => {
    const overridden = path.join(path.sep, 'srv', 'topos');

    expect(resolveAgentHome({ env: { [AGENT_HOME_ENV_VAR]: overridden }, homedir: HOME })).toBe(
      overridden,
    );
  });

  it('显式配置优先于环境变量', () => {
    const configured = path.join(path.sep, 'srv', 'configured');

    expect(
      resolveAgentHome({
        configured,
        env: { [AGENT_HOME_ENV_VAR]: path.join(path.sep, 'srv', 'from-env') },
        homedir: HOME,
      }),
    ).toBe(configured);
  });

  it('覆盖值同样经过词法规范化', () => {
    expect(
      resolveAgentHome({ configured: `${path.join(path.sep, 'srv', 'topos')}${path.sep}` }),
    ).toBe(path.join(path.sep, 'srv', 'topos'));
  });

  it('空白覆盖值视为未设置，回落到默认位置', () => {
    expect(resolveAgentHome({ configured: '  ', env: {}, homedir: HOME })).toBe(
      path.join(HOME, AGENT_HOME_DIRNAME),
    );
  });
});

describe('scope/home 目录布局', () => {
  it('用户与工作区各有独立的安全治理目录', () => {
    const root = path.join(path.sep, 'agent-home');
    const layout = createAgentHomeLayout(root);

    expect(layout.user('u1').security).toBe(path.join(root, 'users', 'u1', 'security'));
    expect(layout.workspace('u1', 'w1').security).toBe(
      path.join(root, 'users', 'u1', 'workspaces', 'w1', 'security'),
    );
  });

  const root = path.join(path.sep, 'srv', 'topos');
  const layout = createAgentHomeLayout(root);

  it('用户层：profile / security / workspaces，不含任何插件的目录', () => {
    const user = layout.user('u1');

    expect(user).toEqual({
      dir: path.join(root, 'users', 'u1'),
      profile: path.join(root, 'users', 'u1', 'profile.json'),
      security: path.join(root, 'users', 'u1', 'security'),
      workspacesDir: path.join(root, 'users', 'u1', 'workspaces'),
      dataDir: expect.any(Function),
    });
  });

  it('工作区层：workspace.json 与平台目录', () => {
    const workspace = layout.workspace('u1', 'w1');
    const dir = path.join(root, 'users', 'u1', 'workspaces', 'w1');

    expect(workspace).not.toHaveProperty('workflows');
    expect(workspace).not.toHaveProperty('work');
    expect(workspace).toEqual({
      dir,
      manifest: path.join(dir, 'workspace.json'),
      files: path.join(dir, 'files'),
      teams: path.join(dir, 'teams'),
      experts: path.join(dir, 'experts'),
      sessions: path.join(dir, 'sessions-v2'),
      security: path.join(dir, 'security'),
      dataDir: expect.any(Function),
    });
  });

  it('会话层：分片事件日志、span 与 spill', () => {
    const session = layout.session('u1', 'w1', 's1');
    const dir = path.join(root, 'users', 'u1', 'workspaces', 'w1', 'sessions-v2', 's1');

    expect(session.dir).toBe(dir);
    expect(session.spans).toBe(path.join(dir, 'spans.jsonl'));
    expect(session.spillDir).toBe(path.join(dir, 'spill'));
    expect(session.eventsSegment(0)).toBe(path.join(dir, 'events-00000.jsonl'));
    expect(session.eventsSegment(12)).toBe(path.join(dir, 'events-00012.jsonl'));
    expect(session.spillFile('call-7')).toBe(path.join(dir, 'spill', 'call-7.txt'));
  });

  it('分片序号按五位补零，溢出时不截断', () => {
    expect(formatEventSegmentName(0)).toBe('events-00000.jsonl');
    expect(formatEventSegmentName(123456)).toBe('events-123456.jsonl');
  });

  it('分片序号必须是非负整数', () => {
    expect(() => formatEventSegmentName(-1)).toThrow(/分片序号/);
    expect(() => formatEventSegmentName(1.5)).toThrow(/分片序号/);
  });

  it('插件目录支持 scope 包名', () => {
    expect(layout.plugin('foo')).toBe(path.join(root, 'plugins', 'foo'));
    expect(layout.plugin('@acme/foo')).toBe(path.join(root, 'plugins', '@acme', 'foo'));
  });

  it('非法包名被拒绝', () => {
    expect(() => layout.plugin('a/b/c')).toThrow(/plugin/);
    expect(() => layout.plugin('acme/foo')).toThrow(/plugin/);
    expect(() => layout.plugin('../escape')).toThrow(/plugin/);
  });

  it.each([
    ['..', '穿越父目录'],
    ['a/b', '含分隔符'],
    ['', '空段'],
  ])('标识符 %s（%s）被拒绝，不允许穿出 AGENT_HOME', (bad) => {
    expect(() => layout.user(bad)).toThrow(/userId/);
    expect(() => layout.workspace('u1', bad)).toThrow(/workspaceId/);
    expect(() => layout.session('u1', 'w1', bad)).toThrow(/sessionId/);
  });

  it('spill 文件名同样校验，callId 不得穿越目录', () => {
    const session = layout.session('u1', 'w1', 's1');

    expect(() => session.spillFile('../../etc/passwd')).toThrow(/callId/);
  });

  it('根路径与 users / plugins 两个顶层目录', () => {
    expect(layout.root).toBe(root);
    expect(layout.usersDir).toBe(path.join(root, 'users'));
    expect(layout.pluginsDir).toBe(path.join(root, 'plugins'));
  });

  it('根路径必须是绝对路径', () => {
    expect(() => createAgentHomeLayout('relative/topos')).toThrow(/INVALID_PATH|绝对路径/);
  });
});
