/**
 * 저장된 회의를 다시 처리한다.
 *   npm run reprocess -- data/meetings/20261204-150000-ab12
 *   npm run reprocess -- data/meetings/20261204-150000-ab12 --force   (캐시 무시하고 처음부터)
 */
import { Client, GatewayIntentBits } from 'discord.js';
import { config, missingPipelineEnv, pipelineEnabled } from '../config.js';
import { RETRY_HINT } from '../adapters/discord/commands.js';
import { DiscordNotifier } from '../adapters/discord/DiscordNotifier.js';
import { MeetingStore } from '../infra/meetingStore.js';
import { createProcessor } from '../wiring.js';

const dir = process.argv[2];
const force = process.argv.includes('--force');
if (!dir) {
  console.error('사용법: npm run reprocess -- <회의 디렉터리> [--force]');
  process.exit(1);
}
if (!pipelineEnabled) {
  console.error(`환경변수가 비어 있습니다: ${missingPipelineEnv.join(', ')}`);
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
await client.login(config.discord.token);
try {
  const record = await MeetingStore.loadManifest(dir);
  const url = await createProcessor(new DiscordNotifier(client), RETRY_HINT).process(dir, record, { force });
  console.log(url ? `완료: ${url}` : '생성된 회의록 없음');
} finally {
  await client.destroy();
}
