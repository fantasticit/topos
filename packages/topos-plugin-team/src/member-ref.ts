/**
 * 成员执行者的**实例身份**：这个格式的唯一真相处。
 *
 * ## 为什么构造与解析必须成对住在一处
 *
 * `ref` 从裸成员名改成带团队限定之后，仓库里只有构造、没有解析。于是消费者只剩两条路：
 * 自己拆字符串（格式知识从此有第二份，改一处另一处静默失配），或者干脆不拆——直接
 * 把整串 `ref` 当成员名去匹配名册。后者的实测后果是：两人团队显示 4 张卡、真实成员
 * 全部标成「未分派」、屏幕上直接把 `member:研究团队:研究员` 印成人名。**一处都没报错。**
 *
 * 这一对因此同生同死，与本包 `memberAssignee` / `memberParamsOf` 是同一形态。
 *
 * ## 为什么必须带团队限定
 *
 * `ref` 是**并发键**（`@topos/plugin-work` 的 `gates.ts` 按它判「这个人此刻忙不忙」），
 * 而成员名只在**团内**唯一。两个团各有一位 `reviewer` 时，裸成员名会让它们共用一把键：
 * 甲团的复核在跑，乙团的复核被判为「本人正忙」而推不动——两个毫不相干的团互相锁死，
 * 且没有任何一处说得出为什么。团队名是这一层唯一能把它们分开的东西。
 *
 * ## 分隔符：转义反斜杠与冒号，其余原样
 *
 * **两个名字的字符约束是交叉的，两个字符各由一侧贡献**——只看一侧会误以为只需转义一个：
 *
 *  - **团队名**走 `assertName` → `isSafePathSegment`（`paths.ts`）：**允许冒号**、禁反斜杠。
 *    于是「用冒号分三段再 `split(':')`」从一开始就不成立——团队 `订单:退款` 与成员 `复核`
 *    拆回来会得到团队 `订单`、成员 `退款`。这不是边角情况，那种团队名一个字都不违规。
 *  - **成员名**走 `parse.ts` 的 `MEMBER_LINE`（第一组 `[^:[\]]+?`）：**禁冒号**，
 *    但**允许反斜杠**。于是成员 `a\b` 照样进得来，不转义反斜杠它就会把真分隔符吃掉。
 *
 * 合起来才是完整的理由：**两个字符都得转义，而任何一侧单独看都只解释得了其中一个**。
 *
 * 三个候选，选了第三个：
 *
 *  1. **构造处校验并拒绝含冒号的名字**——把一次用户输入的合法取值变成运行期异常，
 *     而抛出的位置离 `TEAM.md` 已经隔了整条装配链，用户看到的是一句无从下手的错。
 *  2. **整段 `encodeURIComponent`**——round-trip 成立，但代价是把每一个中文名字都变成
 *     一长串 `%E7%A0%94...`。`ref` 名义上不透明，实际上它会进日志、进工作项记录、
 *     进排障时肉眼扫的那一列；把常见情形也一并打成乱码，只为了照顾罕见情形。
 *  3. **只转义有歧义的那两个字符**（`\` 与 `:`），其余原样。常见情形（名字里没有冒号）
 *     产物逐字可读——`member:研究团队:研究员`；罕见情形也精确还原——团队 `a:b`、
 *     成员 `c` 得到 `member:a\:b:c`。**转义符自己也必须转义**，否则一个名字里带反斜杠的
 *     成员会把后面那个真分隔符吃掉。
 *
 * 解析侧因此是一个逐字符的小扫描，不是 `split`。它**只认两种转义**（`\\` 与 `\:`）：
 * 放宽成「反斜杠后面跟什么都算转义」的话，`a\b` 会被当成合法输入解析成 `ab`，
 * 而它根本不是这个格式产出的东西——认不出的输入应当认不出。
 *
 * ## 它认不出什么
 *
 * 前缀对不上（裸成员名、别支执行体的 `ref`、空串）、段数不是两段（`member:` 只有一段，
 * `member:a:b:c` 有三段）、孤零零的结尾转义符（`member:a\`）——一律 `undefined`，不抛。
 * 调用点拿到的绝大多数 `ref` 本来就不是成员的，那是正常形态，不是错误。
 *
 * ## 它认错的那一种，以及为什么接受
 *
 * 升级之前建的成员项，`ref` 里存的是**裸成员名**（工作项记录只追加、原样落盘，
 * 见 `topos-team-orchestration` design 的「已知口子」）。一个名字恰好长成
 * `member:<x>:<y>` 的老成员会被认成团队 `x` 的成员 `y`。任何**带内标记**的格式都有这一档，
 * 换成 URL 编码也一样；代价是一次显示错位，而挡它要付的是一个外带的版本字段。
 *
 * ## 零运行时 import，这是窄入口的前提
 *
 * 本模块经 `@topos/plugin-team/member-ref` 直接给 webview 引用，而包主入口连着
 * `runtime.ts`（那里有 `node:path` / `node:url`），引进去的失败形态是白屏。
 * 判据不是「没有 `node:`」而是「一条运行时 import 都没有」——所以这里连
 * `MemberName` / `TeamName` 那两个类型别名都不从 `./types.js` 取：它们就是 `string`，
 * 而多一条 import 就多一条哪天被人从类型改成值的边。守它的是
 * `test/package/member-ref-entry.test.ts`。
 */

