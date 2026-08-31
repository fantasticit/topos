import { copyFile, mkdir } from 'node:fs/promises';
await mkdir(new URL('../dist/ui/', import.meta.url), { recursive: true });
await copyFile(
  new URL('../src/ui/genui.css', import.meta.url),
  new URL('../dist/ui/genui.css', import.meta.url),
);
