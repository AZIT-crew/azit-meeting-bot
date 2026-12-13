import { Client, Events, GatewayIntentBits } from 'discord.js';
import { config, missingPipelineEnv, pipelineEnabled } from './config.js';
import { DiscordAudioSource } from './adapters/discord/DiscordAudioSource.js';
import { RETRY_HINT } from './adapters/discord/commands.js';
import { DiscordNotifier } from './adapters/discord/DiscordNotifier.js';
import type { AudioSource, MeetingRecord, Notifier } from './core/types.js';
import { KeepAwake } from './infra/keepAwake.js';
import { MeetingJobs } from './infra/meetingJobs.js';
import { MeetingStore } from './infra/meetingStore.js';
import { createProcessor } from './wiring.js';

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
const store = new MeetingStore(config.recording.dataDir);
const notifier: Notifier = new DiscordNotifier(client);
const processor = pipelineEnabled ? createProcessor(notifier, RETRY_HINT) : undefined;
const awake = new KeepAwake();
const jobs = new MeetingJobs(store, processor && ((dir, record) => processor.process(dir, record)), awake.acquire);

// ── 수집/알림 어댑터: Slack 으로 옮기면 source 와 notifier 만 바뀐다 ──
const source: AudioSource = new DiscordAudioSource(client, store, {
  ...config.discord,
  silenceMs: config.recording.silenceMs,
  minUtteranceMs: config.recording.minUtteranceMs,
  maxMeetingMinutes: config.recording.maxMeetingMinutes,
  retryLatest: (recordingIds) => jobs.retryLatest(recordingIds),
  keepAwake: awake.acquire,
});

source.on('meetingEnded', (dir, record) => {
  if (processor) {
    jobs.start(dir, record); // 실패 알림은 processor 가 보낸다
  } else {
    void notifier.notify(record.notifyTarget, pocReport(dir, record)).catch(console.error);
  }
});

client.once(Events.ClientReady, (c) => {
  console.log(`[bot] ${c.user.tag} 로그인 — ${pipelineEnabled ? '전체 파이프라인' : '녹음 전용(PoC)'} 모드`);
});

await source.start();
await client.login(config.discord.token);

// 오래된 원본 오디오 정리: 시작 시 + 하루마다
const purge = async () => {
  const n = await store.purgeOldAudio(config.recording.retentionDays);
  if (n) console.log(`[store] ${n}개 회의의 원본 오디오 삭제 (보관 ${config.recording.retentionDays}일)`);
};
void purge();
setInterval(() => void purge(), 24 * 60 * 60 * 1000).unref();

const shutdown = async () => {
  console.log('[bot] 종료 중… 진행 중인 녹음을 저장합니다');
  await source.stop();
  await client.destroy();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

/** PoC 모드: 유저별로 발화가 제대로 잡혔는지 확인하는 리포트 */
function pocReport(dir: string, record: MeetingRecord): string {
  const bySpeaker = new Map<string, { count: number; ms: number }>();
  for (const u of record.utterances) {
    const s = bySpeaker.get(u.speakerName) ?? { count: 0, ms: 0 };
    s.count++;
    s.ms += u.durationMs;
    bySpeaker.set(u.speakerName, s);
  }
  const lines = [...bySpeaker.entries()].map(
    ([name, s]) => `- ${name}: 발화 ${s.count}개, 총 ${(s.ms / 1000).toFixed(1)}초`,
  );
  return [
    '🧪 **녹음 전용 모드 결과** (설정이 비어 있어 회의록은 만들지 않았습니다: ${missingPipelineEnv.join(', ')})',
    ...(lines.length ? lines : ['- 저장된 발화 없음']),
    `저장 위치: \`${dir}\``,
  ].join('\n');
}
