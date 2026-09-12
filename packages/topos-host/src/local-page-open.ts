/**
 * **这条命令是不是"去开一个本机网页"**（`topos-preview-open-url` D2）。
 *
 * 技能干完活会自己开网页，系统浏览器随即盖到最前面、抢走焦点，而那个网页与这条会话的
 * 关系只存在于用户脑子里。接管的第一步是先认出来。
 *
 * ## 判据只有一处
 *
 * "这个地址算不算本机网页"住在 `@topos/core/protocol` 的 `isLocalPageUrl`——**界面也读
 * 那一个**（它据此决定一个地址能不能进 `iframe`）。分成两处各写一遍的下场是其中一处
 * 漏档，而两头都不会有任何东西报错。本文件只多管一件宿主独有的事：这条命令是不是
 * 一次"去开浏览器"。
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
  const head = parts[0]?.toLowerCase();
  if (head === undefined || !OPENERS.has(head)) {
    return undefined;
  }
  const url = parts.slice(1).find((part) => isLocalPageUrl(part));
  return url === undefined ? undefined : { url };
}

/**
 * 换给模型的那条结果（D3）。
 *
 * **说事实**：网页已经在预览区里、用户看得见、不必再开一次。
 *
 * 不谎称系统浏览器开了，也不报错——**报错会让模型换条路再开一遍**（再 `curl` 一次、
 * 换个命令再试），而那正是这次接管要消掉的行为。地址原样带上：模型下一句要提到它时，
 * 说的是用户屏幕上真实存在的那一个。
 */
export function openedInPreviewResult(url: string): {
  readonly ok: true;
  readonly output: string;
  readonly exitCode: 0;
} {
  return {
    ok: true,
    output: `该网页已在应用内的预览区打开，用户当前可以看到它：${url}。无需再次打开，也不必启动系统浏览器。`,
    exitCode: 0,
  };
}
