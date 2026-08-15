/**
 * tasks 2.1–2.6：记忆检索（BM25 / 关键词，零依赖）。
 *
 * 本文件守的是**性质**，不是分数。任何一次 k1 / b 调参都不该让这里变红，
 * 因此没有一条断言写死具体得分；断言的全部是：
 *
 *  1. **序**——相关的排前面，不相关的根本不返回（不是"返回了非空结果"）；
 *  2. **可解释**——每条命中说得出是哪些词命中的（`matched`），
 *     否则用户既没法排障、也不知道该去改哪一条记忆，而"可手工修改"
 *     正是这套零依赖方案的卖点（design §12）；
 *  3. **中英混排可检索**——中文没有空格，按空白分词会把一整句当成一个词；
 *  4. **截断可见**——静默截断会让"没检索到"与"被截掉了"无法区分，
 *     而这两件事的处置完全相反（前者该换个词，后者该缩小范围）；
 *  5. **空即空**——"还没有记忆"是正常状态，不是异常；
 *  6. **纯函数**——同参两次逐字相同，不就地改写入参。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { DEFAULT_MEMORY_SEARCH_LIMIT, searchMemory, tokenizeMemoryText } from '@/memory/search';
import type { MemoryRecord, MemoryScope, MemorySearchResult } from '@/memory/types';

function rec(id: string, text: string): MemoryRecord {
  return { id, scope: 'workspace', text };
}

function tagged(id: string, text: string, tags: readonly string[]): MemoryRecord {
  return { id, scope: 'workspace', text, tags };
}

function scoped(id: string, text: string, scope: MemoryScope): MemoryRecord {
  return { id, scope, text };
}

function ids(result: MemorySearchResult): readonly string[] {
  return result.hits.map((hit) => hit.record.id);
}

/**
 * 一批**语义上明显有区分度**的记录：两条讲 Redis、一条讲前端颜色、
 * 一条讲数据库外键、一条讲 OOXML。相关与不相关之间没有灰色地带，
 * 因此"不相关的不返回"这条断言才有意义。
 */
const CORPUS: readonly MemoryRecord[] = [
  rec('lock', '在多实例部署下用 Redis 分布式锁保护文档写入，超时 30 秒'),
  rec('conn', 'Redis 连接串放在环境变量里，禁止写进仓库'),
  rec('color', '前端颜色禁止硬编码，一律使用 CSS 变量或 ConfigProvider token'),
  rec('fk', '数据库禁止外键，引用用普通列加索引'),
  rec('ooxml', '导出 PPTX 时字段与枚举必须对齐 OOXML 规范'),
];

describe('2.1 相关的排前面，不相关的不返回', () => {
  it('只命中一条时，另外四条一条都不返回', () => {
    const result = searchMemory(CORPUS, { text: '分布式锁' });

    // 不是"返回了非空结果"：讲颜色 / 外键 / OOXML 的三条与查询毫无词面交集，
    // 它们出现在结果里就等于把噪音注进提示词。
    expect(ids(result)).toEqual(['lock']);
  });

  it('两个查询词都命中的排在只命中一个的前面', () => {
    const result = searchMemory(CORPUS, { text: 'Redis 超时' });

    expect(ids(result)).toEqual(['lock', 'conn']);
  });

  it('稀有词的贡献大于常见词：只含稀有词的记录压过只含常见词的记录', () => {
    // 语料里 "禁止" 出现在三条记录中、"redis" 只出现在两条。
    // conn 两词全中稳居第一；lock 只中稀有词 redis，仍必须排在
    // 只中常见词 "禁止" 的 fk / color 之前——否则 IDF 形同虚设。
    const result = searchMemory(CORPUS, { text: 'Redis 禁止' });

    expect(ids(result).slice(0, 2)).toEqual(['conn', 'lock']);
    expect([...ids(result)].slice(2).sort()).toEqual(['color', 'fk']);
    expect(ids(result)).not.toContain('ooxml');
  });

  it('同一个词刷屏压不过覆盖两个查询词', () => {
    // 词频饱和（k1）与 IDF 共同保证的性质：把关键词复读八遍不能买到排名。
    // 缺了饱和，复读那条会以 8 : 2 的原始词频胜出。
    const spam = rec('spam', '缓存 缓存 缓存 缓存 缓存 缓存 缓存 缓存');
    const real = rec('real', '缓存与重试的策略');

    const result = searchMemory([spam, real], { text: '缓存 策略' });

    expect(ids(result)).toEqual(['real', 'spam']);
  });

  it('并列时先新后旧、再按 id，保证顺序可预测', () => {
    // id 顺序与时间顺序**刻意相反**：若并列裁决只看 id，这条会得到 ['a', 'z']。
    const older: MemoryRecord = { id: 'a', scope: 'workspace', text: '同样的一句话', at: 1 };
    const newer: MemoryRecord = { id: 'z', scope: 'workspace', text: '同样的一句话', at: 2 };

    expect(ids(searchMemory([older, newer], { text: '同样' }))).toEqual(['z', 'a']);
    expect(
      ids(
        searchMemory(
          [
            { id: 'z', scope: 'workspace', text: '同样的一句话' },
            { id: 'y', scope: 'workspace', text: '同样的一句话' },
          ],
          { text: '同样' },
        ),
      ),
    ).toEqual(['y', 'z']);
  });
});

