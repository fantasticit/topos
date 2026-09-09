/**
 * **目录页要摆的那几栏真的从 `expert.json` 走到了 `summon.list`**
 * （`topos-expert-market` 已知口子 ⑦ 的了结，第 9 步的前置）。
 *
 * 口子 ⑦ 的原话是：`displayName` / `profession` / `displayDescription` / `tags` /
 * `quickPrompts` 在清单里**原样躺着**，而 `parseExpertPackage` 认得但不产出——
 * 今天没有任何一处代码读得到它们。于是 `summon.list` 回的那句描述是**模型面**那份
 * （写给模型看的、长、带边界说明），而目录卡上要摆的是**用户面**那句。
 *
 * 四条判据，各守一个不会报错的失败形态：
 *
 *  1. **写全了展示面的包，七栏逐栏取得到**——少任何一栏的现象都只是"卡片上空一块"；
 *  2. **只写了 `description` 的包，`displayDescription` 回退且无痕**（D1：不是显示
 *     "（未提供简介）"，那句话把一次正常的降级演成了一处缺陷）；
 *  3. **`{en, zh}` 对象读出中文**，不出 `[object Object]`——一种不抛异常、只在屏幕上
 *     现形、而且看起来像是"数据坏了"的坏；
 *  4. **团队的名单带得出人名与职业**。此前那一栏是 `string[]`（agent 标识），
 *     摆在详情弹窗里就是一列 `requirement-analyst` 这样的英文标识。
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import type { SummonListing } from '@/summon.js';

import { openWorkspace, withHost } from './support.js';

/** 一个**什么展示面都没写**的第三方专家包。实物里 15 个包有 4 个是这个形状。 */
const PLAIN_ID = 'plain-expert';
const PLAIN_DESCRIPTION =
  '证据核对员：按给定判据逐条核对，分错/缺/可改进三类报回。只读，不改动任何文件。';

function agentFile(name: string, description: string, body: string): string {
  return ['---', `name: ${name}`, `description: ${description}`, '---', '', body, ''].join('\n');
}

/**
 * 在 `<home>/plugins/` 下种一个只写了 `description` 的专家包。
 *
 * **随仓预制的那 15 个包里没有这个形状与"写全了"的形状同时可用的一对**，而回退那一条
 * 必须由一个真的没写 `displayDescription` 的包来守——拿写全了的包去测回退，
 * 把回退删掉用例照样绿。
 */
function plantPlainExpert(home: string): void {
  const root = path.join(home, 'plugins', PLAIN_ID);
  mkdirSync(path.join(root, 'agents'), { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: PLAIN_ID,
      version: '1.0.0',
      toposKernel: { entry: 'index.mjs', registers: { experts: [PLAIN_ID] } },
    }),
  );
  writeFileSync(path.join(root, 'index.mjs'), 'export function activate() {}\n');
  writeFileSync(
    path.join(root, 'expert.json'),
    JSON.stringify({
      name: PLAIN_ID,
      version: '1.0.0',
      description: PLAIN_DESCRIPTION,
      expertType: 'agent',
      agentName: PLAIN_ID,
    }),
  );
  writeFileSync(
    path.join(root, 'agents', `${PLAIN_ID}.md`),
    agentFile(PLAIN_ID, '逐条核对证据', '你按判据逐条核对。'),
  );
}

interface Catalog {
  readonly experts: readonly SummonListing[];
  readonly teams: readonly SummonListing[];
}

/** 起一台装着预制专家包的宿主，问一遍 `summon.list`。 */
async function catalogOf(seed?: (home: string) => void): Promise<Catalog> {
  let listed: Catalog = { experts: [], teams: [] };
  await withHost(
    async (host: ToposHost) => {
      await openWorkspace(host);
      const reply = (await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'summon.list',
        params: { workspaceId: 'w1' },
      })) as { result?: Catalog };
      listed = reply.result ?? listed;
    },
    {
      ...(seed === undefined ? {} : { seed }),
      pluginTrust: vi.fn(async (): Promise<boolean> => true),
    },
  );
  return listed;
}

