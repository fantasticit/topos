/**
 * `topos skill list|add|remove`。
 *
 * 技能此前是**只读**的：`Skill` 工具只有 load 与 list，正文来自
 * `<ws>/skills/<名>/SKILL.md`，而把文件放进去这件事没有任何工具与命令——
 * 用户只能自己 `mkdir` 加 `cp`。
 *
 * 三条纪律：
 *
 *  1. **装完立刻能用。** 判据不是"文件在不在"，而是 `SkillSource.list()` 认不认——
 *     那是模型真正读的那一层，落点差一级目录它就是看不见。
 *  2. **失败不留半个技能。** 装到一半的技能会让 `Skill` 拿到一份残缺正文，
 *     而模型会照着它干活。
 *  3. **不静默覆盖。** 同名技能已经在了就拒绝，要换得显式说 `--force`。
 *
 * git 那条走**本地裸仓库**（`file://`）：既是真的 `git clone`，又不出网。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { EXIT_CODES } from '@/exit-codes.js';
import { SKILL_NOT_WRITABLE_CODE } from '@topos/plugin-skill/cli';
import { openProcess, openWorkspace } from '@/commands/runtime.js';
// 三层叠加的那一份由插件给——core 的 `WorkspaceContext.skills` 随技能外置删掉了。
import { workspaceSkillSource } from '@topos/plugin-skill';

import { makeHome } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const homes: TempHome[] = [];

const GIT_REPOSITORY_ENVIRONMENT = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
] as const;

/** pre-push 会向测试进程注入当前仓库位置；临时仓库的 git 命令不得继承它们。 */
function isolatedGitEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of GIT_REPOSITORY_ENVIRONMENT) {
    delete env[name];
  }
  return env;
}

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

function capture(): { io: { out: (t: string) => void; err: (t: string) => void }; out: string[] } {
  const out: string[] = [];
  return { io: { out: (t) => out.push(t), err: (t) => out.push(t) }, out };
}

/** 造一个可装的技能源目录。 */
function skillDir(root: string, name: string, body = '## 用法\n\n照着做。\n'): string {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\n---\n\n${body}`, 'utf8');
  return dir;
}

/** **模型真正读的那一层**：落点差一级目录，这里就是空的。 */
async function installedNames(temp: TempHome): Promise<readonly string[]> {
  const env = temp.env();
  const runtime = openProcess({ home: temp.home, env });
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
    });
    try {
      return await workspaceSkillSource(workspace).list();
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

/**
 * **盘上** `<ws>/skills` 底下的目录名。
 *
 * 与 `installedNames` 的区别是关键的：来源的 `list()` 只认带 `SKILL.md` 的目录，
 * 因此一个装到一半留下的**空目录**它一条都列不出来——拿它去断言"一个目录都不留"，
 * 断的其实是别的事。
 */
async function skillDirEntries(temp: TempHome): Promise<readonly string[]> {
  const env = temp.env();
  const runtime = openProcess({ home: temp.home, env });
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
    });
    try {
      return fs.existsSync(workspace.scope.paths.skills)
        ? fs.readdirSync(workspace.scope.paths.skills)
        : [];
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

async function skillCli(
  temp: TempHome,
  argv: readonly string[],
): Promise<{ code: number; out: string[] }> {
  const shell = capture();
  const code = await runCli(argv, shell.io, { env: temp.env() });
  return { code, out: shell.out };
}

describe('从本地目录装', () => {
  it('装完之后模型那一层就看得见它', async () => {
    const temp = home();
    const source = skillDir(temp.home, 'code-review');

    const { code } = await skillCli(temp, ['skill', 'add', source]);

    expect(code).toBe(EXIT_CODES.OK);
    expect(await installedNames(temp)).toContain('code-review');
  });

  it('`--as` 可以改名装', async () => {
    const temp = home();
    const source = skillDir(temp.home, 'code-review');

    await skillCli(temp, ['skill', 'add', source, '--as', '走查']);

    expect(await installedNames(temp)).toContain('走查');
  });

  it('源里没有 SKILL.md 就拒绝，且**一个目录都不留**', async () => {
    const temp = home();
    const empty = path.join(temp.home, 'empty-src');
    fs.mkdirSync(empty, { recursive: true });

    const { code } = await skillCli(temp, ['skill', 'add', empty]);

    expect(code).not.toBe(EXIT_CODES.OK);
    // 真去看盘：空目录残渣是这条要抓的东西，而来源的 `list()` 看不见它。
    expect(await skillDirEntries(temp)).toEqual([]);
  });

  it('同名已经在了就拒绝，除非显式 `--force`', async () => {
    const temp = home();
    const first = skillDir(temp.home, 'dup', '第一版\n');

    await skillCli(temp, ['skill', 'add', first]);
    fs.writeFileSync(path.join(first, 'SKILL.md'), '---\nname: dup\n---\n\n第二版\n', 'utf8');
    const refused = await skillCli(temp, ['skill', 'add', first]);
    const forced = await skillCli(temp, ['skill', 'add', first, '--force']);

    expect(refused.code).not.toBe(EXIT_CODES.OK);
    expect(forced.code).toBe(EXIT_CODES.OK);
    const env = temp.env();
    const runtime = openProcess({ home: temp.home, env });
    try {
      const workspace = await openWorkspace(runtime, {
        userId: 'local',
        workspaceId: 'default',
        createIfMissing: true,
      });
      try {
        expect(await workspaceSkillSource(workspace).load('dup')).toContain('第二版');
      } finally {
        workspace.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });

  it('名字里带路径分隔符一律拒绝——那是从"按名取"到"按路径读"的口子', async () => {
    const temp = home();
    const source = skillDir(temp.home, 'ok-name');

    const { code } = await skillCli(temp, ['skill', 'add', source, '--as', '../逃逸']);

    expect(code).not.toBe(EXIT_CODES.OK);
    // 真去看盘：空目录残渣是这条要抓的东西，而来源的 `list()` 看不见它。
    expect(await skillDirEntries(temp)).toEqual([]);
  });
});

describe('一个源里带多个技能', () => {
  it('`skills/` 下的每个子目录各装一个', async () => {
    const temp = home();
    const bundle = path.join(temp.home, 'bundle');
    skillDir(path.join(bundle, 'skills'), 'alpha');
    skillDir(path.join(bundle, 'skills'), 'beta');

    await skillCli(temp, ['skill', 'add', bundle]);

    const names = await installedNames(temp);
    expect(names).toContain('alpha');
    expect(names).toContain('beta');
  });
});

describe('从 git 装', () => {
  it('`file://` 的裸仓库能装下来——走的是真的 git clone', async () => {
    const temp = home();
    const work = path.join(temp.home, 'repo-work');
    const bare = path.join(temp.home, 'repo.git');
    const source = skillDir(work, 'from-git');
    const gitEnvironment = isolatedGitEnvironment();
    execFileSync('git', ['init', '--bare', '--initial-branch=main', bare], {
      env: gitEnvironment,
      stdio: 'ignore',
    });
    execFileSync('git', ['init', '--initial-branch=main'], {
      cwd: work,
      env: gitEnvironment,
      stdio: 'ignore',
    });
    execFileSync('git', ['add', '-A'], { cwd: work, env: gitEnvironment, stdio: 'ignore' });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'x'], {
      cwd: work,
      env: gitEnvironment,
      stdio: 'ignore',
    });
    execFileSync('git', ['push', bare, 'HEAD:refs/heads/main'], {
      cwd: work,
      env: gitEnvironment,
      stdio: 'ignore',
    });
    expect(fs.existsSync(path.join(source, 'SKILL.md'))).toBe(true);

    const { code } = await skillCli(temp, ['skill', 'add', `file://${bare}`]);

    expect(code).toBe(EXIT_CODES.OK);
    expect(await installedNames(temp)).toContain('from-git');
  });
});

