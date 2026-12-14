#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
url="http://127.0.0.1:${PORT:-7834}"
if [[ "${1:-}" != --setup-only ]] && curl -fsS "$url/api" >/dev/null 2>&1; then
  open "$url/"
  exit
fi

for tool in ffmpeg ffprobe clang++ shasum; do
  command -v "$tool" >/dev/null || { echo "缺少 $tool，请参照 README.md 安装。"; exit 1; }
done
if [[ ! -x .venv/bin/python || ! -f .venv/.rally-deps ]] || ! cmp -s requirements.txt .venv/.rally-deps; then
  command -v uv >/dev/null || { echo "请先安装 uv，参照 README.md。"; exit 1; }
  if [[ ! -x .venv/bin/python ]]; then uv venv --python 3.11 .venv; fi
  uv pip install --python .venv/bin/python -r requirements.txt
  cp requirements.txt .venv/.rally-deps
fi
if [[ ! -x detect || detect.cpp -nt detect ]]; then
  clang++ -O3 -std=c++17 detect.cpp -o detect
fi

model_sha=04f0e55c26f58d17145b36045780fe1250d5bd2187543e11568e5141d05b3262
if [[ ! -f person.onnx ]]; then
  echo "下载 YOLOv5n v7.0 人体检测模型…"
  temp_model="person.$$.part"
  trap 'rm -f -- "$temp_model"' EXIT
  curl --proto '=https' --proto-redir '=https' -fLSs --retry 2 \
    https://github.com/ultralytics/yolov5/releases/download/v7.0/yolov5n.onnx -o "$temp_model"
  echo "$model_sha  $temp_model" | shasum -a 256 -c -
  mv "$temp_model" person.onnx
  trap - EXIT
else
  echo "$model_sha  person.onnx" | shasum -a 256 -c -
fi
if [[ "${1:-}" == --setup-only ]]; then exit 0; fi
( for i in {1..60}; do
    sleep .5
    if curl -fsS "$url/api" >/dev/null 2>&1; then open "$url/"; break; fi
  done ) &
exec .venv/bin/python server.py
