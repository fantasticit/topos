# SheetJS 社区版制品

文件预览的表格档（xlsx；csv 仍走文本档）按需加载 SheetJS 社区版读取工作簿。npm 注册表上的 `xlsx` 停在 0.18.5，上游只在自己的 CDN 发布后续版本，因此这里随仓归档官方 tarball，安装不依赖 CDN 在线，锁文件按内容校验。

- 上游：`https://git.sheetjs.com/sheetjs/sheetjs`
- 制品：`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`（2026-12-05 下载时与 `xlsx-latest` 相同）
- 许可证：Apache-2.0
- SHA-256：`8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8`

升级时从同一 CDN 取新版本 tarball，替换本目录文件并更新两个包的 `file:` 引用与本说明。
