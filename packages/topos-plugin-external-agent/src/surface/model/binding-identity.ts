/**
 * **绑定那一侧要上屏的目录**：这条会话在哪个目录里干活。
 *
 * 抽成纯函数而不是写在渲染体里：这是「给用户看什么」的判据，而判据写在渲染体里
 * 只能靠渲染一遍再读那行字来验——那种用例守不住「上屏的值来自哪儿」这件事本身。
 */

/**
 * 一条路径只摆末端那个名字。整条绝对路径在一行里会把旁边每一样东西挤到换行，
 * 而人认的本来就是末端。
 */
export function pathTail(path: string): string {
  const parts = path.split(/[\\/]/u).filter((part) => part !== '');
  return parts.at(-1) ?? path;
}

/** 家目录那三种写法。匹配到的就是「家」那一段，剩下的才是路。 */
const HOME_PREFIXES = [
  /^\/Users\/[^/]+(?=\/|$)/u,
  /^\/home\/[^/]+(?=\/|$)/u,
  /^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/u,
];

/** 短形式最多留几段（不含开头那个标记）。 */
const MAX_SEGMENTS = 3;

/**
 * 工作目录的可读短形式：**家目录收成 `~`，过深的中间段用省略号顶掉**。
 *
 * 完整路径不丢——调用方把它挂在 `title` 上，鼠标停住就看得见。摆一条裸绝对路径的代价
 * 不只是长：那一行里带着本机账户名，而它是这一排上最没必要出现的一样东西。
 */
export function shortWorkdirOf(project: string): string {
  if (project === '') {
    return '';
  }
  const separator = project.includes('\\') && !project.includes('/') ? '\\' : '/';
  const home = HOME_PREFIXES.map((pattern) => pattern.exec(project)).find(
    (matched) => matched !== null,
  );
  const rest = (home ? project.slice(home[0].length) : project)
    .split(/[\\/]/u)
    .filter((segment) => segment !== '');
  const shortened = rest.length > MAX_SEGMENTS ? ['…', ...rest.slice(1 - MAX_SEGMENTS)] : rest;
  const head = headOf(project, home !== undefined && home !== null);
  return head === undefined
    ? shortened.join(separator)
    : [head, ...shortened].join(separator) || separator;
}

/** 开头那一段：家是 `~`、Windows 留盘符、POSIX 绝对路径只剩前导分隔符；相对路径没有。 */
function headOf(project: string, home: boolean): string | undefined {
  if (home) {
    return '~';
  }
  const drive = /^[A-Za-z]:/u.exec(project);
  if (drive !== null) {
    return drive[0];
  }
  return /^[\\/]/u.test(project) ? '' : undefined;
}
