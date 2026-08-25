/**
 * 三层的落点，以及那份**会落进用户工作区**的缺省约定。
 *
 * ## 为什么这里不 import `node:path`
 *
 * 与 core 的 `plugin/commands.ts` 同一条规矩，判据也一样：**这个模块将来会被界面引到**
 * （知识库的目录树、待整理清单都是要画出来的东西），而 webview 里没有 `node:path`。
 * core 那边已经把这条做成了机器检查——`test/package/browser-safe-entries.test.ts` 从
 * `./plugin-commands` 出发扫**值边**的传递闭包，闭包里任何一个文件多引一条 `node:` 就红。
 * 本包今天还没进那张点名表，但先欠一条 `node:path` 的债，等接线时再来还，
 * 代价是那时要把已经长出来的调用点一并改掉。
 *
 * 于是路径拼接自己做，一共两件事：**认出根是哪一种**（POSIX / 盘符 / UNC），
 * 以及**按那一种的分隔符接段**。这比 `path.join` 少了 `.` 与 `..` 的折叠——本模块
 * 不需要它：段全是本文件里的常量，没有一个带点。
 *
 * ## 为什么根必须是绝对路径
 *
 * `WorkspaceFs` 的契约写死了「路径一律是已过边界判定的绝对路径，本端口不做任何检查」。
 * 拿一个相对根算出来的六个落点会被 Node 按**进程当前目录**解析——现象是知识库
 * 建到了某个谁也想不到的地方，而没有任何一处会报错。
 */
import {
  WIKI_DIR,
  WIKI_GEN_DIR,
  WIKI_INDEX_FILE,
  WIKI_LOG_FILE,
  WIKI_RAW_DIR,
  WIKI_SCHEMA_FILE,
  WikiError,
} from './types.js';

/**
 * 三层的六个绝对落点。
 *
 * **`index` 与 `log` 在 `gen/` 里面**，不在 `wiki/` 根上：它们是模型独占那一层的账本，
 * 放到根上就与用户自己改的 `SCHEMA.md` 做了邻居，而那两拨东西的归属完全不同。
 */
export interface WikiLayout {
  /** 算这一切的沙箱根。留着它，是为了让消费者说得出"哪个工作区的知识库"。 */
  readonly workspaceRoot: string;
  /** `<ws>/wiki` */
  readonly root: string;
  /** `<ws>/wiki/raw` —— 源。经 `wiki_ingest` 写入时只增不改。 */
  readonly raw: string;
  /** `<ws>/wiki/gen` —— 模型独占。 */
  readonly gen: string;
  /** `<ws>/wiki/SCHEMA.md` —— 用户可随便改的约定。 */
  readonly schema: string;
  /** `<ws>/wiki/gen/index.md` —— 内容目录。 */
  readonly index: string;
  /** `<ws>/wiki/gen/log.md` —— 追加式时间线。 */
  readonly log: string;
}

/** 盘符根（`C:\` / `C:/`）或 UNC 根（`\\host\share`）。命中即按反斜杠拼。 */
const WINDOWS_ROOT = /^(?:[A-Za-z]:[\\/]|\\\\)/;

/** POSIX 绝对根。 */
const POSIX_ROOT = /^\//;

function separatorOf(workspaceRoot: string): string {
  return WINDOWS_ROOT.test(workspaceRoot) ? '\\' : '/';
}

/**
 * 接段。
 *
 * 尾部分隔符先剃掉：`/ws/` 与 `/ws` 是同一个目录，但拼出来的 `/ws//wiki` 与 `/ws/wiki`
 * 是两个不相等的字符串——而本包到处拿路径做前缀比较（勘察那一侧就是），
 * 两个写法不同的同一路径会让比较静静地失配。
 *
 * 剃到空串正是 POSIX 根 `/` 的情形：`'' + '/' + 'wiki'` 得到 `/wiki`，不必特判。
 * 盘符根 `C:\` 剃成 `C:`，接出来是 `C:\wiki`，同样是对的。
 */
function joinPath(base: string, separator: string, ...segments: readonly string[]): string {
  const head = base.replace(/[\\/]+$/, '');
  return [head, ...segments].join(separator);
}

/**
 * 根本身也归一。
 *
 * `workspaceRoot` 会被消费者拿去与别处的工作区根比对（沙箱策略上就有一份），
 * 而 `/ws///` 与 `/ws` 是同一个目录、两个不相等的字符串——原样留着，
 * 那种比对会在一个写法差异上静静地判不相等。
 *
 * 剃成空串（POSIX 根 `/`）或剃到只剩盘符（`C:\`）时原样保留：那两处剃掉的分隔符
 * 是根的一部分，不是多余的尾巴。
 */
function canonicalRoot(workspaceRoot: string): string {
  const trimmed = workspaceRoot.replace(/[\\/]+$/, '');
  return trimmed === '' || trimmed.endsWith(':') ? workspaceRoot : trimmed;
}

