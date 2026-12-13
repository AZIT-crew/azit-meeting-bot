import { EventEmitter } from 'node:events';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  EndBehaviorType,
  VoiceConnectionStatus,
  entersState,
  joinVoiceChannel,
  type AudioReceiveStream,
  type VoiceConnection,
} from '@discordjs/voice';
import {
  Events,
  GuildMember,
  MessageFlags,
  type ChatInputCommandInteraction,
  type Client,
  type VoiceBasedChannel,
  type VoiceState,
} from 'discord.js';
import prism from 'prism-media';
import type { AudioSource, AudioSourceEvents, MeetingRecord, Participant, Utterance } from '../../core/types.js';
import type { RetryResult } from '../../infra/meetingJobs.js';
import { MeetingStore } from '../../infra/meetingStore.js';
import { UtteranceSplitter } from '../../infra/utteranceSplitter.js';
import { downsample48kTo16k, pcm16kDurationMs, toWav16k } from '../../infra/wav.js';
import { registerCommands } from './commands.js';

export interface DiscordAudioSourceOptions {
  token: string;
  clientId: string;
  guildId: string;
  silenceMs: number;
  minUtteranceMs: number;
  maxMeetingMinutes: number;
  /** /회의록 재처리. 지금 녹음 중인 회의 ID 를 넘겨 제외시킨다 */
  retryLatest: (recordingIds: ReadonlySet<string>) => Promise<RetryResult>;
  /** 녹음하는 동안 컴퓨터가 잠들지 않게 한다. 해제 함수를 돌려준다 */
  keepAwake: () => () => void;
}

interface Session {
  record: MeetingRecord;
  dir: string;
  startedAtMs: number;
  guildId: string;
  voiceChannelId: string;
  connection: VoiceConnection;
  /** 지금 말하는 중이라 구독 중인 유저 → 원본 opus 스트림 */
  active: Map<string, AudioReceiveStream>;
  /** 디스크에 쓰는 중인 발화들. 종료 시 모두 기다린다 */
  pending: Set<Promise<void>>;
  seq: number;
  participants: Map<string, Participant>;
  maxTimer: NodeJS.Timeout;
  stopping: boolean;
  releaseAwake: () => void;
}

/**
 * Discord 음성 채널 수집 어댑터.
 * - 슬래시 커맨드로 시작/종료
 * - 유저별 오디오 스트림을 "발화" 단위(무음 SILENCE_MS 로 끊김)로 WAV 저장
 * - Discord 는 말할 때만 패킷을 보내므로 VAD 가 사실상 공짜로 된다
 */
export class DiscordAudioSource extends EventEmitter implements AudioSource {
  readonly name = 'discord';
  private readonly sessions = new Map<string, Session>(); // guildId → session

  constructor(
    private readonly client: Client,
    private readonly store: MeetingStore,
    private readonly opts: DiscordAudioSourceOptions,
  ) {
    super();
  }

  override on<E extends keyof AudioSourceEvents>(event: E, listener: AudioSourceEvents[E]): this {
    return super.on(event, listener);
  }

