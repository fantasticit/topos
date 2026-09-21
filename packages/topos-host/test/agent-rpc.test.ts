import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';

import { dispatchControl } from '@/control.js';

import { openWorkspace, withHost } from './support.js';

function resultOf(reply: unknown): unknown {
  return (reply as { result?: unknown }).result;
}

describe('Agent 管理控制面', () => {
  it('头像与档案一次提交，配置保存的是可读取的内容寻址引用', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const bytes = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ';
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: {
          workspaceId: 'w1',
          avatar: { mediaType: 'image/png', bytes },
          profile: {
            id: 'qa-avatar',
            displayName: '质量验证',
            description: '验证头像提交',
            instructions: '逐项核对。',
            expert: 'qa-avatar',
            tools: [],
            runtime: { kind: 'topos' },
          },
        },
      });
      const profile = (resultOf(reply) as { profile: { avatar: string } }).profile;
      const read = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'summon.avatar',
        params: { workspaceId: 'w1', path: `agents/${profile.avatar}` },
      });

      expect(profile.avatar).toMatch(/^avatars\/topos-blob-v1-[A-Za-z0-9_-]+\.png$/u);
      expect(resultOf(read)).toEqual({ mediaType: 'image/png', bytes });
    });
  });

  it('不解析 BlobStore 的不透明定位符，非哈希定位符也能原样回读', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const bytes = 'b3BhcXVl';
      const locator = '对象库://agent/avatar?revision=一';
      vi.spyOn(host.process.blobs, 'put').mockResolvedValue({ locator, bytes: 6 });
      const get = vi
        .spyOn(host.process.blobs, 'get')
        .mockImplementation(async (received) =>
          received === locator ? Buffer.from('opaque') : Promise.reject(new Error('not found')),
        );
      const saved = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: {
          workspaceId: 'w1',
          avatar: { mediaType: 'image/png', bytes },
          profile: {
            id: 'opaque-avatar',
            displayName: '不透明定位符',
            description: '验证对象库接缝',
            instructions: '核对定位符。',
            expert: 'opaque-avatar',
            tools: [],
            runtime: { kind: 'topos' },
          },
        },
      });
      const profile = (resultOf(saved) as { profile: { avatar: string } }).profile;
      const read = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'summon.avatar',
        params: { workspaceId: 'w1', path: `agents/${profile.avatar}` },
      });

      expect(profile.avatar).toMatch(/^avatars\/topos-blob-v1-[A-Za-z0-9_-]+\.png$/u);
      expect(get).toHaveBeenCalledWith(locator);
      expect(resultOf(read)).toEqual({ mediaType: 'image/png', bytes });
    });
  });

  it('保存档案时同时建立可被团队引用的专家配置', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: {
          workspaceId: 'w1',
          profile: {
            id: 'qa-agent',
            displayName: '质量验证',
            description: '运行测试并报告失败',
            instructions: '先复现，再报告根因。',
            expert: 'qa-agent',
            tools: ['Read', 'Bash'],
            runtime: { kind: 'topos' },
          },
        },
      });
      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'agent.list',
        params: { workspaceId: 'w1' },
      });

      expect('error' in reply).toBe(false);
      expect(resultOf(listed)).toMatchObject({ profiles: [{ id: 'qa-agent' }] });
      const expert = await (await host.workspaceOf('w1')).experts.load('qa-agent');
      expect(expert).toContain('运行测试并报告失败');
      expect(JSON.parse(expert ?? '{}')).toMatchObject({ mode: 'read-only' });
    });
  });

  /*
   * **外部 runtime 的 Agent，它在 Topos 这一侧没有工具面。**
   *
   * `claude -p` / `codex exec` 带的是自己的工具，档案上那份表对它一个字都不起作用。
   * 而它此前被原样抄进专家资产，于是表里随便一个本次装配没注册的名字（实测是 Codex
   * 的 `apply_patch`）会让**分发在起跑前就死掉**。修法不是把那个名字过滤掉——那只挡得住
   * 它自己——而是不再写一份假表。
   */
  it('外部 runtime 的 Agent 不把工具表抄进专家资产', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: {
          workspaceId: 'w1',
          profile: {
            id: 'local-claude-code',
            displayName: 'Claude Code',
            description: '通过本机 Claude Code 开发',
            instructions: '实现后运行测试并报告结果。',
            expert: 'local-claude-code',
            tools: ['Read', 'Write', 'Edit', 'apply_patch', 'Bash'],
            writable: true,
            runtime: {
              kind: 'local-cli',
              provider: 'claude',
              command: 'claude',
            },
          },
        },
      });

      const expert = await (await host.workspaceOf('w1')).experts.load('local-claude-code');
      expect(JSON.parse(expert ?? '{}')).toMatchObject({
        mode: 'workspace-write',
        tools: [],
      });
    });
  });

  /*
   * **写权限是档案上一个显式字段，不从工具表反推。**
   *
   * 反推的写法在外部 runtime 上必然错：那份表是虚构的，而它推出来的 `mode` 决定
   * `claude -p` 拿到 `acceptEdits` 还是 `dontAsk`——一份没用的数据，唯一的真实后果
   * 是能不能写文件。
   */
  it('专家模式由档案上的 writable 决定，与工具表无关', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: {
          workspaceId: 'w1',
          profile: {
            id: 'readonly-codex',
            displayName: 'Codex',
            description: '只读复核',
            instructions: '只看，不改。',
            expert: 'readonly-codex',
            tools: ['Read', 'Write', 'Edit'],
            writable: false,
            runtime: { kind: 'local-cli', provider: 'codex', command: 'codex' },
          },
        },
      });

      const expert = await (await host.workspaceOf('w1')).experts.load('readonly-codex');
      expect(JSON.parse(expert ?? '{}')).toMatchObject({ mode: 'read-only' });
    });
  });

  /*
   * 存量档案没有 `writable` 这一位。**从工具表推一次并写回**，不是每次读都推：
   * 推导只在这一次迁移里发生，之后那一位是自己的事实。
   */
  it('旧档案没有 writable 时按工具表迁移一次', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: {
          workspaceId: 'w1',
          profile: {
            id: 'legacy-agent',
            displayName: '存量 Agent',
            description: '老档案',
            instructions: '照旧执行。',
            expert: 'legacy-agent',
            tools: ['Read', 'Write', 'Edit', 'Bash'],
            runtime: { kind: 'topos' },
          },
        },
      });

      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'agent.list',
        params: { workspaceId: 'w1' },
      });
      expect(resultOf(listed)).toMatchObject({
        profiles: [{ id: 'legacy-agent', writable: true }],
      });
    });
  });

  it('保存小队后进入现有团队清单', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const saved = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'team.save',
        params: {
          workspaceId: 'w1',
          config: {
            name: 'delivery-squad',
            displayName: '交付小队',
            description: '开发与评审',
            charter: '完成实现、测试和复核。',
            leader: 'architect',
            members: [{ name: '开发', expert: 'developer', writable: true }],
          },
        },
      });
      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'team.list',
        params: { workspaceId: 'w1' },
      });

      expect('error' in saved).toBe(false);
      expect(resultOf(listed)).toMatchObject({ names: ['delivery-squad'] });
    });
  });

  it('删除 Agent 时同时移除档案和对应专家资产', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const profile = {
        id: 'qa-agent',
        displayName: '质量验证',
        description: '运行测试并报告失败',
        instructions: '先复现，再报告根因。',
        expert: 'qa-agent',
        tools: ['Read'],
        writable: false,
        runtime: { kind: 'topos' as const },
      };
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: { workspaceId: 'w1', profile },
      });

      const removed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'agent.remove',
        params: { workspaceId: 'w1', id: profile.id },
      });
      const workspace = await host.workspaceOf('w1');

      expect('error' in removed).toBe(false);
      expect(resultOf(removed)).toEqual({ id: 'qa-agent', removed: true });
      expect(
        await workspace.process.docs.exists(
          path.join(workspace.scope.paths.experts, 'qa-agent.json'),
        ),
      ).toBe(false);
      expect(
        resultOf(
          await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 3,
            method: 'agent.list',
            params: { workspaceId: 'w1' },
          }),
        ),
      ).toEqual({ profiles: [] });
    });
  });

  it('Agent 仍被小队引用时拒绝删除且保留配置', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: {
          workspaceId: 'w1',
          profile: {
            id: 'developer-profile',
            displayName: '开发',
            description: '实现功能',
            instructions: '完成开发。',
            expert: 'developer',
            tools: [],
            writable: true,
            runtime: { kind: 'topos' },
          },
        },
      });
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'team.save',
        params: {
          workspaceId: 'w1',
          config: {
            name: 'delivery',
            description: '交付',
            charter: '完成交付。',
            leader: 'architect',
            members: [{ name: '开发', expert: 'developer', writable: true }],
          },
        },
      });

      const removed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'agent.remove',
        params: { workspaceId: 'w1', id: 'developer-profile' },
      });

      expect('error' in removed ? removed.error.data : undefined).toEqual({
        code: 'AGENT_IN_USE',
      });
      expect(
        resultOf(
          await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 4,
            method: 'agent.list',
            params: { workspaceId: 'w1' },
          }),
        ),
      ).toMatchObject({ profiles: [{ id: 'developer-profile' }] });
    });
  });

  it('team.read 返回可供编辑页完整回填的配置', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const config = {
        name: 'delivery',
        displayName: '交付小队',
        description: '开发与评审',
        charter: '完成实现。',
        leader: 'architect',
        members: [{ name: '开发', expert: 'developer', writable: true }],
      };
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'team.save',
        params: { workspaceId: 'w1', config },
      });

      expect(
        resultOf(
          await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 2,
            method: 'team.read',
            params: { workspaceId: 'w1', name: 'delivery' },
          }),
        ),
      ).toMatchObject({ config });
    });
  });
});

