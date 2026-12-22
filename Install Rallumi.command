#!/bin/zsh
set -eu
umask 077

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
source_dir=${0:A:h}
app_dir="$HOME/Library/Application Support/Rallumi Preview"
label=local.rallumi.preview
launch_domain="gui/$(id -u)"
launch_plist="$HOME/Library/LaunchAgents/$label.plist"

say() {
  print -r -- "$1"
  print -r -- "$2"
}

fail() {
  print -u2 -- "$1"
  print -u2 -- "$2"
  exit 1
}

[[ "$(/usr/bin/uname -s)" == Darwin ]] || fail "This preview installer runs on macOS." "此试用安装程序仅支持 macOS。"
say "Install Rallumi for Codex" "为 Codex 安装 Rallumi"
say "Preparing the local chat service. Your Rallumi groups and messages will be kept." "正在准备本机群聊服务。已有的 Rallumi 群聊和消息会保留。"

desktop_cli='Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
codex_cli=
for candidate in "/Applications/ChatGPT.app/$desktop_cli" "/Applications/Codex.app/$desktop_cli" \
                 "$HOME/Applications/ChatGPT.app/$desktop_cli" "$HOME/Applications/Codex.app/$desktop_cli" \
                 "$(command -v codex || true)"; do
  if [[ -x "$candidate" ]] && "$candidate" plugin add --help >/dev/null 2>&1; then
    codex_cli=$candidate
    break
  fi
done
[[ -n "$codex_cli" ]] || fail "Codex plugin installation is unavailable. Update the Codex desktop app and run this installer again." "无法安装 Codex 插件。请更新 Codex 桌面应用后重新运行此安装程序。"

node_cli=
for candidate in "$app_dir/runtime/node" "$(command -v node || true)" /opt/homebrew/bin/node /usr/local/bin/node; do
  if [[ -x "$candidate" ]] && "$candidate" -e 'if (+process.versions.node.split(".")[0] < 24) process.exit(1); require("node:sqlite")' >/dev/null 2>&1; then
    node_cli=$candidate
    break
  fi
done
if [[ -z "$node_cli" ]]; then
  say "Downloading the Node.js runtime…" "正在下载 Node.js 运行环境…"
  version=v24.14.0
  case "$(/usr/bin/uname -m)" in
    arm64) architecture=arm64 ;;
    x86_64) architecture=x64 ;;
    *) fail "This Mac processor is unsupported." "此 Mac 的处理器不受支持。" ;;
  esac
  archive="node-$version-darwin-$architecture.tar.gz"
  download_dir=$(/usr/bin/mktemp -d)
  trap '/bin/rm -rf -- "$download_dir"' EXIT
  for filename in SHASUMS256.txt "$archive"; do
    /usr/bin/curl --proto '=https' --proto-redir '=https' -fsSL --retry 2 --connect-timeout 12 --max-time 180 \
      "https://nodejs.org/dist/$version/$filename" -o "$download_dir/$filename" ||
      fail "Could not download Node.js. Check your connection and try again." "无法下载 Node.js。请检查网络后重试。"
  done
  (
    cd "$download_dir"
    /usr/bin/awk -v archive="$archive" '$2 == archive { print; found=1 } END {if (!found) exit 1}' SHASUMS256.txt > checksum
    /usr/bin/shasum -a 256 -c checksum
    /usr/bin/tar -xzf "$archive" "node-$version-darwin-$architecture/bin/node"
  ) || fail "Could not verify or extract the Node.js runtime." "无法校验或解压 Node.js 运行环境。"
  /bin/mkdir -p "$app_dir/runtime"
  /usr/bin/install -m 700 "$download_dir/node-$version-darwin-$architecture/bin/node" "$app_dir/runtime/node"
  node_cli="$app_dir/runtime/node"
fi

say "Stopping any running Rallumi service before updating install files…" "正在停止正在运行的 Rallumi 服务，然后再更新安装文件…"
"$node_cli" "$source_dir/setup.mjs" "$codex_cli"
say "Registering the Codex sidebar plugin…" "正在注册 Codex 侧栏插件…"
"$codex_cli" plugin marketplace add "$app_dir/install" --json ||
  fail "Codex could not register the source. Check local plugin permissions in Codex." "Codex 无法注册安装来源。请在 Codex 中检查本地插件权限。"
"$codex_cli" plugin add rallumi@rallumi-preview --json ||
  fail "Codex could not enable Rallumi. Check local plugin permissions in Codex." "Codex 无法启用 Rallumi。请在 Codex 中检查本地插件权限。"

# Version 0.1.0 used a login service. The plugin now starts the service itself.
if /bin/launchctl print "$launch_domain/$label" >/dev/null 2>&1; then
  /bin/launchctl bootout "$launch_domain/$label" ||
    fail "Could not stop the previous Rallumi login service." "无法停止先前的 Rallumi 登录服务。"
fi
/bin/rm -f -- "$launch_plist"

say "Installation complete. Open Codex and select Rallumi in the sidebar." "安装完成。请打开 Codex，并在侧栏选择 Rallumi。"
say "If Codex was open during installation, quit and reopen it to load the updated plugin." "如果安装时 Codex 已打开，请退出后重新打开，以加载更新后的插件。"
