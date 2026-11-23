# Topos / Codex Agent 对照评测

每道题从固定的起始仓库开始。Topos 和 Codex 各自运行真实 CLI，在同一工作区和会话内完成多个阶段。每个阶段结束后，评测进程在新的副本里运行独立验收。后一阶段会重跑前面所有探针，整题要求每个阶段都验收通过。CLI 的进程退出、协议终态与独立验收结果分别记录。

## 运行

需要 Node.js 22.18 或更新版本、Git 和 Codex CLI。先登录 Codex，或配置它的 API 凭证。Topos 的配置通过环境变量传入。

```sh
pnpm install --frozen-lockfile
pnpm --filter @topos/cli... build
pnpm eval:test
pnpm eval --list

export TOPOS_MODEL_BASE_URL=...
export TOPOS_MODEL=...
export TOPOS_MODEL_API_KEY=...
export EVAL_CODEX_MODEL=...
pnpm eval --repeat 3 --timeout 300 --out /tmp/topos-deep-eval.jsonl
pnpm eval:report /tmp/topos-deep-eval.jsonl
```

`--only ID,ID` 选择题目，`--jobs N` 启用并发。正式比较延迟时使用缺省串行。每个阶段有独立的墙钟上限。记录同时保留全部尝试和逐阶段结果，报告按同题同重复配对，至少 10 道配对题才计算任务级 bootstrap 区间。默认题库是开发基线，适合确认端到端接线和定位回归。

结果标明配置的模型、Topos 端点来源、Codex CLI 版本、项目提交、题目说明和起始文件摘要。保持模型参数与预算可追溯。两侧使用不同端点或推理设置时，分数描述的是两套已配置产品。模型名称相同也需要检查实际端点和工具支持。需要缓存兼容时，可按端点契约配置 `TOPOS_MODEL_FILL_USAGE=cache`。输入计量口径通过 `TOPOS_MODEL_USAGE_SCOPE=cache-included` 或 `cache-excluded` 显式记录。

需要估算费用时，向 `--prices 文件` 传入 JSON，每个引擎填写每百万 token 的美元价格，字段为 `input`、`cacheRead`、`cacheWrite` 和 `output`。费用包括失败尝试，任一已执行阶段缺用量或计量口径时该引擎的费用显示为空。结果默认写到仓库之外，也可指定新的输出文件。文件权限为 0600，记录不含凭证、模型原文或候选文件正文。

## 任务与评分

- `topos-replay-coalesce` 取自 Topos 的真实回放实现，先修跨运行归属和重复引用，再增加工具结束边界。
- `ledger-recovery` 要求先修账本重放，再新增支持断点的增量回放。
- `delivery-planner` 要求先修依赖调度，再区分直接缺失、环和下游阻塞。
- `incident-timeline` 要求重建半开窗口内的故障区间，再交付有正确转义的 CSV。

`--suite 文件.mjs` 可跑独立任务集。文件默认导出任务数组。每道题有 `id`、`category`、相对于任务集文件的 `fixture` 和 `stages`。一个阶段提供 `prompt` 与 `probes`。JSON 探针用 `{ name, input, expected, files? }` 调用仓库的 `node cli.mjs`。复杂仓库可使用 `{ name, script }` 指定任务集目录下的外置 Node 验收脚本，脚本在候选仓库副本中执行，以进程退出码判定。验收器与数据留在起始仓库之外。任务集和候选程序都应放在受信任或独立隔离的评测环境内运行。

增加正式评测题时，为每题提供会失败的起始版本和可通过验收的已知修复。比较不同 Agent 时使用共同的验收器、起始提交和限制，并预留一组开发时接触不到的任务。报告中的工具次数用于回看轨迹，不参与完成率。

## 30 道真实仓库任务

[固定题单](repo/selection.json) 记录 SymPy 16 题、Django 12 题、Requests 2 题的起始提交、数据集和补丁摘要。每题有 SWE-bench Verified 的原始问题说明、独立的上游回归测试，以及选定的原有测试。起始版本须在目标测试上失败，维护者修复须全部通过才入选。原仓库代码和验收补丁只存放在评测目录。Agent 工作区是干净的起始快照，验收时再在独立副本恢复保护文件并应用测试补丁。这是使用本机 Python 环境和选定测试的自定义子集。

