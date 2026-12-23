export type MidiMessage =
  | { type: "on"; midi: number; velocity: number; channel: number }
  | { type: "off"; midi: number; channel: number }
  | { type: "pedal"; value: number; channel: number }
  | { type: "activeSensing" }
  | { type: "reset" };

const SUSTAIN = 64;

/** MIDI 1.0のメッセージ1つを読む。使わないものは null。 */
export function parseMidi(data: ArrayLike<number>): MidiMessage | null {
  const status = data[0] ?? 0;
  if (status === 0xfe) return { type: "activeSensing" };
  if (status === 0xff) return { type: "reset" };

  const channel = (status & 0x0f) + 1;
  const first = data[1] ?? 0;
  const second = data[2] ?? 0;
  switch (status & 0xf0) {
    case 0x90:
      return second > 0
        ? { type: "on", midi: first, velocity: second, channel }
        : { type: "off", midi: first, channel };
    case 0x80:
      return { type: "off", midi: first, channel };
    case 0xb0:
      return first === SUSTAIN ? { type: "pedal", value: second, channel } : null;
    default:
      return null;
  }
}