  async start(): Promise<void> {
    await registerCommands(this.opts.token, this.opts.clientId, this.opts.guildId);

    this.client.on(Events.InteractionCreate, async (interaction) => {
      if (!interaction.isChatInputCommand() || interaction.commandName !== 'minutes') return;
      try {
        const sub = interaction.options.getSubcommand();
        if (sub === 'start') await this.handleStart(interaction);
        else if (sub === 'stop') await this.handleStop(interaction);
        else if (sub === 'retry') await this.handleRetry(interaction);
      } catch (err) {
        console.error('[discord] command error', err);
        const msg = `오류가 발생했습니다: ${(err as Error).message}`;
        if (interaction.deferred || interaction.replied) await interaction.editReply(msg).catch(() => {});
        else await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    });

    this.client.on(Events.VoiceStateUpdate, (oldState, newState) => this.onVoiceStateUpdate(oldState, newState));
  }

  async stop(): Promise<void> {
    for (const s of [...this.sessions.values()]) await this.endSession(s, '봇 종료');
  }

  /* ---------------- 커맨드 ---------------- */

  private async handleStart(interaction: ChatInputCommandInteraction): Promise<void> {
    const member = interaction.member;
    const channel = member instanceof GuildMember ? member.voice.channel : null;
    if (!interaction.guildId || !channel) {
      await interaction.reply({ content: '먼저 음성 채널에 들어간 뒤 실행해 주세요.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (this.sessions.has(interaction.guildId)) {
      await interaction.reply({ content: '이미 녹음 중인 회의가 있습니다.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply();

    const now = new Date();
    const id = `${formatStamp(now)}-${Math.random().toString(36).slice(2, 6)}`;
    const dir = await this.store.create(id);

    const connection = joinVoiceChannel({
      channelId: channel.id,
      guildId: channel.guild.id,
      adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: false, // 귀를 막으면 수신이 안 된다
      selfMute: true,
    });
    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    } catch (err) {
      connection.destroy();
      throw new Error('음성 채널 연결에 실패했습니다 (20초 타임아웃)');
    }

    const session: Session = {
      record: {
        id,
        source: this.name,
        title: interaction.options.getString('title') ?? '',
        startedAt: now.toISOString(),
        participants: [],
        utterances: [],
        notifyTarget: interaction.channelId,
      },
      dir,
      startedAtMs: now.getTime(),
      guildId: channel.guild.id,
      voiceChannelId: channel.id,
      connection,
      active: new Map(),
      pending: new Set(),
      seq: 0,
      participants: new Map(),
      maxTimer: setTimeout(
        () => void this.endSession(session, `최대 녹음 시간(${this.opts.maxMeetingMinutes}분) 도달`),
        this.opts.maxMeetingMinutes * 60_000,
      ),
      stopping: false,
      releaseAwake: this.opts.keepAwake(),
    };
    this.sessions.set(channel.guild.id, session);

    for (const m of humansIn(channel)) session.participants.set(m.id, { id: m.id, name: m.displayName });

    connection.receiver.speaking.on('start', (userId) => this.onSpeakingStart(session, channel, userId));
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      // 잠깐 끊겼다 재연결되는 경우를 5초 기다려 본다
      try {
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        void this.endSession(session, '음성 연결 끊김');
      }
    });

    const names = [...session.participants.values()].map((p) => p.name).join(', ');
    await interaction.editReply(
      [
        `🔴 **회의 녹음을 시작합니다** (채널: ${channel.name})`,
        `현재 참석자: ${names || '-'}`,
        '이 채널의 음성은 회의록 작성을 위해 녹음되고 외부 STT/요약 API로 전송됩니다.',
        '종료하려면 `/회의록 종료` (모두 나가면 자동 종료)',
      ].join('\n'),
    );
  }

  private async handleStop(interaction: ChatInputCommandInteraction): Promise<void> {
    const session = interaction.guildId ? this.sessions.get(interaction.guildId) : undefined;
    if (!session) {
      await interaction.reply({ content: '녹음 중인 회의가 없습니다.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply();
    const record = await this.endSession(session, `${interaction.user.displayName} 님이 종료`);
    await interaction.editReply(
      `⏹️ 녹음 종료 — 발화 ${record?.utterances.length ?? 0}개 저장. 회의록 작성을 시작합니다.`,
    );
  }

  private async handleRetry(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const recordingIds = new Set([...this.sessions.values()].map((s) => s.record.id));
    await interaction.editReply(retryMessage(await this.opts.retryLatest(recordingIds)));
  }

  /* ---------------- 수신 ---------------- */

  private onSpeakingStart(session: Session, channel: VoiceBasedChannel, userId: string): void {
    if (session.stopping || session.active.has(userId)) return;
    const member = channel.guild.members.cache.get(userId);
    if (member?.user.bot) return;

    const opusStream = session.connection.receiver.subscribe(userId, {
      end: { behavior: EndBehaviorType.AfterSilence, duration: this.opts.silenceMs },
    });
    session.active.set(userId, opusStream);

    const decoder = new prism.opus.Decoder({ rate: 48000, channels: 1, frameSize: 960 });
    const save = (pcm48k: Buffer, startMs: number) => {
      const job = this.saveUtterance(session, userId, member, startMs, pcm48k)
        .catch((err) => console.error('[discord] utterance save failed', err))
        .finally(() => session.pending.delete(job));
      session.pending.add(job);
    };
    const splitter = new UtteranceSplitter(save, () => Date.now() - session.startedAtMs);
    let finalized = false;

    const finalize = () => {
      if (finalized) return;
      finalized = true;
      splitter.flush();
      session.active.delete(userId);
    };

    opusStream.on('error', (err) => console.warn(`[discord] receive error (${userId})`, err.message));
    decoder.on('error', (err) => console.warn(`[discord] decode error (${userId})`, err.message));
    decoder.on('data', (c: Buffer) => splitter.push(c));
    decoder.on('end', finalize);
    decoder.on('close', finalize);
    opusStream.pipe(decoder);
  }

  private async saveUtterance(
    session: Session,
    userId: string,
    member: GuildMember | undefined,
    startMs: number,
    pcm48k: Buffer,
  ): Promise<void> {
    const pcm16k = downsample48kTo16k(pcm48k);
    const durationMs = pcm16kDurationMs(pcm16k.length);
    if (durationMs < this.opts.minUtteranceMs) return;

    const name = member?.displayName ?? (await this.resolveName(session.guildId, userId));
    session.participants.set(userId, { id: userId, name });

    const file = path.join('audio', `${String(++session.seq).padStart(5, '0')}_${userId}.wav`);
    await writeFile(path.join(session.dir, file), toWav16k(pcm16k));

    const utterance: Utterance = { speakerId: userId, speakerName: name, startMs, durationMs, file };
    session.record.utterances.push(utterance);

    // 녹음 도중 꺼져도 재처리할 수 있도록 지금까지의 기록을 남긴다. 종료 처리 중이면 endSession 이 저장한다
    if (session.stopping) return;
    session.record.participants = [...session.participants.values()];
    await this.store
      .saveManifest(session.dir, session.record)
      .catch((err) => console.warn('[discord] 중간 저장 실패', (err as Error).message));
  }

  private async resolveName(guildId: string, userId: string): Promise<string> {
    try {
      const guild = await this.client.guilds.fetch(guildId);
      return (await guild.members.fetch(userId)).displayName;
    } catch {
      return userId;
    }
  }

  /* ---------------- 종료 ---------------- */

  private onVoiceStateUpdate(oldState: VoiceState, _newState: VoiceState): void {
    const session = this.sessions.get(oldState.guild.id);
    if (!session || oldState.channelId !== session.voiceChannelId) return;
    const channel = oldState.guild.channels.cache.get(session.voiceChannelId);
    if (channel?.isVoiceBased() && humansIn(channel).length === 0) {
      void this.endSession(session, '참석자가 모두 나감');
    }
  }

  private async endSession(session: Session, reason: string): Promise<MeetingRecord | undefined> {
    if (session.stopping) return undefined;
    session.stopping = true;
    clearTimeout(session.maxTimer);
    console.log(`[discord] ending meeting ${session.record.id}: ${reason}`);

    // 말하는 도중인 스트림을 정상 종료시켜 마지막 발화까지 저장되게 한다
    for (const stream of session.active.values()) stream.push(null);
    await waitUntil(() => session.active.size === 0, 3_000);
    await Promise.allSettled([...session.pending]);

    if (session.connection.state.status !== VoiceConnectionStatus.Destroyed) session.connection.destroy();
    const record = session.record;
    record.endedAt = new Date().toISOString();
    record.participants = [...session.participants.values()];
    record.utterances.sort((a, b) => a.startMs - b.startMs);
    // 저장과 처리 시작이 끝난 뒤에 세션을 지운다. 먼저 지우면 그 사이 재처리 명령이 이 회의를 또 잡을 수 있다
    try {
      await this.store.saveManifest(session.dir, record);
      this.emit('meetingEnded', session.dir, record);
    } finally {
      this.sessions.delete(session.guildId);
      session.releaseAwake();
    }
    return record;
  }
}

export function retryMessage(res: RetryResult): string {
  switch (res.status) {
    case 'started':
      return `🔁 ${describe(res.record)} 회의록을 다시 만듭니다. 결과는 <#${res.record.notifyTarget}> 채널에 올라갑니다.`;
    case 'running':
      return `⏳ ${describe(res.record)} 회의록은 이미 처리 중입니다.`;
    case 'none':
      return '다시 처리할 회의가 없습니다. 모든 회의록이 완성됐습니다.';
    case 'disabled':
      return '녹음 전용 모드라 회의록을 만들 수 없습니다. 봇 설정(.env)을 확인해 주세요.';
  }
}

/** 예: "주간회의" (<t:...> 는 보는 사람의 시간대로 표시된다) */
function describe(record: MeetingRecord): string {
  const when = `<t:${Math.floor(Date.parse(record.startedAt) / 1000)}:f>`;
  return record.title ? `"${record.title}" (${when})` : `${when} 회의`;
}

function humansIn(channel: VoiceBasedChannel): GuildMember[] {
  return [...channel.members.values()].filter((m) => !m.user.bot);
}

function formatStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function waitUntil(cond: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!cond() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
}
