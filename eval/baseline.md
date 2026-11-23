# 对照评测基线

旧版 Topos / Claude Agent SDK 评测保存在 Git 提交 `b28b88928` 的 `eval/baseline.md` 和 `eval/results/` 中。当前的 Topos / Codex 评测入口见 [说明](README.md)。

## 固定仓库任务

[固定题单](repo/selection.json) 含 30 道 SWE-bench Verified 任务。SymPy 16 道、Django 12 道、Requests 2 道。全部通过起始版本失败、维护者修复通过的独立校验。验收运行 36 个目标测试和 114 个已有回归测试。结果适用于这组题和本机 Python 3.11.16 环境。

## Topos 与 Codex 同模型

两边使用 `gpt-4o-2024-08-06`，每题各三次。135 秒 Agent 预算扣除共享 API 排队，并发上限 28。Topos 通过 19/90，Codex 通过 7/90。按题计 Topos 8 胜、1 负、21 平。报告用法见 [复现说明](README.md#30-道真实仓库任务)。

原始记录 SHA-256 为 `bdfa401ce0a3021d35bccc179276d61e8b4f58dbd2c6e2ffee0c010f42cba604`。

## Topos 运行时改前与改后

基线源码为 `b28b88928325d3f20b209bda8fb2cc3e9897be8f`。两边使用相同模型和题单，交错运行，每题各三次。单次 135 秒墙钟预算包含共享 API 排队，并发上限 12。

| 指标                       |    改前 |    改后 |
| -------------------------- | ------: | ------: |
| 正常交付且独立验收通过     |   22/90 |   25/90 |
| 独立验收通过，仅看产物     |   32/90 |   31/90 |
| 上游上下文超限请求         |      13 |       0 |
| Grep 调用失败              |  84/264 |  36/236 |
| 墙钟中位耗时（秒）         |    99.2 |   121.5 |
| 扣除排队后的中位耗时（秒） |    27.7 |    38.9 |
| 已计量 API 费用（美元）    | 20.3128 | 12.7967 |

正常交付变化为 +3.3 个百分点，任务级 95% bootstrap 区间为 −7.8 至 +14.4 个百分点。两组分别有 20 和 27 笔请求缺少最终用量。组合改动的实测结果涵盖窗口管理、收尾预算和 Grep 文件筛选。复现命令见 [改前改后对照](README.md#topos-改前改后对照)。

原始记录 SHA-256 为 `0036122a2fb5da44f9b4fda00dd10bd224cf1960377676551b1a0497a6b4e6e6`。

## Django #16819 补充诊断

同模型在该题补跑六次。三次执行 pytest，均未成功收集测试。固定环境中，Django 的 `tests/runtests.py --parallel=1 migrations.test_optimizer` 能运行仓库原有测试。一次通过原独立验收的候选同时消去了「先删后加」的同名索引替换。维护者修复会保留这两个操作。

用准备题库时的 Python 环境，在基线或应用补丁后的 Django 检出目录运行补充探针：

```sh
PYTHONPATH="$PWD" "$EVAL_DIR/venv/bin/python" "$TOPOS_DIR/eval/repo/probes/django-index-replacement.py"
```

探针同时检查「先加后删可消去」和「先删后加保留替换」。它在上表两批实测之后补入，独立运行。
