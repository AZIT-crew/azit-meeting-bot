# 운영 가이드

## 인식률 높이기

`.env`를 바꾼 뒤에는 봇을 재시작하세요.

| 증상 | 설정 |
|---|---|
| 이름이나 용어를 자주 틀림 | `STT_VOCABULARY_HINT=에린, 인스타 릴스` |
| 힌트를 줘도 계속 틀림 | `STT_CORRECTIONS=예린=에린` (틀린말=맞는말) |
| 작게 말한 사람의 말이 빠짐 | `MIN_SPEECH_DB=-45` (기본 -40) |

영상 소리가 마이크로 들어가면 그 사람의 발언으로 기록됩니다. 회의 중에는 이어폰을 권합니다.

## 실패한 회의 다시 만들기

원인을 해결한 뒤 Discord에서 `/회의록 재처리`를 입력합니다. 끝난 단계는 건너뛰고, 녹음 도중 꺼진 회의도 그때까지 저장된 발화로 복구합니다.

특정 회의를 고르려면 터미널에서 실행합니다. `--force`를 붙이면 전사부터 다시 하고 Notion 페이지도 새로 만듭니다.

```bash
npm run reprocess -- data/meetings/<회의 ID> [--force]
```

## macOS 자동 실행

`~/Library/LaunchAgents/local.meeting-bot.plist`를 만들어 둔 Mac에서는 로그인할 때 봇이 켜집니다. 이 파일은 저장소에 없습니다.

| 할 일 | 명령 |
|---|---|
| 재시작 | `launchctl kickstart -k gui/$(id -u)/local.meeting-bot` |
| 끄기 | `launchctl bootout gui/$(id -u)/local.meeting-bot` |
| 로그 | `tail -f ~/Library/Logs/meeting-bot.log` |

- 회의 중에는 재시작하지 마세요.
- 녹음과 회의록 작성 중에는 Mac이 자동으로 잠들지 않습니다. 덮개를 닫으면 잠들 수 있으니 열어 두세요.
- 평소에 Mac이 잠들어 있으면 봇이 명령에 응답하지 않습니다.
- Node 버전을 바꾸면 plist 안의 node 경로도 바꿔야 합니다.

## 데이터 보관

- 녹음 원본은 `RETENTION_DAYS`(기본 14일)가 지나면 자동 삭제됩니다. 전사와 요약 파일은 남습니다.
- 녹음은 `MAX_MEETING_MINUTES`(기본 180분)가 되면 자동 종료됩니다.

## 알려진 한계

- Discord 음성 수신은 공식 문서에 없는 기능이라 Discord가 바뀌면 깨질 수 있습니다. 그때는 `@discordjs/voice`를 업데이트하세요.
- 서버당 한 번에 한 회의만 녹음합니다.
- 같은 토큰으로 봇을 두 개 켜면 안 됩니다.
- 여러 명이 동시에 말하는 녹음과 1시간 연속 녹음은 아직 검증하지 않았습니다.
- CPU가 부족하면 `npm i @discordjs/opus`로 음성 디코딩을 빠르게 할 수 있습니다.
