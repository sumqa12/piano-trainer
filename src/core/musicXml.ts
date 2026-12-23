import {
  measureTicks,
  type Pitch,
  type Score,
  type ScoreMeasure,
  type ScoreNote,
  TICKS_PER_BEAT,
  type TimeSignature,
} from "./notation.ts";
import type { Hand } from "./types.ts";

const TYPE_NAMES: Record<number, string> = {
  1: "whole",
  2: "half",
  4: "quarter",
  8: "eighth",
  16: "16th",
  32: "32nd",
};
const ACCIDENTALS = ["flat-flat", "flat", "natural", "sharp", "double-sharp"];
const SHARPS = "FCGDAEB";

/** コードネームの種類。[MusicXMLの種類, 表示] */
const CHORD_KINDS: Record<string, [kind: string, text: string]> = {
  "": ["major", ""],
  m: ["minor", "m"],
  "6": ["major-sixth", "6"],
  "7": ["dominant", "7"],
  maj7: ["major-seventh", "maj7"],
  m7: ["minor-seventh", "m7"],
  m7b5: ["half-diminished", "m7♭5"],
  dim: ["diminished", "dim"],
  dim7: ["diminished-seventh", "dim7"],
  aug: ["augmented", "aug"],
  sus4: ["suspended-fourth", "sus4"],
  add9: ["major", "add9"],
};

const escapeXml = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** 高さと綴りをまとめた番号。タイの相手を探すのに使う。 */
const spelling = (p: Pitch) => p.octave * 100 + "CDEFGAB".indexOf(p.step) * 10 + p.alter;

