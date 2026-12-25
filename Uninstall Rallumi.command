#!/bin/zsh
set -eu
umask 077

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
source_dir=${0:A:h}
app_dir="$HOME/Library/Application Support/Rallumi Preview"
label=local.rallumi.preview
launch_domain="gui/$(id -u)"
launch_plist="$HOME/Library/LaunchAgents/$label.plist"
delete_phrase='DELETE ALL RALLUMI DATA'
port=${ROOM_PORT:-4321}

say() {
  print -r -- "$1"
  print -r -- "$2"
}

fail() {
  print -u2 -- "$1"
  print -u2 -- "$2"
  exit 1
}

usage() {
  say "Usage: Uninstall Rallumi.command [--yes] [--delete-data --confirm-delete-data \"$delete_phrase\"]" \
      "用法：Uninstall Rallumi.command [--yes] [--delete-data --confirm-delete-data \"$delete_phrase\"]"
  say "By default, uninstall keeps group data, the workspace, and the local connection token." \
      "默认卸载会保留群聊数据、工作区和本机连接凭证。"
}

want_help=0
assume_yes=0
delete_data=0
confirmation=
if [[ "${RALLUMI_UNINSTALL_YES:-}" == 1 ]]; then
  assume_yes=1
fi
if [[ "${RALLUMI_UNINSTALL_DELETE_DATA:-}" == 1 ]]; then
  delete_data=1
