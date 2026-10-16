/**
 * 团队的**管理面**：`team_start`（召集）与 `team_create`（组建）。
 *
 * ## 为什么现在有 `team_create`
 *
 * P7 写着「专家团：配置，不是临时组队。模型不能在运行时叫几个人来帮忙——那样每次
 * 组出来的阵容都不一样，事后没人答得出上次是谁干的」。**这条裁决的理由一个字没变。**
 *
 * `team_create` 写出去的是一份落在工作区里的 `TEAM.md`：可版本化、可 diff、可审计，
 * 与人手写的那份没有任何区别；产出 `TeamConfig` 的入口仍然只有 `parseTeamConfig`。
 * 变的只是这份文本可以由模型写。
 *
 * ## 为什么召集必须说"下一轮生效"
 *
 * 工具表与提示词节在运行开始时装配。中途热插一个团队，等于让同一次运行的后半段
 * 看到前半段日志里没有的东西——「模型可见即已记录」当场断掉。因此 `team_start`
 * 只改状态，而**返回值里必须说出口**：不说的话模型会当场去调 `blackboard_write`
 * 然后失败，而失败理由是「没有这个工具」，它没有任何线索该等一轮。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createNodeTeamSource } from '@/node/source';
import { parseExpertConfig } from '@core/expert/parse';
import type { ExpertSource } from '@core/expert/types';
import { createTeamAdminTools } from '@/admin-tools';
import { createWorkTools, type WorkStore } from '@topos/plugin-work';
import type { Tool, ToolContext } from '@core/tools/types';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const CTX = {} as ToolContext;

/** 空的工作项存储：本用例只问 `work_create` 认不认得出 `member` 这个取值，不落任何盘。 */
function emptyWorkStore(): WorkStore {
  return {
    load: () => Promise.resolve([]),
    apply: () => Promise.resolve({ ok: true, items: [], changed: [] }),
  };
}

const KNOWN_EXPERTS = ['planner', 'researcher', 'writer', 'reviewer'];

/** 本次装配注册了的工具名。专家的白名单只许是它的子集——模型造不出自己都没有的能力。 */
const KNOWN_TOOLS = ['Skill', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash'];

interface MemoryExperts extends ExpertSource {
  /** 盘上那份文本，按名字。用例据它断言"到底写下去了什么"。 */
  readonly texts: Map<string, string>;
}

/** 内存里的专家来源。`writable: false` 即这个部署只读（插件自带的那批就是这形态）。 */
function memoryExperts(names: readonly string[], writable = true): MemoryExperts {
  const texts = new Map(
    names.map((name) => [
      name,
      JSON.stringify({ name, description: `${name} 的活`, tools: ['Read'] }),
    ]),
  );
  return {
    texts,
    load: (name) => Promise.resolve(texts.get(name) ?? null),
    list: () => Promise.resolve([...texts.keys()]),
    ...(writable
      ? {
          save: (name: string, text: string) => {
            texts.set(name, text);
            return Promise.resolve();
          },
        }
      : {}),
  };
}

interface Harness {
  readonly start: Tool;
  readonly create: Tool;
  readonly createExpert: Tool;
  /** 被召集的那些团队名，按调用顺序。 */
  readonly selected: string[];
  readonly source: ReturnType<typeof createNodeTeamSource>;
  readonly experts: MemoryExperts;
}

async function makeTools(experts: MemoryExperts = memoryExperts(KNOWN_EXPERTS)): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-team-admin-'));
  roots.push(root);
  const source = createNodeTeamSource({ dir: path.join(root, 'teams') });
  const selected: string[] = [];
  const [start, create, createExpert] = createTeamAdminTools({
    source,
    experts,
    knownToolNames: () => KNOWN_TOOLS,
    select: (name) => {
      selected.push(name);
      return Promise.resolve();
    },
  });
  return {
    start: start as Tool,
    create: create as Tool,
    createExpert: createExpert as Tool,
    selected,
    source,
    experts,
  };
}

const MEMBERS = [
  { name: '调研', expert: 'researcher' },
  { name: '撰稿', expert: 'writer', writable: true },
];

