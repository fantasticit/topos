/**
 * 成员实例身份 `ref` 的**构造与解析是一对**。
 *
 * 这份用例存在的理由是一次真事故：`ref` 从裸成员名改成带团队限定之后，仓库里只有构造
 * 没有解析，于是界面那一侧继续按裸成员名去匹配名册——**两边各自都编译得过、各自的用例
 * 也各自全绿**，合到一起才现形：两人团队显示 4 张卡、真实成员全部标成「未分派」、
 * 屏幕上直接把 `member:研究团队:研究员` 印成人名。
 *
 * 因此这里钉三样：
 *
 *  1. **round-trip 对任意名字成立**（含冒号——团队名与成员名是 `TEAM.md` 里的自由文本，
 *     一个字符都不禁）；
 *  2. **认不出的输入返回 `undefined` 而不是抛**，也不是"猜一个"；
 *  3. **Wire**：`memberAssignee` 真的走的是这一对（守的正是那次断掉的边界）。
 */
import { describe, expect, it } from 'vitest';

import { memberOfRef, memberRefOf } from '@/member-ref';
import { memberAssignee, memberParamsOf } from '@/types';

/**
 * round-trip 的输入表。每一档都是**真能从 `TEAM.md` 里敲出来的东西**，
 * 不是为了凑边界而造的：中文、空格、冒号、反斜杠、空串、超长、星平面字符。
 */
const ROUND_TRIP: readonly (readonly [team: string, member: string, why: string])[] = [
  ['研究团队', '研究员', '最常见的一档：中文，两边都不含特殊字符'],
  ['delivery', 'data-analyst', '英文加连字符'],
  ['排障 团队', '排障 工程师', '带空格——成员行里写空格完全合法'],
  ['订单:退款', '复核', '团队名含冒号：这一档是裸 `split` 拆错的那个'],
  ['交付', '复核:二审', '成员名含冒号'],
  ['a:b:c', 'd:e:f', '两边都含多个冒号'],
  ['C:\\盘', '备份\\归档', '含反斜杠——转义符自己也必须转义'],
  ['\\', ':', '整段就是一个转义符 / 一个分隔符'],
  ['', '', '两边都是空串'],
  ['', '孤儿', '只有成员名'],
  ['无人团队', '', '只有团队名'],
  ['member:', 'member:', '名字长得像前缀本身'],
  ['团'.repeat(4096), '员'.repeat(4096), '超长：两边各 4096 个字符'],
  ['🚀 团队', '🛠 工程师', '星平面字符——代理对不许在扫描时被拆开'],
];

/**
 * 认不出的输入。每一条都写清**它为什么不是这个格式**——一条只写"非法"的表，
 * 下一个人放宽解析时会照着删。
 */
const UNRECOGNIZED: readonly (readonly [ref: string, why: string])[] = [
  ['', '空串'],
  ['研究员', '裸成员名：升级之前的老记录里就是这个形态'],
  ['member', '只有前缀的头，连分隔符都没有'],
  ['member:', '正文是空的，只有一段（团队与成员之间那个分隔符不在）'],
  ['member:a:b:c', '三段——多出来的那个分隔符没有被转义，说明它不是这里造的'],
  ['member:a\\', '结尾一个孤零零的转义符：它在说"下一个是字面量"，而下一个不存在'],
  ['member:a\\x:b', '`\\x` 不是这个格式的转义（只认 `\\\\` 与 `\\:`）'],
  ['MEMBER:a:b', '前缀大小写不同'],
  [' member:a:b', '前面多一个空格——前缀是逐字比的'],
  ['topos.team.member:a:b', '派发键不是前缀，别把两者混成一个'],
];

describe('成员实例身份：构造与解析成对', () => {
  it.each(ROUND_TRIP)('拆回来逐字还原：%s / %s（%s）', (team, member) => {
    expect(memberOfRef(memberRefOf(team, member))).toEqual({ team, member });
  });

  it('常见那一档的产物逐字可读——这是选"只转义两个字符"而不是整段编码的全部理由', () => {
    expect(memberRefOf('研究团队', '研究员')).toBe('member:研究团队:研究员');
  });

  it('含冒号那一档把分隔符转义掉，而不是拒绝或截断', () => {
    expect(memberRefOf('订单:退款', '复核')).toBe('member:订单\\:退款:复核');
  });

  it.each(UNRECOGNIZED)('认不出就是 `undefined`：`%s`（%s）', (ref) => {
    expect(memberOfRef(ref)).toBeUndefined();
  });

  it('认不出的输入一条都不抛——一棵树上绝大多数 `ref` 本来就不是成员的', () => {
    /*
     * 断言的是**返回值**而不是"没抛"：`expect(fn).not.toThrow()` 在这里会退化成
     * 一条恒真项（函数体里根本没有 throw），而"返回了什么"才是调用方分流的依据。
     */
    expect(UNRECOGNIZED.map(([ref]) => memberOfRef(ref))).toEqual(
      UNRECOGNIZED.map(() => undefined),
    );
  });

  it('两个团各有一位同名成员时，身份不相等——这正是它必须带团队限定的理由', () => {
    expect(memberRefOf('甲团', 'reviewer')).not.toBe(memberRefOf('乙团', 'reviewer'));
  });
});

describe('Wire：`memberAssignee` 真的走这一对', () => {
  /*
   * **这一条守的是这次断掉的那条边界。** 上面那些 round-trip 全绿、而 `memberAssignee`
   * 自己拼一份格式（或者继续落裸成员名）时，界面照样匹配不上名册——纯函数对不对，
   * 与"产出 `ref` 的那一处用不用它"是两件事。
   */
  it.each(ROUND_TRIP)('信封上的 `ref` 拆回来等于入参：%s / %s（%s）', (team, member) => {
    const assignee = memberAssignee(team, member);

    expect(memberOfRef(assignee.ref ?? '')).toEqual({ team, member });
  });

  it('`params.member` 仍是**裸成员名**——它与 `ref` 是两个取值空间，这份冗余是有意的', () => {
    /*
     * `memberParamsOf` 是编排权判定的支点（`authority.ts`），判的是"这是谁的节点"，
     * 而那个判定在团内进行、拿到的就是裸成员名。把它跟着 `ref` 一起改成带限定的形式，
     * 等于让编排权去比一个它根本没有的团队名。
     */
    expect(memberParamsOf(memberAssignee('订单:退款', '复核'))).toBe('复核');
  });
});
