/**
 * **这条命令是不是"去开一个本机网页"，以及接管之后换给模型的那条结果**
 * （`topos-preview-open-url` D2/D3）。
 *
 * ## 地址那一道判据不在这里
 *
 * "这个地址算不算本机网页"住在 `@topos/core/protocol` 的 `isLocalPageUrl`——**界面也读
 * 那一个**（它据此决定一个地址能不能进 `iframe`）。命令这一道只有宿主用，因此留在这里；
 * 它一度也搬进协议层，理由是"界面要据它改写那一行过程"，而那条路随后被证明不成立
 * （替代结果不上帧流，见 change 的已知口子），理由没了就搬回来了。
 *
 * ## 两个方向的认错，后果不对称
 *
 * **少认一条**：网页照旧从系统浏览器弹出来，也就是今天的样子——没变坏。
 * **多认一条**：一条用户本来要执行的命令被吞掉，而模型收到的是"已经打开了"。
 * 因此这里一律从严：认不准就不认。
 */
import { isLocalPageUrl } from '@topos/core/protocol';

/** 平台的打开器。**只有这四个**——别的命令即便参数是个本机地址也不接管。 */
const OPENERS = new Set(['open', 'xdg-open', 'start', 'start-process']);

/** 只接受确认过的系统绝对路径；任意目录下的同名程序不能被当成平台打开器。 */
const ABSOLUTE_OPENERS = new Set(['/usr/bin/open', '/usr/bin/xdg-open']);

/**
 * 串联符号。出现任何一个就整条不接管。
 *
 * 接管意味着**后半截不执行**，而那是替用户做一个他没同意的决定（design 的已知口子）。
 * 判在整条命令上、不判在被切开的某一段上：`echo x && open …` 同样不接管。
 */
const CHAINING = /[&|;\n]|\$\(|`/u;

export interface LocalPageOpen {
  /** 要打开的地址，原样取自命令。 */
  readonly url: string;
}

/**
 * 按 shell 的引号规则切词。
 *
 * **不做转义、不做变量展开**：那一路要的是一个真正的 parser，而这里只需要回答
 * "第一个词是不是打开器、有没有一个像本机地址的参数"。带 `$` 或反引号的命令在上面
 * 那道串联判据里已经整条落选了。
 */
function words(command: string): readonly string[] {
  const out: string[] = [];
  let current = '';
  let quote: string | undefined;
  for (const char of command) {
    if (quote !== undefined) {
      if (char === quote) {
        quote = undefined;
      } else {
        current += char;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (/\s/u.test(char)) {
      if (current !== '') {
        out.push(current);
        current = '';
      }
      continue;
    }
    current += char;
  }
  if (current !== '') {
    out.push(current);
  }
  return out;
}

export function localPageOpen(command: string): LocalPageOpen | undefined {
  if (CHAINING.test(command)) {
    return undefined;
  }
  const parts = words(command);
  const rawHead = parts[0];
  if (rawHead === undefined) {
    return undefined;
  }
  const normalizedHead = rawHead;
  const isAbsolute = normalizedHead.includes('/');
  if (
    (isAbsolute && !ABSOLUTE_OPENERS.has(normalizedHead)) ||
    (!isAbsolute && !OPENERS.has(normalizedHead.toLowerCase()))
  ) {
    return undefined;
  }
  const url = parts.slice(1).find((part) => isLocalPageUrl(part));
  return url === undefined ? undefined : { url };
}

/**
 * 换给模型的那条结果（D3）。
 *
 * **说事实，且只说得出的那部分**：网页已经送到预览区。此前这里写的是"用户当前可以
 * 看到它"——那句说满了：界面从不发 `detach`，"订着这条会话"不等于"此刻正看着它"
 * （切到别的任务、翻到别的页都不算）。独立评审点出来的。
 *
 * 不谎称系统浏览器开了，也不报错——**报错会让模型换条路再开一遍**（再 `curl` 一次、
 * 换个命令再试），而那正是这次接管要消掉的行为。
 */
export function openedInPreviewResult(url: string): {
  readonly ok: true;
  readonly output: string;
  readonly exitCode: 0;
} {
  return {
    ok: true,
    output: `该网页已送到应用内的预览区：${url}。无需再次打开，也不必启动系统浏览器。`,
    exitCode: 0,
  };
}
