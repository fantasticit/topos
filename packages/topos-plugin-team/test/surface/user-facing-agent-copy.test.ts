/**
 * **面向用户的文字里不许再出现「专家」**（`openspec/changes/topos-agent-ia` D1 / D2）。
 *
 * 改名本身写不出红用例：`topos/no-presentation-assertion` 禁止断言文案，所以
 * 「这里写的是不是 Agent」没有任何一条渲染用例守得住。守得住的只有源码本身。
 *
 * **取 AST，不取正则**：这个仓库的注释里「专家」出现几百次，它们讲的是内部概念
 * （`expert` 那个标识、`<ws>/experts/*.json` 那份配置），一个字都不该动。正则会把
 * 它们一并算成违规，于是这条用例第一天就得被关掉。字符串字面量与 JSX 文本节点
 * 才是用户读得到的那一份。
 *
 * **只扫 `src/surface/`**：包根下那几个文件（`admin-tools.ts` / `from-package.ts` /
 * `parse.ts` / `serialize.ts`）里的「专家」是**模型面**——工具描述与 `TEAM.md` 的语法
 * 错误提示，读者是模型不是用户。把它们一并算成违规，等于要求改掉模型读的那份词表，
 * 而那会连着动 `TEAM.md` 的文法。
 *
 * **硬绑本包的目录常量**：跨包去读别人的根违反包边界，`@topos/app` 与 `@topos/ui`
 * 各有自己那一份同形的用例。**`@topos/experts` 一条都不扫**——那个包是照抄进来的
 * 第三方素材，不是运行时。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const surfaceRoot = path.join(packageRoot, 'src', 'surface');

/** 旧称呼。新的是「Agent」与「Agent 小队」。 */
const RETIRED = '专家';

/** 「外部 Agent」的新叫法是「Agent 运行时」（`topos-agent-runtime` D7）。 */
const RETIRED_EXTERNAL = '外部 Agent';

function filesUnder(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return filesUnder(full);
    }
    return /\.tsx?$/.test(entry) ? [full] : [];
  });
}

/** 一个文件里所有**用户读得到**的文本：字符串字面量、模板段与 JSX 文本节点。 */
function userFacingTextsOf(file: string, text: string): readonly { line: number; text: string }[] {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: { line: number; text: string }[] = [];
  const record = (node: ts.Node, value: string): void => {
    found.push({
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      text: value.trim(),
    });
  };
  const visit = (node: ts.Node): void => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      record(node, node.text);
    } else if (ts.isJsxText(node)) {
      record(node, node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('面向用户的称呼', () => {
  it('src/surface/ 的字符串与 JSX 文本里没有「专家」——用户看到的一律是 Agent', () => {
    const offenders = filesUnder(surfaceRoot).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      if (!text.includes(RETIRED)) {
        return [];
      }
      return userFacingTextsOf(file, text)
        .filter((hit) => hit.text.includes(RETIRED))
        .map((hit) => `${path.relative(packageRoot, file)}:${hit.line}: ${hit.text}`);
    });
    expect(offenders).toEqual([]);
  });
});

/**
 * **「外部 Agent」这个叫法也退役了**（`topos-agent-runtime` D7）。
 *
 * 那一档现在叫「Agent 运行时」：它提供的两件事是「直接 @ 它跑一件任务」与「基于它
 * 创建 Agent」，而「外部」说的是实现在哪儿——那是我们的事，不是用户要理解的事。
 *
 * **内部标识 `external` 一个字节不动**：`external-agent.*` 那套 RPC、
 * `topos.external-agent` 配置命名空间、能力块 id 都进了会话日志，协议 v1 已冻结。
 * 这条只扫用户读得到的那一份文本，因此它们不受影响。
 */
describe('「Agent 运行时」这个叫法', () => {
  it('src/surface/ 的字符串与 JSX 文本里没有「外部 Agent」', () => {
    const offenders = filesUnder(surfaceRoot).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      if (!text.includes(RETIRED_EXTERNAL)) {
        return [];
      }
      return userFacingTextsOf(file, text)
        .filter((hit) => hit.text.includes(RETIRED_EXTERNAL))
        .map((hit) => `${path.relative(packageRoot, file)}:${hit.line}: ${hit.text}`);
    });
    expect(offenders).toEqual([]);
  });
});
