import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = resolve(process.cwd(), 'scripts/generate-theme-palette.mjs');
const source = resolve(process.cwd(), 'theme-palette.json');

describe('主题色板生成', () => {
  it('仓内生成物与 JSON 一致', () => {
    const result = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
  });

  it('缺少暗色值时拒绝生成', () => {
    const directory = mkdtempSync(join(tmpdir(), 'topos-palette-'));
    const invalid = JSON.parse(readFileSync(source, 'utf8')) as Record<string, unknown>;
    const semantic = invalid.semantic as { foreground: Record<string, string> };
    delete semantic.foreground.dark;
    const input = join(directory, 'palette.json');
    writeFileSync(input, JSON.stringify(invalid));
    const result = spawnSync(
      process.execPath,
      [script, '--source', input, '--output', join(directory, 'out.css')],
      {
        encoding: 'utf8',
      },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('foreground.dark');
  });

  it('文字对比度不足时拒绝生成', () => {
    const directory = mkdtempSync(join(tmpdir(), 'topos-palette-'));
    const invalid = JSON.parse(readFileSync(source, 'utf8')) as Record<string, unknown>;
    const semantic = invalid.semantic as { foreground: Record<string, string> };
    semantic.foreground.light = '240 6% 95%';
    const input = join(directory, 'palette.json');
    writeFileSync(input, JSON.stringify(invalid));
    const result = spawnSync(
      process.execPath,
      [script, '--source', input, '--output', join(directory, 'out.css')],
      {
        encoding: 'utf8',
      },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('对比度');
  });

  it.each(['card', 'muted'] as const)('%s 承载文字时对比度不足则拒绝生成', (surface) => {
    const directory = mkdtempSync(join(tmpdir(), 'topos-palette-'));
    const invalid = JSON.parse(readFileSync(source, 'utf8')) as Record<string, unknown>;
    const semantic = invalid.semantic as Record<typeof surface | 'foreground', { light: string }>;
    semantic[surface].light = semantic.foreground.light;
    const input = join(directory, 'palette.json');
    writeFileSync(input, JSON.stringify(invalid));
    const result = spawnSync(
      process.execPath,
      [script, '--source', input, '--output', join(directory, 'out.css')],
      { encoding: 'utf8' },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('对比度');
  });
});
