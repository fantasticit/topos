# 提案：随发行物的插件目录按位置授信，启动不再逐字节重算

## 为什么

后台服务每次启动、在开放监听之前，都会对发行包内置的插件目录（约 1.6 万个文件、346 MB）
逐文件重算 sha256（`@topos/plugin-runtime` 的 `bundled-loader.ts` → `package-digest.ts`，调用点
`@topos/host` 的 `main.ts`）。实测：

- macOS 热缓存：摘要校验单项 0.65–0.85 s，约占后台服务就绪时间的四成；
- Windows 冷缓存首轮：56.7–117.8 s（`topos-portable-startup/verification.md`），远超壳等待拉起的
  30 s 上限，用户第一次打开必然先看到「等待超时」。

`topos-portable-startup` 只削减了被校验的字节（裁掉调试映射），明确保留全量校验，并写下
「不使用文件时间戳缓存替代校验」。那一条的前提——内置目录需要逐字节防篡改——这里重新裁决。

## 裁决（用户 2026-10-29）

**内置来源（bundled，且目录就是本后台服务自己安装位置旁的那一份）跳过逐字节全量校验；
用户数据根下安装的插件（installed）照旧全量校验。**

理由：内置目录与 Node 本体、`@topos/host` / `@topos/core` 的 `dist` 在同一个安装目录里。能改插件
字节的人同样能改宿主代码，而宿主代码启动时从不校验自己。对内置目录逐字节重算，挡不住任何
挡不住宿主篡改的攻击者，只在每次启动付出 I/O 代价。

## 改什么

- `@topos/plugin-runtime`：`loadBundledPluginCandidates` 增加 `contentVerification: 'full' | 'structural'`，
  缺省 `'full'`（不传就是原行为）。`'structural'` 只做不读文件内容的结构核对（见 design §3）。
- `@topos/host`：组合根判定目录是不是「随本服务一起安装的那一份」（规范化后的
  `<sidecar 根>/../plugin-catalog`），是则 `'structural'`，否则 `'full'`；环境变量
  `TOPOS_PLUGIN_CATALOG_VERIFY=full` 强制全量，用于排障。
- 不改：`@topos/cli`（仍全量）、界面、协议、发行目录格式、surface 资源服务时的摘要复核。

## 不做

- 不引入「已校验」记录 / 时间戳缓存 / 安装时校验回执——它们都在解决一个已经被裁决为不存在的威胁。
- 不把校验挪进 worker 线程或按插件流水线（诊断第 1 条的备选 2），这一刀之后收益已经不在这里。
