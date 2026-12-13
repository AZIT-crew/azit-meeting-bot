import { access } from 'node:fs/promises';
import type { Transcriber } from '../../core/types.js';
import { runCommand } from '../../infra/runCommand.js';

const SEGMENT_LINE = /^\[\d+:\d+:\d+\.\d+ --> \d+:\d+:\d+\.\d+\]\s*(.*)$/;

/** `[시작 --> 끝]  문장` 줄에서 문장만 이어 붙인다. 그 밖의 로그 줄은 버린다 */
function parseSegments(stdout: string): string {
  return stdout
    .split(/\r?\n/)
    .flatMap((line) => SEGMENT_LINE.exec(line)?.[1]?.trim() || [])
    .join(' ');
}

/**
 * 로컬 whisper.cpp STT 어댑터. 음성이 이 컴퓨터 밖으로 나가지 않는다.
 * 발화마다 모델을 새로 읽으므로 긴 회의에서는 느리다. 문제가 되면 whisper-server 방식으로 바꾼다.
 */
export class WhisperLocalTranscriber implements Transcriber {
  constructor(
    private readonly bin: string,
    private readonly modelPath: string,
    /** 고유명사·용어 힌트 (팀 이름, 서비스명 등) */
    private readonly vocabularyHint?: string,
  ) {}

  async transcribe(wavPath: string): Promise<string> {
    await access(this.modelPath).catch(() => {
      throw new Error(`Whisper 모델 파일이 없습니다: ${this.modelPath}`);
    });
    const stdout = await runCommand(
      this.bin,
      [
        '--model', this.modelPath,
        '--file', wavPath,
        '--language', 'ko',
        // --no-timestamps 는 쓰지 않는다: 30초 넘는 발화에서 내용이 통째로 사라진다
        '--no-prints',
        // --max-context 0 은 앞 구간의 오인식이 번지는 것을 막지만 힌트까지 무시하게 만들므로, 힌트가 없을 때만 쓴다
        ...(this.vocabularyHint ? ['--prompt', this.vocabularyHint] : ['--max-context', '0']),
      ],
      { timeoutMs: 30 * 60_000 },
    );
    return parseSegments(stdout);
  }
}
