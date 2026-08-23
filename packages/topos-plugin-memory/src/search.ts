/**
 * 记忆检索：BM25 / 关键词，**零依赖**（design §12）。
 *
 * 几百条规模下，词面检索打得过语义检索，且**可解释**——每条命中都说得出是哪些词
 * 命中的。这不是锦上添花：记忆是用户可以用文本编辑器直接改的东西，改哪一条取决于
 * 他能不能看懂"为什么是它"。一个只吐分数的黑箱把这条路堵死。
 *
 * 整个模块是**纯函数**：吃一份记录快照与一个查询，吐排序结果。不碰盘、不碰时钟、
 * 不改入参。存储（jsonl 读写）是 `store.ts` 的事，两者刻意不互相认识。
 *
 * ## 三个设计选择与它们的代价
 *
 * **1. 中文按二元切分（bigram），英文按词。** 中文没有空格，按空白分词会把一整句
 * 当成一个词，等于没有分词。二元切分不需要词典、不需要模型，语言无关，且切出来的
 * 片段人眼可读（"分布/布式/式锁"），`matched` 因此仍然是给人看的。
 * **代价有三条**：
 *   - 索引里会出现"的策""了一"这类无意义组合——它们出现在几乎所有记录里，
 *     IDF 会把权重压到接近零，但确实占着索引空间（n 个汉字产出 n-1 个词元）；
 *   - **单字查询命中不了长词**：查"锁"匹配不到"分布式锁"，因为后者只索引了二元组。
 *     单字成词的查询（一个孤立汉字）会退化为单字词元，只能匹配同样孤立的单字。
 *     这是二元切分换来精确率的直接代价，用户的补救办法是多打一个字；
 *   - 跨词边界的二元组会带来少量假阳性（"重试的策略"里含"的策"）。同样由 IDF 压制。
 *
 * **2. 不设停用词表。** BM25 的 IDF 本身就是自适应的停用词机制：出现在大多数记录里
 * 的词权重自然趋近于零，而且这个"大多数"是按当前语料算的，不需要谁来维护。
 * 一张手写停用词表是没有主人的负债：它绑定语言（本运行时领域无关、语言无关），
 * 在几十条的小语料上还可能把唯一的信号删掉。
 *
 * **3. 参数取标准值并导出，不埋魔数。** k1 / b 的取值与依据见常量注释。
 */
import type { MemoryHit, MemoryQuery, MemoryRecord, MemorySearchResult } from './types.js';

/**
 * BM25 的词频饱和系数。
 *
 * 控制"同一个词在一条记录里重复出现"的边际收益：第二次出现的贡献远小于第一次，
 * 曲线在 k1 附近饱和。**1.2 是 Robertson 原始实验与 Lucene 的默认值**，
 * 也是文献里被反复验证的操作点。记忆是人写的一句话，靠复读关键词刷排名既不常见
 * 也不该奏效——覆盖更多查询词的记录必须赢过把一个词说了八遍的记录。
 */
export const BM25_K1 = 1.2;

/**
 * BM25 的长度归一化强度（0 = 完全不归一，1 = 完全按平均长度归一）。
 *
 * **0.75 同样是 Robertson / Lucene 的默认值**。长度归一化防的是"长记录因为词多而
 * 天然占便宜"。记忆记录彼此长度相近（都是一句话），这一项本来就不激烈；
 * 取标准值是因为这里没有带标注的语料可供调参，凭感觉挪动只会引入无法复现的偏好。
 */
export const BM25_B = 0.75;

/**
 * 未指定 `limit` 时返回的条数。
 *
 * 约束这个数的是**提示词预算**，不是屏幕。检索结果会被注入模型请求，十条一句话的
 * 记忆约合几百 token——存在感足够，又不至于挤掉真正的对话内容。要更多的调用方
 * 自己传 `limit`，而且无论传多少，`truncated` 都会如实说明有没有被切掉。
 */
export const DEFAULT_MEMORY_SEARCH_LIMIT = 10;

const EMPTY_RESULT: MemorySearchResult = Object.freeze({
  hits: Object.freeze([]) as readonly MemoryHit[],
  truncated: false,
});

