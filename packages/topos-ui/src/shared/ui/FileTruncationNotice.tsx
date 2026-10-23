/**
 * **少显示了就得说出来。**
 *
 * 实测事故：一次任务把一棵 74,349 个文件的构建产物树放进了交付目录，收录器一个不落地
 * 全收了；那条会话下面因此躺着 61,094 件产物，界面一次拉回 38.5 MB——白屏。上限落在
 * 宿主那一侧之后，屏幕上就必然少几件，而**静默少显示是本仓明令禁止的形态**
 * （`control/rules/user-facing-copy.md`）：用户会以为产物丢了，且没有任何一处说得出为什么。
 *
 * 两处降级共用这一份，理由与 `failWorkspace` 那句一样：抄两遍的东西不会被改两遍，
 * 而这两处说的是同一件事。差别只有一句"下一步做什么"——转录里去文件页找，
 * 文件页自己则要说清**为什么会这么多**，因为那才是他真正要处置的事。
 *
 * **不摆按钮**：转录里那条折叠行（`FileShelf` 的「另有 N 份产物未在此展示」）
 * 已经是去文件页的入口，这里再摆一个是同一个动作的第二个入口。
 */
import { Alert } from 'antd';

import { quotedPageTitle, useFilePageTitle } from './file-page-title.js';

/** 「这一档一共有多少件」用得上千位分隔：六万一千零九十四读起来不该是一串数字。 */
function countText(value: number): string {
  return value.toLocaleString('zh-CN');
}

export function FileTruncationNotice(props: {
  /** 屏幕上这一份有多少行。 */
  readonly shown: number;
  /** 宿主按上限**没有回**的件数。**0 即整块不出现**——没少显示就没什么好说的。 */
  readonly omitted: number;
  /**
   * 在哪儿说这句话。两处的"下一步"不同，而"发生了什么"是同一句。
   *
   * - `transcript`：去文件页找其余的；
   * - `page`（文件来源自己的页面）：说清数量为什么会这么大，以及怎么让它降下来。
   */
  readonly surface: 'transcript' | 'page';
}) {
  // hook 必须先于提前返回：omitted 在同一实例上由 0 变为非 0 时，调用次序不得变。
  const page = quotedPageTitle(useFilePageTitle());
  if (props.omitted <= 0) {
    return null;
  }
  const rest =
    page === undefined ? '其余文件均已保存。' : `其余文件均已保存，可在${page}中按类型查找。`;
  const total = countText(props.shown + props.omitted);
  const shown = countText(props.shown);
  return (
    <Alert
      type="info"
      showIcon
      data-file-truncated={String(props.omitted)}
      data-file-truncated-surface={props.surface}
      message={
        props.surface === 'transcript'
          ? `本次任务共产生 ${total} 份文件，此处显示最近的 ${shown} 份。${rest}`
          : `共 ${total} 份文件，此处显示最近的 ${shown} 份。` +
            '请使用上方的类型筛选缩小范围；若数量异常，通常是构建产物或依赖目录被写入了任务的交付目录，' +
            '将这些内容移出该目录后即不再列出。'
      }
    />
  );
}
