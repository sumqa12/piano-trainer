/** 採点と合否のしきい値は、すべてここに置く。変えたら RULES_VERSION を上げる。 */
export const RULES_VERSION = 1;

/** 打鍵を受け付ける、前後の時間。練習速度を変えても広げない */
export const WINDOW_MS = 150;
/** この時間以内なら、その等級になる */
export const GRADE_MS = { perfect: 40, good: 90 } as const;
export const GRADE_WEIGHT = { perfect: 1, good: 0.8, ok: 0.5 } as const;
/** 音が合っているだけで得られる割合。残りはタイミングで決まる */
export const NOTE_SHARE = 0.7;

/** 自動加速: ループでこの点以上を続けて取ったら、速度を1段上げる */
export const SPEED_UP = { score: 85, streak: 2 } as const;

/** 最終課題・演奏の合格条件。hitRate は右手と左手のそれぞれに求める */
export const FINAL_PLAY = { speed: 1, total: 80, hitRate: 0.75 } as const;
/** 最終課題・理論の問題数と、合格に要る正解の数 */
export const FINAL_THEORY = { count: 10, pass: 8 } as const;
