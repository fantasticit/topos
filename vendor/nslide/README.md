# nslide SDK 制品

这些制品来自 nslide 提交 `1a97d32221cf081155b97e18f511e154c6f1e686`。
Topos 构建不依赖开发机上的 nslide 工作树，只依赖本目录内的固定文件。

## 制品

- `nslide-sdk-0.1.0.tgz`
  - SHA-256：`02df1ad8a0ef44ace7dea5ad93cc71d5d8eff7d7e1e52e908cd96041d40ff040`
- `nslide-sdk-react-0.1.0-topos.2.tgz`
  - SHA-256：`d8fef339e3ac91e45cfbb85de895cc69934fcdc6fd2066120fb1ad6bf589dfd6`
- `nslide-sdk-react-0.1.0-topos.7.tgz`
  - SHA-256：`6b86e34237f2abd23da0dff297593efbd7a5ba9bebfd9405cd47e3cbe16b190b`

## 构建差异

`@nslide/sdk-react` 的源码使用 `new URL('./png-zip-worker.ts', import.meta.url)`，但 Vite 5
库构建的缺省 `base` 会在发布产物中生成 `/assets/...`。这会让消费方把 Worker 误当成宿主
public 资源。`topos.1` 不修改 SDK 源码，只在两次发布构建中传入 `--base=./`：

```sh
pnpm --filter @nslide/sdk build
pnpm --filter @nslide/sdk-react exec vite build --base=./
pnpm --filter @nslide/sdk-react exec vite build --config vite.cjs.config.ts --base=./
cp packages/sdk-react/src/cjs.d.cts packages/sdk-react/dist/cjs.d.cts
```

随后把 `@nslide/sdk-react` 的包版本标为 `0.1.0-topos.2`，在包清单中公开
`./style.css` → `./dist/style.css`，再执行 `pnpm pack`。这两项只修正发布制品的资源寻址与
导出清单，不修改 SDK 源码。

`topos.7` 在同一源提交上先应用 `embedded-player-fullscreen.patch`：嵌入预览仍不自动进入
全屏，但用户开始放映后可以从放映层显式进入或退出全屏。按钮使用 SDK 已有图标库、具备
32×32 命中区，并随全屏状态切换名称与图标。补丁同时携带上游单测，应用后
`PlayerView.test.tsx` 为 13/13 通过。

可审计重建基线是 `https://github.com/fantasticit/nslide.git` 的上述提交、Node.js 24.21.0、
pnpm 10.0.0。应用补丁并把包版本改为 `0.1.0-topos.7` 后，沿用前述两次 `--base=./`
构建，但额外传入 `--sourcemap=false`；这会排除 Rollup Worker sourcemap 中由依赖解析产生的
开发机绝对路径。公开 `./style.css`、复制 `cjs.d.cts` 后执行 `pnpm pack`。制品解包后对
`/Users/` 与 `/private/tmp/` 的扫描结果必须为空，且不得包含 `*.js.map`。

```sh
pnpm --filter @nslide/sdk build
pnpm --filter @nslide/sdk-react exec vite build --base=./ --sourcemap=false
pnpm --filter @nslide/sdk-react exec vite build --config vite.cjs.config.ts --base=./ --sourcemap=false
cp packages/sdk-react/src/cjs.d.cts packages/sdk-react/dist/cjs.d.cts
pnpm --filter @nslide/sdk-react pack
```
