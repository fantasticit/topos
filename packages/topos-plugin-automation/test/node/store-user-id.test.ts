import { describe, expect, it } from 'vitest';

import { AutomationError } from '@/errors.js';
import { createAutomationStore, type AutomationStoreOptions } from '@/node/store.js';
import { MAX_USER_ID_BYTES, isUsableAutomationUserId } from '@/task-doc.js';

/**
 * **用户名那一格量错了尺子。**
 *
 * `createAutomationStore` 从前拿 `assertId`（`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`）去量
 * `userId`。那把尺子的注释自陈是「文件名与**事件流 id** 的交集」——而 `userId` 从来
 * 不当流 id，它只当路径段用（`automationTaskKey` / `automationTasksPrefix` 与运行记录
 * 的目录）。对它而言那把尺子本来就过严。
 *
 * ## 撞上时有多难查
 *
 * `topos init` 的用户名一格**收中文**（它自己那条用例填的就是「小明」）。而这一抛发生
 * 在**装配期**：
 *
 *  - 命令行那一路，装上工具之后 `topos run` 被整个打死；
 *  - 桌面宿主更重——`main.ts` 起后台服务时就造这份 store，抛出去等于这类用户**一个
 *    后台服务都起不来**。
 *
 * 而错误说的是「定时任务「小明」保存失败：任务标识 "小明" 不可用」——**指向一个用户
 * 根本没建过的任务**。真正坏掉的是组合根传进来的那个值。
 *
 * ## 尺子换了，但没有换松
 *
 * 用户名仍然要能安全地当一段路径：空串、前后空白、`.` / `..`、分隔符与控制字符一律
 * 拒绝。放开的只有"必须是 ASCII 字母数字"这一条——那一条是流 id 的要求，不是路径段的。
 */
const noopDocs = {} as AutomationStoreOptions['docs'];
const noopRuns = {} as AutomationStoreOptions['runs'];

function storeWith(userId: string): () => unknown {
  return () =>
    createAutomationStore({
      docs: noopDocs,
      runs: noopRuns,
      userId,
      now: () => 0,
      defaultTimeZone: 'UTC',
    });
}

describe('用户名当路径段量，不当事件流 id 量', () => {
  it('中文用户名建得出 store——`topos init` 收的就是这种', () => {
    expect(storeWith('小明')).not.toThrow();
  });

  it('其它非 ASCII 用户名同样建得出', () => {
    expect(storeWith('Ольга')).not.toThrow();
    expect(storeWith('たなか')).not.toThrow();
  });

  it('ASCII 那一批照旧', () => {
    expect(storeWith('local')).not.toThrow();
    expect(storeWith('user.name_1-2')).not.toThrow();
  });

  /**
   * **放开的是字符集，不是安全性。** 下面每一条都能把写入引到用户名那一段之外，
   * 或者引到一个不存在的地方——它们仍然要在**装配期**当场被拒，而不是等到某次
   * 写盘时才现形。
   */
  it.each([
    ['空串', ''],
    ['只有空白', '   '],
    ['前后有空白', ' 小明 '],
    ['当前目录', '.'],
    ['上一级', '..'],
    ['带上一级', '../etc'],
    ['正斜杠', 'a/b'],
    ['反斜杠', 'a\\b'],
    /*
     * **控制字符逐类各来一条。** `assertUserId` 的注释点名要挡换行、制表与 `\x7f`
     * ——只测 NUL 的话，把判据从"码位 < 0x20 或 == 0x7f"缩成"== 0"照样全绿。
     *
     * 写法上一律走 `String.fromCharCode`，**不嵌字面量**：嵌进去 git 会把整个文件
     * 当二进制（`Bin 0 -> N bytes`），评审在 diff 里一个字都看不见——这份用例第一版
     * 就是那样，是评审替我发现的。
     */
    ['NUL 字节', `a${String.fromCharCode(0)}b`],
    ['换行', `a${String.fromCharCode(10)}b`],
    ['制表', `a${String.fromCharCode(9)}b`],
    ['DEL', `a${String.fromCharCode(127)}b`],
  ])('%s 仍然当场拒绝', (_label, userId) => {
    expect(storeWith(userId)).toThrow(AutomationError);
  });
});

