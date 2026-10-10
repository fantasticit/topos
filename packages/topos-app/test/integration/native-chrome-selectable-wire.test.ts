/**
 * **`[data-selectable]` 这个契约，此前一个调用点都没接。**
 *
 * `native-chrome.css` 在桌面壳里把整页 `user-select: none`，只在 `[data-selectable]`
 * 圈住的地方放开（`native-chrome.ts` 的头注释、`native-chrome.test.ts` 都在说这件事）。
 * **同一个选择器右键菜单也在用**（`native-chrome.ts` 的 `allowsContextMenu`）——
 * 没接这个属性的地方不是"划不中但还能右键复制"，是**划不中、右键也没有复制**，
 * 一条出路都没有。而全仓搜一遍就会发现：这个属性只在 CSS 与那份 TS 逻辑文件里被
 * **提到**，从没有一处真的写在 JSX 上——实测报告的原话是「打出来的桌面端，
 * 划选文本复制不能用了」。
 *
 * 这是本仓已经踩过一次的那类 bug（`orphanJobsOf` 有实现、有用例、有导出，全仓零调用者）
 * 的另一副面孔：这次是"有实现、有用例、有 CSS 规则，全仓零调用者"。
 *
 * ## 覆盖到哪一步为止
 *
 * 判据是"这一段内容是不是用户会想抄走的"：模型/用户写的正文、失败原因与错误码
 * （排障时要拿去搜、拿去贴 issue）、工具入参与回放正文、路径与摘要一类的事实值。
 * 转录、卡片、回放页、诊断页、技能安装器都在内——诊断页尤其不能漏：那一页存在的
 * 唯一理由就是产出一段能贴进 bug 报告的文字，一开始却是零可选文本，与触发这次改动
 * 的那份用户报告是同一个毛病。
 *
 * **不覆盖**侧栏与工作栏的短标签（会话标题、连接状态）：那两处同时是窗口的
 * `data-tauri-drag-region`（`AppWorkbar.tsx`），选中会跟拖拽抢 `mousedown`——
 * `app-workbar.module.css` 自己就为此单独禁了选择，与这套机制无关，不在这份清单里。
 * 侧栏本身**没有**拖拽带，不选是因为那些是被截断的一行点击靶子，不是这条规则的延伸。
 *
 * **已知仍未接的欠账**（同一条判据下按理该有，还没补）：`AutomationEditor.tsx` /
 * `AutomationPane.tsx` 的宿主消息、`ProfileCenter.tsx`、`ReplayCenter.tsx`、
 * `CapabilityPane.tsx` 的 `lockedBy` 环境变量名、`RunDetailCard.tsx` 里的运行 id。
 * 如实记在这里，不是这份清单说"已经收口"——按同一条判据继续补是后续的事。
 *
 * ## 判据走文本审计，不走组件渲染——除了三处 antd 中转
 *
 * 这些容器各自的 fixture（`GuiRow` / `Presentation` / `TeamBoardData` 等协议类型）
 * 都不轻，渲染测试会为了凑数据把大量精力花在与本条无关的地方；而"这个属性有没有
 * 被写在这个文件里"是一件在文本上就能判真假的事——与 `native-chrome-css.test.ts`
 * 审计 CSS 结构同一条路子。**但这条等价关系只对原生 DOM 元素成立**：源码里写了
 * `<Alert data-selectable />`，DOM 上有没有这个属性取决于 antd 会不会转发它，
 * 文本审计答不出来。这几处（`AppTranscript` 的 `NoticeRow`、`AppLibrary` 与
 * `RequestCard` 的正文回显）走的是 antd 的 `Alert` /
 * `Typography.Paragraph`，真正的守卫在 `native-chrome-selectable-antd.test.tsx`——
 * 那份直接渲染这两个 antd 组件断言转发，不靠这份文本审计兜底。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

/**
 * **块注释必须先剥，行注释后剥——顺序反了会吞掉真代码。**
 *
 * 本仓注释里常见 `https://127.0.0.1:port` 这类写法，块注释里只要出现一次两个斜杠，
 * 先剥行注释就会把该块注释的收尾记号一并吃掉，剩下的孤儿开头记号接着往下吞到下一个
 * 收尾记号为止——**连中间的真实代码一起删掉**，且不会报错，只会在无关的地方数错次数。
 * 实测过一次：先剥行注释时，两处 `data-selectable` 中间插一行含两个斜杠的块注释，
 * 计数从 2 掉成 1。JSX 的花括号块注释剥法与普通块注释相同，一并处理。
 */
