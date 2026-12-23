export class Emitter<T> {
  private readonly callbacks = new Set<(value: T) => void>();

  on(cb: (value: T) => void): () => void {
    this.callbacks.add(cb);
    return () => void this.callbacks.delete(cb);
  }

  emit(value: T): void {
    for (const cb of [...this.callbacks]) cb(value);
  }
}
