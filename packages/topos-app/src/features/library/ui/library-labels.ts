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

/** 建一次反复用：现建一个格式器要二十来微秒，而表格里每一行、每一次重画都要调它。 */
const LIBRARY_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });

export function formatLibraryTime(value: number): string {
  return LIBRARY_TIME.format(new Date(value));
}
