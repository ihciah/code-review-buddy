/** Limits how many agents run at the same time. Whoever comes later waits in line. */
export class AgentSlots {
  private used = 0;
  private readonly waiting = new Set<() => void>();

  /** The limit may change at any time. Zero means that there is none. */
  constructor(private readonly limit: () => number) {}

  /** Does the work once there is a slot for it. Rejects if it is aborted while it waits. */
  async run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    await this.acquire(signal);
    try {
      return await work();
    } finally {
      this.used--;
      this.fill();
    }
  }

  /** Starts as much of the waiting work as the limit allows. To be called after it changed. */
  fill(): void {
    const limit = this.limit();
    for (const start of this.waiting) {
      if (limit > 0 && this.used >= limit) return;
      this.waiting.delete(start);
      this.used++;
      start();
    }
  }

  private acquire(signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const start = () => {
        signal.removeEventListener("abort", leave);
        resolve();
      };
      const leave = () => {
        this.waiting.delete(start);
        reject(signal.reason);
      };
      signal.addEventListener("abort", leave, { once: true });
      this.waiting.add(start);
      this.fill();
    });
  }
}