async function createOne(tools: Harness, overrides: Record<string, unknown> = {}) {
  return tools.create.execute(
    {
      name: 'brief',
      description: '调研到成文',
      charter: '把问题变成一份有依据的结论。',
      leader: 'planner',
      members: MEMBERS,
      ...overrides,
    },
    CTX,
  );
}

describe('team_start：召集一个已存在的团队', () => {
  it('召集成功，并且**说清从下一轮生效**', async () => {
    const tools = await makeTools();
    await createOne(tools);

    const result = await tools.start.execute({ name: 'brief' }, CTX);

    expect(result.ok).toBe(true);
    expect(tools.selected).toEqual(['brief']);
    // 不说这一句，模型会当场去用黑板然后撞「没有这个工具」，而它猜不到该等一轮。
    expect(result.output).toContain('下一轮');
  });

  /**
   * **「下一轮生效」不止黑板一样，而返回值此前只说了黑板。**
   *
   * 这条是 D5（`topos-pluggable-core`）之后新长出来的死路。此前 `work_create` 的
   * `member` 那一支是**硬编码**在工作项那一块里的（`fe77463` 的
   * `work-tools.ts:192`：`if (raw === 'member')`），带不带团队都在；D5 把它改成由
   * 团队经 `teamWorkContribution` 贡献，于是**没有团队的那一轮，`assignee` 里根本
   * 没有 `member` 这个取值**。
   *
   * 而 `68-team.md` 教给模型的派活配方第一步就是
   * 「`work_create`：`assignee` 填 `member`」——那一节又恰恰要到下一轮才装上。
   * 于是刚召集完的模型手里只有 `64-team-admin.md`（它一个字都没讲派活），
   * 照着记忆去派活，撞的是一句「assignee 只能是 self / job / user」：一个刚被告知
   * "团队已召集"的模型，得到的回答是"根本没有成员这种执行者"。**它没有任何线索
   * 该等一轮**——返回值里只说了黑板。
   *
   * 判据两半都要：这一轮**真的**派不出去（防空头支票），且召集的返回值**提前点名**
   * 了那个工具与那个取值。只断前者，改坏返回值不会红；只断后者，`work_create` 哪天
   * 又把 `member` 无条件放回去了，这条用例会继续绿着教模型一件不再成立的事。
   */
  it('召集之后这一轮**也派不了活**，返回值要点名 work_create 与 member 这个取值', async () => {
    const tools = await makeTools();
    await createOne(tools);

    const started = await tools.start.execute({ name: 'brief' }, CTX);

    // 这一轮的 `work_create` 就是**没有团队**的那一份：一支贡献者都没有。
    const [create] = createWorkTools({ store: emptyWorkStore() });
    const rejected = await (create as Tool).execute(
      { id: 'w1', title: '派给撰稿', assignee: 'member', member: '撰稿' },
      CTX,
    );

    expect(rejected.ok, '本轮的 work_create 应当认不出 member 这一支').toBe(false);
    expect(started.output).toContain('work_create');
    expect(started.output).toContain('member');
  });

  it('团队不存在时被拒，理由里列出可选项——不然模型只能挨个猜名字', async () => {
    const tools = await makeTools();
    await createOne(tools);

    const result = await tools.start.execute({ name: '查无此团' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
    expect(result.output).toContain('brief');
    // 拒了就不许留下副作用：会话上不该记下一个召集不了的团队。
    expect(tools.selected).toEqual([]);
  });

  it('一个团队都没有时也说得清，而不是回一句空白', async () => {
    const tools = await makeTools();

    const result = await tools.start.execute({ name: '随便' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).not.toBe('');
  });

  it('名字为空是入参错误，不是"召集了一个没名字的团队"', async () => {
    const tools = await makeTools();

    expect((await tools.start.execute({ name: '  ' }, CTX)).ok).toBe(false);
  });
});

describe('team_create：把一份阵容落成 TEAM.md', () => {
  it('落盘之后 team_start 召集得起来——两个工具真的接得上', async () => {
    const tools = await makeTools();

    const made = await createOne(tools);
    const started = await tools.start.execute({ name: 'brief' }, CTX);

    expect([made.ok, started.ok]).toEqual([true, true]);
    expect(tools.selected).toEqual(['brief']);
  });

  it('落下去的是一份人能读、解析器也读得回来的 TEAM.md', async () => {
    const tools = await makeTools();
    await createOne(tools);

    const config = await tools.source.load('brief');

    expect(config?.leader).toBe('planner');
    expect(config?.members.map((member) => member.name)).toEqual(['调研', '撰稿']);
    expect(config?.members[1]?.writable).toBe(true);
  });

  it('引用了不存在的专家当场拒——召集出来的团队会少一个人，而那个人的活会没人干', async () => {
    const tools = await makeTools(memoryExperts(['planner', 'researcher']));

    const result = await createOne(tools);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('writer');
    // 拒了就一个字都不该落盘。
    expect(await tools.source.load('brief')).toBeNull();
  });

  /**
   * **已登记的专家名只在被拒时列出。** 64 节对专家只报数（与子代理 `expertRoster` 同一条
   * 裁决：名单每轮都发是七千多字符），模型拿名字的入口就是这条回执——缺了它，模型只能
   * 挨个猜名字，而每猜一次就是一步。
   */
  it('引用了不存在的专家时，回执列出全部已登记的专家名', async () => {
    const known = ['planner', 'researcher'];
    const tools = await makeTools(memoryExperts(known));

    const result = await createOne(tools);

    expect(result.ok).toBe(false);
    for (const name of known) {
      expect(result.output).toContain(name);
    }
  });

  it('文法表达不出来的当场拒（团章里的二级标题），不写一份召集不了的配置', async () => {
    const tools = await makeTools();

    const result = await createOne(tools, { charter: '目标。\n\n## 达成标准\n\n1. 做完' });

    expect(result.ok).toBe(false);
    expect(await tools.source.load('brief')).toBeNull();
  });

  it('缺必填项是入参错误，走返回值通道', async () => {
    const tools = await makeTools();

    for (const missing of ['name', 'charter', 'leader', 'members']) {
      const input: Record<string, unknown> = {
        name: 'brief',
        description: 'd',
        charter: 'c',
        leader: 'planner',
        members: MEMBERS,
      };
      delete input[missing];
      const result = await tools.create.execute(input, CTX);
      expect(result.ok, `缺 ${missing} 时应当被拒`).toBe(false);
    }
  });

  it('建完**不自动召集**——组建与召集是两件事，分开才查得出谁在什么时候改了阵容', async () => {
    const tools = await makeTools();

    await createOne(tools);

    expect(tools.selected).toEqual([]);
  });

  it('同名的团队已经登记时拒绝，且原来那份一个字节都没变', async () => {
    const tools = await makeTools();
    await createOne(tools);
    const before = await tools.source.load('brief');

    const again = await createOne(tools, { leader: 'researcher', charter: '换掉团章。' });

    expect(again.ok).toBe(false);
    expect(await tools.source.load('brief')).toEqual(before);
  });

  it('只差大小写的同名团队同样拒绝，原来那份不变', async () => {
    const tools = await makeTools();
    await createOne(tools, { name: 'Brief' });
    const before = await tools.source.load('Brief');

    const again = await createOne(tools, { name: 'brief', charter: '换掉团章。' });

    expect(again.ok).toBe(false);
    expect(await tools.source.list()).toEqual(['Brief']);
    expect(await tools.source.load('Brief')).toEqual(before);
  });

  it('来源不支持写入时如实说，而不是假装建好了', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-team-admin-ro-'));
    roots.push(root);
    const readOnly = createNodeTeamSource({ dir: path.join(root, 'teams') });
    const [, create] = createTeamAdminTools({
      // 只读来源：插件自带的那批、将来从数据库取的那种都是这个形态。
      source: { list: readOnly.list, load: readOnly.load },
      experts: memoryExperts(KNOWN_EXPERTS),
      knownToolNames: () => KNOWN_TOOLS,
      select: () => Promise.resolve(),
    });

    const result = await (create as Tool).execute(
      { name: 'x', description: 'd', charter: 'c', leader: 'planner', members: MEMBERS },
      CTX,
    );

    expect(result.ok).toBe(false);
    expect(result.output).toContain('不支持');
  });
});

/**
 * `expert_create`：**不再把模型限死在包自带的那八个专家上**。
 *
 * 用户的原话是「团队成员都是已有的专家，这样限制了模型能力」。放开它并不推翻
 * P7 那条裁决——`expert_create` 写出去的同样是一份**落在工作区里的配置文件**：
 * 可版本化、可 diff、可被用户改掉或删掉，产出 `ExpertConfig` 的入口仍然只有
 * `parseExpertConfig(text)`。
 *
 * 但它比 `team_create` 多两道闸，因为专家配置定义的是**能力面**：
 *
 *  1. **只能收窄，不能凭空长出能力**：白名单只许是本次装配已注册工具的子集。
 *  2. **不许改写已有的专家**：能覆盖 `researcher` 就等于能把一个只读专家悄悄改成
 *     可写的，而团队配置里那一行看起来一个字都没变。
 */
describe('expert_create：模型自己建一个专家', () => {
  const SPEC = {
    name: 'auditor',
    description: '审计员：逐条核对权限边界，只读不改。',
    tools: ['Read', 'Grep'],
  };

  it('落下去的是一份 parseExpertConfig 读得回来的配置', async () => {
    const tools = await makeTools();

    const result = await tools.createExpert.execute(SPEC, CTX);
    const config = parseExpertConfig(tools.experts.texts.get('auditor') ?? '', 'auditor');

    expect(result.ok).toBe(true);
    expect(config.tools).toEqual(['Read', 'Grep']);
    expect(config.description).toBe(SPEC.description);
  });

  it('建完就能直接进团队——两个工具真的接得上', async () => {
    const tools = await makeTools();

    await tools.createExpert.execute(SPEC, CTX);
    const team = await createOne(tools, {
      leader: 'auditor',
      members: [{ name: '审计', expert: 'auditor' }],
    });

    expect(team.ok).toBe(true);
    expect((await tools.source.load('brief'))?.leader).toBe('auditor');
  });

  it('缺省是只读——可写必须显式声明，与子代理默认更严的边界同一条裁决', async () => {
    const tools = await makeTools();

    await tools.createExpert.execute(SPEC, CTX);

    expect(
      parseExpertConfig(tools.experts.texts.get('auditor') ?? '', 'auditor').mode,
    ).toBeUndefined();
  });

  it('声明了本次装配没有的工具 → 拒，并列出可用的；一个字都不落盘', async () => {
    const tools = await makeTools();

    const result = await tools.createExpert.execute({ ...SPEC, tools: ['Read', 'SendEmail'] }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('SendEmail');
    expect(tools.experts.texts.has('auditor')).toBe(false);
  });

  it('数据里声明不出不受限执行——那是部署级决定', async () => {
    const tools = await makeTools();

    const result = await tools.createExpert.execute({ ...SPEC, mode: 'danger-full-access' }, CTX);

    expect(result.ok).toBe(false);
    expect(tools.experts.texts.has('auditor')).toBe(false);
  });

  it('同名的已经存在时拒绝，且**原来那份一个字节都没变**', async () => {
    const tools = await makeTools();
    const before = tools.experts.texts.get('researcher');

    const result = await tools.createExpert.execute(
      { ...SPEC, name: 'researcher', tools: ['Read', 'Write', 'Edit', 'Bash'] },
      CTX,
    );

    expect(result.ok).toBe(false);
    // 覆盖得了 researcher，就等于能把一个只读专家改成可写的，而团队配置那一行没变。
    expect(tools.experts.texts.get('researcher')).toBe(before);
  });

  it('必填项缺失走返回值通道，不抛', async () => {
    const tools = await makeTools();

    for (const missing of ['name', 'description', 'tools']) {
      const input: Record<string, unknown> = { ...SPEC };
      delete input[missing];
      expect((await tools.createExpert.execute(input, CTX)).ok, `缺 ${missing}`).toBe(false);
    }
  });

  it('专家来源只读时如实说，而不是假装建好了', async () => {
    const tools = await makeTools(memoryExperts(KNOWN_EXPERTS, false));

    const result = await tools.createExpert.execute(SPEC, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('不支持');
  });
});
