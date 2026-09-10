import { expect, it } from 'vitest';
import { externalFilePaths } from '@/file-message.js';
it('本地回复链接提供核验候选，网络链接不作为本地文件', () => {
  expect(
    externalFilePaths(
      '[打开 HTML](C:/project/index.html) [另一份](file:///C:/project/report%20one.pdf) [远端](https://localhost/file.txt)',
    ),
  ).toEqual(['C:/project/index.html', 'C:/project/report one.pdf']);
});

it('文件链接支持行列定位和尖括号包裹的空格路径', () => {
  expect(
    externalFilePaths('[file](C:/project/index.html:12:3) [pdf](<C:/project/report one.pdf>)'),
  ).toEqual(['C:/project/index.html', 'C:/project/report one.pdf']);
});
