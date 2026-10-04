import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  AGENT_TONES,
  assigneeToneOf,
  expertIdentityOf,
  memberIdentityOf,
  noticeToneOf,
  processIdentityOf,
  requestToneOf,
  taskToneOf,
  toolIdentityOf,
} from '@/shared/lib/agent-identity.js';

/** 内置专家的资产目录，相对本文件。 */
const EXPERTS_REL = '../../../../topos-core/assets/experts';

describe('专家身份', () => {
  /**
   * 名单与 `packages/topos-core/assets/experts/*.json` 一一对应。
   * 那边加一位而这边没加，界面上会显示英文标识——降级不报错，因此靠这条守着。
   */
  const BUILTIN = [
    'chief-editor',
    'researcher',
    'reviewer',
    'writer',
    'product-director',
    'architect',
    'engineer',
    'delivery-lead',
  ];

  it('预制专家都有中文名', () => {
    expect(BUILTIN.map((name) => expertIdentityOf(name).label)).toEqual([
      '研究主编',
      '课题研究员',
      '草稿审稿人',
      '报告撰写人',
      '产品舵手',
      '架构师',
      '开发工程师',
      '交付总监',
    ]);
  });

  /**
   * **称呼的真相源是资产里的 `profession`，这张表只是镜像**
   * （`topos-expert-market` 裁决①）。
   *
   * 这个词此前同时住在三处：资产描述的第一句、这张表的 `label`、以及本轮新增的
   * `profession`。三处平级就必然漂移——本仓已经踩过（工具名的三张表至今不同步）。
   * 裁决把 `profession` 定成唯一真相源之后，剩下两处各有归宿：描述第一句降级成
   * **散文**（全仓没有一行代码从它里面切称呼，也不许有），这张表降级成**镜像**，
   * 由这条用例逐字咬住。
   *
   * 为什么镜像还留着：这个模块跑在 webview 里，`subagent.started` 只发得出专家标识，
   * 它读不到资产 JSON。删掉这张表的代价是转录里显示 `fact-checker`。
   * **镜像与抄件的差别就是有没有这条用例**——漂了当场红，而不是等谁哪天看见。
   */
  it('这张表的中文名逐字来自资产的 profession，不是这里发明的', () => {
    const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), EXPERTS_REL);
    const declared = BUILTIN.map((name) => {
      const raw = JSON.parse(readFileSync(path.join(dir, `${name}.json`), 'utf8')) as {
        profession?: unknown;
      };
      return { name, profession: raw.profession };
    });

    expect(declared).toEqual(
      BUILTIN.map((name) => ({ name, profession: expertIdentityOf(name).label })),
    );
  });

  /**
   * **两边不许漂移。** core 那边新增一位专家、界面这边没加，后果是它在转录里显示
   * 成英文标识——降级不报错、没人会去查，因此只能靠机检守着。判据落在资产目录本身，
   * 不是另抄一份名单（抄两份就是同一个问题换个地方）。
   */
  it('预制专家名单与 core 的资产目录逐个对上', () => {
    const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), EXPERTS_REL);
    const assets = readdirSync(dir)
      .filter((file) => file.endsWith('.json'))
      .map((file) => path.basename(file, '.json'))
      .sort();
    expect([...BUILTIN].sort()).toEqual(assets);
  });

  it('预制专家各占一种色调、一个图标——同色同图标就等于没有身份', () => {
    expect(new Set(BUILTIN.map((name) => expertIdentityOf(name).tone)).size).toBe(BUILTIN.length);
    expect(new Set(BUILTIN.map((name) => expertIdentityOf(name).icon)).size).toBe(BUILTIN.length);
  });

  it('认不出的专家原样显示名字，不硬造中文名', () => {
    expect(expertIdentityOf('sre-oncall').label).toBe('sre-oncall');
    expect(expertIdentityOf('').label).toBe('');
  });

  it('认不出的专家按名字定色：同名恒定，且落在色板内', () => {
    const first = expertIdentityOf('sre-oncall').tone;
    expect(expertIdentityOf('sre-oncall').tone).toBe(first);
    expect(AGENT_TONES).toContain(first);
    expect(AGENT_TONES).toContain(expertIdentityOf('另一个专家').tone);
  });

  /**
   * **散得开**才有意义。「同名恒定 + 落在色板内」对一个恒返回同一档的实现也成立
   * （变异检验实测：把哈希换成常量，那条用例照样绿）——而一屏清一色的专家等于没有色调。
   */
  it('不同名字散到多档去，不是清一色', () => {
    const names = ['sre-oncall', '前端设计', 'qa', 'data-eng', 'release-bot', '安全审计'];
    expect(new Set(names.map((name) => expertIdentityOf(name).tone)).size).toBeGreaterThan(2);
  });

  it('专家图标不落到兜底那一个——认得出的必须自带图标', () => {
    expect(expertIdentityOf('researcher').icon).not.toBe(expertIdentityOf('sre-oncall').icon);
  });
});

/**
 * 成员的身份**由两件事拼起来**：名字与色调认的是"团里的哪个位置"，图标认的是
 * "用的是谁的本事"。这一段是变异检验逼出来的——看板那两条用例杀不死"色调改按专家取"
 * 与"图标改按成员名取"，因为它们断言的是屏幕上的字。判据于是挪到这一层：
 * 这两条判断本来就该在纯函数里立住。
 */
