---
description: 运行检查流程并按简报处理到通过
---
<!-- generated-by: sumi update; content-hash: 3c28e631dc42aef8 -->
# 检查

1. 运行 `node ./control/bin/sumi.cjs run check`（改动较大或需要完整检查时加 `--tier <档位>`，档位从低到高为 delta、runtime、full）。其他流程：
   - 无
2. 读简报，按 next 处理。

退出码只表示状态，下一步一律以简报中的 next 为准：
- run：先按 why 中的说明完成前置工作，再执行命令；effects 为 none / writes-worktree 时直接执行，含 writes-control / network / publish 时先征得用户同意。
- edit：按 intent 修改。
- ask-human / stop：停下向用户报告；ask-human 给出的命令由用户在自己的终端亲自执行。
处理完 next 后重跑。没有 next 且退出码为 0 时继续；退出码 3 表示配置或流程错误，报告后停止。

未得到退出码 0 之前，不要声称完成。