/** ピアノの大譜表のMusicXMLを作る。音符には一意のIDを付ける。 */
export function toMusicXml(score: Score, { title, tempo }: { title: string; tempo: number }): string {
  const hasPickup = score.measures[0]?.beats !== undefined;
  /** 前の音からタイで来る音。キーは手と声部 */
  const ties = new Map<string, Set<number>>();
  let time = score.time;
  let fifths = score.fifths;

  const measures = score.measures.map((measure, index) => {
    time = measure.time ?? time;
    fifths = measure.fifths ?? fifths;
    const number = index + (hasPickup ? 0 : 1);
    const length = measureTicks(time, measure.beats);
    const parts = [
      leftBarline(measure),
      attributes(measure, index === 0, fifths, time, score.hideTime),
      tempoMark(index === 0 ? (measure.tempo ?? tempo) : measure.tempo),
      ...measure.chords.map((c, i) =>
        c ? harmony(c, Math.round((length * i) / measure.chords.length)) : "",
      ),
    ];

    for (const hand of ["R", "L"] as const) {
      const staff = hand === "R" ? 1 : 2;
      const voices = measure.voices[hand];
      if (hand === "L") parts.push(backup(length));
      if (voices.length === 0) parts.push(measureRest(length, staff));
      const signs = accidentals(voices, fifths, (v) => ties.get(`${hand}${v}`));
      voices.forEach((notes, v) => {
        if (v > 0) parts.push(backup(length));
        const key = `${hand}${v}`;
        // 弱起の小節は、拍子の後ろ側に寄せて連桁を決める
        const beams = beamsOf(notes, time, index === 0 ? measureTicks(time) - length : 0);
        notes.forEach((note, n) => {
          const incoming = note.grace ? undefined : ties.get(key);
          const outgoing = note.tie ? tiedPitches(score, index, hand, v, n) : undefined;
          const common = { staff, voice: (staff - 1) * 4 + v + 1 };
          if (note.pitches.length === 0) parts.push(noteXml(note, { ...common, beams: [] }));
          note.pitches.forEach((pitch, p) => {
            const member = note.pitches.length > 1 ? String.fromCharCode(97 + p) : "";
            parts.push(
              noteXml(note, {
                ...common,
                pitch,
                id: `m${number}${hand}${v + 1}-${n + 1}${member}`,
                inChord: p > 0,
                accidental: signs.get(pitch),
                beams: p === 0 ? beams[n]! : [],
                tieStop: incoming?.has(spelling(pitch)),
                tieStart: outgoing?.has(spelling(pitch)),
              }),
            );
          });
          if (note.grace) return;
          if (outgoing) ties.set(key, outgoing);
          else ties.delete(key);
        });
      });
    }
    parts.push(rightBarline(measure, score.measures[index + 1]));
    const implicit = index === 0 && hasPickup ? ' implicit="yes"' : "";
    return `<measure number="${number}"${implicit}>\n${parts.filter(Boolean).join("\n")}\n</measure>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
<work><work-title>${escapeXml(title)}</work-title></work>
<part-list><score-part id="P1"><part-name print-object="no">Piano</part-name></score-part></part-list>
<part id="P1">
${measures.join("\n")}
</part>
</score-partwise>
`;
}

const backup = (length: number) => `<backup><duration>${length}</duration></backup>`;
const measureRest = (length: number, staff: number) =>
  `<note><rest measure="yes"/><duration>${length}</duration><voice>${(staff - 1) * 4 + 1}</voice><staff>${staff}</staff></note>`;

function leftBarline({ repeat, ending }: ScoreMeasure): string {
  const starts = repeat === "start" || repeat === "both";
  if (!starts && !ending) return "";
  return (
    `<barline location="left">${ending ? `<ending number="${ending}" type="start"/>` : ""}` +
    `${starts ? '<repeat direction="forward"/>' : ""}</barline>`
  );
}

function rightBarline({ repeat, ending }: ScoreMeasure, next: ScoreMeasure | undefined): string {
  const ends = repeat === "end" || repeat === "both";
  const style = next ? "" : "<bar-style>light-heavy</bar-style>";
  if (!ends && !ending && !style) return "";
  return (
    `<barline location="right">${style}${ending ? `<ending number="${ending}" type="stop"/>` : ""}` +
    `${ends ? '<repeat direction="backward"/>' : ""}</barline>`
  );
}

function attributes(
  measure: ScoreMeasure,
  first: boolean,
  fifths: number,
  time: TimeSignature,
  hideTime = false,
): string {
  const key = `<key><fifths>${fifths}</fifths></key>`;
  const meter = `<time${hideTime ? ' print-object="no"' : ""}><beats>${time.beats}</beats><beat-type>${time.unit}</beat-type></time>`;
  if (first) {
    return (
      `<attributes><divisions>${TICKS_PER_BEAT}</divisions>${key}${meter}<staves>2</staves>` +
      '<clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>'
    );
  }
  const changes = (measure.fifths === undefined ? "" : key) + (measure.time ? meter : "");
  return changes && `<attributes>${changes}</attributes>`;
}

const tempoMark = (bpm: number | undefined) =>
  bpm
    ? '<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>' +
      `<per-minute>${bpm}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${bpm}"/></direction>`
    : "";

function harmony(name: string, offset: number): string {
  const m = /^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/.exec(name);
  const kind = m && CHORD_KINDS[m[3]!];
  if (!m || !kind) throw new Error(`読めないコードネームです: 「${name}」`);
  const part = (tag: string, step: string | undefined, sign: string | undefined) => {
    if (!step) return "";
    const alter = sign ? `<${tag}-alter>${sign === "#" ? 1 : -1}</${tag}-alter>` : "";
    return `<${tag}><${tag}-step>${step}</${tag}-step>${alter}</${tag}>`;
  };
  return (
    `<harmony placement="above">${part("root", m[1], m[2])}<kind text="${kind[1]}">${kind[0]}</kind>` +
    `${part("bass", m[4], m[5])}${offset ? `<offset>${offset}</offset>` : ""}<staff>1</staff></harmony>`
  );
}

function tiedPitches(score: Score, measure: number, hand: Hand, voice: number, index: number): Set<number> {
  const here = score.measures[measure]!.voices[hand][voice]!;
  const following = score.measures[measure + 1]?.voices[hand][voice] ?? [];
  const next = [...here.slice(index + 1), ...following].find((n) => !n.grace);
  const targets = new Set(next?.pitches.map(spelling));
  const tied = new Set(here[index]!.pitches.map(spelling).filter((s) => targets.has(s)));
  if (tied.size === 0) throw new Error(`${measure + 1}番目の小節 ${hand}: タイの先に同じ音がありません`);
  return tied;
}

interface NoteContext {
  staff: number;
  voice: number;
  beams: string[];
  pitch?: Pitch;
  id?: string;
  inChord?: boolean;
  accidental?: string | undefined;
  tieStop?: boolean | undefined;
  tieStart?: boolean | undefined;
}

function noteXml(note: ScoreNote, c: NoteContext): string {
  const { pitch } = c;
  const alter = pitch?.alter ? `<alter>${pitch.alter}</alter>` : "";
  const ties = (tag: string) =>
    (c.tieStop ? `<${tag} type="stop"/>` : "") + (c.tieStart ? `<${tag} type="start"/>` : "");
  const edge = note.triplet === "start" || note.triplet === "stop";
  const notations =
    ties("tied") + (edge && !c.inChord ? `<tuplet type="${note.triplet}" bracket="no"/>` : "");
  return [
    `<note${c.id ? ` id="${c.id}"` : ""}>`,
    note.grace ? '<grace slash="yes"/>' : "",
    c.inChord ? "<chord/>" : "",
    pitch ? `<pitch><step>${pitch.step}</step>${alter}<octave>${pitch.octave}</octave></pitch>` : "<rest/>",
    note.grace ? "" : `<duration>${note.ticks}</duration>`,
    ties("tie"),
    `<voice>${c.voice}</voice><type>${TYPE_NAMES[note.type]}</type>`,
    "<dot/>".repeat(note.dots),
    c.accidental ? `<accidental>${c.accidental}</accidental>` : "",
    note.triplet
      ? "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>"
      : "",
    `<staff>${c.staff}</staff>`,
    ...c.beams.map((b, i) => `<beam number="${i + 1}">${b}</beam>`),
    notations ? `<notations>${notations}</notations>` : "",
    "</note>",
  ].join("");
}

/** 調号と、同じ小節で前に出た臨時記号から、書く必要のある記号を決める。 */
function accidentals(
  voices: ScoreNote[][],
  fifths: number,
  incomingTies: (voice: number) => Set<number> | undefined,
): Map<Pitch, string> {
  const inKey = (step: string) => {
    const order = SHARPS.indexOf(step);
    return (fifths >= 0 ? order : 6 - order) < Math.abs(fifths) ? Math.sign(fifths) : 0;
  };
  const placed = voices.flatMap((notes, v) => {
    let at = 0;
    return notes.flatMap((note) => {
      const onset = at;
      at += note.ticks;
      // 前の小節からタイで来た音には、記号を付けない
      const ties = onset === 0 && !note.grace ? incomingTies(v) : undefined;
      return note.pitches.filter((p) => !ties?.has(spelling(p))).map((pitch) => ({ pitch, onset }));
    });
  });
  const current = new Map<string, number>();
  const signs = new Map<Pitch, string>();
  for (const { pitch } of placed.sort((a, b) => a.onset - b.onset)) {
    const line = `${pitch.step}${pitch.octave}`;
    if (pitch.alter === (current.get(line) ?? inKey(pitch.step))) continue;
    signs.set(pitch, ACCIDENTALS[pitch.alter + 2]!);
    current.set(line, pitch.alter);
  }
  return signs;
}

/** 拍のまとまりごとに連桁を付ける。4拍子と2拍子で8分音符が4つ続くときは2拍をまとめる。 */
function beamsOf(notes: ScoreNote[], time: TimeSignature, offset: number): string[][] {
  const compound = time.unit === 8 && time.beats % 3 === 0;
  const unit = TICKS_PER_BEAT * (compound ? 1.5 : 1);
  const half = TICKS_PER_BEAT * 2;
  const canPair = !compound && ((time.beats * 4) / time.unit) % 2 === 0;

  let at = offset;
  const placed = notes.map((note, index) => {
    const onset = at;
    at += note.ticks;
    return { note, index, onset };
  });
  const eighthsInHalf = new Map<number, number>();
  for (const { note, onset } of placed) {
    const plain = note.type === 8 && !note.dots && !note.triplet && !note.grace && note.pitches.length > 0;
    const start = Math.floor(onset / half);
    if (plain) eighthsInHalf.set(start, (eighthsInHalf.get(start) ?? 0) + 1);
  }
  const groupOf = (onset: number) => {
    const start = Math.floor(onset / half);
    return canPair && eighthsInHalf.get(start) === 4 ? `half${start}` : `beat${Math.floor(onset / unit)}`;
  };

  const beams: string[][] = notes.map(() => []);
  const finish = (run: typeof placed) => {
    if (run.length < 2) return;
    const flags = run.map((p) => Math.log2(p.note.type) - 2);
    run.forEach((p, i) => {
      for (let level = 1; level <= flags[i]!; level++) {
        const before = (flags[i - 1] ?? 0) >= level;
        const after = (flags[i + 1] ?? 0) >= level;
        const alone = i === 0 ? "forward hook" : "backward hook";
        beams[p.index]!.push(before && after ? "continue" : before ? "end" : after ? "begin" : alone);
      }
    });
  };
  let run: typeof placed = [];
  for (const p of placed) {
    if (p.note.grace) continue;
    const beamable = p.note.type >= 8 && p.note.pitches.length > 0;
    if (run.length && (!beamable || groupOf(run[0]!.onset) !== groupOf(p.onset))) {
      finish(run);
      run = [];
    }
    if (beamable) run.push(p);
  }
  finish(run);
  return beams;
}