/** 汉字与日文假名：这些文字之间不写空格，需要二元切分。韩文有空格，按词处理。 */
const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
/** 构成"词"的字符：字母、数字、组合符号。其余（标点、空白、符号）一律是分隔符。 */
const WORD_RE = /[\p{Letter}\p{Number}\p{Mark}]/u;

/**
 * 分词。**导出是刻意的**：用户搜不到某条记忆时，能把查询与记忆两边的词元打出来
 * 直接比对——这是"可解释"落到实处的那一步。
 *
 * 先 NFKC 再小写：中文输入法产出的全角 `Ｒ` 与半角 `R` 必须是同一个词，
 * 否则用户会遇到"明明写了却搜不到"这种最难自查的失败。
 */
export function tokenizeMemoryText(text: string): readonly string[] {
  const tokens: string[] = [];
  let word = '';
  let cjk: string[] = [];

  const flushWord = (): void => {
    if (word.length > 0) {
      tokens.push(word);
      word = '';
    }
  };
  const flushCjk = (): void => {
    if (cjk.length === 1) {
      // 孤立单字（如"锁"）自成词元，否则它无论如何都索引不到。
      tokens.push(cjk[0] as string);
    }
    for (let i = 0; i + 1 < cjk.length; i += 1) {
      tokens.push(`${cjk[i] as string}${cjk[i + 1] as string}`);
    }
    cjk = [];
  };

  for (const ch of text.normalize('NFKC').toLowerCase()) {
    if (CJK_RE.test(ch)) {
      flushWord();
      cjk.push(ch);
    } else if (WORD_RE.test(ch)) {
      flushCjk();
      word += ch;
    } else {
      flushWord();
      flushCjk();
    }
  }
  flushWord();
  flushCjk();
  return tokens;
}

/** 保序去重：`matched` 要按查询里的出现顺序列出，读起来才对得上用户敲的那句话。 */
function uniqueInOrder(terms: readonly string[]): readonly string[] {
  return [...new Set(terms)];
}

/** 标签比较用规范化形式：大小写与首尾空白不该成为过滤失败的原因。 */
function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase();
}

function passesFilters(record: MemoryRecord, query: MemoryQuery): boolean {
  if (query.scopes !== undefined && !query.scopes.includes(record.scope)) {
    return false;
  }
  if (query.tags === undefined || query.tags.length === 0) {
    return true;
  }
  // **与**关系：要求标签就是在要求收窄。任缺其一即淘汰——若改成"任一命中"，
  // 多标签查询会比单标签返回更多，与调用方的意图正好相反。
  const own = new Set((record.tags ?? []).map(normalizeTag));
  return query.tags.every((tag) => own.has(normalizeTag(tag)));
}

interface IndexedDoc {
  readonly record: MemoryRecord;
  /** 词元 → 该记录内出现次数。 */
  readonly frequencies: ReadonlyMap<string, number>;
  readonly length: number;
}

/**
 * 建索引：正文与标签**同权**参与打分。
 *
 * 标签是作者自己写下的检索词，往往比正文更准；把它排除在打分之外，一条打了 `redis`
 * 标签但正文没提 redis 的记忆就永远搜不到。不给标签额外加权，是因为任何倍率都是
 * 拍脑袋的魔数，而它带来的排序变化没人能解释。
 */
function indexRecord(record: MemoryRecord): IndexedDoc {
  const terms = [
    ...tokenizeMemoryText(record.text),
    ...(record.tags ?? []).flatMap((tag) => tokenizeMemoryText(tag)),
  ];
  const frequencies = new Map<string, number>();
  for (const term of terms) {
    frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
  }
  return { record, frequencies, length: terms.length };
}

/**
 * IDF，取 Lucene 的平滑形式 `ln(1 + (N - df + 0.5) / (df + 0.5))`。
 *
 * 对数里加 1 是为了让结果**恒为正**：经典 RSJ 形式在 df > N/2 时会转负，
 * 于是"命中一个常见词"反而降分，排序出现无法向用户解释的翻转。
 */
function inverseDocumentFrequency(totalDocs: number, docFreq: number): number {
  return Math.log(1 + (totalDocs - docFreq + 0.5) / (docFreq + 0.5));
}

function resolveLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    // 非有限值无从 clamp，只能退回默认值。
    return DEFAULT_MEMORY_SEARCH_LIMIT;
  }
  // 负数按 0 处理而不是兜成默认值：调用方传错了要在结果里看得见（hits 空 +
  // truncated 真），悄悄替换成 10 条会让这个 bug 永远藏着。
  return Math.max(0, Math.floor(limit));
}

/**
 * 排序：分数降序 → 新的在前 → id 升序。
 *
 * 后两级是**确定性**要求（同参两次必须逐字相同）。选"新的在前"作第一级并列裁决，
 * 是因为并列时更近的那条更可能仍然成立；id 只是最后的兜底，保证全序。
 */
function compareHits(a: MemoryHit, b: MemoryHit): number {
  if (a.score !== b.score) {
    return b.score - a.score;
  }
  const at = (b.record.at ?? 0) - (a.record.at ?? 0);
  if (at !== 0) {
    return at;
  }
  if (a.record.id === b.record.id) {
    return 0;
  }
  return a.record.id < b.record.id ? -1 : 1;
}

function scoreDoc(
  doc: IndexedDoc,
  queryTerms: readonly string[],
  idf: ReadonlyMap<string, number>,
  averageLength: number,
): MemoryHit | undefined {
  const matched: string[] = [];
  let score = 0;
  for (const term of queryTerms) {
    const freq = doc.frequencies.get(term);
    if (freq === undefined) {
      continue;
    }
    matched.push(term);
    const norm = BM25_K1 * (1 - BM25_B + (BM25_B * doc.length) / averageLength);
    score += (idf.get(term) ?? 0) * ((freq * (BM25_K1 + 1)) / (freq + norm));
  }
  // 一个词都没命中就不是结果。IDF 恒正，故"有命中"与"分数为正"等价——
  // 不存在既进了结果集又说不出为什么的命中。
  return matched.length === 0 ? undefined : { record: doc.record, score, matched };
}

/**
 * 检索记忆。纯函数：`records` 是调用方给的快照（通常来自 `MemoryStore.list`），
 * 本函数不读盘、不缓存、不改入参。
 *
 * 空查询与空库都返回空集而非抛错——"还没有记忆"是正常状态。空查询也**不会**
 * 退化成"按标签列出全部"：没有查询词就没有相关性可言，把任意记录注进提示词
 * 比什么都不返回更糟；要列全部是 `MemoryStore.list` 的职责。
 */
export function searchMemory(
  records: readonly MemoryRecord[],
  query: MemoryQuery,
): MemorySearchResult {
  const queryTerms = uniqueInOrder(tokenizeMemoryText(query.text ?? ''));
  if (queryTerms.length === 0 || records.length === 0) {
    return EMPTY_RESULT;
  }

  const docs = records.filter((record) => passesFilters(record, query)).map(indexRecord);
  const totalLength = docs.reduce((sum, doc) => sum + doc.length, 0);
  if (docs.length === 0 || totalLength === 0) {
    return EMPTY_RESULT;
  }
  const averageLength = totalLength / docs.length;

  // IDF 只在**过滤后**的候选集上统计：过滤定义了用户此刻要检索的语料，
  // 让他看不见的记录去影响可见记录的排序，是没法向他解释的。
  const idf = new Map<string, number>();
  for (const term of queryTerms) {
    const docFreq = docs.reduce((count, doc) => count + (doc.frequencies.has(term) ? 1 : 0), 0);
    idf.set(term, inverseDocumentFrequency(docs.length, docFreq));
  }

  const hits: MemoryHit[] = [];
  for (const doc of docs) {
    const hit = scoreDoc(doc, queryTerms, idf, averageLength);
    if (hit !== undefined) {
      hits.push(hit);
    }
  }
  hits.sort(compareHits);

  const limit = resolveLimit(query.limit);
  // 截断必须说出来：静默截断会让"没检索到"（该换个词）与"被切掉了"（该缩小范围）
  // 长得一模一样，而这两件事的处置完全相反。
  return { hits: hits.slice(0, limit), truncated: hits.length > limit };
}
