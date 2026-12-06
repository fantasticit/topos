import type { CodeHighlighterPlugin, HighlightOptions, HighlightResult } from '@streamdown/code';

/**
 * **流式期间也上色，但不闪。**
 *
 * 直接把高亮插件交给流式正文会闪：插件的缓存键带着代码长度与末尾 100 字符，流式时每多
 * 一个字符就是一份新代码，当帧答不出（`null`），异步算完再回调。而 Streamdown 的代码块
 * 拿到 `null` 时保留上一份结果——屏幕上是旧代码，新字符要等回调才出现；回调还可能乱序，
 * 让一份更旧的结果盖住更新的。
 *
 * 这一层夹在中间，做三件事：
 *
 *  1. **只给整行上色**：流式时只把「最后一个换行之前」的完整行交给插件，缓存键一行才变
 *     一次，高亮频率天然按行限住；正在写的那一行先按纯文本显示。
 *  2. **当帧总有答案，而且是完整的当前代码**：插件答不出时，拿记住的、按行对齐的最长
 *     前缀结果，后面的行补成纯文本。字符不会因为等高亮而迟到，颜色也不会退回无色。
 *  3. **过期的回调不送达**：某份代码已经被更长的一份接替，它的回调只记进缓存，不再塞给
 *     代码块——那会把屏幕退回旧内容。
 *
 * 定稿那一份（`settled`）照常给完整代码上色；答不出时同样先用记住的前缀顶上，于是定稿
 * 那一刻只有最后一行补色，代码块不会整块变回纯文本再上色。
 */
interface Remembered {
  readonly key: string;
  readonly code: string;
  readonly result: HighlightResult;
}

const MEMORY_LIMIT = 128;

function plainLine(content: string): HighlightResult['tokens'][number] {
  return [{ content, color: 'inherit', bgColor: 'transparent', htmlStyle: {}, offset: 0 }];
}

function plainResult(code: string): HighlightResult {
  return { bg: 'transparent', fg: 'inherit', tokens: code.split('\n').map(plainLine) };
}

/** 用前缀的高亮结果拼出整份代码：前缀那几行带色，其余各行按纯文本。 */
function composed(prefix: Remembered, code: string): HighlightResult {
  if (prefix.code === code) {
    return prefix.result;
  }
  const rest = code.slice(prefix.code.length + 1).split('\n');
  return { ...prefix.result, tokens: [...prefix.result.tokens, ...rest.map(plainLine)] };
}

function keyOf(options: HighlightOptions): string {
  return `${options.language}\u0000${JSON.stringify(options.themes)}`;
}

/** 前缀必须落在行边界上：拼出来的行才与原文逐行对齐。 */
function alignsWith(prefix: string, code: string): boolean {
  return code === prefix || (code.startsWith(prefix) && code.charAt(prefix.length) === '\n');
}

export function createStreamingCodePlugins(inner: CodeHighlighterPlugin): {
  readonly live: CodeHighlighterPlugin;
  readonly settled: CodeHighlighterPlugin;
} {
  const memory: Remembered[] = [];
  /** 已经发出、还没被更长代码接替的那几份。 */
  const open = new Set<string>();
  const remember = (key: string, code: string, result: HighlightResult): void => {
    const same = memory.findIndex((entry) => entry.key === key && entry.code === code);
    if (same >= 0) {
      memory.splice(same, 1);
    }
    memory.push({ key, code, result });
    if (memory.length > MEMORY_LIMIT) {
      memory.shift();
    }
  };
  const recall = (key: string, code: string): Remembered | undefined => {
    let best: Remembered | undefined;
    for (const entry of memory) {
      if (
        entry.key === key &&
        alignsWith(entry.code, code) &&
        entry.code.length > (best?.code.length ?? -1)
      ) {
        best = entry;
      }
    }
    return best;
  };
  const supersede = (code: string): void => {
    for (const earlier of open) {
      if (earlier !== code && code.startsWith(earlier)) {
        open.delete(earlier);
      }
    }
    open.add(code);
    if (open.size > MEMORY_LIMIT) {
      open.delete(open.values().next().value as string);
    }
  };
  const request = (
    options: HighlightOptions,
    target: string,
    deliver: (result: HighlightResult) => void,
  ): HighlightResult | null => {
    const key = keyOf(options);
    const ready = inner.highlight({ ...options, code: target }, (result) => {
      remember(key, target, result);
      deliver(result);
    });
    if (ready !== null) {
      remember(key, target, ready);
    }
    return ready;
  };
  const base = {
    name: inner.name,
    type: inner.type,
    supportsLanguage: inner.supportsLanguage,
    getSupportedLanguages: inner.getSupportedLanguages,
    getThemes: inner.getThemes,
  } as const;
  const live: CodeHighlighterPlugin = {
    ...base,
    highlight(options, callback) {
      const code = options.code;
      supersede(code);
      const lineEnd = code.lastIndexOf('\n');
      if (lineEnd > 0) {
        const stable = code.slice(0, lineEnd);
        request(options, stable, (result) => {
          if (open.has(code)) {
            callback?.(composed({ key: '', code: stable, result }, code));
          }
        });
      }
      const known = recall(keyOf(options), code);
      return known === undefined ? plainResult(code) : composed(known, code);
    },
  };
  const settled: CodeHighlighterPlugin = {
    ...base,
    highlight(options, callback) {
      const ready = request(options, options.code, (result) => callback?.(result));
      if (ready !== null) {
        return ready;
      }
      const known = recall(keyOf(options), options.code);
      return known === undefined ? null : composed(known, options.code);
    },
  };
  return { live, settled };
}
