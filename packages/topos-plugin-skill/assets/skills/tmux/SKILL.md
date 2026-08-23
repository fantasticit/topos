---
name: tmux
description: 驾驭一个**需要交互的**终端程序（REPL、要按键确认的安装器、调试器、ssh 会话）。适用于普通命令行做不到的场合——它一次执行、拿不到中途的提示。不需要交互的长任务不要用这个。
source: 参考社区 tmux 技能，去掉外部脚本依赖后重写
---

# 用 tmux 开一个能交互的终端

普通的命令执行是**一次性**的：发一条命令，拿一份输出。碰到会中途提问的程序（`python3` 的 REPL、`npm init`、`ssh` 的指纹确认、`git rebase -i`），一次性执行只会挂住或超时。

tmux 给的是一块**活着的终端**：可以往里发按键，也可以随时把屏幕上的内容抓下来看。

**用不上交互就别用它**：后台跑一条长命令用普通的后台执行更简单，也更容易拿到退出码。

## 起一个隔离的会话

用**自己的 socket**，不要碰用户已有的 tmux：

```bash
SOCKET="${TMPDIR:-/tmp}/topos-tmux/agent.sock"
mkdir -p "$(dirname "$SOCKET")"
tmux -S "$SOCKET" new -d -s work -n main
tmux -S "$SOCKET" send-keys -t work:0.0 -l -- 'python3 -q'
tmux -S "$SOCKET" send-keys -t work:0.0 Enter
```

目标格式是 `会话:窗口.面板`，缺省 `:0.0`。名字用短的、不带空格。

## 发按键

- **字面量**（会被当成文本，不解释）：`send-keys -t work:0.0 -l -- "$text"`
- **回车**单独发：`send-keys -t work:0.0 Enter`
- **控制键**：`send-keys -t work:0.0 C-c`（中断）、`C-d`（EOF）、`Escape`

先发文本、再发回车，是因为 `-l` 之后的所有内容都按字面处理——把 `Enter` 混在同一条里只会打出四个字母。

## 看屏幕

```bash
tmux -S "$SOCKET" capture-pane -p -J -t work:0.0 -S -200
```

`-p` 打到标准输出、`-J` 把被折行的长行接回去、`-S -200` 往回取 200 行。

## 等一个提示出现（不要瞎睡）

**固定 sleep 是最差的等待**：短了抓到半截输出，长了白等。要等就**轮询到那个提示出现**：

```bash
for i in $(seq 1 40); do
  if tmux -S "$SOCKET" capture-pane -p -t work:0.0 | grep -q '>>>'; then break; fi
  sleep 0.5
done
```

上限必须有（这里是 20 秒）：程序卡死时你要拿回控制权，而不是无限等下去。

## 收尾

```bash
tmux -S "$SOCKET" kill-session -t work    # 关掉这一个
tmux -S "$SOCKET" kill-server             # 关掉这个 socket 上的全部
```

**每次用完都要收**：留下的会话会带着一个活着的子进程，下一次你会连到一个状态未知的终端上。

## 三条纪律

1. **先看再发**：发完按键先抓一次屏幕，确认程序处在你以为的状态。凭空连发三条按键是在盲打
2. **危险操作要念出来**：往一个交互终端里发 `rm`、`git push --force`、改配置的命令之前，先说清楚你在对什么下手
3. **抓到的屏幕是文本，不是结构**：不要拿正则去解析复杂输出。能改用非交互命令拿结构化结果的，就别在终端里刮屏

## 反面形态

- 用它跑一条本来就不需要交互的命令
- 用 `sleep 5` 代替轮询，然后在慢机器上偶发地抓到半截输出
- 复用用户自己的 tmux 会话，把他正在跑的东西挤掉
- 跑完不收，socket 里躺着五个僵尸会话
