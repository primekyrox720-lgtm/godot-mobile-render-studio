// Performance policy tuned for mobile GPUs (such as Motorola Moto G7 Power Adreno 506) and desktop
export const MOBILE_FPS = 30;
export const DESKTOP_FPS = 60;
export const QUALITY_SCALES = [1, 0.85, 0.72] as const;

export function renderingPolicy(mobile: boolean) {
  return {
    targetFps: mobile ? MOBILE_FPS : DESKTOP_FPS,
    maxPixelRatio: mobile ? 1.0 : 2.5,
    postScale: mobile ? 0.75 : 1.0,
  };
}

export function frameDue(now: number, last: number, fps: number): boolean {
  return now - last >= 1000 / fps - 0.5;
}

export class AdaptiveResolution {
  private tier = 0;
  private elapsed = 0;
  private count = 0;
  private intervalSum = 0;
  private costSum = 0;
  private slow = 0;
  private healthy = 0;
  private cooldown = 3;
  private trial: { tier: number; load: number } | null = null;
  private blocked = 0;
  constructor(readonly targetFps: number) {}
  get scale(): number { return QUALITY_SCALES[this.tier] ?? 1; }

  resetSamples() {
    this.elapsed = this.count = this.intervalSum = this.costSum = this.slow = this.healthy = 0;
    this.cooldown = 3;
    this.trial = null;
  }

  /** Frame intervals include GPU wait; cost is GPU query time, or CPU submission if unavailable. */
  observe(intervalMs: number, costMs: number): boolean {
    if (!Number.isFinite(intervalMs) || !Number.isFinite(costMs) || intervalMs <= 0 || costMs < 0) return false;
    this.elapsed += intervalMs;
    this.intervalSum += intervalMs;
    this.costSum += costMs;
    this.count++;
    if (this.elapsed < 1000) return false;
    const budget = 1000 / this.targetFps;
    const load = Math.max(this.intervalSum / this.count / budget, this.costSum / this.count / (budget * 0.9));
    this.elapsed = this.count = this.intervalSum = this.costSum = 0;
    if (this.blocked > 0) this.blocked--;
    if (this.cooldown > 0) { this.cooldown--; return false; }
    if (this.trial) {
      const trial = this.trial;
      this.trial = null;
      if (load > 1.15 && load > trial.load * 0.95) {
        this.tier = trial.tier;
        this.blocked = 30;
        this.cooldown = 3;
        return true;
      }
    }
    this.slow = load > 1.15 ? this.slow + 1 : 0;
    this.healthy = load <= 1.05 ? this.healthy + 1 : 0;
    if (this.slow >= 2 && this.blocked === 0 && this.tier < QUALITY_SCALES.length - 1) {
      this.trial = { tier: this.tier, load };
      this.tier++;
      this.slow = this.healthy = 0;
      this.cooldown = 2;
      return true;
    }
    if (this.healthy >= 8 && this.tier > 0) {
      this.tier--;
      this.slow = this.healthy = 0;
      this.cooldown = 3;
      return true;
    }
    return false;
  }
}
