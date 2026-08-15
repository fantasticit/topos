/**
 * 产出行的措辞与算式（design D10）。
 *
 * 单拎一个文件出来，是因为这几个函数有**三个消费者**：ink 组件、非交互模式的
 * 纯文本打印器、以及 `topos artifact` 命令面。三处各写一份的下场是可预见的——
 * 界面上说「2.4 MB」、命令面说「2517000 字节」、而取回命令的写法在两处对不上，
 * 于是文档里那条"照着复制就行"变成一句空话。
 *
 * 本文件**不 import 任何东西**：它是纯算式与纯字符串，因此渲染层、命令层都用得起，
 * 也不会把 ink 拖进非交互路径。
 */

/** 取回命令的子命令名。命令面与呈现层共用这一个字面量，改名时不会漏掉一头。 */
export const ARTIFACT_GET_COMMAND = 'topos artifact get';

/**
 * 一条能原样粘进终端跑的取回命令。
 *
 * 带 `-o` 而不是省略它，尽管落点缺省就是当前目录：**用户复制走的是整行**，
 * 而一条显式写出落点的命令，改成落到别处只需要改最后一个词；省略它则要先知道
 * 有这么个开关存在——那正是"不必查文档"要免掉的一步。
 */
export function artifactGetCommand(id: string, out = '.'): string {
  return `${ARTIFACT_GET_COMMAND} ${id} -o ${out}`;
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;
const STEP = 1024;

/**
 * 字节数的可读形态。
 *
 * 负数与非有限数**不装作知道**：编一个"0 B"出来，用户看到的是一件空产物，
 * 而真相是这个数根本没到手。
 *
 * 一位小数：两位在终端里只是噪声——人看这个数是为了判断"要不要下载"，
 * 不是为了对账。
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '大小未知';
  }
  let value = bytes;
  let unit = 0;
  while (value >= STEP && unit < UNITS.length - 1) {
    value /= STEP;
    unit += 1;
  }
  return unit === 0 ? `${value} ${UNITS[0]}` : `${value.toFixed(1)} ${UNITS[unit]}`;
}

/**
 * 取代关系的一句话。
 *
 * **两个标识都要在**：只说"有个旧版本被取代了"等于什么都没说——用户要能据此
 * 回头去看那一版（`topos artifact show <旧标识>`），也要能认出新的是哪一件。
 */
export function supersededText(id: string, by: string): string {
  return `产物 ${by} 取代了 ${id}（资料库默认只列每条链的最新一环，旧版本仍可按标识查看）`;
}

/** 默认露出的摘录行数。产出行是索引，不是阅读器。 */
export const EXCERPT_LINES = 3;

/** Ctrl+O 展开时最多摊开多少行（有界，理由同工具输出 RECENT_LIMIT）。 */
export const EXCERPT_EXPAND_LINES = 40;

/**
 * 摘录切成行，并**去掉尾部的空行**。
 */
export function excerptLines(excerpt: string | undefined, limit: number): readonly string[] {
  return allExcerptLines(excerpt).slice(0, limit);
}

/** 摘录总行数（掐掉尾部空行后）。用于判断要不要提示「另隐藏 N 行」。 */
export function excerptLineCount(excerpt: string | undefined): number {
  return allExcerptLines(excerpt).length;
}

function allExcerptLines(excerpt: string | undefined): readonly string[] {
  if (excerpt === undefined || excerpt === '') {
    return [];
  }
  const lines = excerpt.split(/\r?\n/);
  while (lines.length > 0 && (lines[lines.length - 1] ?? '').trim() === '') {
    lines.pop();
  }
  return lines;
}

/** 产出行的正文：名称 + 大小。取回命令另起一行，因为它是要被整行复制的。 */
export function artifactHeadline(name: string, bytes: number): string {
  return `${name}  ${formatBytes(bytes)}`;
}
