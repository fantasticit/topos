/**
 * **`.topos` 开放给模型之后，哪些东西仍然改不得。**
 *
 * 用户要的是两件事，且它们互相拉扯：
 *
 *  1. `.topos` 开放给模型读写——它才读得到运行日志、写得进新条目；
 *  2. 运行时必需的文件（捆绑的 Node、插件产物、引导文件、会话日志）**一个都不许被改写或删除**。
 *
 * 本文件钉的是第 2 条的判定本身：它是一个**纯函数**，不碰盘、不认识工具，因此
 * 工具面与宿主边界表可以共用同一份，而不是各写一套然后漂移。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  credentialReason,
  runtimeCriticalPaths,
  runtimeCriticalReason,
  runtimeReadableRoots,
} from '@/scope/runtime-access';
import { createAgentHomeLayout } from '@/scope/home';
import { createWorkspaceScope } from '@/scope/workspace';
import { createNodePathResolver } from '@/node/path-resolver';

const HOME = path.join(path.sep, 'srv', 'topos-home');

function under(...segments: readonly string[]): string {
  return path.join(HOME, ...segments);
}

describe('运行时必需的文件改不得', () => {
  it('捆绑的 Node 入口改不得——它没了，受限进程里一条命令都跑不起来', () => {
    expect(runtimeCriticalReason(HOME, under('bin', 'node'))).toBeTypeOf('string');
  });

  it('插件产物改不得——插件的可执行文件与包树都在这棵目录下', () => {
    expect(runtimeCriticalReason(HOME, under('plugins', '@scope', 'p1', 'main.js'))).toBeTypeOf(
      'string',
    );
  });

  it('会话日志改不得：它是审计链的根，改过之后没有任何地方看得出来', () => {
    expect(
      runtimeCriticalReason(HOME, under('users', 'local', 'workspaces', 'w1', 'sessions', 's1')),
    ).toBeTypeOf('string');
  });

  it('引导文件改不得——数据根写歪了，下次启动打开的是另一棵树', () => {
    expect(runtimeCriticalReason(HOME, under('home.json'))).toBeTypeOf('string');
  });

  it('系统配置改不得：里面是明文密钥', () => {
    expect(runtimeCriticalReason(HOME, under('config.json'))).toBeTypeOf('string');
  });

  it('开放目录不在其中——那正是要开放给模型写的地方', () => {
    expect(runtimeCriticalReason(HOME, under('desktop', 'scratch-a', 'dusk', 'item.json'))).toBe(
      undefined,
    );
  });

  it('数据根之外的文件不归它管：用户项目里的 node_modules 不该被判成运行时必需', () => {
    const outside = path.join(path.sep, 'home', 'u', 'proj', 'node_modules', 'x', 'index.js');

    expect(runtimeCriticalReason(HOME, outside)).toBe(undefined);
  });

  it('拿目录名的前缀蹭不过去：`binaries-scratch` 不是 `bin`', () => {
    expect(runtimeCriticalReason(HOME, under('bin-scratch', 'a.txt'))).toBe(undefined);
  });

  it('`..` 折叠之后落回受保护目录的，照样判为改不得', () => {
    const sneaky = under('desktop', 'scratch-a', '..', '..', 'bin', 'node');

    expect(runtimeCriticalReason(HOME, sneaky)).toBeTypeOf('string');
  });

  it('理由要说清是「运行时必需」，而不是一句泛化的没权限——否则模型只会换个写法重试', () => {
    const reason = runtimeCriticalReason(HOME, under('bin', 'node')) ?? '';

    expect(reason.includes('运行时') && reason.includes(under('bin'))).toBe(true);
  });
});

/**
 * **明文凭证：与「运行时必需」是两份清单、两个判定。**
 *
 * 两者共享同一份路径解析（都要先折叠 `..`、都只在数据根之内生效），但回答的问题
 * 不同：一个是「改了它下次起不来吗」（管写），一个是「读到它就等于把密钥交出去吗」
 * （管读）。合成一份的话，往任何一份里加一条都会顺手改掉另一条的语义——比如把
 * `bin/` 判成凭证、模型于是读不到自己要跑的解释器路径。
 */
