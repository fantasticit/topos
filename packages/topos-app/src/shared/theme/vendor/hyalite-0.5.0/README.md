# Hyalite v0.5.0 冻结副本

来源：<https://github.com/VII-Cae/hyalite--liquid-glass/tree/v0.5.0>

上游提交：`3c7eb86d7457b437013c5e9579e9c2d6fe713f2d`

本目录保存 Topos 折射材质使用的固定版本，避免桌面构建依赖 GitHub 下载。`hyalite.min.ts`
由上游 `hyalite.js` 使用仓库已有的 esbuild 机械压缩生成，没有修改算法。它仍是普通
JavaScript；仅以 `.ts` 作为仓库源码载体，使 ESM 的 `.js` 导入能进入模块边界审计。更新时
必须同时核对上游版本、提交、MIT 许可证、运行时契约测试和真实材质预览。
