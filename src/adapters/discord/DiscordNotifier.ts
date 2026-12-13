import type { Client } from 'discord.js';
import type { Notifier } from '../../core/types.js';

const DISCORD_MESSAGE_LIMIT = 2000;

export class DiscordNotifier implements Notifier {
  constructor(private readonly client: Client) {}

  async notify(channelId: string, message: string): Promise<void> {
    const channel = await this.client.channels.fetch(channelId);
    if (!channel?.isSendable()) {
      throw new Error(`메시지를 보낼 수 없는 채널입니다: ${channelId}`);
    }
    const text =
      message.length > DISCORD_MESSAGE_LIMIT ? message.slice(0, DISCORD_MESSAGE_LIMIT - 1) + '…' : message;
    await channel.send(text);
  }
}
