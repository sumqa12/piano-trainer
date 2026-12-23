/** テスト用のWeb MIDI。単体テストとE2Eの両方で使うため、ほかのファイルに依存しない。 */
export class FakePort extends EventTarget {
  readonly type = "input";
  state = "connected";
  opened = 0;
  busy = false;
  readonly id: string;
  readonly name: string;
  constructor(id: string, name: string) {
    super();
    this.id = id;
    this.name = name;
  }
  async open() {
    if (this.busy) throw new DOMException("busy", "InvalidAccessError");
    this.opened++;
    return this;
  }
  async close() {
    return this;
  }
  send(...bytes: number[]) {
    this.sendAt(performance.now(), ...bytes);
  }
  /** 実機と同じく、処理が遅れても届いた時刻は正確に付ける。 */
  sendAt(atMs: number, ...bytes: number[]) {
    const event = new Event("midimessage");
    Object.defineProperties(event, {
      data: { value: Uint8Array.from(bytes) },
      timeStamp: { value: atMs },
    });
    this.dispatchEvent(event);
  }
}

export class FakeAccess extends EventTarget {
  readonly inputs = new Map<string, FakePort>();
  constructor(...ports: FakePort[]) {
    super();
    for (const p of ports) this.inputs.set(p.id, p);
  }
  plug(port: FakePort) {
    port.state = "connected";
    this.inputs.set(port.id, port);
    this.changed(port);
  }
  unplug(port: FakePort) {
    port.state = "disconnected";
    this.inputs.delete(port.id);
    this.changed(port);
  }
  private changed(port: FakePort) {
    this.dispatchEvent(Object.assign(new Event("statechange"), { port }));
  }
}
