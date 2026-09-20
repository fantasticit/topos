/**
 * **召唤目录上没设头像时，那一格画什么**（`topos-agent-identity` D5）。
 *
 * ## 为什么是一处而不是各处各写一遍
 *
 * 同一张召唤卡的脸出现在三个渲染点：目录卡、详情弹窗的头（连同它的成员名单）、
 * `/` 与 `+` 那两档共用的选择器行。三处各写一遍
 * `initialsFallback(summonLinesOf(card).title)` 的后果不是行数——是其中一处写成了
 * `card.id`，于是同一位 Agent 在目录里是「评」、在选择器里是 `RE`，
 * 而没有任何一处会报错。
 *
 * ## 输入框下方那枚芯片**刻意不在这张表上**
 *
 * 字母那条裁决的理由是「一排长得一样的通用图标认不出谁是谁」（D5）——**它的适用
 * 边界就是那个"一排"**。芯片上只有一枚，名字就写在它右边半个字的位置，且整枚
 * 芯片本来就染着那一位的色调、没有独立的色块托住那个字：画出来是一个与紧邻的名字
 * 首字重复的裸字符，而不是一处身份标记。那里留着图标。
 *
 * ## 为什么走 `fallback` 而不是改 `AgentAvatar` 的缺省
 *
 * `AgentAvatar` 是全仓共用的：转录里的工具行、文件行、技能行也走它，那几处的兜底
 * 本来就该是一枚说明"这是哪一类事"的图标。把缺省换成字母，等于让一行「执行命令」
 * 顶着一个「执」字。**只有画的是一个人的那些行才传字母。**
 */
import { initialsFallback } from '../../../shared/ui/AgentAvatar.js';
import {
  memberLinesOf,
  summonLinesOf,
  type SummonCard,
  type SummonPerson,
} from '../model/summon-catalog.js';

/**
 * 这张卡没设头像时那一格的字；**小队回 `undefined`**，于是它照常退回
 * 「这是一群人」那枚图标。
 *
 * 小队不取字母是有判据的，不是漏了：一个小队没有一张脸，一个字母会把它读成一位
 * 成员——而目录里正好两档并排，读错的代价是点开才发现召唤的是一整个团。
 * 名单里每一行仍然是人，那一档走 {@link personFaceOf}。
 *
 * **取的是卡上那个大字**（`summonLinesOf` 的 `title`，人名缺席时才退到标识），
 * 与旁边那行字同源：字母与名字是同一件事的两种长度，两处各取各的必然对不上。
 */
export function cardFaceOf(card: SummonCard): string | undefined {
  return card.kind === 'team' ? undefined : initialsFallback(summonLinesOf(card).title);
}

/** 名单上一位没设头像时那一格的字。与卡片同一条：取的是那一行的大字。 */
export function personFaceOf(person: SummonPerson): string | undefined {
  return initialsFallback(memberLinesOf(person).title);
}
