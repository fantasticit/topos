/**
 * **这个地址是不是一台本机上的网页**（`topos-preview-open-url` D2）。
 *
 * ## 为什么住在协议层
 *
 * 这条判据有**两个消费者，且必须给出同一个答案**：桌面宿主拿它决定"这次打开要不要
 * 接管"，界面拿它决定"这个地址能不能放进 `iframe`"。分成两处各写一遍的下场是其中一处
 * 漏档——多认一档，界面会去加载一个宿主从不打算放进来的地址；少认一档，宿主接管了
 * 而界面画不出来，用户看到的是"说好打开了却什么都没有"。两头都不会有任何东西报错。
 *
 * 协议子模块零运行时依赖、浏览器里直接 import 得到（`live-state.ts` 早就这么做），
 * 是两端都够得着的唯一一层。
 *
 * ## 界面为什么不能省掉这次判断
 *
 * 宿主只往里放本机地址，但**界面不该因此相信线上的形状**——同一条纪律写在
 * `@topos/core` 的 `protocol/presentation.ts` 文件头上（**不是** app 里那个同名文件，
 * 那一份讲的是别的事——这条引用此前写成裸文件名，独立评审按 app 那个查，自然查不到）（生产端的类型与消费端的解码器刻意不是同一个）。
 * 何况内容安全策略为将来放开了 `https:`，那时"谁能进 iframe"就只剩这一道判据。
 *
 * ## 连"这条命令是不是一次去开浏览器"也在这里
 *
 * 它**也有两个消费者**：宿主据它决定接不接管，界面据它把那一行过程从一条裸命令
 * （`open http://127.0.0.1:56417/?doc=…`）改写成一句人话。界面再写一遍的话，两处迟早
 * 对不上——而对不上的形态是"宿主接管了、那一行却还在显示原始命令"，反过来更糟：
 * "那一行说已经在预览区打开了，而命令其实执行了，浏览器也弹出来了"。
 */

/**
 * 算本机的三个主机名。
 *
 * `[::1]` 带方括号，因为 `URL.hostname` 对 IPv6 返回的就是带方括号那一形
 * （实测 `new URL('http://[::1]:8080/').hostname === '[::1]'`）。
 */
export const LOCAL_PAGE_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * **拿 `URL` 判主机，不拿字符串前缀比。**
 *
 * `http://127.0.0.1.example.internal/` 的前缀正好是 `http://127.0.0.1`——按前缀判会把
 * 一个外部地址认成本机，而那正是这道判据要挡住的东西。
 */
export function isLocalPageUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return false;
  }
  return LOCAL_PAGE_HOSTS.has(url.hostname);
}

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
 * **接管发生过**的印记。
 *
 * 它是替代结果正文的开头，宿主写、界面读。为什么需要这么一个东西：**"这是一条开本机
 * 网页的命令"与"这次打开真的被接管了"是两件事**，而界面只看得见前者。接管还有两个
 * 界面够不着的前提——这次运行得是某条会话的当前运行，且得有客户端正看着那条会话
 * （`tool-gate.ts`）。少了这道印记，派生运行那一档会得到最坏的形态：命令**真的执行了**、
 * 系统浏览器真的弹出来了，而转录里那一行写着「已在预览区打开」。
 *
 * 印记是常量而不是"再判一次命令"：判命令只能判出"该不该"，判不出"有没有"。
 */
export const OPENED_IN_PREVIEW_MARK = '该网页已在应用内的预览区打开';

/** 接管之后换给模型的那句话。`OPENED_IN_PREVIEW_MARK` 打头，界面据它认出这件事发生过。 */
export function openedInPreviewText(url: string): string {
  return `${OPENED_IN_PREVIEW_MARK}，用户当前可以看到它：${url}。无需再次打开，也不必启动系统浏览器。`;
}
