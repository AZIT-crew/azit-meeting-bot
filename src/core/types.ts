/**
 * 코어 도메인 타입과 포트(인터페이스).
 * 코어는 Discord/Slack/OpenAI/Notion 을 전혀 모르고, 여기 정의된 포트만 사용한다.
 */

/** 한 사람이 한 번 말한 구간(발화). 수집 어댑터가 WAV 파일로 저장해 둔다. */
export interface Utterance {
  speakerId: string;
  speakerName: string;
  /** 회의 시작 기준 오프셋(ms) */
  startMs: number;
  durationMs: number;
  /** 회의 디렉터리 기준 상대 경로 (16kHz mono 16bit WAV) */
  file: string;
}

export interface Participant {
  id: string;
  name: string;
}

/**
 * 회의 한 건의 기록. manifest.json 으로 디스크에 저장되므로
 * 처리 단계가 실패해도 `npm run reprocess` 로 다시 돌릴 수 있다.
 */
export interface MeetingRecord {
  id: string;
  /** 어떤 수집 어댑터에서 왔는지 (discord, slack, upload ...) */
  source: string;
  title: string;
  startedAt: string; // ISO
  endedAt?: string; // ISO
  participants: Participant[];
  utterances: Utterance[];
  /** 결과 알림을 보낼 곳. 어댑터별 의미 (Discord 채널 ID, Slack 채널 ID ...) */
  notifyTarget: string;
}

/* ---------- 수집 포트 ---------- */

export interface AudioSourceEvents {
  /** 회의(녹음)가 끝나고 manifest 가 디스크에 저장된 뒤 호출 */
  meetingEnded: (meetingDir: string, record: MeetingRecord) => void;
}

export interface AudioSource {
  readonly name: string;
  start(): Promise<void>;
  stop(): Promise<void>;
  on<E extends keyof AudioSourceEvents>(event: E, listener: AudioSourceEvents[E]): this;
}

/* ---------- 알림 포트 ---------- */

export interface Notifier {
  notify(target: string, message: string): Promise<void>;
}

/* ---------- 처리 파이프라인 포트 ---------- */

export interface TranscriptSegment {
  speakerName: string;
  startMs: number;
  endMs: number;
  text: string;
}

export interface Transcriber {
  /** WAV 한 개를 텍스트로. 빈 문자열이면 무시 */
  transcribe(wavPath: string): Promise<string>;
}

/** 요약 항목의 근거가 되는 실제 발언. 전사본에서 확인된 것만 남긴다 */
export interface Quote {
  speaker: string;
  text: string;
  /** 전사본에서 찾은 발언의 시각 (회의 시작 기준 ms). 확인 전에는 없다 */
  startMs?: number;
}

export interface ActionItem {
  owner: string | null;
  task: string;
  due: string | null;
  quotes?: Quote[];
}

export interface MeetingSummary {
  title: string;
  tldr: string[];
  discussions: { topic: string; points: string[]; quotes?: Quote[] }[];
  decisions: { text: string; quotes?: Quote[] }[];
  actionItems: ActionItem[];
  openIssues: string[];
}

export interface Summarizer {
  summarize(input: {
    record: MeetingRecord;
    transcript: TranscriptSegment[];
  }): Promise<MeetingSummary>;
}

export interface MinutesRepository {
  /** 저장 후 열람 가능한 URL 반환 */
  save(input: {
    record: MeetingRecord;
    summary: MeetingSummary;
    transcript: TranscriptSegment[];
  }): Promise<string>;
}