/**
 * 从沙箱根算出三层。
 *
 * @throws {WikiError} `invalid-input` —— 根为空白或不是绝对路径。
 */
export function wikiLayout(workspaceRoot: string): WikiLayout {
  if (workspaceRoot.trim() === '') {
    throw new WikiError('invalid-input', '知识库的落点算不出来：工作区根不能为空。');
  }
  if (!POSIX_ROOT.test(workspaceRoot) && !WINDOWS_ROOT.test(workspaceRoot)) {
    throw new WikiError(
      'invalid-input',
      `知识库的落点算不出来：工作区根 ${JSON.stringify(workspaceRoot)} 不是绝对路径。` +
        '相对路径会按进程当前目录解析，知识库会建到一个谁也找不到的地方，而这不会报错。',
    );
  }
  const separator = separatorOf(workspaceRoot);
  const canonical = canonicalRoot(workspaceRoot);
  const root = joinPath(canonical, separator, WIKI_DIR);
  const gen = joinPath(root, separator, WIKI_GEN_DIR);
  return {
    workspaceRoot: canonical,
    root,
    raw: joinPath(root, separator, WIKI_RAW_DIR),
    gen,
    schema: joinPath(root, separator, WIKI_SCHEMA_FILE),
    index: joinPath(gen, separator, WIKI_INDEX_FILE),
    log: joinPath(gen, separator, WIKI_LOG_FILE),
  };
}

/**
 * `wiki_init` 在 `SCHEMA.md` 不存在时写进去的那一份。
 *
 * ## 它是字符串常量，不是 `assets/` 里的一份文件
 *
 * 从 `assets/` 读要么 `node:fs`、要么打包器的 `?raw`，两条都把这个模块钉死在
 * 某一种运行环境上，而上面那条「界面引得动」当场作废。这份正文只有几十行，
 * 放进代码的代价只是 diff 里多几十行文本。
 *
 * ## 两条硬要求
 *
 *  1. **领域无关**——不预设用户在做什么。它只提供机制：怎么切页、怎么起名、怎么写、
 *     要不要前置元数据。
 *  2. **不带别家产品的痕迹**——它会落进用户的工作区、跟着 git 流出去，
 *     判据是 `topos-experts/test/builtin-packages.test.ts` 的 `FOREIGN_MARKS` 五条。
 *
 * 两条都由 `test/layout.test.ts` 扫着。
 *
 * ## 「标出处」那一条不只是写作风格
 *
 * 「来自某份源的结论要指得回 `raw/` 里的那个文件」这一句，同时是 `surveyWiki` 判定
 * 「这份源整理过没有」的依据（`survey.ts` 里写了完整理由）。用户把它删掉是允许的——
 * 这份文件本来就归他改——**后果是此后每一份源都报待整理**，也就是多报，不是漏报。
 */
export const DEFAULT_SCHEMA = `# 知识库约定

这份文件**是给你改的**。知识库里 \`${WIKI_GEN_DIR}/\` 那一层由模型按这份约定组织；
你改了哪一条，模型下一次动知识库时就按新的那条办。删掉某一节，即表示这件事交给模型自行决定。

**这里只写约定，不写机制。** 三层目录、\`${WIKI_RAW_DIR}/\` 只增不改、每次录入之后更新
\`${WIKI_GEN_DIR}/${WIKI_INDEX_FILE}\` 与 \`${WIKI_GEN_DIR}/${WIKI_LOG_FILE}\`、回答必须给出读过的页面路径——
这几条不在这份文件里，改这份文件也改不动它们。

## 页面粒度

- 一个主题一页。一页讲不完就拆开，用互链连起来，不要把一页写成合集。
- 一份源可以产出多页，多份源也可以并进同一页。\`${WIKI_RAW_DIR}/\` 里的文件与
  \`${WIKI_GEN_DIR}/\` 里的页面**不是一一对应**。

## 命名与分类

- 文件名就是这一页的主题，小写、以连字符分词、扩展名 \`.md\`。
- \`${WIKI_GEN_DIR}/\` 下可以再开子目录做分类，子目录名同样是主题词；层级不超过两级，
  更深的关系用互链表达，不用目录。
- 页面之间用 \`[[页面名]]\` 互链，写完一页顺手把指向它的那几页也补上链接。

## 写作风格

- 用与源相同的语言写。
- 每页开头一句话说清这一页是什么，然后才是正文。
- **标出处**：来自某份源的结论要指得回 \`${WIKI_RAW_DIR}/\` 里的那个文件，写出它的路径。
- 两份源互相矛盾时，把矛盾写在页面上，不要挑一个信、把另一个丢掉。

## 前置元数据

- 缺省不写。要写就用 YAML 放在文件最前面，字段自己定；
  同一个字段名在整个 \`${WIKI_GEN_DIR}/\` 里只能有一个含义。
`;