function entryOf(rows: readonly SummonListing[], id: string): SummonListing {
  const found = rows.find((one) => one.id === id);
  if (found === undefined) {
    throw new Error(`清单里没有 ${id}；可选的是：${rows.map((one) => one.id).join(' / ')}`);
  }
  return found;
}

describe('summon.list 摆得出目录卡要的那几栏', () => {
  it('第三方专家标明可删除及其提供方，随应用提供的专家不标记', async () => {
    const listed = await catalogOf(plantPlainExpert);
    const thirdParty = entryOf(listed.experts, PLAIN_ID);
    const builtin = entryOf(listed.experts, 'ui-designer');

    expect(thirdParty).toMatchObject({ removable: true, providerId: PLAIN_ID });
    expect(builtin).not.toHaveProperty('removable', true);
  });

  it('summon.remove 删除第三方专家时卸载其整个提供方插件', async () => {
    await withHost(
      async (host, home) => {
        await openWorkspace(host);
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'summon.list',
          params: { workspaceId: 'w1' },
        });

        const removed = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'summon.remove',
          params: { workspaceId: 'w1', kind: 'expert', id: PLAIN_ID },
        });

        expect(removed).toMatchObject({
          result: { id: PLAIN_ID, kind: 'expert', removed: true, restartRequired: true },
        });
        expect(existsSync(path.join(home, 'plugins', PLAIN_ID))).toBe(false);
      },
      { seed: plantPlainExpert, pluginTrust: vi.fn(async (): Promise<boolean> => true) },
    );
  });

  it('写全了展示面的包，七栏逐栏取得到，且模型面与用户面是分开的两栏', async () => {
    const listed = await catalogOf();
    const entry = entryOf(listed.experts, 'ui-designer');

    expect(entry.displayName).toBe('像素君');
    expect(entry.profession).toBe('UI设计师');
    expect(entry.displayDescription).toBe(
      '精通设计系统和组件库，追求像素级完美，打造无障碍用户界面',
    );
    expect(entry.tags).toEqual(['UI设计', '组件库', '界面规范']);
    expect(entry.quickPrompts).toContain('为产品搭建完整设计规范系统');
    /*
     * **分类也读中文。** 源里 `categoryId` 是这份清单里唯一没做 `{en, zh}` 的一栏
     * （其余每一栏都是双语），照原样透传的结果是页签上直接印着 `01-ProductDesign`。
     * 补成双语之后它与其余各栏走同一条降级（`localized.ts`，zh 优先），
     * 界面那侧一行代码都不用改。
     */
    expect(entry.category).toBe('产品与设计');
    /*
     * **D1 的整条裁决落在这一行**：模型面那句写清边界（英文原文，长），用户面那句
     * 说人话。合成一栏的结果是两边都不称职，而合成之后没有任何一处会报错。
     */
    expect(entry.description).not.toBe(entry.displayDescription);
  });

  it('只写了 description 的包，displayDescription 逐字回退且不掺任何提示语', async () => {
    const listed = await catalogOf(plantPlainExpert);
    const entry = entryOf(listed.experts, PLAIN_ID);

    // **逐字**，不是"大致是那句话"：掺一句「（未提供简介）」把一次正常的降级演成缺陷。
    expect(entry.displayDescription).toBe(PLAIN_DESCRIPTION);
    expect(entry.description).toBe(PLAIN_DESCRIPTION);
    /*
     * **身份那两栏反过来：没写就缺席，本层不替它回退。** 人名回退到职业的结果是
     * 卡片上一大一小两行同样的字，而用户读不出那是「今天还没有人名」——界面据这个
     * 信号决定摆不摆那一行，本层填上就等于把信号抹掉了。
     */
    expect(entry.displayName).toBeUndefined();
    expect(entry.profession).toBeUndefined();
    expect(entry.tags).toEqual([]);
    expect(entry.quickPrompts).toEqual([]);
    expect(entry.category).toBeUndefined();
  });

  it('{ en, zh } 的字段读出中文，整条里一个 [object Object] 都没有', async () => {
    const listed = await catalogOf();
    const entry = entryOf(listed.teams, 'product-strategy-team');

    expect(entry.displayName).toBe('产品战略团队');
    expect(entry.profession).toBe('产品战略与管理');
    /*
     * 「schema 只收 string」若落成 `String(value)`，卡片上会是 `[object Object]`——
     * 不抛异常、只在屏幕上现形。整条一起扫，因为漏的是哪一栏事先并不知道。
     */
    expect(JSON.stringify(entry)).not.toContain('object Object');
  });

  it('团队的名单带得出人名与职业，主理人排在第一位且认得出来', async () => {
    const listed = await catalogOf();
    const entry = entryOf(listed.teams, 'product-strategy-team');

    expect(entry.members[0]).toEqual({
      id: 'product-director',
      expert: 'product-director',
      displayName: '方向明',
      profession: '产品舵手',
      role: 'leader',
      avatar: 'avatars/team-lead.png',
    });
    expect(entry.members).toContainEqual({
      id: 'requirement-analyst',
      expert: 'requirement-analyst',
      displayName: '析客',
      profession: '需求分析师',
      role: 'member',
      avatar: 'avatars/requirement-analyst.png',
    });
    // 主理人在名单里，而 `lead` 那一栏仍然指得到他——星标不必靠位置猜。
    expect(entry.lead).toBe('product-director');
  });

  it('单专家包的名单是空的——一位专家没有成员', async () => {
    const listed = await catalogOf();

    expect(entryOf(listed.experts, 'ui-designer').members).toEqual([]);
  });
});