/**
 * 团队成员这一支执行者的**派发键**（`topos-pluggable-core` D5 的另一半）。
 *
 * `WorkAssignee` 此前有一支硬编码的 `{ kind: 'member', member }`，住在工作项那一块的
 * 类型里——那等于让工作项认识团队。现在它是一个 `ExtensionAssignee` 信封：
 * `extKind` 就是这个常量，`params.member` 是本包自己认识的那个字段。
 *
 * **这个字符串同时是三样东西的键**，且必须是同一个：执行体注册表的键、
 * `dispatchKeyOf` 的返回值（也就是 `WorkItemView.assignee` 的线上取值）、
 * 以及编排权判定「这是谁的节点」的判据。分开写就等于让三处慢慢分叉。
 *
 * **它住在这里而不是 `types.ts`**：派发键与 `ref` 是同一件事的两半（一个说「这是哪一支
 * 执行者」，一个说「是这一支里的哪一位」），读 `ref` 的人必然要先认这个键。
 * 隔在两个文件里，窄入口就只能捎上半件。
 */
export const MEMBER_ASSIGNEE_KIND = 'topos.team.member';

/** `ref` 的前缀。带冒号一起写死：判前缀与切正文用的是同一个常量，少一处能对不上的地方。 */
const MEMBER_REF_PREFIX = 'member:';

/** 段分隔符。它与 {@link ESCAPE} 是仅有的两个需要转义的字符。 */
const SEPARATOR = ':';

/** 转义符。**它自己也要转义**，否则名字里的反斜杠会吃掉后面那个分隔符。 */
const ESCAPE = '\\';

/** 一段任意文本 → 一段不含裸分隔符的文本。转义只此两个字符，其余原样保留。 */
function escapeSegment(value: string): string {
  return value.replace(/[\\:]/g, (ch) => `${ESCAPE}${ch}`);
}

/**
 * 造一位成员的实例身份。**只此一处**。
 *
 * 对任意 `team` / `member`（含冒号、反斜杠、空格、中文、空串）都满足
 * `memberOfRef(memberRefOf(t, m))` 逐字还原——论证与取舍见文件头。
 */
export function memberRefOf(team: string, member: string): string {
  return `${MEMBER_REF_PREFIX}${escapeSegment(team)}${SEPARATOR}${escapeSegment(member)}`;
}

/** 拆开之后的两段。 */
export interface MemberRefParts {
  readonly team: string;
  readonly member: string;
}

/**
 * 正文（去掉前缀之后那一截）→ 逐段还原。**认不出返回 `undefined`**。
 *
 * 逐字符扫描而不是 `split`：分隔符可以被转义，`split` 看不见转义。
 * 用 `for...of` 而不是下标循环，是因为它按**码位**迭代——一个星平面字符（emoji 团队名）
 * 的代理对会作为一个整体走过来，不会在中途被拆成两半再拼回去。
 */
function segmentsOf(body: string): readonly string[] | undefined {
  const segments: string[] = [];
  let current = '';
  let escaped = false;
  for (const ch of body) {
    if (escaped) {
      // 只认 `\\` 与 `\:` 两种。其余组合不是这个格式产出的东西，认不出就是认不出。
      if (ch !== ESCAPE && ch !== SEPARATOR) {
        return undefined;
      }
      current += ch;
      escaped = false;
    } else if (ch === ESCAPE) {
      escaped = true;
    } else if (ch === SEPARATOR) {
      segments.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  // 结尾一个孤零零的转义符：它在说「下一个字符是字面量」，而下一个字符不存在。
  if (escaped) {
    return undefined;
  }
  segments.push(current);
  return segments;
}

/**
 * 把一个实例身份拆回团队与成员。**认不出返回 `undefined`，不抛。**
 *
 * 一棵树上绝大多数 `ref` 不是成员的（别支执行体有自己的身份、老记录里干脆没有），
 * 那是正常形态而不是错误——与 `memberParamsOf` 同一条。
 */
export function memberOfRef(ref: string): MemberRefParts | undefined {
  if (!ref.startsWith(MEMBER_REF_PREFIX)) {
    return undefined;
  }
  const segments = segmentsOf(ref.slice(MEMBER_REF_PREFIX.length));
  // 恰好两段。`member:` 只有一段，`member:a:b:c` 有三段——都不是这个格式。
  if (segments === undefined || segments.length !== 2) {
    return undefined;
  }
  const [team, member] = segments;
  return team === undefined || member === undefined ? undefined : { team, member };
}