/** UTF-8 字节数，与实现那一侧同一种数法。 */
const bytesOf = (value: string): number => new TextEncoder().encode(value).length;

/**
 * **换尺子的时候，长度那一格被整个丢掉了。**
 *
 * 旧尺子（`assertId` 的 `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`）里有一个 `{0,63}`；
 * 新函数放开字符集时把整条正则换掉了，于是**一个字符都不限**。而这一格从头到尾只当
 * 一段目录名用，常见文件系统对单个路径段的上限是 255 字节——超了不会有任何一处拦下，
 * 它会一路走到装配期的 `mkdir`，抛一句 `ENAMETOOLONG`，而那时的现象是这类用户**一个
 * 后台服务都起不来**，错误里一个字都不提名字太长。
 *
 * 边界两侧都测：只测"太长的拒了"的话，把上限改成 1 照样全绿，而那会把中文用户名
 * 重新打死一遍——这份用例存在的全部理由就是别再犯这件事。
 */
describe('用户名有长度上限，且按字节量', () => {
  it('恰好到上限的建得出来', () => {
    expect(bytesOf('a'.repeat(MAX_USER_ID_BYTES))).toBe(MAX_USER_ID_BYTES);
    expect(storeWith('a'.repeat(MAX_USER_ID_BYTES))).not.toThrow();
  });

  it('超一个字节就拒', () => {
    expect(storeWith('a'.repeat(MAX_USER_ID_BYTES + 1))).toThrow(AutomationError);
  });

  /**
   * **按字节数不按字符数**：一个汉字三字节，85 个过得去、86 个（258 字节）过不去。
   * 数法一旦改成 `id.length`，下面第二条就绿了——而那正是"存得下吗"这个问题在盘上
   * 与在内存里给出两个答案的形态。
   */
  it('汉字按三字节算，不按一个字符算', () => {
    expect(bytesOf('我'.repeat(85))).toBe(255);
    expect(storeWith('我'.repeat(85))).not.toThrow();
    expect(storeWith('我'.repeat(86))).toThrow(AutomationError);
  });

  /** 谓词与 `assertUserId` 必须给同一个答案——这个谓词存在的全部意义就是这个。 */
  it('组合根那个谓词跟着同一把尺子', () => {
    expect(isUsableAutomationUserId('我'.repeat(85))).toBe(true);
    expect(isUsableAutomationUserId('我'.repeat(86))).toBe(false);
  });
});

/**
 * **拒绝语要逐条说得出限制**（`control/rules/user-facing-copy.md` 第三条禁令）。
 *
 * 它从前漏掉了 `.` 与 `..`：一个叫 `..` 的用户读完那句话，列出来的四条限制他一条都
 * 没违反，而系统仍然拒绝他。**那比不给理由更坏**——它看起来给了理由。
 *
 * 断言的不是措辞而是**覆盖**：`assertUserId` 真正在判的每一档，都要在那句话里找得到
 * 一个对得上的字眼。换一种说法（比如"目录分隔符"替掉 `/`）时这条会红，那是它该红——
 * 到那时改的是这张对照表，而不是把某一档从话里删掉。
 */
