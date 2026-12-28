#!/usr/bin/env bash
# macOS 자동 실행(launchd) 관리.  사용법: npm run bot <install|uninstall|start|stop|restart|status|logs>
set -euo pipefail
cd "$(dirname "$0")/.."

LABEL="${BOT_LABEL:-local.meeting-bot}"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/${LABEL#local.}.log"
DOMAIN="gui/$(id -u)"

loaded() { launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; }
bot_pid() { launchctl print "$DOMAIN/$LABEL" 2>/dev/null | awk '/^\tpid =/{print $3}'; }

# 녹음이나 회의록 작성 중이면 봇이 잠자기 방지(caffeinate)를 켜 두므로 그것으로 판단한다
confirm_idle() {
  local pid; pid=$(bot_pid)
  [ -n "$pid" ] && pgrep -P "$pid" caffeinate >/dev/null || return 0
  if [ "${FORCE:-}" = 1 ]; then return 0; fi
  if [ -t 0 ]; then
    read -r -p "⚠️  녹음 또는 회의록 작성 중입니다. 지금 멈추면 /회의록 재처리 가 필요합니다. 계속할까요? [y/N] " a
    [[ "$a" == [yY]* ]] && return 0
  else
    echo "⚠️  녹음 또는 회의록 작성 중이라 멈추지 않았습니다. 강제로 하려면 FORCE=1 을 붙이세요"
  fi
  exit 1
}

# 로그에 로그인 줄이 새로 나올 때까지 기다린다
wait_login() {
  local before=$1
  for _ in $(seq 1 80); do
    if [ "$(grep -c '로그인' "$LOG" 2>/dev/null || true)" -gt "$before" ]; then
      echo "✅ $(grep '로그인' "$LOG" | tail -1)"; return 0
    fi
    sleep 0.5
  done
  echo "❌ 40초 안에 켜지지 않았습니다. 로그를 확인하세요: npm run bot logs"; tail -5 "$LOG" 2>/dev/null; exit 1
}
logins() { grep -c '로그인' "$LOG" 2>/dev/null || echo 0; }

write_plist() {
  local node; node=$(command -v node)
  cat <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$node</string>
    <string>--import</string>
    <string>tsx</string>
    <string>src/index.ts</string>
  </array>
  <key>WorkingDirectory</key><string>$PWD</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(dirname "$node"):/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>LANG</key><string>ko_KR.UTF-8</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
P
}

case "${1:-status}" in
  install)
    confirm_idle
    mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
    write_plist > "$PLIST.tmp" && plutil -lint -s "$PLIST.tmp" && mv "$PLIST.tmp" "$PLIST"
    n=$(logins)
    if loaded; then launchctl bootout "$DOMAIN/$LABEL"; sleep 1; fi
    launchctl bootstrap "$DOMAIN" "$PLIST"
    wait_login "$n"
    echo "로그인할 때 자동으로 켜집니다. (Node 버전을 바꾸면 npm run bot install 을 다시 실행하세요)"
    ;;
  uninstall)
    confirm_idle
    if loaded; then launchctl bootout "$DOMAIN/$LABEL"; fi
    rm -f "$PLIST"; echo "자동 실행을 해제하고 봇을 껐습니다"
    ;;
  start)
    [ -f "$PLIST" ] || { echo "먼저 npm run bot install 을 실행하세요"; exit 1; }
    if loaded; then echo "이미 켜져 있습니다"; exit 0; fi
    n=$(logins); launchctl bootstrap "$DOMAIN" "$PLIST"; wait_login "$n"
    ;;
  stop)
    confirm_idle
    if loaded; then launchctl bootout "$DOMAIN/$LABEL"; fi
    echo "봇을 껐습니다. 다음 로그인 때 다시 켜집니다 (지금 켜려면 npm run bot start)"
    ;;
  restart)
    loaded || { echo "꺼져 있습니다. npm run bot start 로 켜세요"; exit 1; }
    confirm_idle
    n=$(logins); launchctl kickstart -k "$DOMAIN/$LABEL"; wait_login "$n"
    ;;
  status)
    if loaded && [ -n "$(bot_pid)" ]; then
      echo "🟢 켜져 있음 (pid $(bot_pid))"
      pgrep -P "$(bot_pid)" caffeinate >/dev/null && echo "   녹음 또는 회의록 작성 중"
    else
      echo "⚪ 꺼져 있음"
    fi
    [ -f "$PLIST" ] && echo "   로그인 시 자동 실행: 켜짐" || echo "   로그인 시 자동 실행: 꺼짐"
    ;;
  logs) tail -n 50 -f "$LOG" ;;
  plist) write_plist ;;
  *) echo "사용법: npm run bot <install|uninstall|start|stop|restart|status|logs>"; exit 1 ;;
esac
