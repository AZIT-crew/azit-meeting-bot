import { REST, Routes, SlashCommandBuilder } from 'discord.js';

/**
 * /minutes start [title], /minutes stop, /minutes retry
 * 한국어 클라이언트에서는 /회의록 시작 [제목], /회의록 종료, /회의록 재처리 로 보인다.
 */
export const minutesCommand = new SlashCommandBuilder()
  .setName('minutes')
  .setNameLocalization('ko', '회의록')
  .setDescription('Meeting minutes recorder')
  .setDescriptionLocalization('ko', '회의 녹음 및 회의록 자동 작성')
  .addSubcommand((s) =>
    s
      .setName('start')
      .setNameLocalization('ko', '시작')
      .setDescription('Join your voice channel and start recording')
      .setDescriptionLocalization('ko', '지금 들어가 있는 음성 채널에서 녹음을 시작합니다')
      .addStringOption((o) =>
        o
          .setName('title')
          .setNameLocalization('ko', '제목')
          .setDescription('Meeting title')
          .setDescriptionLocalization('ko', '회의 제목 (생략 시 요약에서 자동 생성)')
          .setRequired(false),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('stop')
      .setNameLocalization('ko', '종료')
      .setDescription('Stop recording and generate minutes')
      .setDescriptionLocalization('ko', '녹음을 끝내고 회의록 작성을 시작합니다'),
  )
  .addSubcommand((s) =>
    s
      .setName('retry')
      .setNameLocalization('ko', '재처리')
      .setDescription('Retry the latest meeting whose minutes were not completed')
      .setDescriptionLocalization('ko', '완성되지 못한 가장 최근 회의록을 다시 만듭니다'),
  );

/** 회의록 작성 실패 알림에 붙는 안내 */
export const RETRY_HINT = '원인을 해결한 뒤 `/회의록 재처리` 로 다시 시도할 수 있습니다. (끝난 단계는 건너뜁니다)';

/** 길드 커맨드는 등록 즉시 반영된다 (글로벌 커맨드는 전파에 시간이 걸림) */
export async function registerCommands(token: string, clientId: string, guildId: string): Promise<void> {
  const rest = new REST().setToken(token);
  await rest.put(Routes.applicationGuildCommands(clientId, guildId), {
    body: [minutesCommand.toJSON()],
  });
}
