# nslide 预览 SDK 制品

Topos 从 nslide 的独立预览包 `@cloud/slide-preview-sdk` 安装固定 tarball，不读取开发机上的 nslide 工作树。旧版 `@nslide/sdk-react` 与 `@nslide/sdk` 的下游制品已被替换。

- 上游仓库：`https://github.com/fantasticit/nslide.git`
- 源提交：`23eee3b3ece59328ebf062c04684a98719c6b7da`（2026-10-28 的 main）
- 制品：`slide-preview-sdk-0.1.0-nslide-23eee3b3.tgz`
- SHA-256：`36bb9a407e19970e453c3952fd722c842ce8bf8b1bb4f8394530575033cf5d16`
- 环境：Node.js 24.21.0、pnpm 10.0.0

## 重建

在该源提交的独立检出中安装锁定依赖，将本目录的 `embedded-player-fullscreen-latest.patch` 复制到 nslide 根目录后应用。补丁把旧制品已具备的嵌入放映手动全屏按钮移植到新版源码，带有对应行为测试；不改变自动全屏限制。

```sh
pnpm install --frozen-lockfile --filter @cloud/slide-preview-sdk...
git apply embedded-player-fullscreen-latest.patch
pnpm --filter @nslide/sdk build
pnpm --filter @nslide/sdk-react build
pnpm --filter @nslide/sdk-react exec vitest run src/player/test/PlayerView.test.tsx
pnpm --filter @cloud/slide-preview-sdk typecheck
pnpm --filter @cloud/slide-preview-sdk exec vite build --sourcemap false
pnpm --filter @cloud/slide-preview-sdk exec vite build --config vite.cjs.config.ts --sourcemap false
cd packages/slide-preview-sdk
node tools/finalize-declarations.mjs
pnpm pack
```

把生成的 `cloud-slide-preview-sdk-0.1.0.tgz` 以本目录中的制品文件名归档。`--sourcemap false` 避免发布产物泄漏构建机绝对路径。验收应检查公开的 `./style.css`、包内相对 Worker 资源、无 `*.js.map` 和无构建机路径。

预览包声明 React 18 peer；Topos 使用 React 19.2.8。这一组合须由真实 Chromium 导入及画布渲染用例验收，不能仅凭包级类型检查判定兼容。
