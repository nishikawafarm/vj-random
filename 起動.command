#!/bin/bash
# vj-random を起動する（Finder でダブルクリック）。終了は操作ウィンドウで command + Q
cd "$(dirname "$0")" || exit 1

# 依存パッケージが無ければ入れる
if [ ! -d node_modules ]; then
  echo "依存パッケージを入れています（初回のみ、数分かかります）..."
  npm install || { echo "npm install に失敗しました"; read -r -p "Enter キーで閉じます"; exit 1; }
fi

# Electron 本体が入っていなければダウンロードする（npm install で飛ばされることがあるため）
if [ ! -d node_modules/electron/dist ]; then
  echo "Electron 本体をダウンロードしています..."
  node node_modules/electron/install.js || { echo "Electron のダウンロードに失敗しました"; read -r -p "Enter キーで閉じます"; exit 1; }
fi

echo "vj-random を起動します。終了するときは、操作ウィンドウで command + Q を押してください。"
npm run dev
