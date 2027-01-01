# CLAUDE.md

## 프로젝트 목표
Discord 음성 회의(한국어, 평균 1시간, 5명)를 자동으로 녹음해서 회의록을 만든다.
결과물: Notion 회의록 DB에 페이지 저장 + 회의를 시작한 채널에 완료 알림(링크).
추후 Slack으로 옮길 수 있으므로 **수집/알림부는 어댑터로 분리**되어 있다.

## 확정된 결정사항 (바꾸려면 먼저 사용자와 논의)
- 런타임: Node 22.12+ / TypeScript (ESM, `tsx`로 실행)
- 수집: 직접 만든 Discord 봇이 음성 채널에 들어가 **유저별 스트림**을 받음 (`@discordjs/voice`, DAVE E2EE 내장)
- 트리거: 슬래시 커맨드 `/minutes start|stop|retry` (ko: `/회의록 시작|종료|재처리`). 인원 기반 자동 참여는 의도치 않은 녹음 위험 때문에 쓰지 않음
- STT: 발화 단위로 OpenAI STT 호출 (기본 `gpt-4o-transcribe`, `language: 'ko'`) 후 타임스탬프로 병합. 믹스 후 화자 분리 방식은 쓰지 않음
- 요약: Claude (`claude-sonnet-5-5`), structured outputs(`output_config.format`)로 JSON 강제, 청킹 없이 한 번에
- 로컬 Whisper 는 기본 `WHISPER_MODE=server`: 첫 전사 요청 때 whisper-server 를 켜고 30초간 요청이 없으면 끈다. 서버가 안 켜지면 whisper-cli 로 대신 전사
- 무료 테스트용 대안: `STT_PROVIDER=whisper-local`(whisper.cpp), `SUMMARY_PROVIDER=claude-code`(`claude -p`, 구독 로그인). 기본값은 API 방식이며, 팀에서 쓸 때 요약은 API 키 방식을 쓴다
- 저장: Notion API 2025-09-03 (DB ID → data source 자동 탐색). 새 페이지는 항상 `상태: 초안`
- 논의 주제마다 핵심 근거 발언 1개(필요하면 2개)를 인용(결정·액션에는 넣지 않음). 맞장구는 빼고, `core/quotes.ts` 가 전사본에 실제로 있는지·8자 이상인지·다른 항목과 겹치지 않는지 확인해 걸러 낸다
- 알림: "완료 + 링크 + 액션 아이템 개수"만. 요약 본문은 채널에 올리지 않음
- 처리: 프로세스 내부 비동기 + 단계별 JSON 캐시(transcript/summary/result). 외부 큐(BullMQ)는 규모가 커지면 도입
- 원본 오디오는 `RETENTION_DAYS`(기본 14일) 후 자동 삭제

## 아키텍처 규칙
- `src/core/`는 플랫폼·벤더 SDK를 **import 하지 않는다**. `core/types.ts`의 포트만 사용
  - `AudioSource`, `Notifier`, `Transcriber`, `Summarizer`, `MinutesRepository`
- 구현체 선택은 `src/wiring.ts`(처리 파이프라인)와 `src/index.ts`(수집/알림 두 줄)에서만
- 새 플랫폼/벤더 추가 = `src/adapters/<name>/`에 포트 구현 추가, 코어 수정 없음
- `MeetingRecord.notifyTarget`은 어댑터별 의미(Discord 채널 ID, Slack 채널 ID 등)를 갖는 불투명 문자열

## 디렉터리
```
src/core/        types.ts, MeetingProcessor.ts, transcript.ts, quotes.ts(인용 검증)
src/adapters/    discord/ openai/ anthropic/ notion/ whisper/(cli·server) claude-code/
src/infra/       wav.ts(48k→16k mono WAV), meetingStore.ts, async.ts(retry, mapLimit), runCommand.ts(외부 프로그램 실행), meetingJobs.ts(중복 처리 방지·재처리), utteranceSplitter.ts(긴 발화 분할), keepAwake.ts(Mac 잠자기 방지)
src/cli/         reprocess.ts
scripts/         setup.sh(npm run setup), bot.sh(npm run bot: launchd 자동 실행 관리)
data/meetings/<id>/  manifest.json, audio/*.wav, transcript.json, summary.json, result.json
```

## 명령어
- `npm start` — 봇 실행 (선택한 STT·요약 방식과 Notion에 필요한 값이 하나라도 없으면 녹음 전용 PoC 모드)
- `npm run typecheck`, `npm test` (node:test + tsx)
- `npm run reprocess -- data/meetings/<id> [--force]`

## 현재 상태
- 타입체크·단위 테스트 36개 통과 (WAV 변환, opus 디코딩, 환각 필터, 병합, Notion 분할, 파이프라인 캐시/실패, 로컬 어댑터, 표기 교정, 무음 제외, 재처리, 긴 발화 분할, 잠자기 방지, 요약 잘림, Whisper 서버 수명 관리)
- Discord 음성 수신: 4명, 48분 팀 회의 녹음 확인(2026-12-28). 사람별 분리·연결 유지 정상
- 로컬 Whisper → Claude Code → Notion 저장은 실제 녹음으로 확인(2026-12-13). OpenAI STT → Claude API → Notion 도 같은 녹음으로 확인

## 다음 할 일
1. PoC: 녹음 전용 모드로 5명 수신 확인 (사람별 발화 수·시간, WAV 품질, 1시간 연결 유지)
2. 전체 파이프라인을 실제 회의 녹음으로 돌려 요약 품질 확인 → 프롬프트 튜닝
3. 운영 환경: 지금은 개인 Mac 의 launchd 로 로그인 시 자동 실행. 상시 실행 서버로 옮길지는 추후 결정

## 알려진 리스크
- Discord 음성 수신은 비공식 기능 → 라이브러리 업데이트에 의존
- 발화 단위 STT라 1시간에 호출 수백 번 (비용은 오디오 길이 기준이라 비슷)
- 처리·녹음 중 재시작 시 해당 회의는 `/회의록 재처리` 필요 (녹음 중 manifest 는 발화마다 저장)
- 한 서버당 동시 녹음 1건

## 작업 방식
- 기술적 선택지를 제시할 때는 하나만 내지 말고 **여러 방안의 트레이드오프**를 비교해서 설명할 것
- 코드를 크게 바꾸기 전에는 계획을 먼저 제시하고 확인받을 것
- 응답·주석·커밋 메시지는 한국어