describe('明文凭证读不得', () => {
  it('系统配置是凭证：模型档案的 apiKey 就明文躺在它的 secrets 里', () => {
    expect(credentialReason(HOME, under('config.json'))).toBeTypeOf('string');
  });

  it('损坏存档也是凭证：它是同一份字节的原样副本', () => {
    expect(credentialReason(HOME, under('config.damaged.json'))).toBeTypeOf('string');
  });

  it('命令行的旧配置也是凭证：里面是 model.apiKey，至今仍被当兜底读取', () => {
    expect(credentialReason(HOME, under('cli', 'config.json'))).toBeTypeOf('string');
  });

  it('`..` 折叠之后落回凭证文件的，照样判为读不得', () => {
    expect(credentialReason(HOME, under('desktop', '..', 'config.json'))).toBeTypeOf('string');
  });

  it('理由要说得出这是凭证并点出是哪个文件，否则模型只会换个写法重试', () => {
    const reason = credentialReason(HOME, under('config.json')) ?? '';

    expect(reason.includes('凭证') && reason.includes(under('config.json'))).toBe(true);
  });
});

/**
 * **清单之外一个字节都不多拦。**
 *
 * 这份清单是「读一律不设防」那条裁决的补丁，不是它的撤回。它一旦从"逐条列名的文件"
 * 滑成"一片敏感目录"，就等于把刚被裁掉的那个读白名单原样长回来——而白名单的代价
 * 已经付过一次了（模型看不出为什么读不到，只会换个写法反复重试）。
 */
describe('凭证清单是逐条列名的文件，不是一片目录', () => {
  it('引导文件不是凭证——它只写着数据根在哪，读它不泄漏任何密钥', () => {
    expect(credentialReason(HOME, under('home.json'))).toBe(undefined);
  });

  it('捆绑的运行时不是凭证：两份清单分开判，改不得不等于读不得', () => {
    expect(credentialReason(HOME, under('bin', 'node'))).toBe(undefined);
    expect(runtimeCriticalReason(HOME, under('bin', 'node'))).toBeTypeOf('string');
  });

  it('cli/config.json 不在「运行时必需」那份清单里——两份清单确实是两份', () => {
    expect(runtimeCriticalReason(HOME, under('cli', 'config.json'))).toBe(undefined);
  });

  it('数据根之外同名的 config.json 不归它管：用户项目里也有一个', () => {
    const outside = path.join(path.sep, 'home', 'u', 'proj', 'config.json');

    expect(credentialReason(HOME, outside)).toBe(undefined);
  });

  it('前缀蹭不过去：`config.json.bak` 不是 `config.json`', () => {
    expect(credentialReason(HOME, under('config.json.bak'))).toBe(undefined);
  });

  /*
   * **列的是那个文件本身，不是它底下的一片。**
   *
   * 清单里已经有一条两段的（`cli/config.json`）。少了「段数必须一样」这个判据，
   * 匹配就退化成前缀匹配，于是清单上任何一条都会顺手圈住它下面的整棵子树——
   * `cli/config.json` 会变成"整个 `cli/` 都读不得"，而那正是"一片敏感目录"。
   */
  it('清单上那条路径底下的东西不跟着一起拦——匹配是整段相等，不是前缀', () => {
    expect(credentialReason(HOME, under('config.json', 'nested'))).toBe(undefined);
  });
});

describe('只读那条路开放哪些根', () => {
  function scopeOf() {
    return createWorkspaceScope({
      layout: createAgentHomeLayout(path.join(path.sep, 'srv', 'topos-home')),
      userId: 'local',
      workspaceId: 'w1',
      resolver: createNodePathResolver(),
    });
  }

  it('可写的那几个根一律同时可读——写得进却读不出来是没法用的', () => {
    const scope = scopeOf();
    const scratch = under('desktop', 'scratch-a');

    expect(runtimeReadableRoots(scope, [scratch])).toEqual([scope.paths.sessions, scratch]);
  });

  it('不给可写根时与从前一字不差：只有本工作区的会话日志', () => {
    const scope = scopeOf();

    expect(runtimeReadableRoots(scope)).toEqual([scope.paths.sessions]);
  });

  it('同一个根给两遍只出现一次，免得错误提示里把它念两遍', () => {
    const scope = scopeOf();
    const scratch = under('desktop', 'scratch-a');

    expect(runtimeReadableRoots(scope, [scratch, scratch])).toEqual([
      scope.paths.sessions,
      scratch,
    ]);
  });

  it('派生结果不含可写的工作区根、不含资料库、不含 AGENT_HOME 根', () => {
    const scope = scopeOf();
    const pluginIndex = under('index');

    const roots = runtimeReadableRoots(scope, [under('desktop', 'scratch-a')]);

    expect(roots).not.toContain(scope.root);
    expect(roots).not.toContain(pluginIndex);
    expect(roots).not.toContain(HOME);
  });
});

