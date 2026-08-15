## 1. 依赖与引擎

- [x] 1.1 将 `packages/topos-cli` 的 `ink` 升到 7.x，必要时对齐 `react` / `ink-testing-library` / `@types/node`
- [x] 1.2 将 `@topos/cli` 的 `engines.node` 改为 `>=22`，并更新依赖审计测试中与 ink engines 对齐的断言文案
- [x] 1.3 将跑测试的 GitHub Actions `node-version` 升到 `22`（至少 `ci.yml`）

## 2. 屏幕模型（回退备用屏）

- [x] 2.1 交互式 TUI **不传** `alternateScreen`（主缓冲 + 终端 scrollback）
- [x] 2.2 挂载选项测试断言未启用备用屏
- [x] 2.3 非交互 / 测试渲染宿主行为不变

## 3. 文档与纪律

- [x] 3.1 更新 README：Node 22、ink 7、明确不开备用屏
- [x] 3.2 纪律②恢复为「滚动交给终端」

## 4. 验证

- [x] 4.1 `pnpm -F @topos/cli typecheck` 与相关测试通过
- [ ] 4.2 手工：多轮后终端可回翻历史；退出后无备用屏残留
