import { Empty } from 'antd';

import { extensionOf } from '../model/file-preview.js';

/**
 * **认不出来的那一档，屏幕上得说得出话。**
 *
 * 这里从前画的是一个裸 `<Empty />`——中文语言包下就是四个字「暂无数据」，而这四个字在
 * 这里是错的：资料是有的，下载按钮就挂在同一张面板的标题栏上，只是这种格式画不出来。
 * 用户读完既不知道发生了什么，也不知道下一步该做什么，于是「打不开」与「不支持」在他
 * 眼里成了同一件事——用户报障的原话正是「预览不支持」。
 *
 * 三段齐全（`control/rules/user-facing-copy.md`）：是什么格式、为什么画不出来、下一步做什么。
 *
 * **下一步不点名某一个按钮。** 这份正文两处在用：文件页右侧那张面板的标题栏上有
 * 「下载文件」，而对话流里的内嵌文件卡上没有（它先要展开到侧栏）。指名一个在其中一处
 * 并不存在的控件，比不指更糟。
 *
 * 表格与 Word 两档在本机解析失败时也落到这里（`failed`），说的是同一件事。
 */
export function UnsupportedPreview(props: { name: string; failed: boolean }) {
  const format = extensionOf(props.name).toUpperCase();
  const unavailableText =
    format === ''
      ? '这种格式的文件目前没有可用的预览方式。'
      : `${format} 文件目前没有可用的预览方式。`;
  return (
    <div
      data-preview-degraded="true"
      {...(props.failed ? { 'data-preview-degraded-reason': 'processing-failed' } : {})}
      {...(format === '' ? {} : { 'data-preview-unsupported-format': format.toLowerCase() })}
    >
      <Empty
        description={
          <>
            <span>{props.failed ? '文件预览处理失败。' : unavailableText}</span>
            <br />
            <span data-preview-next-step="true">请将它下载到本地，用相应的应用打开。</span>
          </>
        }
      />
    </div>
  );
}
