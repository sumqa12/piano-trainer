/** 対応の誤差をならすために使う、直近の回数。25msごとに取るので約1秒分 */
const WINDOW = 41;
/** これだけ離れた値が続いたら、音声が途切れたとみなして取り直す */
const BROKEN_MS = 30;
const BROKEN_COUNT = 4;

/**
 * performance.now() と音声時計の対応。2つの時計はわずかに速さが違うので、取り続ける。
 * 1回ごとの値は揺れるため、直近の中央値を使う。
 */
export class ClockSync {
  private offsets: number[] = [];
  private outliers = 0;
  private median: number | null = null;

  /** 音声時計の contextMs の音が、perfMs に耳へ届く。 */
  add(contextMs: number, perfMs: number): void {
    const offset = contextMs - perfMs;
    if (this.median !== null && Math.abs(offset - this.median) > BROKEN_MS) {
      if (++this.outliers < BROKEN_COUNT) return;
      this.offsets = [];
    }
    this.outliers = 0;
    this.offsets.push(offset);
    if (this.offsets.length > WINDOW) this.offsets.shift();
    const sorted = [...this.offsets].sort((a, b) => a - b);
    this.median = sorted[sorted.length >> 1]!;
  }

  reset(): void {
    this.offsets = [];
    this.outliers = 0;
    this.median = null;
  }

  get ready(): boolean {
    return this.median !== null;
  }

  /** perfMs に聞こえるようにするには、音声時計のいつに予約すればよいか */
  toContextMs(perfMs: number): number {
    return perfMs + (this.median ?? 0);
  }
}
