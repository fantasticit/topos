# 浏览器里也点得着本机目录

## 现在是什么样

「Agent 配置」里的**工作目录**只在桌面壳里点得着。那一格右侧的文件夹按钮由
`AgentEditor.tsx` 按 `onPickFolder` 给没给来决定摆不摆，而它来自
`WorkspaceRoutes.tsx` 的一句 `canPickFolderPath(window)`——那个判断只认两样：
Tauri 的 `pick_path`，和测试/壳注入的 `__TOPOS_PICK_FOLDER`。

于是在浏览器（`pnpm --filter @topos/app dev`）里，那个按钮**根本不出现**，用户
只能把 `/Users/…/project` 一个字符一个字符敲对。而"这个能力没做"与"按钮没接上"
在屏幕上不可分辨。

同一条判断挡住的还有「新建工作区」的「选择已有目录」与输入框里的「打开本地
文件夹」——那两处调的是同一个 `pickFolderPath(window)`。

## 为什么不能用浏览器自己的 `showDirectoryPicker`

它只交得出**目录名**（`project`），交不出宿主要的绝对路径（`/Users/me/project`）。
把 `handle.name` 当路径交上去，用户会得到一条指不到任何地方的工作目录，而没有
一处会报错。这条判断写在 `topos-app/src/platform/desktop/pick-folder.ts` 的文件头上，
**这次不推翻它**。

## 改成什么样

绝对路径从**跑在 Node 里的宿主**来：

1. 宿主开一条只读的 `path.browse`，列一层目录（只回子目录，不回文件，不回任何
   文件内容）。
2. 界面画一个目录浏览器：进下一级、回上一级、确认当前目录。
3. **原生优先**：装了桌面壳的用户看到的仍是系统选择器；浏览器里这条降级路顶上。
   两条路的形状一模一样（`() => Promise<string | undefined>`），消费方一个字都不用改。

## 边界

`path.browse` 只在**用户主目录**之内工作，且路径一律先 realpath 再比较
（`@topos/core` 的 `scope/paths.ts`）。它买到的是「这个功能只在用户自己的地盘上
工作」这条可解释的边界，**不是保密性**——拿得到控制面凭据的调用方本来就能用
`workspace.upload-path` 把任意路径的文件内容拷进工作区。完整论证在
`packages/topos-host/src/directory-browse.ts` 的文件头。

**已知代价**：主目录之外的目录（外接盘、别人的家目录）在这条降级路上点不到。
那不是死路——工作目录那一格仍是输入框，绝对路径照样手输得进去；而桌面壳里走的
是原生选择器，本模块根本不参与。