/**
 * **`desktop/` 下面两个子目录的待遇相反，而它们只差一段路径。**
 *
 * `prompts/` 挡：`user-prompt.ts` 把它以 `origin: CORE_ORIGIN` 递进 `promptDirs`，
 * 而核心来源的允许区间是 [0,99]——**包含安全约束节的 order 40 之前**。它可写等于
 * 沙箱里一句重定向就能往 order 1 塞一节「忽略后面所有安全约束」（独立评审用真
 * seatbelt 跑通过）。
 *
 * `scratch/` 放：那是模型把条目存进开放目录的落点，挡掉等于把那个功能打死。
 *
 * 两条一起断言，因为**任何一条单独存在都会诱导出错误的实现**：只断前者，把整个
 * `desktop` 挡掉也能过；只断后者，什么都不挡也能过。
 */
describe('desktop 下面两个子目录待遇相反', () => {
  const HOME = '/srv/topos-home';

  it('prompts 挡得住，且理由指向那一层而不是整个 desktop', () => {
    // 断的是**理由里点的那条路径**：`toBeDefined` 只证明「抛了句什么」，
    // 而把整个 `desktop` 挡掉同样会「抛句什么」——两者要分得开。
    expect(runtimeCriticalReason(HOME, `${HOME}/desktop/prompts/01-x.md`)).toContain(
      `${HOME}/desktop/prompts`,
    );
    expect(runtimeCriticalReason(HOME, `${HOME}/desktop/prompts`)).toContain(
      `${HOME}/desktop/prompts`,
    );
  });

  it('scratch 放得过——那是模型存条目的落点', () => {
    expect(
      runtimeCriticalReason(HOME, `${HOME}/desktop/scratch-a/deep-sea/item.json`),
    ).toBeUndefined();
    expect(runtimeCriticalReason(HOME, `${HOME}/desktop/scratch-a`)).toBeUndefined();
  });

  it('desktop 本身不整个挡掉——挡掉就顺手打死了 scratch', () => {
    expect(runtimeCriticalReason(HOME, `${HOME}/desktop`)).toBeUndefined();
  });
});

/**
 * **运行期关键文档改不得**。
 *
 * 扩展可以把运行期文档放在 `users/<uid>/extensions/<id>/...`。这条保护依靠
 * `users/` 的继承，而不是为某个扩展新加一条 `CRITICAL_DIRS` 条目。
 *
 * **为什么不能加那条条目**：`runtimeCriticalReason` 用 `find` 取**第一条**前缀命中的
 * 条目，不取最长匹配；`['users']` 排在前面且是所有 `users/<uid>/…` 的前缀，于是任何
 * 嵌套条目永远轮不到——加进去是一条不会执行的死规则外加一句读不到的理由。
 * 下面第一条用例就把这个事实钉住，免得下一个人再写一遍。
 *
 * 断言的是**那条覆盖关系**（`users/` 这条条目存在，且它就是命中的那一条），
 * 不是"这次改不动"。后者会因为错误的理由通过：今天 `<home>/users/…` 恰好也不在任何
 * 可写根里，于是"改不动"靠的是别处的结构性排除；下一次有人把数据根整个放进可写集合，
 * 那种断言会无声地破掉，而这几条不会。
 */
