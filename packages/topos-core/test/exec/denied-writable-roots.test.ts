/**
 * **可写根内部挖掉的洞**（`deniedWritableRoots`）。
 *
 * ## 它为什么存在
 *
 * 部署方把整个用户主目录放进可写集合之后（不放开的话 `npm install` / pip / cargo
 * 全部撞 `EPERM`，最普通的开发任务整个跑不起来），`~/.topos` 也跟着进去了——而那
 * 里面躺着会话日志（审计链的根）、捆绑的 Node、插件产物与含明文密钥的系统配置。
 *
 * 工具面早有一道 `runtimeCriticalReason` 拦着 `Write` / `Edit`。`Bash` 那条路此前
 * **只靠"不在可写根里"**来拦，一旦父目录被放行，它就什么都不剩了。
 *
 * ## 三个后端的支持并不齐平，而这条差异必须摆在明面上
 *
 * Seatbelt 与 bwrap 都能"后写的赢"，因此真挖得动洞；Landlock 的规则是授权的并集，
 * 给了父目录 rw 就再也收不回来，于是它把整个父根剔除——功能退化，但绝不静默地
 * 把审计链交出去。**这三条各有一条用例**，因为它们各自的失败形态完全不同。
 */
import { describe, expect, it } from 'vitest';

import { BWRAP_EXEC_PATH, createBwrapBackend } from '@/exec/backends/bwrap';
import { LANDLOCK_LAUNCHER_PATH, createLandlockBackend } from '@/exec/backends/landlock';
import { createSeatbeltBackend } from '@/exec/backends/seatbelt';
import { deniedWritableRootsFor, isWithinRoot, type SandboxPolicy } from '@/exec/sandbox';

import { stubHost } from './support';

const HOME = '/Users/someone';
const AGENT_HOME = '/Users/someone/.topos';
const SESSIONS = '/Users/someone/.topos/users';
const WORKSPACE = '/Users/someone/projects/app';

const macHost = stubHost({ tempDirs: ['/private/tmp'] });
const linuxHost = (execPath: string) =>
  stubHost({
    platform: 'linux',
    tempDirs: ['/tmp'],
    isExecutable: (file: string) => file === execPath,
  });

/** 主目录放行、`.topos` 那两处挖掉——生产里就是这个形状。 */
const POLICY: SandboxPolicy = {
  mode: 'workspace-write',
  workspaceRoot: WORKSPACE,
  extraWritableRoots: [HOME],
  deniedWritableRoots: [SESSIONS, `${AGENT_HOME}/bin`],
};

function indexOfArg(argv: readonly string[], value: string): number {
  return argv.indexOf(value);
}

describe('禁区的选取', () => {
  it('只留真正落在可写集合之内的那些', () => {
    const denied = deniedWritableRootsFor(
      { ...POLICY, deniedWritableRoots: [SESSIONS, '/etc'] },
      macHost,
    );

    expect(denied).toEqual([SESSIONS]);
  });

  /**
   * **筛掉够不着的那些不是优化。** 策略正文是排障时用肉眼读的东西（Seatbelt 那份
   * `-p` 内联在 argv 上），一堆恒真的规则会让"读 argv 就能看清边界"这件事变难。
   */
  it('可写集合为空时一条禁区都不产出', () => {
    const readOnly: SandboxPolicy = {
      mode: 'read-only',
      workspaceRoot: WORKSPACE,
      deniedWritableRoots: [SESSIONS],
    };

    expect(deniedWritableRootsFor(readOnly, macHost)).toEqual([]);
  });

  it('落在临时区里的禁区也算数——临时区同样是可写集合的一部分', () => {
    const policy: SandboxPolicy = {
      mode: 'workspace-write',
      workspaceRoot: WORKSPACE,
      deniedWritableRoots: ['/private/tmp/topos-secret'],
    };

    expect(deniedWritableRootsFor(policy, macHost)).toEqual(['/private/tmp/topos-secret']);
  });

  it('词法判定不把同前缀的兄弟目录算成子路径', () => {
    expect(isWithinRoot('/a/bc', '/a/b')).toBe(false);
    expect(isWithinRoot('/a/b/c', '/a/b')).toBe(true);
    expect(isWithinRoot('/a/b', '/a/b')).toBe(true);
  });
});

describe('Seatbelt：deny 必须排在 allow 之后', () => {
  it('禁区进了策略正文，且排在放行主目录那条之后', () => {
    // 策略正文跟在 `-p` 后面。按下标数会随语言环境前缀的长度漂移，所以按标志找。
    const argv = createSeatbeltBackend({ host: macHost }).confine(['echo'], POLICY).argv;
    const profile = argv[argv.indexOf('-p') + 1] ?? '';

    expect(profile).toContain(`(deny file-write* (subpath "${SESSIONS}"))`);
    /*
     * **顺序就是这条规则的全部**：SBPL 最后匹配上的那条说了算，写在前面等于什么都
     * 没写——放行整个主目录的那条会把它盖掉，而现象是「策略里明明有 deny，
     * 日志却照样被删了」。
     */
    expect(profile.indexOf(`(deny file-write* (subpath "${SESSIONS}"))`)).toBeGreaterThan(
      profile.indexOf(`(allow file-write* (subpath "${HOME}"))`),
    );
  });
});

describe('bwrap：只读绑定必须排在读写绑定之后', () => {
  it('禁区以 --ro-bind 出现，且排在放行主目录那次 --bind 之后', () => {
    const argv = createBwrapBackend({ host: linuxHost(BWRAP_EXEC_PATH) }).confine(
      ['echo'],
      POLICY,
    ).argv;

    const bindHome = indexOfArg(argv, '--bind');
    const roSessions = argv.indexOf(SESSIONS) - 1;
    expect(argv.slice(roSessions, roSessions + 3)).toEqual(['--ro-bind', SESSIONS, SESSIONS]);
    // bwrap 按顺序挂载，后落地的盖住先落地的——写在 `--bind $HOME` 之前等于没写。
    expect(roSessions).toBeGreaterThan(bindHome);
  });
});

describe('Landlock：挖不动洞就把整个父根收回', () => {
  /**
   * Landlock 的规则集是授权的**并集**：`--rw $HOME` 之后再声明什么都收不回来。
   * 于是取舍摆在明面上——**内部含禁区的可写根整个不放行**。
   */
  it('含禁区的主目录不出现在 --rw 里，工作区与临时区照常放行', () => {
    const argv = createLandlockBackend({ host: linuxHost(LANDLOCK_LAUNCHER_PATH) }).confine(
      ['echo'],
      POLICY,
    ).argv;

    expect(argv).not.toContain(HOME);
    expect(argv).toContain(WORKSPACE);
    expect(argv).toContain('/tmp');
  });

  it('没有禁区时主目录照常放行——收回只针对真的挖不动的那次', () => {
    const argv = createLandlockBackend({ host: linuxHost(LANDLOCK_LAUNCHER_PATH) }).confine(
      ['echo'],
      { mode: 'workspace-write', workspaceRoot: WORKSPACE, extraWritableRoots: [HOME] },
    ).argv;

    expect(argv).toContain(HOME);
  });
});
