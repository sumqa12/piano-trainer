const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const BLACK = new Set([1, 3, 6, 8, 10]);
/** 黒鍵の中心と、左隣の白鍵の右端とのずれ（白鍵の幅を1とする）。 */
const BLACK_OFFSET: Record<number, number> = { 1: -0.1, 3: 0.1, 6: -0.13, 8: 0, 10: 0.13 };
const BLACK_WIDTH = 0.6;

export interface KeyBox {
  midi: number;
  black: boolean;
  /** 左端と幅。単位は白鍵1つの幅。 */
  x: number;
  width: number;
}

export const isBlack = (midi: number) => BLACK.has(midi % 12);
export const noteName = (midi: number) => `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;

/** 鍵盤の実際の配置。白鍵を先に、黒鍵を後に並べる（重ね順のため）。 */
export function keyLayout(lowest: number, highest: number): { keys: KeyBox[]; whites: number } {
  const white: KeyBox[] = [];
  const black: KeyBox[] = [];
  for (let midi = lowest; midi <= highest; midi++) {
    if (isBlack(midi)) {
      const center = white.length + BLACK_OFFSET[midi % 12]!;
      black.push({ midi, black: true, x: center - BLACK_WIDTH / 2, width: BLACK_WIDTH });
    } else {
      white.push({ midi, black: false, x: white.length, width: 1 });
    }
  }
  return { keys: [...white, ...black], whites: white.length };
}