describe('工作目录在保存时校验', () => {
  const profileOf = (workdir: string) => ({
    id: 'coder',
    displayName: '编码',
    description: '实现功能',
    instructions: '写完自测。',
    expert: 'coder',
    tools: [],
    writable: true,
    workdir,
    runtime: { kind: 'local-cli', provider: 'claude', command: 'claude' },
  });

  /*
   * **错一个字要当场说**。不校验的后果是保存看着成功、派活那一刻才炸，
   * 而那条失败发生在成员那一侧、隔着一层通知。
   */
  it('目录不存在时保存失败并说得出下一步', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: { workspaceId: 'w1', profile: profileOf('/definitely/not/here') },
      });

      expect((reply as { error?: { message?: string } }).error?.message ?? '').toMatch(/不存在/);
    });
  });

  it('额外可访问目录同样逐个校验', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: {
          workspaceId: 'w1',
          profile: {
            ...profileOf(workspace.scope.root),
            extraDirs: ['/definitely/not/here'],
          },
        },
      });

      expect((reply as { error?: { message?: string } }).error?.message ?? '').toMatch(/不存在/);
    });
  });

  it('目录存在时照常保存', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: { workspaceId: 'w1', profile: profileOf(workspace.scope.root) },
      });

      expect('error' in reply).toBe(false);
    });
  });

  /*
   * **远程 Agent 的凭据取自环境变量，取不到就当场说清楚。**
   *
   * 这一支此前没有用例。它错掉的形态很难查：环境变量名拼错时，`host.env[name]` 是
   * `undefined`，不拦的话会带着一个空令牌去探测，对面回 401，而屏幕上那句话说的是
   * "远程服务拒绝了连接"——用户去查网络、去查对面的服务，唯独不会去看自己那个变量名。
   */
  it('探测远程 Agent 时，指定的环境变量没设置就当场说清是哪一个', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.remote.probe',
        params: {
          workspaceId: 'w1',
          agentCardUrl: 'https://127.0.0.1/a2a',
          bearerTokenEnv: 'NO_SUCH_TOKEN_ENV',
        },
      });

      const error = (reply as { error?: { data?: { code?: string }; message?: string } }).error;
      expect(error?.data?.code).toBe('AGENT_CREDENTIAL_MISSING');
      // 那个变量名要出现在话里：不说是哪一个，用户没法动手。
      expect(error?.message).toContain('NO_SUCH_TOKEN_ENV');
    });
  });

  /*
   * **认不出的方法不该悄悄落进"探测远程"那一支。** 这条派发是 if 链 + 兜底 return，
   * 兜底那一格接的是探测——于是一个打错的方法名会被当成一次没有 `agentCardUrl` 的探测。
   * 报出来的必须是"这个参数缺了"，而不是一次莫名其妙的网络请求。
   */
  it('方法名认不出时不会悄悄发一次远程探测', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.no-such-method',
        params: { workspaceId: 'w1' },
      });

      expect('error' in reply).toBe(true);
    });
  });
});

