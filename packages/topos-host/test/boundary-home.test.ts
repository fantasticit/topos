/**
 * **要人点头的那条线画在主目录上，不画在工作区上。**
 *
 * 从前是工作区：出了工作区就弹框。那条线与 `Bash` 那条路各说各话——沙箱可写集合
 * 现在含整个主目录（`run-driver.ts` 的 `extraWritableRoots`，不放开的话
 * `npm install` / pip / cargo 全部撞 `EPERM`），于是同一个 `~/.npmrc`，`bash` 里
 * 一句 `echo >>` 悄悄就写了，`Write` 却要弹一次框。
 *
 * **两条路的边界不一致，用户看到的就是随机弹框**，而随机弹框教会用户的只有闭眼点
 * 同意——那时这道闸对真正危险的那次调用也已经失效了。
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createDesktopBoundary } from '@/boundary.js';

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

function write(target: string) {
  return guard()({ toolName: 'Write', input: { path: target }, callId: 'c1' });
}

describe('主目录之内不打扰用户', () => {
  it('写工作区之外、主目录之内的点文件不要求审批', () => {
    expect(write(path.join(HOMEDIR, '.npmrc'))).toBeUndefined();
  });

  it('写主目录下别的项目也不要求审批——那仍是这台机器主人自己的地方', () => {
    expect(write(path.join(HOMEDIR, 'other-project', 'src', 'index.ts'))).toBeUndefined();
  });

  it('`~/` 写法与绝对路径同等对待', () => {
    expect(write('~/.cache/pip/x')).toBeUndefined();
  });

  it('工作区之内当然也不要求审批', () => {
    expect(write(path.join(WORKSPACE, 'src', 'a.ts'))).toBeUndefined();
  });
});

describe('主目录之外仍要人点头', () => {
  it('系统目录', () => {
    expect(write(path.join(path.sep, 'usr', 'local', 'bin', 'x'))).toMatchObject({
      kind: 'path.outside',
      access: 'write',
    });
  });

  it('别人的家目录', () => {
    expect(write(path.join(path.sep, 'Users', 'someone-else', 'notes.md'))).toMatchObject({
      kind: 'path.outside',
    });
  });
});

describe('放宽没有顺手放掉运行时那几个落点', () => {
  /**
   * 这几条**落在主目录之内**，因此正是这次放宽最容易顺手带走的东西。
   * `.topos/users` 是会话日志——审计链的根，它可写就等于历史可以被改，
   * 而改过之后没有任何地方看得出来。
   */
  it('会话日志仍要人点头', () => {
    expect(write(path.join(AGENT_HOME, 'users', 's1', 'log.jsonl'))).toMatchObject({
      kind: 'path.outside',
    });
  });

  it('捆绑的 Node 仍要人点头', () => {
    expect(write(path.join(AGENT_HOME, 'bin', 'node'))).toMatchObject({ kind: 'path.outside' });
  });

  it('含明文密钥的系统配置仍要人点头', () => {
    expect(write(path.join(AGENT_HOME, 'config.json'))).toMatchObject({ kind: 'path.outside' });
  });
});
