# meeting-minutes-bot

Discord 음성 회의를 녹음하고, 화자별 STT → Claude 요약 → Notion 회의록 DB 저장 → 채널 완료 알림까지 자동으로 처리하는 봇.

```
/회의록 시작 ─▶ [DiscordAudioSource] 유저별 발화 WAV 저장
/회의록 종료 ─▶ manifest.json
                    │
                    ▼  (MeetingProcessor — 플랫폼을 모름)
         OpenAI STT ─▶ 환각 필터·병합 ─▶ Claude 요약 ─▶ Notion 페이지
                    │
                    ▼
         [DiscordNotifier] "✅ 회의록 작성 완료 + 링크"
```

## 구조

```
src/
  core/                 ← 플랫폼·벤더 무관
    types.ts            포트: AudioSource, Notifier, Transcriber, Summarizer, MinutesRepository
    MeetingProcessor.ts 처리 파이프라인 (단계별 JSON 캐시, 재시도, 실패 알림)
    transcript.ts       환각 필터, 같은 화자 발화 병합, 포맷
  adapters/
    discord/            수집(AudioSource) + 알림(Notifier) — Slack 이전 시 교체 대상
    openai/             Transcriber
    anthropic/          Summarizer (structured outputs)
    whisper/            Transcriber (로컬 whisper.cpp)
    claude-code/        Summarizer (로그인된 Claude Code, 개인 테스트용)
    notion/             MinutesRepository
  infra/                WAV 변환, 회의 저장소, 재시도/동시성 유틸
  wiring.ts             어떤 구현체를 꽂을지 정하는 유일한 곳
  index.ts              봇 진입점
  cli/reprocess.ts      실패한 회의 재처리
```

Slack으로 옮길 때는 `SlackAudioSource`/`SlackNotifier`를 만들어 `index.ts`의 `source`와 `notifier`만 바꾸면 됩니다. STT를 Clova로 바꾸려면 `Transcriber`를 구현해 `wiring.ts`에서 교체하세요.

## 1단계: PoC — 음성 수신 검증 (API 키 없이)