describe('列出与移除', () => {
  it('列出的是模型看得见的那一份', async () => {
    const temp = home();
    await skillCli(temp, ['skill', 'add', skillDir(temp.home, 'listed')]);

    const { code, out } = await skillCli(temp, ['skill', 'list']);

    expect(code).toBe(EXIT_CODES.OK);
    expect(out.join('\n')).toContain('listed');
  });

  /**
   * 与 `expert list` 同一条：**清单必须是叠好的那一份**。
   *
   * 只扫 `<ws>/skills` 不会报错，它只会让命令行比模型少看见一大批——包自带的那几个
   * 技能、用户装在 `<home>/skills` 里的那些，一个都不显示。用户于是以为自己没有技能，
   * 而模型正在用它们。
   */
  it('包自带与用户级的技能也列得出来，不只是工作区那一层', async () => {
    const temp = home();
    fs.mkdirSync(path.join(temp.home, 'skills'), { recursive: true });
    skillDir(path.join(temp.home, 'skills'), 'user-level');

    const { code, out } = await skillCli(temp, ['skill', 'list']);

    expect(code).toBe(EXIT_CODES.OK);
    expect(out.join('\n')).toContain('user-level');
    // 包自带的技能（`packages/topos-core/assets/skills`）之一。
    expect(out.join('\n')).toContain('research');
  });

  it('移除之后模型那一层也没有了', async () => {
    const temp = home();
    await skillCli(temp, ['skill', 'add', skillDir(temp.home, 'gone')]);

    await skillCli(temp, ['skill', 'remove', 'gone']);

    expect(await installedNames(temp)).not.toContain('gone');
  });

  it('移除一个不存在的技能是错误，不是静默成功', async () => {
    const temp = home();

    const { code } = await skillCli(temp, ['skill', 'remove', '没装过']);

    expect(code).not.toBe(EXIT_CODES.OK);
  });
});

describe('写不进去时说得出下一步', () => {
  /**
   * 实测逼出来的一条：agent 在沙箱里跑这条命令，拿到的只有一句
   * `Operation not permitted`，于是它花了三步才推理出「原来是沙箱边界」。
   * 那三步每次都得重来，而结论是恒定的。
   *
   * 断言落在**结构化的码**上，不在措辞上——文案可以改，改的是那个常量。
   */
  it('权限类失败带上留痕码，而不是只回一句系统错误', async () => {
    const temp = home();
    const source = skillDir(temp.home, 'blocked');
    // 先让工作区与 skills/ 目录存在，再把它设成不可写——
    // 这正是 agent 在沙箱里遇到的形态：目录在，但这个进程写不进去。
    await skillCli(temp, ['skill', 'add', skillDir(temp.home, 'seed')]);
    // 落点是**用户级** `<home>/skills`（技能跟着人走，见 core 的裁决），
    // 不是 `<ws>/skills`。
    const skillsDir = path.join(temp.home, 'skills');
    fs.chmodSync(skillsDir, 0o500);
    try {
      const { code, out } = await skillCli(temp, ['skill', 'add', source]);

      expect(code).not.toBe(EXIT_CODES.OK);
      expect(out.join('\n')).toContain(SKILL_NOT_WRITABLE_CODE);
    } finally {
      // 不还原的话临时目录删不掉，下一个用例会带着上一个的残留跑。
      fs.chmodSync(skillsDir, 0o700);
    }
  });
});
