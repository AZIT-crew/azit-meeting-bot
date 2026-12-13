import { config } from './config.js';
import { ClaudeSummarizer } from './adapters/anthropic/ClaudeSummarizer.js';
import { CorrectingTranscriber, parseCorrections } from './adapters/CorrectingTranscriber.js';
import { SilenceSkippingTranscriber } from './adapters/SilenceSkippingTranscriber.js';
import { ClaudeCodeSummarizer } from './adapters/claude-code/ClaudeCodeSummarizer.js';
import { NotionMinutesRepository } from './adapters/notion/NotionMinutesRepository.js';
import { OpenAITranscriber } from './adapters/openai/OpenAITranscriber.js';
import { WhisperLocalTranscriber } from './adapters/whisper/WhisperLocalTranscriber.js';
import { MeetingProcessor } from './core/MeetingProcessor.js';
import type { Notifier, Summarizer, Transcriber } from './core/types.js';

/** 어떤 구현체를 꽂을지는 여기서만 정한다 (Clova STT, Slack 알림 등으로 교체 지점) */
export function createProcessor(notifier: Notifier, retryHint?: string): MeetingProcessor {
  return new MeetingProcessor({
    transcriber: createTranscriber(),
    summarizer: createSummarizer(),
    repository: new NotionMinutesRepository(config.notion.token!, config.notion.databaseId!),
    notifier,
    sttConcurrency: config.sttConcurrency,
    retryHint,
  });
}

export function createTranscriber(): Transcriber {
  const hint = process.env.STT_VOCABULARY_HINT;
  const stt =
    config.sttProvider === 'whisper-local'
      ? new WhisperLocalTranscriber(config.whisper.bin, config.whisper.modelPath, hint)
      : new OpenAITranscriber(config.openai.apiKey!, config.openai.sttModel, hint);
  return new CorrectingTranscriber(new SilenceSkippingTranscriber(stt, config.minSpeechDb), parseCorrections(process.env.STT_CORRECTIONS));
}

export function createSummarizer(): Summarizer {
  return config.summaryProvider === 'claude-code'
    ? new ClaudeCodeSummarizer(config.claudeCode.bin, config.anthropic.model)
    : new ClaudeSummarizer(config.anthropic.apiKey!, config.anthropic.model);
}
