import type {
  CodeHighlighterPlugin,
  CodePluginOptions,
  HighlightOptions,
  HighlightResult,
} from '@streamdown/code';
import type { BundledLanguage } from 'shiki';
import { bundledLanguagesInfo } from 'shiki/langs';

/**
 * **代码高亮插件：接口照抄 `@streamdown/code`，shiki 核心上色时才加载。**
 *
 * 原插件在文件开头静态引入 shiki，并当场建好正则引擎与语言别名表，于是 shiki 核心进了
 * 首屏主包（实测 194 KB，未压缩）。各语言的语法本来就是按需加载的，是这一行把核心也
 * 拖进了首屏。
 *
 * **「认不认得这门语言」必须同步答**：Streamdown 据此决定一个代码块走不走高亮，答成
 * 「不认得」的代码块会以纯文本定型。所以语言表（`shiki/langs`，只有名字与各语法的懒
 * 加载入口，28 KB）同步带着，判据与原插件逐字相同：去空白、转小写、先查别名再查 id。
 *
 * 上色第一次调用时答「还没好」（`null`，原接口本来就允许），加载完交给真插件，结果经
 * 回调送回——与原插件在缓存未命中时的行为一致。
 *
 * **这个对象要当模块常量用**（`MarkdownBody` 的 `STATIC_PLUGINS_LIGHT` / `_DARK`）：Streamdown 的 memo
 * 按引用比较 `plugins`。
 */
const ALIASES: ReadonlyMap<string, string> = new Map(
  bundledLanguagesInfo.flatMap((info) => (info.aliases ?? []).map((alias) => [alias, info.id])),
);
// 与原插件那张表（shiki 的 `bundledLanguages` 的键）逐项相同：id 连同别名，共 332 项。
const LANGUAGES: ReadonlySet<string> = new Set([
  ...bundledLanguagesInfo.map((info) => info.id),
  ...bundledLanguagesInfo.flatMap((info) => info.aliases ?? []),
]);

function canonicalLanguage(language: string): string {
  const normalized = language.trim().toLowerCase();
  return ALIASES.get(normalized) ?? normalized;
}

export function createLazyCodePlugin(options: CodePluginOptions = {}): CodeHighlighterPlugin {
  const themes = options.themes ?? ['github-light', 'github-dark'];
  let loaded: CodeHighlighterPlugin | undefined;
  let loading: Promise<CodeHighlighterPlugin> | undefined;
  const load = () =>
    (loading ??= import('@streamdown/code').then((module) => {
      loaded = module.createCodePlugin({ themes });
      return loaded;
    }));
  return {
    name: 'shiki',
    type: 'code-highlighter',
    supportsLanguage: (language) => LANGUAGES.has(canonicalLanguage(language)),
    getSupportedLanguages: () => [...LANGUAGES] as BundledLanguage[],
    getThemes: () => themes,
    highlight(highlightOptions: HighlightOptions, callback?: (result: HighlightResult) => void) {
      if (loaded !== undefined) {
        return loaded.highlight(highlightOptions, callback);
      }
      void load().then(
        (plugin) => {
          // 真插件命中缓存时当场就答、不再调回调；那一份也得送到。
          const ready = plugin.highlight(highlightOptions, callback);
          if (ready !== null) {
            callback?.(ready);
          }
        },
        (error: unknown) => {
          // eslint-disable-next-line no-console -- 代码块已按纯文本显示，这条是排障唯一的落点（原插件同样只记控制台）。
          console.error('[代码高亮] 高亮组件加载失败，代码块按纯文本显示：', error);
        },
      );
      return null;
    },
  };
}
