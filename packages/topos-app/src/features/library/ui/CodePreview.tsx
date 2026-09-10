import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

/**
 * 代码预览。**全应用只有这一份**——「我的文件」那一栏与对话流里的内嵌文件卡用同一个。
 *
 * 高亮走已经在用的 `@streamdown/code`（内核是 Shiki，`MarkdownBody.tsx` 记着它为什么
 * 在这儿）：**不再引第三方编辑器**。这一屏要的是"读一段代码"，不是编辑——编辑器带来的
 * 是选区、快捷键、撤销栈与一整套自己的主题系统，而其中没有一样是这里需要的，
 * 它们各自都得再和亮/暗两档对一遍。
 *
 * 代价如实记：Shiki 这条路上没有行号，也没有按行的折叠。
 */

/** 扩展名 → Shiki 语言标识。认不出就交空串，让它按纯文本渲染而不是猜错一种语法。 */
const LANGUAGES: Record<string, string> = {
  bash: 'bash',
  c: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cs: 'csharp',
  css: 'css',
  dart: 'dart',
  diff: 'diff',
  go: 'go',
  h: 'c',
  hpp: 'cpp',
  htm: 'html',
  html: 'html',
  java: 'java',
  js: 'javascript',
  json: 'json',
  jsonc: 'json',
  jsx: 'jsx',
  kt: 'kotlin',
  less: 'less',
  lua: 'lua',
  mjs: 'javascript',
  php: 'php',
  ps1: 'powershell',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  scss: 'scss',
  sh: 'bash',
  sql: 'sql',
  svelte: 'svelte',
  swift: 'swift',
  toml: 'toml',
  ts: 'typescript',
  tsx: 'tsx',
  vue: 'vue',
  xml: 'xml',
  yaml: 'yaml',
  yml: 'yaml',
  zsh: 'bash',
};

export function codeLanguageOf(name: string): string {
  const leaf = name.replaceAll('\\', '/').split('/').pop()?.toLowerCase() ?? '';
  const dot = leaf.lastIndexOf('.');
  return dot <= 0 ? '' : (LANGUAGES[leaf.slice(dot + 1)] ?? '');
}

/**
 * 围栏必须比正文里最长的一串反引号还长。
 *
 * 文件正文是任意字节：一份 Markdown 里本来就写着 ```` ``` ````，用固定三个反引号包起来
 * 会让代码块在半途收口，后半段被当成正文重新解析一遍（授权卡片那处用的是同一招）。
 */
function fenceOf(text: string): string {
  const runs = [...text.matchAll(/`+/gu)].map((match) => match[0].length + 1);
  return '`'.repeat(Math.max(3, ...runs));
}

export function CodePreview(props: { name: string; text: string }) {
  const fence = fenceOf(props.text);
  return (
    <MarkdownBody
      live={false}
      text={`${fence}${codeLanguageOf(props.name)}\n${props.text}\n${fence}`}
    />
  );
}
