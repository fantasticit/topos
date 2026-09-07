#!/bin/sh
# 将渲染脚本复制到工作区可写目录，依赖不写入随包资产。
set -eu
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
TARGET_DIR="${1:-drafts/mermaid-render}"
mkdir -p "$TARGET_DIR"
TARGET_DIR="$(CDPATH= cd -- "$TARGET_DIR" && pwd)"
if [ "$TARGET_DIR" = "$SCRIPT_DIR" ]; then
  echo '请指定工作区内的可写目录，不能安装到技能资源目录。' >&2
  exit 1
fi
cp "$SCRIPT_DIR"/*.js "$SCRIPT_DIR/package.json" "$TARGET_DIR/"
cd "$TARGET_DIR"
npm install --ignore-scripts --no-audit --no-fund
printf '渲染脚本已准备：%s\n' "$TARGET_DIR"
