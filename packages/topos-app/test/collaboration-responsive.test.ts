import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (name: string): string =>
  readFileSync(path.join(import.meta.dirname, '..', 'src', name), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );

describe('Agent 对话面板的容器自适应', () => {
  it('以对话区域宽度而不是整个窗口宽度决定是否覆盖展示', () => {
    const shell = source('app-shell.module.css');
    const transcript = source('app-transcript.module.css');

    expect(shell).toMatch(/\.bodyTranscript\s*\{[^}]*container-type:\s*inline-size/s);
    expect(transcript).toMatch(
      /@container\s*\(max-width:\s*900px\)[\s\S]*?\.transcriptLayout\[data-collaboration-open='true'\][\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/,
    );
  });
});
