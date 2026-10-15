import { describe, expect, it } from 'vitest';

import { languageForPreview } from '@topos/ui/shared/file-preview/model/monaco-preview-language.js';

const LANGUAGES = [
  { id: 'typescript', extensions: ['.ts', '.tsx'], filenames: [] },
  { id: 'json', extensions: ['.json'], filenames: [] },
  { id: 'dockerfile', extensions: [], filenames: ['Dockerfile'] },
  { id: 'text', extensions: ['.txt'], filenames: [] },
];

describe('文件预览语言判定', () => {
  it('匹配路径末段的扩展名且不区分大小写', () => {
    expect(languageForPreview('src/VIEW.TSX', LANGUAGES)).toBe('typescript');
    expect(languageForPreview('config/SETTINGS.JSON', LANGUAGES)).toBe('json');
  });

  it('无扩展名文件可按完整文件名匹配', () => {
    expect(languageForPreview('deploy/Dockerfile', LANGUAGES)).toBe('dockerfile');
  });

  it('未知扩展名按纯文本显示', () => {
    expect(languageForPreview('notes.custom', LANGUAGES)).toBe('plaintext');
  });
});