/**
 * **23 份清单里的分类名是手写的中文串，写歪一个就多一个页签。**
 *
 * 源里 `categoryId` 是那份清单里唯一没做 `{en, zh}` 的一栏，于是中文名是我们补的，
 * 不是读来的。补法是每份各写各的——**没有一处集中的表**（刻意如此：一张显示名表
 * 在第 15 个分类出现时不会报错，只会把它悄悄归到「其它」）。
 *
 * 代价是漂移：`工程` 写成 `工程开发`，那个包就独占一个只有它一张卡的页签，
 * 而目录页、解析器、类型三处都不会响。这一条守的就是它——**断的是取值的集合**，
 * 不是某一个包归在哪一类（后者改一次数据就要改一次用例，那会把用例训练成橡皮图章）。
 */
describe('随仓预制那批的分类名不许各写各的', () => {
  it('分类取值来自一个小的闭集——多出一个拼法就红', async () => {
    const listed = await catalogOf();
    const all = [...listed.experts, ...listed.teams];
    const categories = new Set(
      all.map((one) => one.category).filter((one): one is string => one !== undefined),
    );

    expect([...categories].sort()).toEqual(
      [
        '产品与设计',
        '内容与创意',
        '工具',
        '工程',
        '数据与 AI',
        '行业咨询',
        '运营与人力',
        '金融与投资',
        '项目与质量',
      ].sort(),
    );
  });

  it('同一类里的包真的归到了同一格——集合对了不等于分组对了', async () => {
    const listed = await catalogOf();
    const engineering = listed.experts.filter((one) => one.category === '工程');

    // 工程分类包含七个单专家包，新增工程教练也必须归入同一分类。
    expect(engineering.map((one) => one.id).sort()).toEqual(
      [
        'backend-architect',
        'dev-ops-automation-engineer',
        'engineering-workflow-skills',
        'frontend-developer',
        'modern-webapp',
        'senior-developer',
        'workspace-builder',
      ].sort(),
    );
  });
});
