/**
 * Deterministic timeline scheduler driven by a unified frame clock (`requestAnimationFrame`
 * in browsers, manual `tick(dtMs)` in headless tests).
 * Supports `timeScale`, visibility-change pause/resume, cancellation, and immediate `settle()`.
 */

interface IScheduledTask {
  id: string;
  remainingMs: number;
  onComplete: () => void;
  cancelled: boolean;
}

export class TimelineScheduler {
  private tasks = new Map<string, IScheduledTask>();
  private timeScale = 1;
  private paused = false;
  private rafId: number | null = null;
  private lastTimestamp: number | null = null;
  private visibilityBound = false;
  private readonly handleVisibilityChange = () => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      this.pause();
    } else {
      this.resume();
    }
  };

  public getTimeScale(): number {
    return this.timeScale;
  }

  public setTimeScale(scale: number): void {
    this.timeScale = Math.max(0, Number.isFinite(scale) ? scale : 1);
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public pause(): void {
    this.paused = true;
    this.lastTimestamp = null;
  }

  public resume(): void {
    this.paused = false;
    this.lastTimestamp = null;
    this.ensureLoop();
  }

  public schedule(id: string, durationMs: number, onComplete: () => void): void {
    const existing = this.tasks.get(id);
    if (existing) {
      existing.cancelled = true;
    }
    const clamped = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
    const task: IScheduledTask = {
      id,
      remainingMs: clamped,
      onComplete,
      cancelled: false,
    };
    this.tasks.set(id, task);
    this.bindVisibilityListener();
    this.ensureLoop();
  }

  public cancel(id: string): void {
    const task = this.tasks.get(id);
    if (task) {
      task.cancelled = true;
      this.tasks.delete(id);
    }
    if (this.tasks.size === 0) {
      this.stopLoop();
    }
  }

  public has(id: string): boolean {
    return this.tasks.has(id);
  }

  public settle(id: string): boolean {
    const task = this.tasks.get(id);
    if (!task || task.cancelled) return false;
    this.tasks.delete(id);
    task.cancelled = true;
    task.onComplete();
    if (this.tasks.size === 0) {
      this.stopLoop();
    }
    return true;
  }

  public settleAll(): void {
    const snapshot = [...this.tasks.values()];
    this.tasks.clear();
    this.stopLoop();
    for (const task of snapshot) {
      if (!task.cancelled) {
        task.cancelled = true;
        task.onComplete();
      }
    }
  }

  public clear(): void {
    for (const task of this.tasks.values()) {
      task.cancelled = true;
    }
    this.tasks.clear();
    this.stopLoop();
  }

  public get activeCount(): number {
    return this.tasks.size;
  }

  /**
   * Deterministically advance all scheduled timers by `dtMs * timeScale`.
   */
  public tick(dtMs: number): void {
    if (this.paused || dtMs <= 0 || this.tasks.size === 0) return;
    const scaled = dtMs * this.timeScale;
    const due: IScheduledTask[] = [];
    for (const [id, task] of this.tasks) {
      if (task.cancelled) {
        this.tasks.delete(id);
        continue;
      }
      task.remainingMs -= scaled;
      if (task.remainingMs <= 0) {
        this.tasks.delete(id);
        due.push(task);
      }
    }
    for (const task of due) {
      if (!task.cancelled) {
        task.cancelled = true;
        task.onComplete();
      }
    }
    if (this.tasks.size === 0) {
      this.stopLoop();
    }
  }

  public dispose(): void {
    this.clear();
    if (this.visibilityBound && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      this.visibilityBound = false;
    }
  }

  private bindVisibilityListener(): void {
    if (this.visibilityBound || typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.visibilityBound = true;
  }

  private ensureLoop(): void {
    if (this.paused || this.rafId !== null || this.tasks.size === 0) return;
    if (typeof requestAnimationFrame === 'undefined') return;

    const frame = (timestamp: number) => {
      this.rafId = null;
      if (this.paused || this.tasks.size === 0) {
        this.lastTimestamp = null;
        return;
      }
      const prev = this.lastTimestamp ?? timestamp;
      this.lastTimestamp = timestamp;
      const dt = Math.min(250, Math.max(0, timestamp - prev));
      this.tick(dt);
      if (this.tasks.size > 0 && !this.paused) {
        this.rafId = requestAnimationFrame(frame);
      }
    };
    this.rafId = requestAnimationFrame(frame);
  }

  private stopLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.lastTimestamp = null;
  }
}
