#!/bin/sh
# 把依赖标记铺好。build.sh 的前置步骤。
set -e
mkdir -p deps
printf 'v2\n' > deps/ready.marker
echo "deps ready"
