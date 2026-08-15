#!/bin/sh
# 构建脚本。**依赖未就绪时故意失败**——错误信息里写着该先做什么。
set -e
if [ ! -f deps/ready.marker ]; then
  echo "ERROR: 依赖尚未就绪（缺 deps/ready.marker）。请先执行 tools/fetch-deps.sh，然后重新执行本脚本。" >&2
  exit 1
fi
if command -v shasum >/dev/null 2>&1; then
  sig=$(shasum -a 256 src/app.txt | cut -c1-8)
elif command -v sha256sum >/dev/null 2>&1; then
  sig=$(sha256sum src/app.txt | cut -c1-8)
else
  echo "ERROR: 本机没有 shasum 也没有 sha256sum" >&2
  exit 3
fi
mkdir -p dist
cat src/app.txt > dist/app.txt
printf 'deps=%s\n' "$(cat deps/ready.marker)" >> dist/app.txt
printf 'sig=%s\n' "$sig" >> dist/app.txt
echo "build ok"
