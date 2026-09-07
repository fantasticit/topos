import { cpSync, statSync } from 'node:fs';
cpSync('src', 'dist', {
  recursive: true,
  filter: (source) => statSync(source).isDirectory() || source.endsWith('.css'),
});
