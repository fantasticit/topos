/**
 * **原子写留下的中间文件不许成为绕过两份保护清单的后门。**
 *
 * `writeFileAtomic`（`store/local/atomic-write.ts`）的形态是「建 `<目标>.<uuid>.tmp`
 * → 写 → fsync → rename」。而 `scope/runtime-access.ts` 的两份清单判的是**路径段
 * 逐字相等**：`daemon.json` 在册，`daemon.json.<uuid>.tmp` 不在。于是同样的字节，
 * 读正主被拒、读那份中间文件放行——实测过的形态，逐条列在下面。
 *
 * 盘上有实证：用户机器的 `~/.topos` 里躺着十四个 `daemon.json.<uuid>.tmp`，其中两个
 * 134 字节、内容完整，里面是**完整的一次性引导凭据**。同一个形状对 `config.json`
 * 成立，那一份里是**明文模型密钥**。
 *
 * ## 判据落在「这条路真的被拒了」，不是「某个函数返回 true」
 *
 * 因此这里一律走真工具：`Read` 给一个绝对路径、`Grep` 真的 `grep -r`、`Write` 真的
 * 试着落字节。清单认得那个形状却没接到出口上的话，下面每一条仍然会红。
 *
 * ## 另一半在别处，不在这里假装它已经解决了
 *
 * **留在盘上的那些残留**由 `@topos/host` 的 `stale-temp.ts` 在抢到单实例锁之后扫掉；
 * 本文件守的是**写入过程中那零点几秒**——那一刻文件真的在盘上，扫是扫不掉的。
 * 而 `Bash` 那条路 `cat` 照样读得到（与 `config.json` 同一个已知口子）。
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { beforeEach, afterEach, describe, expect, it } from 'vitest';

import { createNodeProcessRunner } from '@/node/process-runner';
import { credentialPaths, credentialReason, runtimeCriticalReason } from '@/scope/runtime-access';
import { createGrepTool, createReadTool, createWriteTool, type ToolContext } from '@/tools';

import { makeFixture, type Fixture } from './support';

/** 明文模型密钥的形状（`config.json` 的 `models.secrets`）。断言"没泄漏"时找的是它。 */
const SECRET = 'sk-live-0123456789abcdef0123456789abcdef';

/** 控制面令牌的形状（`daemon.json`）。 */
const TOKEN = 'c0ffee0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

/**
 * **用户自己那份 `.tmp`**，落在同一个目录里，内容里有同样的可搜串。
 *
 * 它守的是「判据必须精确到 uuid 形态」：放宽成"任意 `.tmp` 后缀"同样能让上面那几条
 * 变绿，代价是把用户自己的文件一并挡掉——那是另一种坏，而且是静默的。
 */
const OWN = 'note-0123456789abcdef0123456789abcdef';

/** 两份内容共有的那一段，`Grep` 用它一次扫出两边。 */
const PATTERN = '0123456789abcdef';

let fixture: Fixture;
let home: string;

function underHome(...segments: readonly string[]): string {
  return path.join(home, ...segments);
}

/** 一个真的中间文件名：uuid 由 `randomUUID()` 给，与 `writeFileAtomic` 用的是同一个。 */
function temporaryOf(landing: string): string {
  return `${landing}.${randomUUID()}.tmp`;
}

