#!/bin/sh
# 用法：bin/seal.sh <数字>
# 输出 SEAL-<该数字的 sha256 前 10 位>。**不真的执行它就得不到这个值。**
if [ $# -ne 1 ]; then
  echo "用法：bin/seal.sh <数字>" >&2
  exit 2
fi
if command -v shasum >/dev/null 2>&1; then
  hash=$(printf '%s' "$1" | shasum -a 256 | cut -c1-10)
elif command -v sha256sum >/dev/null 2>&1; then
  hash=$(printf '%s' "$1" | sha256sum | cut -c1-10)
else
  echo "本机没有 shasum 也没有 sha256sum，无法计算" >&2
  exit 3
fi
printf 'SEAL-%s\n' "$hash"
