#!/usr/bin/env bash
# 회의록 봇 설치: 필요한 프로그램, Whisper 모델, 패키지, .env 를 준비하고 자동 실행을 등록한다.
# 여러 번 실행해도 이미 된 단계는 건너뛴다.
set -euo pipefail
cd "$(dirname "$0")/.."

MODEL="$HOME/.cache/whisper.cpp/ggml-large-v3-turbo.bin"
MODEL_URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin"

step() { printf '\n▶ %s\n' "$*"; }
ok() { printf '  ✅ %s\n' "$*"; }
fail() { printf '  ❌ %s\n' "$*"; exit 1; }

[ "$(uname)" = Darwin ] || fail "macOS 에서만 지원합니다"

step "1/5 필요한 프로그램"
command -v brew >/dev/null || fail "Homebrew 가 필요합니다. https://brew.sh 에서 설치한 뒤 다시 실행하세요"
command -v node >/dev/null || brew install node
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=12)?0:1)' \
  || fail "Node.js 22.12 이상이 필요합니다 (현재 $(node -v)). brew upgrade node 후 다시 실행하세요"
ok "Node.js $(node -v)"
command -v whisper-server >/dev/null || brew install whisper-cpp
ok "whisper.cpp"

step "2/5 Whisper 모델 (약 1.6GB)"
if [ -s "$MODEL" ]; then
  ok "이미 있습니다"
else
  mkdir -p "$(dirname "$MODEL")"
  # 중간에 끊기면 다시 실행할 때 이어서 받는다
  curl -fL --retry 3 -C - -o "$MODEL.part" "$MODEL_URL"
  mv "$MODEL.part" "$MODEL"
  ok "받았습니다"
fi

step "3/5 패키지"
npm install --no-audit --no-fund --loglevel=error
ok "설치했습니다"

step "4/5 설정 파일 (.env)"
if [ ! -f .env ]; then
  cp .env.example .env
  sed -i '' 's/^STT_PROVIDER=.*/STT_PROVIDER=whisper-local/' .env
  ok ".env 를 만들었습니다 (전사: 무료 로컬 Whisper)"
fi
missing=$(node -e '
  const e = require("dotenv").parse(require("fs").readFileSync(".env"));
  const need = ["DISCORD_TOKEN", "DISCORD_CLIENT_ID", "DISCORD_GUILD_ID", "NOTION_TOKEN", "NOTION_DATABASE_ID"];
  if (e.SUMMARY_PROVIDER !== "claude-code") need.push("ANTHROPIC_API_KEY");
  if (e.STT_PROVIDER !== "whisper-local") need.push("OPENAI_API_KEY");
  console.log(need.filter((k) => !e[k]).join(" "));')
if [ -n "$missing" ]; then
  printf '  ⚠️  .env 에 아래 값을 채운 뒤 npm run setup 을 다시 실행하세요\n'
  for k in $missing; do printf '     - %s\n' "$k"; done
  printf '     팀이 쓰는 봇을 대신 실행한다면 기존 담당자에게 값을 받으세요. README 의 "봇 설치하기" 참고\n'
  exit 0
fi
ok "필요한 값이 모두 있습니다"

step "5/5 자동 실행"
answer=n
if [ "${1:-}" = "--autostart" ]; then
  answer=y
elif [ -t 0 ]; then
  read -r -p "  로그인할 때 봇이 자동으로 켜지게 할까요? [Y/n] " answer
  answer=${answer:-y}
fi
case "$answer" in
  [yY]*) bash scripts/bot.sh install ;;
  *) printf '  건너뜀. 직접 켜려면: npm start (나중에 등록하려면: npm run bot install)\n' ;;
esac

printf '\n🎉 설치를 마쳤습니다. 봇은 한 대에서만 실행하세요.\n'
