import type { MeetingRecord } from '../core/types.js';
import type { MeetingStore } from './meetingStore.js';

export type RetryResult =
  | { status: 'started'; record: MeetingRecord }
  | { status: 'running'; record: MeetingRecord }
  | { status: 'none' }
  /** 녹음 전용(PoC) 모드라 처리할 수 없음 */
  | { status: 'disabled' };

/** 처리 중인 회의를 추적해 같은 회의가 동시에 두 번 처리되지 않게 한다 */
export class MeetingJobs {
  private readonly running = new Set<string>(); // 회의 ID

  constructor(
    private readonly store: MeetingStore,
    /** 없으면 녹음 전용 모드 */
    private readonly process?: (dir: string, record: MeetingRecord) => Promise<unknown>,
    /** 처리하는 동안 컴퓨터가 잠들지 않게 한다 */
    private readonly keepAwake: () => () => void = () => () => {},
  ) {}

  /** 처리를 시작하고 바로 돌아온다. 실패 알림은 process 가 보낸다. 이미 처리 중이면 false */
  start(dir: string, record: MeetingRecord): boolean {
    if (!this.process || this.running.has(record.id)) return false;
    this.running.add(record.id);
    const release = this.keepAwake();
    void this.process(dir, record)
      .catch(() => {})
      .finally(() => {
        this.running.delete(record.id);
        release();
      });
    return true;
  }

  /** 가장 최근의 미완료 회의를 다시 처리한다. recordingIds 는 지금 녹음 중이라 건드리면 안 되는 회의 */
  async retryLatest(recordingIds: ReadonlySet<string>): Promise<RetryResult> {
    if (!this.process) return { status: 'disabled' };
    const found = await this.store.findLatestIncomplete(recordingIds);
    if (!found) return { status: 'none' };
    return { status: this.start(found.dir, found.record) ? 'started' : 'running', record: found.record };
  }
}
