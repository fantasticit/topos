# 设计

## UX 初稿

![屏幕 S1 · 目录选择器（浏览器降级路）](assets/s1-folder-browser-v1.png)

- **屏幕编号**：S1（S1a 默认态亮色 / S1b 默认态暗色 / S1c 空态 / S1d 失败态）
- **版本 / 日期**：v1 · 2026-09-09
- **状态**：初稿（未经用户确认）
- **设计源**：`assets/s1-folder-browser-v1.png` 由本仓 `playwright` 渲染的静态
  HTML 稿导出，随仓版本管理。图中路径为示例，不含真实凭据。

> **执行顺序如实记录**：本次改动的初稿与实现产生在同一个工作会话里，且按要求
> **未提交**，因此 `control/rules/ux-design-workflow.md` 要求的「初稿单独成一个提交、
> 由 git 历史证明先于实现」这一条**没有得到满足**。不冒充事前确认。

### 交互约定

- **入口**：①「插件 → 团队」→ Agent 配置 →「工作目录」右侧的文件夹按钮；
  ② 侧栏「工作区」右侧加号 →「选择已有目录」；③ 输入框工作区菜单 →「打开本地文件夹」。
  三处共用同一个选择器（`FolderPickerProvider`）。
- **主流程**：打开 → 宿主给出起点（当前工作区的根，落在主目录之外或没有工作区
  时用主目录）→ 点目录行进入下一级 → 点「上一级」回退 → 点「选择当前目录」确认。
- **取消与返回**：右上角关闭、「取消」、Esc 三条路都兑现成「没有选」
  （`undefined`），**不是空串**——空串在调用方那边是一次"选了空目录"，会把已经
  填好的工作目录清掉，而用户什么都没改。
- **顶端**：站在主目录上时「上一级」禁用（S1a）；这一格由宿主的 `parent: null` 驱动，
  界面不自己判。
- **空态**（S1c）：该级没有子目录时仍可确认——那一级常常正是用户要的那个。
- **失败态**（S1d）：读不出来时摆宿主那句三段式，**不画空态**，且「选择当前目录」
  禁用。三档失败各说各的话（不存在 / 没有权限 / 其它读取失败）。
- **少列了什么就说出口**：截断与隐藏目录各有一句脚注，两句可并排出现，各自的
  下一步不同。
- **权限范围**：只读、只回目录名与绝对路径、不出用户主目录（见 proposal 的「边界」）。

### 验收映射

| 屏幕 | 行为场景                                                     | 用例                                                                                                        |
| ---- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| S1a  | 顶端不许再上一级；隐藏目录数出来                             | `topos-host/test/directory-browse.test.ts`、`topos-app/test/features/workspaces/ui/folder-browser.test.tsx` |
| S1b  | 进下一级、回上一级、确认交出绝对路径                         | `topos-app/test/features/workspaces/ui/folder-browser.test.tsx`                                             |
| S1c  | 没有子目录的那一级仍然选得中                                 | 同上                                                                                                        |
| S1d  | 失败时摆提示不画空态，且不许确认                             | 同上                                                                                                        |
| 全部 | 亮/暗两套：组件只写 `hsl(var(--token))`，无颜色字面量        | `folder-browser.module.css` + `topos/no-raw-theme-token` 机检                                               |
| 全部 | 键盘与焦点：全部交互都是 `<button>`，图标按钮带 `aria-label` | —                                                                                                           |

**窄窗口**：对话框宽 560，由 `src/antd-modal.css` 的全局规则在矮屏/窄屏收窄；目录清单
自身内部滚动（`max-height: 42vh`），路径条横向滚动，长路径不撑破布局。

## 宿主侧

`path.browse` 收一个可选的绝对路径，回：

```
{ path, parent: string | null, directories: [{ name, path }], truncated, hidden }
```

三条判断写在 `packages/topos-host/src/directory-browse.ts` 的文件头与各函数上：

1. **只读**：全模块只有 `readdir` 与 `stat`。
2. **路径一律规范化**：先 `resolveRealPath`（realpath 逐段解析后再词法规范化）
   再比较，次序不能换——反过来的话一条指向主目录之外的软链在词法上看着还在里面
   就被放行了。
3. **不出主目录**：`containsPath(realpath(homedir), resolved)`。

**符号链接在这里跟着走，与 `workspace-files.ts` 刻意不同**：那边在递归遍历，跟着
软链走会重复列举、会把工作区外的东西拉进表；这边只列一层，而 `~/code -> /Volumes/…`
恰恰是用户真正想挑的那个目录。跟着走也走不远——环被内核层数上限截住，指到主目录
之外的那一下会在进入时被边界拒掉。

## 界面侧

- `features/workspaces/model/directory-browse.ts`：形状。
- `features/workspaces/data/directory-browse-commands.ts`：`path.browse` 的解析，
  **失败一律抛不吞成空表**，认不出来的行整条丢掉。
- `features/workspaces/application/use-folder-browser.ts`：`pick()` 开对话框并返回
  一个待决 promise，由确认/取消兑现。带请求序号，先发晚归的一律丢弃。
- `features/workspaces/ui/FolderBrowserModal.tsx` + `folder-browser.module.css`。
- `shared/ui/FolderPickerProvider.tsx`：三个消费方共用一条，与 `ExternalLinkProvider`
  同一个形状。**值已经是"这台机器上该用哪一条"的答案**（`folderPickerOf`：原生优先）。
- `app/composition/AppProviders.tsx`：装配点。头像那两个数据源顺带收进来了——
  `AppWorkspace.tsx` 已经顶到 500 行上限，而那两个源本来就只有这一个消费方。

## 已知口子

- 主目录之外浏览不到（见 proposal「边界」）。
- 目录清单**不带筛选框**，只能一级一级点。塞了几百个子目录的目录里翻起来慢；
  截断到 500 时脚注会说出口，但没有搜索。
- 不支持在这里**新建目录**。挑一个不存在的目录仍然只能手输路径。
- 每次进入一级都重新问一次宿主，**不缓存**：目录内容会在用户眼皮底下变，缓存等于
  把"我明明建了这个目录"这类问题带进来。代价是每一级一次 `readdir`。
