import 'dotenv/config';
import { homedir } from 'node:os';
import path from 'node:path';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`환경변수 ${name} 가 필요합니다 (.env.example 참고)`);
  return v;
}

function optional(name: string): string | undefined {
  const v = process.env[name];
  return v && v.length > 0 ? v : undefined;
}

function num(name: string, fallback: number): number {
  const v = process.env[name];
  return v ? Number(v) : fallback;
}

function oneOf<T extends string>(name: string, allowed: readonly T[], fallback: T): T {
  const v = optional(name);
  if (!v) return fallback;
  if (!allowed.includes(v as T)) throw new Error(`환경변수 ${name} 값이 잘못됐습니다: ${v} (가능한 값: ${allowed.join(', ')})`);
  return v as T;
}

const sttProvider = oneOf('STT_PROVIDER', ['openai', 'whisper-local'], 'openai');
const summaryProvider = oneOf('SUMMARY_PROVIDER', ['anthropic', 'claude-code'], 'anthropic');

export const config = {
  sttProvider,
  summaryProvider,
  discord: {
    token: required('DISCORD_TOKEN'),
    clientId: required('DISCORD_CLIENT_ID'),
    guildId: required('DISCORD_GUILD_ID'),
  },
  openai: {
    apiKey: optional('OPENAI_API_KEY'),
    sttModel: process.env.STT_MODEL ?? 'gpt-4o-transcribe',
  },
  whisper: {
    bin: optional('WHISPER_BIN') ?? 'whisper-cli',
    serverBin: optional('WHISPER_SERVER_BIN') ?? 'whisper-server',
    /** server: 회의록 작성 중에만 서버를 켜 모델을 한 번만 읽음 (빠름), cli: 발화마다 whisper-cli 실행 */
    mode: oneOf('WHISPER_MODE', ['server', 'cli'], 'server'),
    modelPath: optional('WHISPER_MODEL_PATH') ?? path.join(homedir(), '.cache/whisper.cpp/ggml-large-v3-turbo.bin'),
  },
  claudeCode: {
    bin: optional('CLAUDE_BIN') ?? 'claude',
  },
  anthropic: {
    apiKey: optional('ANTHROPIC_API_KEY'),
    model: process.env.SUMMARY_MODEL ?? 'claude-sonnet-5-5',
  },
  notion: {
    token: optional('NOTION_TOKEN'),
    databaseId: optional('NOTION_DATABASE_ID'),
  },
  recording: {
    dataDir: process.env.DATA_DIR ?? './data/meetings',
    /** 이 시간(ms) 동안 말이 없으면 발화 하나를 끊는다 */
    silenceMs: num('SILENCE_MS', 1000),
    /** 이보다 짧은 발화는 버린다 (Whisper 환각 방지) */
    minUtteranceMs: num('MIN_UTTERANCE_MS', 500),
    /** 안전장치: 최대 녹음 시간 */
    maxMeetingMinutes: num('MAX_MEETING_MINUTES', 180),
    /** 원본 오디오 보관 일수 */
    retentionDays: num('RETENTION_DAYS', 14),
  },
  /** 가장 큰 구간도 이 음량(dBFS)보다 작으면 무음으로 보고 전사하지 않는다 */
  minSpeechDb: num('MIN_SPEECH_DB', -40),
  /** 로컬 Whisper 는 실행마다 모델(약 1.6GB)을 메모리에 올리므로 기본 1 */
  sttConcurrency: num('STT_CONCURRENCY', sttProvider === 'whisper-local' ? 1 : 4),
};

/** 선택한 방식에 필요한데 비어 있는 환경변수. 하나라도 있으면 녹음만 하는 PoC 모드 */
export const missingPipelineEnv: string[] = [
  ...(sttProvider === 'openai' && !config.openai.apiKey ? ['OPENAI_API_KEY'] : []),
  ...(summaryProvider === 'anthropic' && !config.anthropic.apiKey ? ['ANTHROPIC_API_KEY'] : []),
  ...(!config.notion.token ? ['NOTION_TOKEN'] : []),
  ...(!config.notion.databaseId ? ['NOTION_DATABASE_ID'] : []),
];

export const pipelineEnabled = missingPipelineEnv.length === 0;