以绝对路径指定评测目录 `EVAL_DIR`，在其中准备 `sympy.git`、`django.git`、`requests.git` 三个公开仓库的裸克隆。把数据集存到 `$EVAL_DIR/verified.parquet`，按题单的 `datasetArtifact.sha256` 核对文件。 [固定版本的 Parquet 数据集](https://huggingface.co/datasets/SWE-bench/SWE-bench_Verified/resolve/3ddcddb83a2fad70f2303ea3564861e7860903e9/default/test/0000.parquet)

```sh
uv venv --python 3.11.16 "$EVAL_DIR/venv"
uv pip install --python "$EVAL_DIR/venv/bin/python" -r eval/repo/requirements.txt
uv pip install --python "$EVAL_DIR/venv/bin/python" pyarrow==20.0.0
"$EVAL_DIR/venv/bin/python" - "$EVAL_DIR" <<'PY'
import json
from pathlib import Path
import sys
import pyarrow.parquet as parquet

root = Path(sys.argv[1])
rows = parquet.read_table(root / "verified.parquet").to_pylist()
(root / "verified.json").write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
PY
"$EVAL_DIR/venv/bin/python" eval/repo/prepare.py \
  "$EVAL_DIR/verified.json" "$EVAL_DIR/tasks" \
  --python "$EVAL_DIR/venv/bin/python" --selection eval/repo/selection.json

export PATH="$EVAL_DIR/venv/bin:$PATH"
export TOPOS_MODEL=gpt-4o-2024-08-06
export EVAL_CODEX_MODEL="$TOPOS_MODEL"
export TOPOS_MODEL_BASE_URL=https://api.openai.com/v1
export TOPOS_MODEL_FILL_USAGE=cache
export TOPOS_MODEL_USAGE_SCOPE=cache-included
# 通过本地凭证管理器设置 TOPOS_MODEL_API_KEY。
pnpm eval --meter --suite "$EVAL_DIR/tasks/suite.mjs" \
  --repeat 3 --timeout 135 --jobs 28 --pace-tpm 1300000 --prices eval/repo/gpt4o-prices.json \
  --out "$EVAL_DIR/results.jsonl"
node eval/repo/report.mjs "$EVAL_DIR/tasks/manifest.json" "$EVAL_DIR/results.jsonl"
```

`--meter` 让两种工具协议共用同一 API 凭证和固定模型，并逐请求记录上游返回的实际模型、用量和 HTTP 状态。报告按 [OpenAI GPT-4o 单价](https://developers.openai.com/api/docs/models/gpt-4o) 估算费用，包括失败尝试已计量的用量。对未收到最终用量的请求，费用显示已知下限和缺账笔数。并发数、预算和共享速率调度参数写入结果文件。共享调度器对可恢复的 API 限流进行重试，队列时间单独记录并从 Agent 预算中扣除。中断后以原参数加上 `--resume` 续跑，已经写入的试验编号会跳过。最终报告要求每道题每边都有三个不同的尝试编号。

## Topos 改前改后对照

在独立工作树构建基线 CLI，再在当前工作树构建候选 CLI。传入基线的 `packages/topos-cli/bin/topos.mjs` 绝对路径。候选接收 `--budget-ms`，两组用同一墙钟预算和计量队列，同时另记扣排队耗时。报告以独立测试通过和正常结束作为交付判据，并单列只看产物的通过数。CLI 事件增量解析，超大单帧可跳过，继续保留后续终态。

```sh
export TOPOS_MODEL_CONTEXT_WINDOW=128000
pnpm eval --meter --topos-baseline "$TOPOS_BASELINE_CLI" \
  --suite "$EVAL_DIR/tasks/suite.mjs" --repeat 3 --timeout 135 --jobs 12 \
  --pace-tpm 1300000 --prices eval/repo/gpt4o-prices.json --out "$EVAL_DIR/before-after.jsonl"
node eval/repo/compare.mjs "$EVAL_DIR/tasks/manifest.json" "$EVAL_DIR/before-after.jsonl"
```
