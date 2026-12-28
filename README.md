# 회의록 봇

Discord 음성 회의를 녹음해 Notion 회의록으로 만들어 주는 봇입니다.

**녹음** (사람별) → **전사** (Whisper) → **요약** (Claude) → **Notion 저장** → **Discord 알림**

- [회의에서 쓰기](#회의에서-쓰기): 팀원 모두
- [봇 설치하기](#봇-설치하기): 봇을 실행할 사람 한 명
- [문제 해결](#문제-해결)

## 회의에서 쓰기

설치할 것은 없습니다. 봇이 켜져 있으면 누구나 쓸 수 있습니다.

1. Discord **음성 채널에 먼저** 들어갑니다.
2. 채팅창에 `/회의록 시작`을 입력합니다. 제목을 함께 적어도 됩니다.
3. 봇이 음성 채널에 들어오고 "회의 녹음을 시작합니다" 메시지가 올라옵니다.
4. 회의가 끝나면 `/회의록 종료`를 입력합니다. 모두 나가도 자동으로 끝납니다.
5. 잠시 뒤 채널에 Notion 링크가 올라옵니다. 48분 회의 기준으로 수십 분까지 걸릴 수 있습니다.
6. 내용을 확인하고 Notion에서 상태를 `초안`에서 `확정`으로 바꿉니다.

| 명령어 | 하는 일 |
|---|---|
| `/회의록 시작 [제목]` | 녹음 시작 |
| `/회의록 종료` | 녹음을 끝내고 회의록 작성 |
| `/회의록 재처리` | 실패한 가장 최근 회의록 다시 만들기 |

> 녹음 전에 참석자에게 알려 주세요. 음성은 봇을 실행하는 컴퓨터에서 전사되고, 전사 내용은 Claude와 Notion으로 전송됩니다.

회의 중에는 이어폰을 쓰세요. 스피커 소리가 마이크로 들어가면 그 사람의 발언으로 기록됩니다.

## 봇 설치하기

> **봇은 한 대에서만 실행하세요.** 같은 봇 토큰으로 두 대에서 켜면 명령에 둘 다 반응해 오류가 납니다. 다른 사람이 대신 실행하려면 기존 봇을 먼저 끄세요.

AZIT 팀은 Discord 봇 등록과 Notion 회의록 DB 연결이 **이미 되어 있습니다.** 기존 담당자에게 `.env` 값만 받으면 됩니다. macOS 기준이며 처음 한 번 10~20분 걸립니다.

### 1. 준비

[Homebrew](https://brew.sh)를 설치한 뒤, 터미널에서 Node.js를 설치합니다.

```bash
brew install node
```

### 2. 받아서 설치

```bash
git clone https://github.com/AZIT-crew/meeting-bot.git
cd meeting-bot
npm run setup
```

Whisper, 음성 모델(약 1.6GB), 패키지를 설치하고 `.env` 파일을 만듭니다. 마지막에 비어 있는 값을 알려 줍니다.

### 3. `.env` 채우기

기존 담당자에게 값을 받아 `.env`에 붙여넣고 **저장**합니다. 비밀번호 관리 도구 등으로 받고, 채팅이나 GitHub에는 올리지 마세요.

### 4. 마무리

```bash
npm run setup
```

값이 모두 채워졌는지 확인하고, 로그인할 때 봇이 자동으로 켜지게 할지 묻습니다. `Y`를 누르면 바로 켜집니다. Discord에서 `/회의록 시작`으로 짧게 시험해 보세요.

### 봇 켜고 끄기

| 할 일 | 명령 |
|---|---|
| 상태 보기 | `npm run bot status` |
| 끄기 | `npm run bot stop` |
| 켜기 | `npm run bot start` |
| 재시작 (`.env`를 바꾼 뒤) | `npm run bot restart` |
| 로그 보기 | `npm run bot logs` |
| 자동 실행 해제 | `npm run bot uninstall` |

녹음이나 회의록 작성 중에는 끄기와 재시작이 막힙니다. 이때 멈추면 그 회의는 `/회의록 재처리`로 다시 만들어야 합니다.

<details>
<summary>Discord 봇과 Notion DB를 새로 만드는 경우 (다른 서버에서 쓸 때)</summary>

**Discord 봇**

1. [Developer Portal](https://discord.com/developers/applications)에서 **New Application**으로 앱을 만듭니다.
2. **General Information**의 Application ID를 `DISCORD_CLIENT_ID`에 넣습니다.
3. **Bot** 탭에서 **Reset Token**으로 토큰을 받아 `DISCORD_TOKEN`에 넣습니다. 한 번만 보이니 바로 저장하세요.
4. **OAuth2 → URL Generator**에서 아래를 고르고, 만들어진 주소를 브라우저에서 열어 서버에 초대합니다.
   - Scopes: `bot`, `applications.commands`
   - Bot Permissions: `View Channels`, `Send Messages`, `Connect`
5. Discord 앱의 **설정 → 고급 → 개발자 모드**를 켜고, 서버 아이콘을 우클릭해 **서버 ID 복사**를 누른 뒤 `DISCORD_GUILD_ID`에 넣습니다.

비공개 채널에서 쓰려면 채널 권한에 봇을 추가하세요.

**Notion**

1. [내 통합](https://www.notion.so/my-integrations)에서 통합을 만들고 토큰을 `NOTION_TOKEN`에 넣습니다.
2. 회의록 데이터베이스를 만들고 아래 속성을 추가합니다. 이름이 정확히 같아야 채워집니다.

   | 속성 | 타입 |
   |---|---|
   | 제목 (이름 자유) | 제목 |
   | 날짜 | 날짜 |
   | 참석자 | 다중 선택 |
   | 상태 | 선택 (`초안`, `확정`) |

3. 데이터베이스 오른쪽 위 `…` → **연결**에서 만든 통합을 추가합니다.
4. 데이터베이스 주소에서 `?v=` **앞**의 32자를 `NOTION_DATABASE_ID`에 넣습니다.

   ```
   notion.so/435db58eefee80368662e6050a1ba6d5?v=...
             └─────── 이 부분 ────────────┘
   ```

**Claude**

[Claude Console](https://console.anthropic.com/settings/keys)에서 API 키를 만들어 `ANTHROPIC_API_KEY`에 넣습니다. 요약 비용은 회의 한 번에 수백 원 이하입니다.

</details>

## 문제 해결

| 증상 | 확인할 것 |
|---|---|
| `/회의록` 명령어가 안 보임 | `npm run bot status`로 봇이 켜져 있는지, 서버에 초대됐는지 확인하고 Discord를 `Cmd + R`로 새로고침 |
| `npm run setup`이 값을 채우라고 함 | `.env`를 **저장**했는지 확인 |
| `녹음 전용(PoC) 모드`로 켜짐 | `.env`에서 Notion, Claude 값이 비어 있지 않은지 확인 |
| Notion 저장 실패 (`object_not_found`) | 데이터베이스에 통합을 연결했는지, ID가 `?v=` 앞부분인지 확인 |
| 회의록 작성 실패 알림 | 원인을 고친 뒤 `/회의록 재처리` |
| 이름이나 용어를 자주 틀림 | [운영 가이드](docs/operations.md#인식률-높이기)의 힌트와 교정 설정 |

## 더 보기

- [운영 가이드](docs/operations.md): 인식률 개선, 재처리, 알려진 한계
- [CLAUDE.md](CLAUDE.md): 구조, 설계 결정, 개발 규칙

개발할 때는 `npm run typecheck`, `npm test`로 확인합니다.