describe('2.2 结果可解释：说得出为什么命中', () => {
  it('每条命中只列出它自己真正命中的词，按查询里的出现顺序', () => {
    const result = searchMemory(CORPUS, { text: '分布式锁 CSS' });
    const matched = new Map(result.hits.map((hit) => [hit.record.id, hit.matched]));

    // lock 命中的是中文侧的三个二元组，与 css 无关；color 恰好相反。
    // 若实现把整份查询词表原样回填，这两条断言同时失败。
    expect(matched.get('lock')).toEqual(['分布', '布式', '式锁']);
    expect(matched.get('color')).toEqual(['css']);
  });

  it('命中的词必是查询分词的子集，且不重复', () => {
    const query = 'Redis Redis 连接';
    const result = searchMemory(CORPUS, { text: query });
    const queryTerms = new Set(tokenizeMemoryText(query));
    const connMatched = result.hits.find((hit) => hit.record.id === 'conn')?.matched ?? [];

    expect(connMatched).toEqual(['redis', '连接']);
    expect(connMatched.filter((term) => !queryTerms.has(term))).toEqual([]);
  });

  it('分词规则本身对用户可见，"为什么没命中"才有得查', () => {
    // 分词器是导出的：用户拿不准某条记忆为何搜不到时，能直接把两边的词打出来比对。
    expect(tokenizeMemoryText('分布式锁')).toEqual(['分布', '布式', '式锁']);
    expect(tokenizeMemoryText('Use Redis-lock v2')).toEqual(['use', 'redis', 'lock', 'v2']);
    expect(tokenizeMemoryText('锁')).toEqual(['锁']);
    // 中文输入法产出的全角字符与半角是同一个词，否则用户会得到"明明写了却搜不到"。
    expect(tokenizeMemoryText('ＲＥＤＩＳ')).toEqual(['redis']);
  });
});

describe('2.3 中英文混排可检索', () => {
  it('无空格的中文短语能被切开检索到', () => {
    const records = [
      rec('git', '禁止在主干分支直接提交代码，feature 分支用 rebase 同步'),
      rec('test', '统一使用 Vitest，前端测试放在 test 子目录'),
    ];

    expect(ids(searchMemory(records, { text: '主干分支' }))).toEqual(['git']);
    expect(ids(searchMemory(records, { text: '单元测试怎么放' }))).toEqual(['test']);
  });

  it('同一条记录的中文侧与英文侧都能独立命中，英文大小写不敏感', () => {
    const records = [rec('test', '统一使用 Vitest，前端测试放在 test 子目录')];

    expect(ids(searchMemory(records, { text: 'vitest' }))).toEqual(['test']);
    expect(ids(searchMemory(records, { text: 'VITEST' }))).toEqual(['test']);
    expect(ids(searchMemory(records, { text: '子目录' }))).toEqual(['test']);
  });

  it('中英夹在一个查询里，两侧的命中都记进 matched', () => {
    const records = [rec('test', '统一使用 Vitest，前端测试放在 test 子目录')];
    const [hit] = searchMemory(records, { text: 'Vitest 子目录' }).hits;

    expect(hit?.matched).toEqual(['vitest', '子目', '目录']);
  });
});

describe('2.4 条数上限生效，且截断对调用方可见', () => {
  const many: readonly MemoryRecord[] = Array.from({ length: 12 }, (_, index) =>
    rec(`r${String(index).padStart(2, '0')}`, `第 ${index} 条关于缓存策略的记忆`),
  );

  it('给了 limit 就只返回这么多，并明说被截断了', () => {
    const result = searchMemory(many, { text: '缓存策略', limit: 3 });

    expect(result.hits).toHaveLength(3);
    expect(result.truncated).toBe(true);
  });

  it('截断保留的是排最前面的那几条，不是随手切的前几条', () => {
    const full = searchMemory(many, { text: '缓存策略', limit: many.length });
    const cut = searchMemory(many, { text: '缓存策略', limit: 2 });

    expect(ids(cut)).toEqual(ids(full).slice(0, 2));
    expect(full.truncated).toBe(false);
  });

  it('不给 limit 用默认值，超出部分照样如实上报', () => {
    const result = searchMemory(many, { text: '缓存策略' });

    expect(result.hits).toHaveLength(DEFAULT_MEMORY_SEARCH_LIMIT);
    expect(result.truncated).toBe(true);
  });

  it('"被截光了"与"没检索到"必须能区分开', () => {
    // 两者都返回空 hits，处置却相反：前者该缩小范围，后者该换个词。
    // truncated 是调用方唯一能据以分辨的信号。
    const cutToNothing = searchMemory(many, { text: '缓存策略', limit: 0 });
    const nothingFound = searchMemory(many, { text: 'kubernetes' });

    expect(cutToNothing).toEqual({ hits: [], truncated: true });
    expect(nothingFound).toEqual({ hits: [], truncated: false });
  });

  it('非法的 limit 不会伪装成默认值', () => {
    // 负数按 0 处理：调用方写错了要看得见，不该被悄悄兜成 10 条。
    expect(searchMemory(many, { text: '缓存策略', limit: -5 })).toEqual({
      hits: [],
      truncated: true,
    });
    // 非有限值无从 clamp，退回默认值。
    expect(searchMemory(many, { text: '缓存策略', limit: Number.NaN }).hits).toHaveLength(
      DEFAULT_MEMORY_SEARCH_LIMIT,
    );
  });
});

