/*
 * 产物类型的叫法与时间的格式。表格列与预览浮层共用；单独成文件，是为了让首屏要用的
 * 预览浮层引它时不把整份表格列定义一起带进主包。
 */
export const KIND_LABELS: Readonly<Record<string, string>> = {
  directory: '文件夹',
  document: '文档',
  image: '图片',
  archive: '压缩包',
  data: '数据',
  code: '代码',
  report: '报告',
  other: '其他',
};

/** 与预览栏同一个时间格式（`features/file-preview`），表格与预览两处读到的是同一种写法。 */
export { formatFileTime as formatLibraryTime } from '@topos/ui/shared/file-preview/index.js';
