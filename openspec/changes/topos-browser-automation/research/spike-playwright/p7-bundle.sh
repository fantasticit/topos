#!/bin/sh
# 探针 7：playwright-core 的安装体积，以及用 esbuild 打成单文件后的体积与可运行性。
# 用法：SPIKE_ROOT=<装了 playwright-core 的临时目录> ESBUILD=<esbuild 可执行文件> sh p7-bundle.sh
# 产物放在 $SPIKE_ROOT/../spike-pw-bundle（与 node_modules 不在同一棵目录树上，
# 保证运行时不会悄悄回头解析到 node_modules）。
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
: "${SPIKE_ROOT:?先设置 SPIKE_ROOT}"
: "${ESBUILD:?先设置 ESBUILD（esbuild 可执行文件路径）}"
OUT=$(cd "$SPIKE_ROOT/.." && pwd)/spike-pw-bundle
PW="$SPIKE_ROOT/node_modules/playwright-core"
rm -rf "$OUT"
mkdir -p "$OUT/profile"

echo "### 版本"
node -p "require('$PW/package.json').version"
"$ESBUILD" --version

echo "### 安装体积"
du -sh "$PW"
du -sk "$PW"/* | sort -rn | head -8
echo "文件数：$(find "$PW" -type f | wc -l)"
echo "npm 压缩包：$(npm view "playwright-core@$(node -p "require('$PW/package.json').version")" dist.unpackedSize dist.fileCount 2>/dev/null | tr '\n' ' ')"

bundle() {
  name=$1
  shift
  echo "### 打包 ${name}，esbuild 附加参数：$*"
  # 入口放在 SPIKE_ROOT 里，这样 playwright-core 从那里的 node_modules 解析
  cp "$HERE/p7-bundle-entry.mjs" "$SPIKE_ROOT/p7-bundle-entry.mjs"
  "$ESBUILD" "$SPIKE_ROOT/p7-bundle-entry.mjs" --bundle --platform=node --format=cjs \
    --target=node20 --log-level=warning --outfile="$OUT/$name.cjs" "$@" 2>&1 | head -40 || true
  rm -f "$SPIKE_ROOT/p7-bundle-entry.mjs"
  if [ -f "$OUT/$name.cjs" ]; then
    ls -l "$OUT/$name.cjs" | awk '{print "字节数：" $5}'
    echo "gzip 后：$(gzip -c "$OUT/$name.cjs" | wc -c)"
    echo "### 运行 ${name}（目录里没有 node_modules）"
    (cd "$OUT" && node "$name.cjs" "$OUT/profile" 2>&1 | head -20) || true
  else
    echo "没有产物"
  fi
}

bundle plain
bundle minified --minify

# playwright-core 启动时会按「产物所在目录的上一级」去读 package.json 与 browsers.json。
# 把压缩后的产物放进 lib/ 子目录，再把这两个小文件摆到它的上一级，看能否运行。
echo "### 补两个文件后再运行（lib/minified.cjs + package.json + browsers.json）"
mkdir -p "$OUT/layout/lib"
cp "$OUT/minified.cjs" "$OUT/layout/lib/minified.cjs"
cp "$PW/package.json" "$PW/browsers.json" "$OUT/layout/"
(cd "$OUT/layout" && node lib/minified.cjs "$OUT/profile" 2>&1 | head -20) || true
echo "补的两个文件字节数：$(cat "$PW/package.json" "$PW/browsers.json" | wc -c)"

echo "### 产物目录"
ls -lR "$OUT" | grep -v '^total' | grep -v '/profile' | head -30