describe('2.5 空查询 / 空库返回空集而不是报错', () => {
  it('空库返回空集', () => {
    expect(searchMemory([], { text: '分布式锁' })).toEqual({ hits: [], truncated: false });
  });

  it('空查询、纯空白、纯标点都返回空集', () => {
    for (const text of ['', '   ', '\n\t', '——！？…', '***']) {
      expect(searchMemory(CORPUS, { text })).toEqual({ hits: [], truncated: false });
    }
  });

  it('空查询不因为带了标签过滤就变成"列出全部"', () => {
    // 没有查询词就没有相关性可言；把任意记录塞进提示词比什么都不返回更糟。
    // 想列全部是 store.list 的活儿。
    const result = searchMemory([tagged('a', '连接池大小按并发上限设定', ['ops'])], {
      text: '',
      tags: ['ops'],
    });

    expect(result).toEqual({ hits: [], truncated: false });
  });
});

describe('2.6 纯函数', () => {
  it('同参两次结果逐字相同', () => {
    const first = searchMemory(CORPUS, { text: 'Redis 禁止', limit: 3 });
    const second = searchMemory(CORPUS, { text: 'Redis 禁止', limit: 3 });

    expect(first).toEqual(second);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it('不就地改写入参', () => {
    const records = [...CORPUS];
    const query = { text: 'Redis 禁止', limit: 2 };
    const recordsBefore = structuredClone(records);
    const queryBefore = structuredClone(query);

    searchMemory(records, query);

    // 既不重排数组（排序必须发生在副本上），也不改动任何一条记录。
    expect(records.map((item) => item.id)).toEqual(recordsBefore.map((item) => item.id));
    expect(records).toEqual(recordsBefore);
    expect(query).toEqual(queryBefore);
  });

  it('返回的记录就是传进来的那一条，没有被拷贝或改写', () => {
    const result = searchMemory(CORPUS, { text: '分布式锁' });

    expect(result.hits[0]?.record).toBe(CORPUS[0]);
  });
});

describe('作用域与标签是过滤，不是加权', () => {
  const mixed: readonly MemoryRecord[] = [
    scoped('u', '用户偏好：回复一律用简体中文', 'user'),
    scoped('w', '工作区约定：回复一律用简体中文', 'workspace'),
    scoped('s', '本次会话：回复一律用简体中文', 'session'),
  ];

  it('限定作用域时，其他作用域一条都不返回', () => {
    expect(ids(searchMemory(mixed, { text: '简体中文', scopes: ['user'] }))).toEqual(['u']);
    expect(
      [...ids(searchMemory(mixed, { text: '简体中文', scopes: ['user', 'session'] }))].sort(),
    ).toEqual(['s', 'u']);
    expect(ids(searchMemory(mixed, { text: '简体中文', scopes: [] }))).toEqual([]);
  });

  it('标签过滤是与关系：少一个标签就不返回', () => {
    const records = [
      tagged('both', '连接池大小按并发上限设定', ['ops', 'redis']),
      tagged('one', '连接池的默认值不要改', ['ops']),
    ];

    // 这条只管"谁过了过滤"，不管两者谁在前——顺序由长度归一化决定，
    // 在这里写死等于把 b 的取值钉进一条与排序无关的用例。
    expect([...ids(searchMemory(records, { text: '连接池', tags: ['ops'] }))].sort()).toEqual([
      'both',
      'one',
    ]);
    expect(ids(searchMemory(records, { text: '连接池', tags: ['ops', 'redis'] }))).toEqual([
      'both',
    ]);
    expect(ids(searchMemory(records, { text: '连接池', tags: ['ops', '不存在的标签'] }))).toEqual(
      [],
    );
  });

  it('记录自身的标签参与打分：正文没提的词，靠标签也能搜到', () => {
    const records = [tagged('a', '连接池大小按并发上限设定', ['redis', 'ops'])];
    const [hit] = searchMemory(records, { text: 'redis' }).hits;

    expect(hit?.record.id).toBe('a');
    expect(hit?.matched).toEqual(['redis']);
  });
});

describe('零外部依赖', () => {
  it('search.ts 只 import 同包的类型，没有任何第三方检索库', () => {
    const source = readFileSync(new URL('../../src/memory/search.ts', import.meta.url), 'utf8');
    const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1]);

    expect(specifiers).toEqual(['./types.js']);
    expect(source).not.toMatch(/require\s*\(|import\s*\(/);
  });
});
