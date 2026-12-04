#!/usr/bin/env bash
# pm-log 日志管理系统镜像构建并推送到平台镜像仓库
# 用法：
#   ./build-and-push.sh           # 默认版本号 0.1.0
#   ./build-and-push.sh 0.1.1     # 指定版本号
set -euo pipefail

IMAGE_NAME="pm-log"
VERSION="${1:-0.1.0}"
REGISTRY="paas-devops.ceic.com/ceit/ce-coalchemllm-docker/snapshot"
LOCAL_IMAGE="${IMAGE_NAME}:${VERSION}"
REMOTE_IMAGE="${REGISTRY}/${LOCAL_IMAGE}"

# 始终在仓库根目录（脚本所在目录）执行，保证 Docker 构建上下文正确
cd "$(dirname "$0")"

# 凭据已存在本机 keychain 中，无需重复 docker login（重复登录回写 keychain 会报错）
# 如在新机器上执行，先手动跑一次：docker login paas-devops.ceic.com

echo "==> 构建镜像 ${LOCAL_IMAGE}（linux/arm64, --no-cache）"
docker build --no-cache --provenance=false --platform linux/arm64 \
  -t "${LOCAL_IMAGE}" -f Dockerfile .

echo "==> 打标签 ${REMOTE_IMAGE}"
docker tag "${LOCAL_IMAGE}" "${REMOTE_IMAGE}"

echo "==> 推送 ${REMOTE_IMAGE}"
docker push "${REMOTE_IMAGE}"

echo "==> 完成：${REMOTE_IMAGE}"
echo "提示：推送后同步修改 k8s/02-pm-log-deployment.yaml 的 image tag 并发版。"
