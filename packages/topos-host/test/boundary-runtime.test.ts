/**
 * **桌面边界表与工具面共用同一份「什么改不得」的判定。**
 *
 * 工具面那条路（`Write` / `Edit` 的 `scope: 'runtime'`）由 `@topos/core` 的
 * `guardRuntimeWritePath` 硬拒；`Bash` 不走它——受限进程里的 `rm` 归沙箱管，
 * 而沙箱在 `danger-full-access` 下什么都不管。边界表是那种情形下**唯一**还会
 * 说话的一层：它把这次调用变成一次需要人点头的审批。
 *
 * 两处必须用同一份名单。各写一套的话，`.topos` 的布局变一次就会漂，而漂了之后
 * 没有任何地方会报错——症状是某天一条 `rm` 把捆绑的 Node 删了，应用再也起不来。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { createDesktopBoundary } from '@/boundary.js';
import { themesRoot } from '@topos/plugin-app-theme';

const HOMEDIR = path.join(path.sep, 'Users', 'someone');
const AGENT_HOME = path.join(HOMEDIR, '.topos');
const WORKSPACE = path.join(HOMEDIR, 'topos', 'w1');

const RESOLVER = {
  realpath: (target: string) => target,
  readlink: () => {
    throw new Error('not a link');
  },
};

function guard() {
  return createDesktopBoundary({
    agentHome: AGENT_HOME,
    homedir: HOMEDIR,
    resolver: RESOLVER,
    workspaceRoot: WORKSPACE,
  });
}

describe('删运行时必需的文件要经过人', () => {
  it('删捆绑的 Node 入口——即便不带 -r，也拦得住', () => {
    const command = `rm ${path.join(AGENT_HOME, 'bin', 'node')}`;

    expect(guard()({ toolName: 'Bash', input: { command }, callId: 'c1' })).toMatchObject({
      kind: 'path.outside',
      access: 'write',
    });
  });

  it('用 `~/` 写的同一条命令同样拦得住——模型多半就是这么写的', () => {
    const command = 'rm -f ~/.topos/plugins/p1/main.js';

    expect(guard()({ toolName: 'Bash', input: { command }, callId: 'c2' })).toMatchObject({
      kind: 'path.outside',
    });
  });

  it('挪走会话日志也算——审计链断了和删了没有区别', () => {
    const command = `mv ${path.join(AGENT_HOME, 'users')} /tmp/x`;

    expect(guard()({ toolName: 'Bash', input: { command }, callId: 'c3' })).toMatchObject({
      kind: 'path.outside',
    });
  });

  it('只是读一眼不算：`cat` 不该弹审批框，否则用户学会闭眼点同意', () => {
    const command = `cat ${path.join(AGENT_HOME, 'users', 'local', 'x.jsonl')}`;

    expect(guard()({ toolName: 'Bash', input: { command }, callId: 'c4' })).toBe(undefined);
  });

  it('删工作区里自己建的 bin 目录不受影响——判定只在数据根之内生效', () => {
    const command = `rm -f ${path.join(WORKSPACE, 'bin', 'node')}`;

    expect(guard()({ toolName: 'Bash', input: { command }, callId: 'c5' })).toBe(undefined);
  });
});

describe('开放出来的可写目录不该白弹一次审批', () => {
  it('往主题目录写不触发「工作区外写」——那条路由运行时写守卫管', () => {
    const themes = path.join(AGENT_HOME, 'desktop', 'themes', 'dusk', 'theme.json');

    const violation = guard()({
      toolName: 'Write',
      input: { path: themes, scope: 'runtime' },
      callId: 'c6',
    });

    expect(violation).toBe(undefined);
  });

  it('但拿 runtime 这个 scope 去写捆绑的 Node，照样要经过人', () => {
    const violation = guard()({
      toolName: 'Write',
      input: { path: path.join(AGENT_HOME, 'bin', 'node'), scope: 'runtime' },
      callId: 'c7',
    });

    expect(violation).toMatchObject({ kind: 'path.outside', access: 'write' });
  });
});

/**
 * **接线证据**：真 driver 把主题目录接上了，且边界表拿的是同一个数据根。
 *
 * 本仓有过「有实现、有用例、有导出，全仓零调用者」的先例。这里读的是 driver 的
 * 源码本身，与 `gates.test.ts` 那条同一手法——运行时验它要活的模型端点。
 */
describe('真 driver 接上了这条口子', () => {
  function driverSource(): string {
    return readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/run-driver.ts'),
      'utf8',
    );
  }

  it('主题目录进了运行时可写根，且落点由 `themesRoot` 算，不是另抄一遍路径', () => {
    const source = driverSource();

    expect([
      source.includes('runtimeWritableRoots'),
      source.includes('themesRoot(host.process.home)'),
      source.includes('agentHome: host.process.home'),
    ]).toEqual([true, true, true]);
  });

  it('`themesRoot` 算出来的落点本身不是运行时必需的目录，否则装配期就该炸', () => {
    const home = AGENT_HOME;

    expect(themesRoot(home).startsWith(path.join(home, 'desktop'))).toBe(true);
    expect(
      guard()({
        toolName: 'Write',
        input: { path: themesRoot(home), scope: 'runtime' },
        callId: 'c',
      }),
    ).toBe(undefined);
  });
});

describe('原有两条一字不变', () => {
  it('工作区外写仍然要审批', () => {
    const violation = guard()({
      toolName: 'Write',
      input: { path: path.join(path.sep, 'tmp', 'outside', 'f.txt') },
      callId: 'c8',
    });

    expect(violation).toMatchObject({ kind: 'path.outside' });
  });

  it('批量删除仍然要审批', () => {
    expect(
      guard()({ toolName: 'Bash', input: { command: 'rm -rf .' }, callId: 'c9' }),
    ).toMatchObject({ kind: 'delete.bulk' });
  });

  it('工作区内的普通命令照跑', () => {
    expect(guard()({ toolName: 'Bash', input: { command: 'echo hi' }, callId: 'c10' })).toBe(
      undefined,
    );
  });
});