describe('成员身份', () => {
  it('同一个专家的两位成员不撞色——色调是用来认人的', () => {
    const lan = memberIdentityOf('阿岚', 'researcher');
    const man = memberIdentityOf('小满', 'researcher');

    expect(lan.tone).not.toBe(man.tone);
    expect(AGENT_TONES).toContain(lan.tone);
  });

  it('图标跟着专家走：同专家的两位同图标，换了专家就换图标', () => {
    expect(memberIdentityOf('阿岚', 'researcher').icon).toBe(
      memberIdentityOf('小满', 'researcher').icon,
    );
    expect(memberIdentityOf('阿岚', 'researcher').icon).not.toBe(
      memberIdentityOf('阿岚', 'writer').icon,
    );
  });

  it('成员行的名字是成员名，不是专家名', () => {
    const identity = processIdentityOf({ kind: 'member', name: '阿岚', expert: 'researcher' });

    expect(identity.label).toBe('阿岚');
    expect(identity.icon).toBe(expertIdentityOf('researcher').icon);
  });
});

describe('工具身份', () => {
  it('同一类事共用一种色调：三个任务列表工具同色，读与写不同色', () => {
    const work = ['work_create', 'work_update', 'work_query'].map(
      (name) => toolIdentityOf(name).tone,
    );
    expect(new Set(work).size).toBe(1);
    expect(toolIdentityOf('Read').tone).not.toBe(toolIdentityOf('Write').tone);
  });

  it('Windows 的 PowerShell 与 Bash 同一身份——那是同一件事', () => {
    expect(toolIdentityOf('PowerShell')).toEqual(toolIdentityOf('Bash'));
  });

  it('认不出的工具走中性色调与扳手图标，名字不变', () => {
    const unknown = toolIdentityOf('zoink_frobnicate');
    expect(unknown.tone).toBe('slate');
    expect(unknown.label).toBe('zoink_frobnicate');
    expect(toolIdentityOf(undefined).tone).toBe('slate');
  });

  it('插件展示描述覆盖不透明工具名，未携带时仍安全降级', () => {
    expect(
      toolIdentityOf('opaque-tool-name', {
        title: 'Remote · github · create_issue',
        tone: 'indigo',
        icon: 'plug',
      }),
    ).toEqual({
      label: 'Remote · github · create_issue',
      tone: 'indigo',
      icon: 'plug',
    });
    expect(toolIdentityOf('remote__github__create_issue')).toEqual({
      label: 'remote__github__create_issue',
      tone: 'slate',
      icon: 'wrench',
    });
    expect(
      toolIdentityOf('opaque-tool-name', {
        title: '过长'.repeat(61),
        tone: 'rose',
        icon: 'eraser',
      }),
    ).toEqual({ label: 'opaque-tool-name', tone: 'slate', icon: 'wrench' });
  });
});

describe('行身份', () => {
  it('子代理行的名字与色调跟着专家走，不跟着工具走', () => {
    const identity = processIdentityOf({ kind: 'subagent', name: 'researcher' });
    expect(identity.label).toBe(expertIdentityOf('researcher').label);
    expect(identity.tone).toBe(expertIdentityOf('researcher').tone);
  });

  it('没拿到专家名的子代理行仍有身份，标题留给调用方回退', () => {
    const identity = processIdentityOf({ kind: 'subagent' });
    expect(identity.label).toBe('');
    expect(AGENT_TONES).toContain(identity.tone);
  });

  it('工具行走工具身份，思考与流程各有自己的一档', () => {
    expect(processIdentityOf({ kind: 'tool', name: 'Bash' })).toEqual(toolIdentityOf('Bash'));
    expect(processIdentityOf({ kind: 'think' }).tone).not.toBe(
      processIdentityOf({ kind: 'workflow' }).tone,
    );
  });
});

describe('状态色调', () => {
  it('任务按状态取色：干完、跑着、受阻、失败各不相同', () => {
    const tones = ['done', 'in_progress', 'blocked', 'failed'].map((status) => taskToneOf(status));
    expect(new Set(tones).size).toBe(4);
    expect(taskToneOf(undefined)).toBe('slate');
  });

  it('提示按级别取色：error 与 warn 不同，认不出的走中性', () => {
    expect(noticeToneOf('error')).not.toBe(noticeToneOf('warn'));
    expect(noticeToneOf('info')).toBe('slate');
    expect(noticeToneOf(undefined)).toBe('slate');
  });

  it('「谁在干」四类各占一档，认不出的走中性', () => {
    const tones = ['job', 'subagent', 'member', 'user'].map((who) => assigneeToneOf(who));
    expect(new Set(tones).size).toBe(4);
    expect(assigneeToneOf('auditor')).toBe('slate');
    expect(assigneeToneOf(undefined)).toBe('slate');
  });

  it('未决请求与已答请求不同色——等着人点的那张必须扎眼', () => {
    expect(requestToneOf('pending', true)).toBe(requestToneOf(undefined, true));
    expect(requestToneOf('pending', true)).not.toBe(requestToneOf('answered', true));
    expect(requestToneOf('rejected', true)).not.toBe(requestToneOf('answered', true));
    expect(requestToneOf('cancelled', true)).toBe('slate');
  });

  /**
   * **状态说不出来的那张卡，颜色由"还等不等人答"定，不由状态定。**
   *
   * 两种来路要的颜色相反：刚到、还没入队的那一问就是等着人点的；重开客户端之后
   * 落点丢了的那些早就结束了（当初批没批只活在上一个界面进程里）。把后者也画成
   * 扎眼的那一档，用户会在一屏历史里看到一排喊他动手、却一张都点不动的卡片——
   * 那正是「退出应用再打开，答过的审批又回来了」这条 bug 在颜色上的那一半。
   */
  it('同样答不出状态，未决的扎眼、已结束的收进中性', () => {
    expect(requestToneOf(undefined, false)).toBe('slate');
    expect(requestToneOf(undefined, false)).not.toBe(requestToneOf(undefined, true));
  });
});