describe('拒绝语覆盖到每一档限制', () => {
  function messageOf(userId: string): string {
    try {
      storeWith(userId)();
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    throw new Error(`用户名 ${JSON.stringify(userId)} 本该被拒绝`);
  }

  /**
   * **拿去问的那个用户名，自己不许含着任何一个待查的字眼。**
   *
   * 第一版问的是 `'..'`，而它当场把断言喂饱了：拒绝语两处回显那个值（外壳的
   * 「..」与本句的 `".."`），于是把「不能是 . 或 ..」整段从实现里删掉，这条照样绿。
   * 变异检验当场逮到了它。换成一个只违反"前后带空白"的名字，回显里就一个待查字眼
   * 都没有——它违反哪一档不重要，这条查的是**那句话有没有把六档说全**。
   */
  const NEUTRAL_REJECT = ' x ';

  /** 六档各配一个探针字眼与一个人读的名字。**两条用例共用这一张表**（理由见下）。 */
  const COVERED: readonly (readonly [string, string])[] = [
    ['空', '空串与纯空白'],
    ['首尾空白', '前后带空白'],
    ['..', '`.` 与 `..`'],
    ['/', '路径分隔符'],
    ['控制字符', '控制字符'],
    [String(MAX_USER_ID_BYTES), '长度上限'],
  ];

  /**
   * **一个字眼被哪一段文字满足了，那一段就从待查文本里挖掉。**
   *
   * 「逐个 `includes`」有一个结构性的洞，而这份文件已经被同一类洞咬过两次：第一次是
   * 回显把断言喂饱（上面那条 `NEUTRAL_REJECT` 就是为它立的），第二次是**探针之间互相
   * 喂饱**——`'空'` 是 `'首尾空白'` 的子串，于是把「不能为空、」整段从实现里删掉，
   * `'空'` 仍然在「不能带首尾空白」里找得到，六档少一档而用例照绿。
   *
   * 挖掉之后**同一段文字只能喂饱一档**：少了「不能为空」，那个 `'空'` 字已经被
   * `'首尾空白'` 连着拿走了，于是 `'空'` 这一档当场缺席。
   *
   * **长的先认领**，这是这个写法能不能用的关键。左到右贪心会让 `'空'` 抢走
   * 「首尾空白」里那个字，于是把两档的顺序在句子里对调一下就能凭空红一条——一次
   * 完全正确的改稿被判红，正是让人干脆把用例删掉的失败方式。按字眼长度倒序认领
   * 之后，具体的那个先拿走自己那段，句子里怎么排都不影响结论。
   */
  function uncovered(explained: string): readonly string[] {
    let rest = explained;
    const missing = new Set<string>();
    for (const [token] of [...COVERED].sort(([a], [b]) => b.length - a.length)) {
      const at = rest.indexOf(token);
      if (at < 0) {
        missing.add(token);
        continue;
      }
      rest = rest.slice(0, at) + rest.slice(at + token.length);
    }
    return COVERED.filter(([token]) => missing.has(token)).map(([, name]) => name);
  }

  it('六档在那句话里都找得到，`.` 与 `..` 不许漏', () => {
    expect(uncovered(messageOf(NEUTRAL_REJECT))).toEqual([]);
  });

  /**
   * 回显里不含待查字眼，是上面那条成立的前提——它塌了上面那条就成了空话。
   *
   * **禁用字符集从 {@link COVERED} 推出来**，不再手抄一份：手抄的那份漏掉了
   * `MAX_USER_ID_BYTES` 那三个数字，而"加一档探针"与"守门那条跟着收紧"本来就该是
   * 同一个动作。
   */
  it('那个用户名自己没把断言喂饱', () => {
    const probeChars = new Set(COVERED.flatMap(([token]) => [...token]));

    expect([...NEUTRAL_REJECT].filter((ch) => probeChars.has(ch))).toEqual([]);
  });

  /**
   * **这条错说的是用户名，不是某一条定时任务。**
   *
   * 从前这一档走 `invalidTask` 那个外壳，于是屏幕上是「定时任务「小明」保存失败：…
   * 请在「定时任务」中修改该任务后重新保存」——**主语与下一步双双错位**：用户没建过
   * 一条叫「小明」的任务，也不该去任务编辑页改自己的用户名。而这一档最可能的触发者
   * 正是一个中文用户名的机器，它连后台服务都起不来，屏幕上却指着一条不存在的任务。
   *
   * 判据落在"指没指错地方"上：不许出现把它说成一次任务保存失败、或让用户去任务
   * 编辑页的说法；同时那句话仍要说得出这个标识是打哪来的（否则用户不知道去改什么）。
   */
  it('拒绝语指的是用户名这一格，不是让用户去改某条定时任务', () => {
    const explained = messageOf(NEUTRAL_REJECT);

    expect({
      misleads: /保存失败|在「定时任务」中修改/.test(explained),
      saysWhere: explained.includes('当前登录用户'),
    }).toEqual({ misleads: false, saysWhere: true });
  });
});