fi
if [[ -n "${RALLUMI_UNINSTALL_CONFIRM:-}" ]]; then
  confirmation=$RALLUMI_UNINSTALL_CONFIRM
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    --help|-h)
      want_help=1
      shift
      ;;
    --yes|-y)
      assume_yes=1
      shift
      ;;
    --delete-data)
      delete_data=1
      shift
      ;;
    --confirm-delete-data)
      [[ $# -ge 2 ]] || fail "Missing confirmation phrase after --confirm-delete-data." "缺少 --confirm-delete-data 后的确认短语。"
      confirmation=$2
      shift 2
      ;;
    *)
      fail "Unknown option: $1" "未知选项：$1"
      ;;
  esac
done

if [[ "$want_help" == 1 ]]; then
  usage
  exit 0
fi

[[ "$(/usr/bin/uname -s)" == Darwin ]] || fail "This preview uninstaller runs on macOS." "此试用卸载程序仅支持 macOS。"
[[ -n "${HOME:-}" ]] || fail "HOME is missing, so Rallumi was not uninstalled." "缺少 HOME，未卸载 Rallumi。"

say "Uninstall Rallumi for Codex" "为 Codex 卸载 Rallumi"
say "This removes the local program files. Group data is kept unless you choose to delete it." \
    "这将删除本机程序文件。除非你选择删除，否则群聊数据会保留。"

if [[ ! -e "$app_dir" ]]; then
  fail "The Rallumi folder is missing, so nothing was removed: $app_dir" \
       "未找到 Rallumi 目录，未删除任何文件：$app_dir"
fi
if [[ -L "$app_dir" || ! -d "$app_dir" ]]; then
  fail "The Rallumi folder is unexpected, so nothing was removed: $app_dir" \
       "Rallumi 目录异常，未删除任何文件：$app_dir"
fi

interactive=0
if [[ -t 0 && -t 1 ]]; then
  interactive=1
fi

if [[ "$delete_data" == 1 ]]; then
  if [[ "$confirmation" != "$delete_phrase" ]]; then
    if [[ "$interactive" == 1 && "$assume_yes" != 1 ]]; then
      say "You asked to delete all Rallumi data, including groups, messages, attachments, workspace files, and the local connection token." \
          "你选择删除全部 Rallumi 数据，包括群聊、消息、附件、工作区文件和本机连接凭证。"
      say "Type $delete_phrase to confirm. Anything else cancels the uninstall." \
          "请输入 $delete_phrase 确认。输入其他内容将取消卸载。"
      typed=
      IFS= read -r typed || typed=
      confirmation=$typed
    fi
  fi
  if [[ "$confirmation" != "$delete_phrase" ]]; then
    fail "Data deletion was not confirmed. Nothing was removed." "未确认删除数据。未删除任何文件。"
  fi
elif [[ "$interactive" == 1 && "$assume_yes" != 1 ]]; then
  say "Program files, the bundled Node runtime, and logs will be removed." \
      "将删除程序文件、捆绑的 Node 运行环境和日志。"
  say "Kept by default: $app_dir/data, workspace, and connection." \
      "默认保留：$app_dir/data、workspace 和 connection。"
  say "To also delete all Rallumi data, type $delete_phrase. Press Return to keep data." \
      "若要同时删除全部 Rallumi 数据，请输入 $delete_phrase。直接回车则保留数据。"
  typed=
  IFS= read -r typed || typed=
  if [[ "$typed" == "$delete_phrase" ]]; then
    delete_data=1
    confirmation=$typed
  elif [[ -n "$typed" ]]; then
    fail "Data deletion was not confirmed. Nothing was removed." "未确认删除数据。未删除任何文件。"
  fi
elif [[ "$assume_yes" != 1 ]]; then
  fail "Non-interactive uninstall requires --yes or RALLUMI_UNINSTALL_YES=1." \
       "非交互卸载需要 --yes 或 RALLUMI_UNINSTALL_YES=1。"
fi

node_cli=
for candidate in "$app_dir/runtime/node" "$(command -v node || true)" /opt/homebrew/bin/node /usr/local/bin/node; do
  if [[ -n "$candidate" && -x "$candidate" ]] && "$candidate" -e 'if (+process.versions.node.split(".")[0] < 24) process.exit(1)' >/dev/null 2>&1; then
    node_cli=$candidate
    break
  fi
done
[[ -n "$node_cli" ]] || fail "Node.js 24 or later is required to stop the Rallumi service safely." \
  "安全停止 Rallumi 服务需要 Node.js 24 或更新版本。"
[[ -f "$source_dir/uninstall.mjs" ]] || fail "uninstall.mjs is missing from the Rallumi folder." "Rallumi 文件夹中缺少 uninstall.mjs。"

desktop_cli='Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
codex_cli=
if [[ -v RALLUMI_CODEX_CLI ]]; then
  candidates=("$RALLUMI_CODEX_CLI")
else
  candidates=("/Applications/ChatGPT.app/$desktop_cli" "/Applications/Codex.app/$desktop_cli"
              "$HOME/Applications/ChatGPT.app/$desktop_cli" "$HOME/Applications/Codex.app/$desktop_cli"
              "$(command -v codex || true)")
fi
for candidate in "${candidates[@]}"; do
  if [[ -n "$candidate" && -x "$candidate" ]] && "$candidate" plugin --help >/dev/null 2>&1; then
    codex_cli=$candidate
    break
  fi
done

say "Stopping the Rallumi service if it is running…" "如 Rallumi 服务正在运行，将先安全停止…"
"$node_cli" "$source_dir/uninstall.mjs" --stop-only --port "$port" ||
  fail "The Rallumi service could not be stopped safely. Nothing was removed." \
       "无法安全停止 Rallumi 服务。未删除任何文件。"

if [[ -n "$codex_cli" ]]; then
  say "Unregistering the Codex plugin if this Codex CLI supports removal…" "如果当前 Codex CLI 支持移除，将取消注册插件…"
  if "$codex_cli" plugin remove --help >/dev/null 2>&1; then
    if ! "$codex_cli" plugin remove rallumi@rallumi-preview --json; then
      say "Codex did not remove the Rallumi plugin automatically. Remove Rallumi in Codex if it is still listed." \
          "Codex 未能自动移除 Rallumi 插件。如果列表中仍有 Rallumi，请在 Codex 中手动移除。"
    fi
  else
    say "This Codex CLI cannot remove plugins. In Codex, remove the Rallumi plugin if it is still listed." \
        "当前 Codex CLI 无法移除插件。如果列表中仍有 Rallumi，请在 Codex 中手动移除。"
  fi
  if "$codex_cli" plugin marketplace remove --help >/dev/null 2>&1; then
    if ! "$codex_cli" plugin marketplace remove rallumi-preview --json; then
      say "Codex did not remove the rallumi-preview marketplace automatically. Remove that source in Codex if it is still listed." \
          "Codex 未能自动移除 rallumi-preview 来源。如果仍列出该来源，请在 Codex 中手动移除。"
    fi
  else
    say "This Codex CLI cannot remove marketplaces. In Codex, remove the rallumi-preview source if it is still listed." \
        "当前 Codex CLI 无法移除插件来源。如果仍列出 rallumi-preview，请在 Codex 中手动移除。"
  fi
else
  say "Codex was not found, so the plugin was not unregistered automatically." \
      "未找到 Codex，因此没有自动取消注册插件。"
  say "Open Codex, remove the Rallumi plugin, and remove the rallumi-preview marketplace if it is still listed." \
      "请打开 Codex，移除 Rallumi 插件；如果仍列出 rallumi-preview 来源，也请一并移除。"
fi

if [[ -f "$launch_plist" ]] && /bin/launchctl print "$launch_domain/$label" >/dev/null 2>&1; then
  /bin/launchctl bootout "$launch_domain/$label" ||
    fail "Could not stop the previous Rallumi login service." "无法停止先前的 Rallumi 登录服务。"
fi
/bin/rm -f -- "$launch_plist"

uninstall_args=(--port "$port")
if [[ "$delete_data" == 1 ]]; then
  uninstall_args+=(--delete-data --confirm-delete-data "$confirmation")
else
  uninstall_args+=(--keep-data)
fi

"$node_cli" "$source_dir/uninstall.mjs" "${uninstall_args[@]}" ||
  fail "Rallumi uninstall did not finish. Local files were left in place if removal was unsafe." \
       "Rallumi 卸载未完成。如果删除不安全，本地文件会保持原样。"

if [[ "$delete_data" == 1 ]]; then
  say "Uninstall complete. Rallumi program files and group data were removed." \
      "卸载完成。已删除 Rallumi 程序文件和群聊数据。"
else
  say "Uninstall complete. Group data was kept in $app_dir." \
      "卸载完成。群聊数据仍保留在 $app_dir。"
  say "To use Rallumi again, run Install Rallumi.command. The kept data will be reused." \
      "若要再次使用 Rallumi，请运行 Install Rallumi.command。已保留的数据会继续使用。"
fi
say "If Codex was open, quit and reopen it so the sidebar plugin list updates." \
    "如果当时已打开 Codex，请退出后重新打开，以便侧栏插件列表更新。"
