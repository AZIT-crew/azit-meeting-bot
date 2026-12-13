/**
 * Discord 가 주는 48kHz PCM 을 STT 에 적합한 16kHz mono WAV 로 바꾸는 유틸.
 * 음성 인식에는 16kHz 면 충분하고, 파일 크기가 1/3 로 줄어 업로드·비용이 줄어든다.
 */

/** 48kHz mono s16le → 16kHz mono s16le. 3샘플 평균(간이 저역통과 + 데시메이션) */
export function downsample48kTo16k(pcm48k: Buffer): Buffer {
  const inSamples = Math.floor(pcm48k.length / 2);
  const outSamples = Math.floor(inSamples / 3);
  const out = Buffer.alloc(outSamples * 2);
  for (let i = 0; i < outSamples; i++) {
    const base = i * 3 * 2;
    const avg = (pcm48k.readInt16LE(base) + pcm48k.readInt16LE(base + 2) + pcm48k.readInt16LE(base + 4)) / 3;
    out.writeInt16LE(Math.round(avg), i * 2);
  }
  return out;
}

export function wavHeader(dataBytes: number, sampleRate = 16000, channels = 1, bitsPerSample = 16): Buffer {
  const h = Buffer.alloc(44);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + dataBytes, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); // PCM chunk size
  h.writeUInt16LE(1, 20); // PCM format
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(byteRate, 28);
  h.writeUInt16LE((channels * bitsPerSample) / 8, 32);
  h.writeUInt16LE(bitsPerSample, 34);
  h.write('data', 36);
  h.writeUInt32LE(dataBytes, 40);
  return h;
}

export function toWav16k(pcm16k: Buffer): Buffer {
  return Buffer.concat([wavHeader(pcm16k.length), pcm16k]);
}

/** 16kHz mono 16bit 기준 PCM 바이트 → ms */
export function pcm16kDurationMs(bytes: number): number {
  return Math.round((bytes / 2 / 16000) * 1000);
}

/**
 * 16kHz mono WAV 에서 가장 큰 300ms 구간의 음량(dBFS). 완전한 무음은 -Infinity.
 * 전체 평균을 쓰면 중간에 쉬는 시간이 많은 긴 발화까지 작은 소리로 잘못 판단한다.
 */
export function loudestWindowDb(wav: Buffer, windowSamples = 4800): number {
  const samples = Math.floor((wav.length - 44) / 2);
  if (samples <= 0) return -Infinity;
  let maxMeanSquare = 0;
  const win = Math.min(windowSamples, samples);
  for (let start = 0; start + win <= samples; start += win) {
    let sum = 0;
    for (let i = start; i < start + win; i++) sum += wav.readInt16LE(44 + i * 2) ** 2;
    maxMeanSquare = Math.max(maxMeanSquare, sum / win);
  }
  return 10 * Math.log10(maxMeanSquare / 32768 ** 2);
}
