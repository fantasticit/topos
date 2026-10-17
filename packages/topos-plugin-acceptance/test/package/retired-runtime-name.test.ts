/**
 * **平台源码里不再出现「外部 Agent」这个旧叫法**（`topos-agent-runtime` D7）。
 *
 * 那一档现在叫「Agent 运行时」：它提供的两件事是「直接 @ 它跑一件任务」与「基于它创建 Agent」，
 * 而「外部」说的是实现在哪儿——那是我们的事，不是用户要理解的事。
 *
 * 这条是跨包的归属断言：旧叫法属于某个插件的领域，平台包自己的用例不该点名它，所以从
 * `@topos/app`、`@topos/host`、`@topos/ui` 各自的 `user-facing-agent-copy` 用例迁到验收层。
 * 扫描范围与语义不变：取 AST，只看**字符串字面量、模板段与 JSX 文本节点**（用户读得到的那一份）；
 * 内部标识与注释归插件自己，不在这里。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const packagesRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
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
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      record(node, node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('「Agent 运行时」这个叫法', () => {
  it.each(['topos-app', 'topos-host', 'topos-ui'])(
    '%s 的 src/ 字符串与 JSX 文本里没有退役的旧叫法',
    (name) => {
      const root = path.join(packagesRoot, name, 'src');
      const offenders = filesUnder(root).flatMap((file) => {
        const text = readFileSync(file, 'utf8');
        if (!text.includes(RETIRED_EXTERNAL)) {
          return [];
        }
        return userFacingTextsOf(file, text)
          .filter((hit) => hit.text.includes(RETIRED_EXTERNAL))
          .map((hit) => `${path.relative(packagesRoot, file)}:${hit.line}: ${hit.text}`);
      });
      expect(offenders).toEqual([]);
    },
  );
});
