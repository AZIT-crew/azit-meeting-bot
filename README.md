# 회의록 봇

Discord 음성 회의를 녹음해 Notion 회의록으로 만들어 주는 봇입니다.

**녹음** (사람별) → **전사** (Whisper / OpenAI) → **요약** (Claude) → **Notion 저장** → **Discord 알림**

## 사용법

음성 채널에 들어간 뒤 채팅창에 입력합니다.

| 명령어 | 하는 일 |
|---|---|
| `/회의록 시작 [제목]` | 녹음 시작 |
| `/회의록 종료` | 녹음을 끝내고 회의록 작성 (모두 나가면 자동 종료) |
| `/회의록 재처리` | 실패한 가장 최근 회의록 다시 만들기 |

회의록은 `초안` 상태로 저장됩니다. 내용을 확인한 뒤 `확정`으로 바꿔 주세요.

> 녹음 전에 참석자에게 알려 주세요. 전사 내용은 Claude와 Notion으로 전송되고, OpenAI 전사를 쓰면 음성도 OpenAI로 전송됩니다.

## 설치

Node.js 22.12 이상이 필요합니다.

```bash
npm install
cp .env.example .env   # 아래 표를 보고 값 채우기
npm start
```

| `.env` 값 | 어디서 얻나 |
|---|---|
| `DISCORD_TOKEN`, `DISCORD_CLIENT_ID` | [Discord Developer Portal](https://discord.com/developers/applications) |
| `DISCORD_GUILD_ID` | Discord 개발자 모드 → 서버 우클릭 → 서버 ID 복사 |
| `ANTHROPIC_API_KEY` | [Claude Console](https://console.anthropic.com/settings/keys) |
| `OPENAI_API_KEY` | [OpenAI](https://platform.openai.com/api-keys) (로컬 Whisper를 쓰면 필요 없음) |
| `NOTION_TOKEN`, `NOTION_DATABASE_ID` | [Notion 통합](https://www.notion.so/my-integrations), 회의록 DB 주소 |

처음이라면 [설치 가이드](docs/setup.md)를 따라 하세요. 봇 초대, Notion DB 만들기, 무료 전사 설정이 나와 있습니다.

## 문서

- [설치 가이드](docs/setup.md): Discord, Notion, 로컬 Whisper 설정
- [운영 가이드](docs/operations.md): 자동 실행, 인식률 개선, 문제 해결, 알려진 한계
- [CLAUDE.md](CLAUDE.md): 구조, 설계 결정, 개발 규칙

## 개발

```bash
npm run typecheck
npm test
```
