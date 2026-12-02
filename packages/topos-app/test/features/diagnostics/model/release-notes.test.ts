import { expect, it } from 'vitest';
import { releaseNotes } from '@/features/diagnostics/model/online-update.js';

it.each(['版本 0.0.9', '# 版本 0.0.9', '## v0.0.9', '**版本 0.0.9**'])(
  '仅剥离与候选版本重复的首条独立版本标记：%s',
  (line) => {
    const rest = '\n\n## 安装包\r\n- **macOS** `app.dmg`\n';
    expect(releaseNotes(`${line}${rest}`, '0.0.9')).toBe(rest);
  },
);

it.each(['版本 0.0.8', '版本 0.0.9 修复问题', '```\n版本 0.0.9\n```', '正文\n版本 0.0.9'])(
  '保留不同版本、有附加内容或非首行的正文：%s',
  (notes) => expect(releaseNotes(notes, '0.0.9')).toBe(notes),
);

it.each(['版本 0.0.9', '# 版本 0.0.9', '## v0.0.9', '**版本 0.0.9**', '__0.0.9__'])(
  '只去除首个独立版本标记，其余 Markdown 与换行原样保留：%s',
  (line) => {
    const tail = '\r\n\r\n## 更新\r\n\r\n- `x`\r\n版本 0.0.9';
    expect(releaseNotes(`\r\n${line}${tail}`, '0.0.9')).toBe(`\r\n${tail}`);
  },
);

it('空白正文不被改写，首行后的内容逐字保留', () => {
  const blank = ' '.repeat(65536);
  expect(releaseNotes(blank, '0.0.9')).toBe(blank);
});