1. [Discord Developer Portal](https://discord.com/developers/applications)에서 앱 생성 → Bot 토큰 발급
2. OAuth2 URL Generator: scopes `bot`, `applications.commands` / 권한 `View Channels`, `Send Messages`, `Connect`, `Speak` → 서버에 초대
3. 설치·실행 (Node 22.12 이상)
   ```bash
   npm install
   cp .env.example .env   # DISCORD_* 3개만 채움
   npm start
   ```
4. 음성 채널에 들어가 `/회의록 시작` → 5명이 몇 분 대화 → `/회의록 종료`
5. 채널에 올라오는 리포트에서 **사람별 발화 개수·총 시간**이 실제와 맞는지 확인하고, `data/meetings/<id>/audio/*.wav`를 몇 개 들어봅니다.

이 단계에서 확인할 것: 5명 모두 잡히는지, 끊김·잡음이 없는지, 1시간 동안 연결이 유지되는지.

## 2단계: 전체 파이프라인

`.env`에 `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `NOTION_TOKEN`, `NOTION_DATABASE_ID`를 채우면 자동으로 전체 모드가 켜집니다.

### API 비용 없이 혼자 테스트하기

```bash
brew install whisper-cpp
mkdir -p ~/.cache/whisper.cpp
curl -fL -o ~/.cache/whisper.cpp/ggml-large-v3-turbo.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin   # 약 1.6GB
```

`.env`에 `STT_PROVIDER=whisper-local`, `SUMMARY_PROVIDER=claude-code`를 넣으면 OpenAI·Anthropic 키 없이 Notion 값 2개만으로 동작합니다. Claude Code가 설치되고 로그인돼 있어야 합니다.

- 음성은 로컬에서 전사하지만, 전사 내용은 Claude와 Notion으로 전송됩니다.
- `claude-code` 요약은 개인 테스트용입니다. 팀에서 쓸 때는 `SUMMARY_PROVIDER=anthropic`과 API 키를 사용하세요.
- 로컬 Whisper는 발화마다 모델을 새로 읽어 긴 회의에서는 느립니다.

### Notion 준비
1. [내 통합](https://www.notion.so/my-integrations)에서 Internal Integration 생성 → 토큰 복사
2. 회의록 데이터베이스를 만들고 속성 추가 (이름이 정확해야 채워짐, 없으면 건너뜀)
   | 속성 | 타입 |
   |---|---|
   | (제목 속성, 이름 무관) | 제목 |
   | 날짜 | 날짜 |
   | 참석자 | 다중 선택 |
   | 상태 | 선택 (`초안`, `확정`) |
3. DB 페이지 우측 상단 `…` → 연결 → 만든 통합 추가
4. DB URL의 `notion.so/<워크스페이스>/<여기 32자>?v=...` 부분이 `NOTION_DATABASE_ID`

페이지 본문: 3줄 요약 → 결정사항 → 액션 아이템(체크박스) → 논의 내용 → 미결 이슈 → 접힌 전체 전사본.
새 페이지는 항상 `상태: 초안`으로 생성되니 초반에는 사람이 검수 후 `확정`으로 바꾸세요.

## 운영

- **재처리**: 실패하면 원인을 해결한 뒤 Discord에서 `/회의록 재처리`를 입력합니다. 완성되지 못한 가장 최근 회의를 끝난 단계는 건너뛰고 다시 처리합니다. 녹음 도중 봇이 꺼진 회의도 그때까지 저장된 발화로 복구합니다. 특정 회의를 고르거나 처음부터 다시 하려면 `npm run reprocess -- data/meetings/<id> [--force]`
- **중복 방지**: `result.json`이 있으면 Notion 페이지를 새로 만들지 않습니다.
- **원본 오디오**: `RETENTION_DAYS`(기본 14일) 지나면 자동 삭제. 전사·요약 JSON은 남습니다.
- **자동 종료**: 사람이 모두 나가거나 `MAX_MEETING_MINUTES` 도달 시.
- **용어 인식**: 팀 고유명사가 자주 틀리면 `STT_VOCABULARY_HINT`에 넣으세요. 힌트로도 안 고쳐지면 `STT_CORRECTIONS=예린=에린`처럼 틀린 표기를 지정해 바꿉니다.
- **작은 소리 제외**: 거의 무음인 발화는 전사하지 않습니다. 작게 말한 사람의 말이 빠지면 `MIN_SPEECH_DB`를 `-45`처럼 낮추고 `reprocess --force`로 다시 처리하세요.
- **macOS 자동 실행**: `~/Library/LaunchAgents/local.meeting-minutes-bot.plist` (로그: `~/Library/Logs/meeting-minutes-bot.log`)
  - 재시작 `launchctl kickstart -k gui/$(id -u)/local.meeting-minutes-bot`
  - 끄기 `launchctl bootout gui/$(id -u)/local.meeting-minutes-bot`
  - Node 버전을 바꾸면 plist 안의 node 경로도 바꿔야 합니다.
- **opus 성능**: 기본은 순수 JS `opusscript`. CPU가 부족하면 `npm i @discordjs/opus`(네이티브)를 추가하면 prism-media가 자동으로 우선 사용합니다.

## 알려진 한계

- Discord 음성 수신은 공식 문서화되지 않은 기능이라 Discord 변경 시 깨질 수 있습니다. `@discordjs/voice` 업데이트를 따라가세요.
- 한 서버(guild)당 동시에 하나의 회의만 녹음합니다.
- 처리 큐가 프로세스 내부라 처리 중 봇이 재시작되면 해당 건은 `/회의록 재처리`로 다시 실행해야 합니다. 여러 서버·동시 회의가 늘면 BullMQ(Redis) 같은 외부 큐로 옮기세요.
- 발화 단위로 STT를 호출하므로 1시간 회의에 수백 번 호출이 생깁니다. 비용은 오디오 길이 기준이라 거의 같지만, 호출 수가 부담되면 화자별로 발화를 이어붙여 보내고 타임스탬프로 되돌리는 방식으로 바꿀 수 있습니다.

## 테스트

```bash
npm run typecheck
npm test
```
