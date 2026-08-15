import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { WorkspaceBoundaryError, isScopeError } from '@/scope/errors';
import { type AgentHomeLayout, createAgentHomeLayout } from '@/scope/home';
import type { PathResolver } from '@/scope/paths';
import { assertSessionCwd, createSessionScope } from '@/scope/session';
import { type WorkspaceScope, createWorkspaceScope } from '@/scope/workspace';

const resolver: PathResolver = {
  realpath: (target) => fs.realpathSync.native(target),
  readlink: (target) => fs.readlinkSync(target),
};

let home = '';
let layout: AgentHomeLayout;
let workspace: WorkspaceScope;

beforeAll(() => {
  home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-scope-session-')));
  layout = createAgentHomeLayout(home);
  fs.mkdirSync(path.join(layout.workspace('u1', 'w1').files, 'sub'), { recursive: true });
  fs.mkdirSync(layout.workspace('u1', 'w2').files, { recursive: true });
  workspace = createWorkspaceScope({ layout, userId: 'u1', workspaceId: 'w1', resolver });
});

afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

describe('scope/session 会话作用域', () => {
  it('默认 cwd 就是工作区边界', () => {
    const session = createSessionScope({ workspace, layout, sessionId: 's1' });

    expect(session.cwd).toBe(workspace.root);
    expect(session.workspaceRoot).toBe(workspace.root);
  });

  it('可指定工作区内的子目录作为 cwd', () => {
    const session = createSessionScope({ workspace, layout, sessionId: 's1', cwd: 'sub' });

    expect(session.cwd).toBe(path.join(workspace.root, 'sub'));
  });

  it('携带会话层的日志与 spill 路径', () => {
    const session = createSessionScope({ workspace, layout, sessionId: 's1' });
    const dir = layout.session('u1', 'w1', 's1').dir;

    expect(session.paths.dir).toBe(dir);
    expect(session.paths.eventsSegment(0)).toBe(path.join(dir, 'events-00000.jsonl'));
  });

  it('越出工作区的 cwd 被拒绝', () => {
    expect(() =>
      createSessionScope({ workspace, layout, sessionId: 's1', cwd: '../../w2/files' }),
    ).toThrow(WorkspaceBoundaryError);
  });

  it('非法 sessionId 被拒绝', () => {
    expect(() => createSessionScope({ workspace, layout, sessionId: '..' })).toThrow(/sessionId/);
  });
});

describe('scope/session cwd 一经确定不可变', () => {
  it('赋值被冻结对象拒绝（类型只读之外的运行时保险）', () => {
    const session = createSessionScope({ workspace, layout, sessionId: 's1' });

    expect(() => {
      (session as unknown as { cwd: string }).cwd = home;
    }).toThrow(TypeError);
    expect(session.cwd).toBe(workspace.root);
  });

  it('观测到的 cwd 与会话记录不一致时断言失败', () => {
    const session = createSessionScope({ workspace, layout, sessionId: 's1' });

    let caught: unknown = null;
    try {
      assertSessionCwd(session, path.join(workspace.root, 'sub'));
    } catch (error) {
      caught = error;
    }

    expect(isScopeError(caught, 'SESSION_CWD_IMMUTABLE')).toBe(true);
  });

  it('观测值与记录一致时通过', () => {
    const session = createSessionScope({ workspace, layout, sessionId: 's1' });

    expect(assertSessionCwd(session, workspace.root)).toBeUndefined();
  });
});
