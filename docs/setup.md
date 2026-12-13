# 설치 가이드

## 1. Discord

1. [Developer Portal](https://discord.com/developers/applications)에서 앱을 만들고 Bot 탭에서 토큰을 발급합니다.
2. OAuth2 → URL Generator에서 아래를 선택하고, 만들어진 주소로 봇을 서버에 초대합니다.
   - Scopes: `bot`, `applications.commands`
   - 권한: `View Channels`, `Send Messages`, `Connect`
3. 비공개 채널에서 쓰려면 채널 권한에 봇을 추가합니다.

봇을 초대한 **다음에** 실행해야 명령어가 등록됩니다.

## 2. Notion

1. [내 통합](https://www.notion.so/my-integrations)에서 통합을 만들고 토큰을 복사합니다.
2. 회의록 DB에 아래 속성을 만듭니다. 이름이 정확히 같아야 채워집니다.

   | 속성 | 타입 |
   |---|---|
   | 제목 (이름 자유) | 제목 |
   | 날짜 | 날짜 |
   | 참석자 | 다중 선택 |
   | 상태 | 선택 (`초안`, `확정`) |

3. DB 오른쪽 위 `…` → 연결에서 통합을 추가합니다.
4. DB 주소에서 `?v=` **앞**의 32자를 `NOTION_DATABASE_ID`에 넣습니다. `?v=` 뒤의 값은 보기 ID라서 쓸 수 없습니다.

## 3. 전사 방식 고르기

| `STT_PROVIDER` | 비용 | 특징 |
|---|---|---|
| `openai` (기본) | 유료 | 설정이 간단함. 음성이 OpenAI로 전송됨 |
| `whisper-local` | 무료 | 음성이 외부로 나가지 않음. 긴 회의는 느림 |

로컬 Whisper 설치 (macOS):

```bash
brew install whisper-cpp
mkdir -p ~/.cache/whisper.cpp
curl -fL -o ~/.cache/whisper.cpp/ggml-large-v3-turbo.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin   # 약 1.6GB
```

요약은 Claude API를 씁니다. `SUMMARY_PROVIDER=claude-code`는 로그인된 Claude Code로 요약하는 **개인 테스트용**이니 팀에서는 쓰지 마세요.

## 4. 녹음만 시험하기

필요한 키가 하나라도 비어 있으면 녹음 전용 모드로 켜집니다. 종료하면 사람별 발화 수와 시간이 채널에 올라옵니다. 녹음 파일은 `data/meetings/<회의 ID>/audio/`에 있습니다.
