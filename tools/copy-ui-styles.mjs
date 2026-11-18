import { cpSync, statSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
cpSync('src', 'dist', {
  recursive: true,
  filter: (source) => statSync(source).isDirectory() || source.endsWith('.css'),
});

if (existsSync('src/illustrated/palette.json')) {
  const palette = JSON.parse(readFileSync('src/illustrated/palette.json', 'utf8'));
  const css = Object.entries(palette)
    .map(([scheme, values]) => {
      const selector = `:root[data-control-style='illustrated']${
        scheme === 'dark' ? "[data-scheme='dark']" : ''
      }`;
      return `${selector} {\n${Object.entries(values)
        .map(([key, value]) => `  --${key}: ${value};\n`)
        .join('')}}\n`;
    })
    .join('');
  writeFileSync(
    'dist/illustrated/palette.generated.css',
    `/* 由 palette.json 生成，颜色事实只在 JSON 定义。 */\n${css}`,
  );
}