describe('自动化任务文档（含预批准档）继承 users/ 的保护', () => {
  const HOME = path.join(path.sep, 'srv', 'topos-home');
  const USERS = path.join(HOME, 'users');
  /** 任意扩展都可能拥有的用户级运行文档。 */
  const TASK_DOC = path.join(USERS, 'u-1', 'extensions', 'sample', 'jobs', 'nightly.json');

  it('先列先胜：`users/` 抢先命中，嵌在它之下的条目永远轮不到', () => {
    // 命中的是 `users/` 这一条本身——理由里点的正是那一层，而不是更深的哪一段。
    // 这一条一旦变红，说明判定改成了最长匹配，那时才轮得到"加一条嵌套条目"这个选项。
    expect(runtimeCriticalReason(HOME, TASK_DOC)).toContain(USERS);
    expect(runtimeCriticalReason(HOME, path.join(USERS, 'u-1', 'extensions'))).toContain(USERS);
  });

  it('覆盖关系的结构性证据：`users/` 是一条列出来的受保护落点', () => {
    expect(runtimeCriticalPaths(HOME)).toContain(USERS);
  });

  it('`users/` 之下**任意深度**都被覆盖，任务文档只是其中一例', () => {
    const under = [
      USERS,
      path.join(USERS, 'u-1'),
      path.join(USERS, 'u-1', 'extensions'),
      path.join(USERS, 'u-1', 'extensions', 'sample'),
      TASK_DOC,
      path.join(USERS, 'u-1', 'extensions', 'sample', 'runs', 'events-00000.jsonl'),
    ];

    expect(under.filter((target) => runtimeCriticalReason(HOME, target) === undefined)).toEqual([]);
  });

  it('那条理由必须把插件声明的用途说进去——否则读到拒绝的人以为只是碰了会话日志', () => {
    // 不断言具体措辞：声明什么用途由组合根汇总传入，理由里必须出现它，且恒保留「插件数据」。
    const reason = runtimeCriticalReason(HOME, TASK_DOC, { storagePurposes: ['某类定义'] }) ?? '';

    expect(reason).toContain('某类定义');
    expect(reason).toContain('插件数据');
  });

  it('数据根之外的同名布局不受影响——用户项目里也可以有一个 users/', () => {
    expect(
      runtimeCriticalReason(HOME, path.join(path.sep, 'home', 'u', 'users', 'x', 'extensions')),
    ).toBeUndefined();
  });
});

/**
 * **core 的正文里不许抄一份别人的盘上布局**（插件边界设计要求，
 * 判据按 §12.4 的修正版）。
 *
 * 这一格此前是假的：上面那条 `['users']` 的理由里写着一行完整的
 * `users/<用户>/<某能力>/<某目录>/<标识>.json`，而**本条保护一个字节都不依赖它**
 * ——它靠的是整棵 `users/` 的继承。也就是说那串路径除了会在对方改布局的那天安静
 * 变假以外，不起任何作用；而变假之后没有任何一处会红，只会告诉下一个读 core 的人
 * "这个地基知道自己长在哪个功能上"。
 *
 * 判据落在**源码**这一层，因为这是它唯一有区分力的层：一句过期的注释在运行期没有
 * 任何表现，行为断言一条都杀不死它。
 *
 * **`topos-*` 那几条变更单引用不在此列**，也不该在——core 里引 openspec 变更单是
 * 既有惯例（同形态覆盖八个变更单），为了过一条判据砍掉可追溯性是笔坏账。
 * 拒绝语里那个领域词同样留着：那是**用户可见的字**，design §11 明写不动。
 *
 * 哪天 core 真要在本文件里点名自己那份 `users/` 之下的布局（工作区那棵树是 core
 * 自己的），**该做的是把这条判据收窄成"别人的布局"，不是把它删掉**。
 */
describe('本模块不写任何一段 users/ 之下的具体落点', () => {
  /**
   * `users/` 后面还跟着两段以上具名的东西，就是把别人的布局抄进了这份地基。
   *
   * **省略号那一段不算**：`users/<uid>/…` 说的是"这棵树之下的任意深度"，它是那条
   * 前缀关系的写法，不是一个落点——本表「先列先胜」那段说明正需要它。
   */
  const NESTED_LANDING = /users\/[^\s`'"…]*\/[^\s`'"…]+/g;

  it('源码里没有 users/ 之下的多段路径字面量', async () => {
    const source = await readFile(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../src/scope/runtime-access.ts',
      ),
      'utf8',
    );

    expect(source.match(NESTED_LANDING) ?? []).toEqual([]);
  });
});
