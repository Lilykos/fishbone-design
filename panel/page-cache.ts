// The pages the panel fetched (design covers, the checklist's board previews), kept so a redraw never asks for one
// twice. Least recently used first out, at most `maxEntries` of them and at most `maxChars` together once loaded
// (RR2-2): a page can be tens of megabytes, so a count alone does not bound what the panel holds.

export class PageCache<T> {
  private readonly entries = new Map<string, { value: Promise<T | null>; size: number }>();
  private total = 0;

  constructor(private readonly options: { maxEntries: number; maxChars: number; sizeOf: (value: T) => number }) {}

  /** What the loaded pages hold together, in characters. */
  get chars(): number {
    return this.total;
  }

  /** The page under `key`, loaded with `load` when it isn't kept. A load that fails or comes back empty is forgotten, so the next asks again. */
  get(key: string, load: () => Promise<T | null>): Promise<T | null> {
    const known = this.entries.get(key);
    if (known) {
      this.entries.delete(key);
      this.entries.set(key, known);
      return known.value;
    }
    const value = load();
    const entry = { value, size: 0 };
    this.entries.set(key, entry);
    this.trim(key);
    value.then(
      (found) => {
        if (this.entries.get(key) !== entry) return;
        if (found === null) {
          this.delete(key);
          return;
        }
        entry.size = this.options.sizeOf(found);
        this.total += entry.size;
        this.trim(key);
      },
      () => {
        if (this.entries.get(key) === entry) this.delete(key);
      },
    );
    return value;
  }

  /** Drops every page whose key is not in `live` (designs that are gone or changed since). */
  keep(live: ReadonlySet<string>): void {
    for (const key of [...this.entries.keys()]) if (!live.has(key)) this.delete(key);
  }

  private delete(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.total -= entry.size;
    this.entries.delete(key);
  }

  /** Least recently used first out until both limits hold; `newest` stays, even alone over the budget. */
  private trim(newest: string): void {
    for (const key of [...this.entries.keys()]) {
      if (this.entries.size <= this.options.maxEntries && this.total <= this.options.maxChars) break;
      if (key !== newest) this.delete(key);
    }
  }
}