function read(name: string): string {
  const raw = readFileSync(path.join(srcDir, name), 'utf8');
  return raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

function occurrences(source: string, needle: string): number {
  return source.split(needle).length - 1;
}

/**
 * 每份文件里该出现几次。**逐文件列出来，不合成一个总数**：合成一个数字的话，
 * 一处漏接、另一处多接一遍，总数照样对得上，用例照样绿。
 */
const EXPECTED: Readonly<Record<string, number>> = {
  'features/conversation/ui/transcript/ConversationSearch.tsx': 1,
  /** 助手正文、用户气泡、通知行（含错误码——排障时码比文案有用，得抄得走）。 */
  'features/conversation/ui/transcript/AppTranscript.tsx': 3,
  /** 资产正文预览 + 专家卡的描述那一句（是一段散文，不是结构化事实，得算）。 */
  'features/launchpad/ui/AssetPreview.tsx': 2,
  /** 提问正文——用户要照着它做决定，是他最可能整段抄走的一屏。 */
  'features/conversation/ui/requests/RequestPrompt.tsx': 1,
  'features/conversation/ui/requests/ComposerAnswer.tsx': 1,
  /** 审批完整命令与技术详情均可选择复制。 */
  'features/conversation/ui/requests/ComposerPermissionAnswer.tsx': 4,
  /**
   * 提问正文 + 用户自己填的回答回显（两半对称，漏一半就是半吊子），外加**访问地址**
   * ——那一格是 `https://127.0.0.1:9443/service` 这种东西，用户要整段抄走去配别处，
   * 不给选中等于逼他照着屏幕手敲一串 URL。
   */
  'features/conversation/ui/requests/RequestCard.tsx': 4,
  /** 工具与成员详情三档：失败原因、纯文本输出、markdown 正文。 */
  'features/conversation/ui/transcript/ProcessCard.tsx': 3,
  /**
   * 演示文稿的正文块，markdown、散文与纯文本三档都算——都是模型写出来的内容；外加**说明块**
   * （`callout`，非正常收尾的原因），用户要抄它去搜、去贴 issue。
   */
  'features/conversation/ui/transcript/PresentationCard.tsx': 4,
  /** 团队黑板留言一处：成员那几处搬去了 `TeamMemberCard.tsx`（D10 拆卡）。 */
  'features/conversation/ui/activity/TeamBoard.tsx': 1,
  /**
   * 成员卡三处：**派活指令原文**（用户要抄它去复现）、**失败原因**（要抄去搜、去贴
   * issue）、**结论正文**（这张卡存在的意义）。执行流那一段不在这里数——它由
   * `ProcessCard.tsx` 自己那三档管，画法是转录递进来的同一套。
   */
  'features/conversation/ui/activity/TeamMemberCard.tsx': 3,
  /*
   * 通用文件预览的正文（`FilePreviewBody` 两处、`DiffView` 一处）已迁到 `@topos/ui`
   * （硬切 C3c），不在 App 的 src 下，由 `topos-ui` 那一侧的源码扫描守着。
   */
  /** 会话被锁时那句宿主原话——注释自己写着"排障时唯一的线索"。 */
  'features/conversation/ui/SubmitError.tsx': 1,
  /**
   * 上传被拦下时那句话：里面有文件名与两个具体大小，而用户下一步就是照着它去找
   * 那份文件、或者把这句话贴给别人问"多大算大"。与 `SubmitError` 同一条判据，
   * 同样是 antd `Alert`——转发由 `native-chrome-selectable-antd.test.tsx` 守着。
   */
  'features/conversation/ui/composer/AppComposer.tsx': 1,
  /** 排队中那些话的正文：用户自己写的一整句，改之前多半要先抄出来。 */
  'features/conversation/ui/queue/ComposerQueue.tsx': 1,
  /** 失败归因三段：发生了什么、谁掐的、下一步——逐个补在三个元素上，见文件内注释。 */
  'features/diagnostics/ui/AdviceBlock.tsx': 3,
  /** 未生效的命令：命令名与理由，用户下一步多半是抄去问人。 */
  'features/capabilities/ui/RejectedCommands.tsx': 1,
  /** 命令表读取失败那一句：排障的起点，要抄得进报障里。 */
  'features/capabilities/ui/PluginCommandsAlert.tsx': 1,
  /** 回放正文 + 工具入参两份 `<pre>`——排障要照着它复现。 */
  'features/diagnostics/ui/ReplayEntryRow.tsx': 2,
  /** 环境自检失败、运行明细读取失败、每一项探测的详情——诊断页存在的全部理由。 */
  'features/diagnostics/ui/DiagnosticsCenter.tsx': 3,
  /**
   * 导出后的落点、导出失败那句、打不开位置那句——**三处都得抄得走**。
   *
   * 落点那一条尤其要紧：用户下一步要做的正是照着它去找那份文件，而"打开所在位置"
   * 那颗钮在远程协助、纯键盘、以及文件管理器起不来的机器上都用不了。
   */
  /**
   * 挑选清单上三处**宿主原样转发的话**：清单读不出来那句、打不开的工作区名单、
   * 以及某份插件配置读不出来那句。三处都是排障的起点，得抄得进报障里。
   */
  /** 失败分组卡的错误码——这张卡的主语，用户第一件事就是拿它去搜。 */
  'features/diagnostics/ui/FailureGroupList.tsx': 1,
};

describe('桌面壳的文本可选契约：每个内容容器都接上了 [data-selectable]', () => {
  for (const [file, expected] of Object.entries(EXPECTED)) {
    it(`${file} 出现 ${String(expected)} 次`, () => {
      expect(occurrences(read(file), 'data-selectable')).toBe(expected);
    });
  }

  /**
   * **真的扫一遍 `src` 目录，不是拿 `EXPECTED` 自己的两份视图互相对账。**
   *
   * 后者（`Object.keys` 求和 vs `Object.values` 求和）看着像"总数校验"，实则是同一张
   * 表塞进同一个 `read`/`occurrences`：只要上面那些逐文件用例全绿，它数学上不可能红，
   * 检出力是零——这条曾经就是这么写的，被 review 抓到过。
   *
   * 这一条换成真扫描：`src` 下所有带 `data-selectable` 的 `.tsx` 文件，必须**恰好**
   * 是 `EXPECTED` 登记的这些——多一个（漏登记）或少一个（登记了但代码被删）都要红。
   * 新开一个内容容器却忘了把文件名填进 `EXPECTED`，这一条能抓到；至于新开的容器
   * 忘了写这个属性本身，属于"这份清单该不该扩" 的判断，机器替不了人做，只能靠这份
   * 清单本身在 review 时被检查——那正是这次改动的由来。
   */
  it('src 下真正带 [data-selectable] 的文件，与登记在册的这份名单一一对应', () => {
    const owned = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
      .map((name) => name.replaceAll('\\', '/'))
      .filter((name) => name.endsWith('.tsx'))
      .filter((name) => occurrences(read(name), 'data-selectable') > 0);

    expect(owned.sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  /**
   * **`data-md="true"` 的地方必须同时带 `data-selectable`——查的是同一个标签，
   * 不是同一个文件。**
   *
   * 这条补的是上面那条防不住的那一半：新开一处 markdown 正文容器（`MarkdownBody`
   * 几乎总是配 `data-md="true"` 一起挂，是本仓既有的约定）却忘了接选择权限，
   * `EXPECTED` 那份清单不会自动感知到新文件，逐文件用例与目录对账用例都不会红。
   *
   * **第一版判据是"同一份源码里两个属性出现次数相等"，被变异检验当场证伪**：
   * 同一个文件里另一处标了 `data-selectable`（比如 `RequestCard.tsx` 的提问正文与
   * 回答回显是两个不同的元素），总数照样对得上，而真正丢了这个属性的那个 `data-md`
   * 元素一个字都不会被查到——按 CLAUDE.md 的规矩，杀不死就要把断言挪到有区分力的
   * 那一层，不是放宽它。这一版真的去定位**每一处 `data-md="true"` 所在的那个 JSX
   * 开始标签**（从它前面最近的 `<` 到后面最近的 `>`），只在那个子串里找
   * `data-selectable`——两个属性都在同一次 `<div ...>` 里写全部属性，落在同一个
   * 开始标签内是本仓这几处的写法，因此这个边界足够用，不需要真的上 JSX 解析器。
   */
  it('每一处 markdown 正文（data-md="true"）都在同一个标签内挂着可选权限', () => {
    for (const file of readdirSync(srcDir, { recursive: true, encoding: 'utf8' }).filter((name) =>
      name.endsWith('.tsx'),
    )) {
      const source = read(file);
      for (const index of allIndicesOf(source, 'data-md="true"')) {
        const tag = enclosingOpenTag(source, index);
        expect(
          tag,
          `${file} 里索引 ${String(index)} 处的 data-md 没有落在一个正常的 JSX 标签内`,
        ).not.toBeNull();
        expect(tag, `${file} 里这一处 data-md 没有在同一个标签内接上 data-selectable`).toContain(
          'data-selectable',
        );
      }
    }
  });
});

/** `needle` 在 `source` 里的每一个出现位置，按顺序。 */
function allIndicesOf(source: string, needle: string): number[] {
  const indices: number[] = [];
  let from = 0;
  for (;;) {
    const at = source.indexOf(needle, from);
    if (at === -1) {
      return indices;
    }
    indices.push(at);
    from = at + needle.length;
  }
}

/**
 * `index` 处的字符所在的那个 JSX 开始标签的完整文本——从它前面最近的 `<` 到后面
 * 最近的 `>`。找不到配对（比如这处字符根本不在任何标签内）时给 `null`。
 */
function enclosingOpenTag(source: string, index: number): string | null {
  const start = source.lastIndexOf('<', index);
  const end = source.indexOf('>', index);
  if (start === -1 || end === -1) {
    return null;
  }
  return source.slice(start, end + 1);
}

describe('迁到 @topos/ui 的通用文件预览同样接上 [data-selectable]', () => {
  it.each([
    ['../../topos-ui/src/shared/file-preview/ui/FilePreviewBody.tsx', 2],
    ['../../topos-ui/src/shared/file-preview/ui/DiffView.tsx', 1],
  ])('%s 出现 %i 次', (file, expected) => {
    expect(occurrences(read(file), 'data-selectable')).toBe(expected);
  });
});