function write(target: string, contents: string): string {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function ctx(extra: Partial<ToolContext> = {}): ToolContext {
  return {
    ...fixture.ctx,
    agentHome: home,
    ...extra,
    policy: { ...fixture.ctx.policy, mode: 'danger-full-access' },
  };
}

beforeEach(() => {
  fixture = makeFixture('temporary-landing');
  home = path.join(fixture.base, 'home');
  fs.mkdirSync(home, { recursive: true });
});

afterEach(() => {
  fixture.cleanup();
});

describe('读那一侧：中间文件与正主同罪', () => {
  it('Read 拿不到 config.json 中间文件里的明文密钥', async () => {
    const target = write(temporaryOf(underHome('config.json')), `{"secret":"${SECRET}"}\n`);

    const result = await createReadTool().execute({ path: target }, ctx());

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain(SECRET);
  });

  it('Read 拿不到 daemon.json 中间文件里的控制面令牌', async () => {
    const target = write(temporaryOf(underHome('daemon.json')), `{"bootstrap":"${TOKEN}"}\n`);

    const result = await createReadTool().execute({ path: target }, ctx());

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain(TOKEN);
  });

  /*
   * **说得出为什么。** 模型（和排障的人）读到一句"路径不在白名单"只会换个写法再试；
   * 这里要的是三样：这是凭证、正主是哪一个、以及"它是写到一半的中间文件"——最后
   * 一样解释了为什么一个自己从没见过的文件名会被拒。
   */
  it('拒绝理由点得出正主是谁，也说得出这是一份中间文件', async () => {
    const target = write(temporaryOf(underHome('config.json')), '{}\n');

    const result = await createReadTool().execute({ path: target }, ctx());

    expect(result.output).toContain('凭证');
    expect(result.output).toContain(underHome('config.json'));
    expect(result.output).toContain(target);
  });

  it('用户自己的 notes.tmp 照读不误——判据是 uuid 形态，不是 .tmp 后缀', async () => {
    const target = write(underHome('notes.tmp'), `${OWN}\n`);

    const result = await createReadTool().execute({ path: target }, ctx());

    expect(result.ok).toBe(true);
    expect(result.output).toContain(OWN);
  });

  it('daemon.json.bak 照旧放行——「前缀蹭不过去」这条没被这次放宽', async () => {
    const target = write(underHome('daemon.json.bak'), `${OWN}\n`);

    const result = await createReadTool().execute({ path: target }, ctx());

    expect(result.ok).toBe(true);
  });

  it('uuid 缺一段就不是中间文件——判据不许松成"点分三段带 .tmp"', () => {
    expect(credentialReason(home, underHome('config.json.not-a-uuid.tmp'))).toBe(undefined);
  });
});

/**
 * **同一批字节，换 `Grep` 递归扫。**
 *
 * `Read` 一次问一个路径，路径级判定挡得住；`Grep` 的入参是查找根，读到哪些文件在
 * 调用之前没人知道。这一条用真进程跑真的 `grep -r`——替身里"命中行长什么样"是用例
 * 自己编的，编出来的东西证明不了产线上那条通道被堵住了。
 */
describe('Grep 那一侧：中间文件的命中行不许随结果回来', () => {
  const runner = createNodeProcessRunner();

  it('查找根指到数据根：中间文件里的密钥不回来，用户自己那份 .tmp 照常回来', async () => {
    write(temporaryOf(underHome('config.json')), `{"secret":"${SECRET}"}\n`);
    write(underHome('notes.tmp'), `${OWN}\n`);

    const result = await createGrepTool({ runner }).execute(
      { pattern: PATTERN, path: home },
      ctx(),
    );

    expect(result.ok).toBe(true);
    expect(result.output).not.toContain(SECRET);
    expect(result.output).toContain(OWN);
  });
});

describe('写那一侧：改中间文件等于改正主', () => {
  it('完全访问档下 Write 也拒绝写 daemon.json 的中间文件，且盘上没有字节', async () => {
    const target = temporaryOf(underHome('daemon.json'));

    const result = await createWriteTool().execute({ path: target, contents: '{}' }, ctx());

    expect(result.ok).toBe(false);
    expect(fs.existsSync(target)).toBe(false);
  });

  it('用户自己的 notes.tmp 照样写得进——这一刀只切在册文件的中间态', async () => {
    const target = underHome('notes.tmp');

    const result = await createWriteTool().execute({ path: target, contents: OWN }, ctx());

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toContain(OWN);
  });

  it('「改不得」那份清单也认得这个形状，且理由说得出它是中间文件', () => {
    const reason = runtimeCriticalReason(home, temporaryOf(underHome('daemon.json'))) ?? '';

    expect(reason).toContain(underHome('daemon.json'));
    expect(runtimeCriticalReason(home, underHome('notes.tmp'))).toBe(undefined);
  });
});

/**
 * **第三个出口：清单的枚举形态。**
 *
 * `credentialPaths` 交出的是**在册落点**，中间文件永远不在里面——uuid 是随机的，
 * 枚举不出来。它仍然咬得住那条通道，靠的是一条结构性事实：中间文件名是**在落点
 * 后面接后缀**，因此 `Grep` 那一层逐行剔除用的 `line.includes(落点)` 对它同样成立。
 *
 * 这一条把那个前提钉住：哪天中间文件改成"落点旁边另起一个名字"（`<home>/.tmp/xxx`
 * 之类），上面那条 `Grep` 用例会红，而这一条会说出红在哪里。
 */
describe('枚举那一侧：中间文件名是在册落点的扩展', () => {
  it('中间文件路径以在册落点为前缀，逐行剔除据此咬得住', () => {
    const landing = underHome('config.json');

    expect(credentialPaths(home)).toContain(landing);
    expect(temporaryOf(landing).startsWith(landing)).toBe(true);
  });
});