/**
 * **一份读不动的档案，不许把整张表拖死。**
 *
 * 真实现场：`agents/` 下留着一份旧名档案（`provider: "claude-code"`，那是已经撤掉的
 * 「本机发现」当初写下的），运行时改名之后解析按 `LOCAL_AGENT_PROVIDERS` 拒收它。
 * 此前 `listAgents` 把这一抛直接送上控制面，用户打开页面看到的是一句
 * 「不支持的本机 Agent：claude-code」——**内部解析话术**，而且整页没有内容。
 *
 * 判的是**其余那些还在**，不是"错误消息长什么样"：后者是表现层，而且一旦这里退化
 * 成"只要不抛就算过"，把整张表返回空也照样绿。
 *
 * 同一条降级在 `run-wiring-team.ts` 的 `memberRuntimesOf` 里早就是对的
 * （`.catch(() => null)`），这一处是漏的那一半。
 */
describe('存量档案读不动时的降级', () => {
  it('旧名那一份被跳过，同目录下其余档案照常列出来', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await workspace.process.docs.write(
        path.join(workspace.scope.paths.dir, 'agents', 'local-claude-code.json'),
        JSON.stringify({
          id: 'local-claude-code',
          displayName: 'Claude Code',
          description: '通过本机 Claude Code 执行协作任务',
          instructions: '严格按工作项要求执行。',
          expert: 'local-claude-code',
          tools: ['Read'],
          runtime: { kind: 'local-cli', provider: 'claude-code', command: '/opt/bin/claude' },
        }),
      );
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: {
          workspaceId: 'w1',
          profile: {
            id: 'still-good',
            displayName: '还读得动的那一份',
            description: '正常档案',
            instructions: '照常执行。',
            expert: 'still-good',
            tools: ['Read'],
            runtime: { kind: 'topos' },
          },
        },
      });

      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'agent.list',
        params: { workspaceId: 'w1' },
      });

      expect('error' in listed, JSON.stringify((listed as { error?: unknown }).error)).toBe(false);
      const profiles = (resultOf(listed) as { profiles: { id: string }[] }).profiles;
      expect(profiles.map((one) => one.id)).toEqual(['still-good']);
    });
  });
});
