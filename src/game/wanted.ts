export type WantedStars = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type WantedSettings = {
  calmAfterMs: number;      // time since last crime
  escapeDistancePx: number; // far enough from all law units
  escapeAfterMs: number;    // time staying far enough
  decayStepMs: number;      // step down 1 star every N ms
};

const clampStars = (v: number): WantedStars => {
  if (v <= 0) return 0;
  if (v >= 6) return 6;
  return v as WantedStars;
};

export class WantedSystem {
  stars: WantedStars = 0;

  // At 1–3 stars, law only shoots if the player attacked law.
  aggressiveToLaw = false;

  private copKillsTowardNextStar = 0;
  private lastCrimeMs = 0;
  private lastNearLawMs = 0;
  private nextDecayMs = 0;

  constructor(readonly settings: WantedSettings) {}

  get wanted(): boolean {
    return this.stars > 0;
  }

  markCrime(nowMs: number): void {
    this.lastCrimeMs = nowMs;
    this.lastNearLawMs = nowMs;
    this.nextDecayMs = nowMs + this.settings.decayStepMs;
  }

  addStars(nowMs: number, amount: number): void {
    if (amount <= 0) {
      this.markCrime(nowMs);
      return;
    }
    this.stars = clampStars(this.stars + amount);
    this.markCrime(nowMs);
  }

  onPedKilled(nowMs: number): void {
    // Prototype rule (requested): killing pedestrians increases stars.
    this.addStars(nowMs, 1);
  }

  onLawAttacked(nowMs: number): void {
    this.aggressiveToLaw = true;
    if (this.stars === 0) this.addStars(nowMs, 1);
    else this.markCrime(nowMs);
  }

  onCopKilled(nowMs: number): void {
    this.aggressiveToLaw = true;
    if (this.stars === 0) this.addStars(nowMs, 1);
    else this.markCrime(nowMs);

    this.copKillsTowardNextStar += 1;
    if (this.copKillsTowardNextStar >= 2) {
      this.copKillsTowardNextStar -= 2;
      this.addStars(nowMs, 1);
    }
  }

  update(nowMs: number, nearLaw: boolean): boolean {
    if (!this.wanted) return false;

    if (nearLaw) this.lastNearLawMs = nowMs;

    const calm = nowMs - this.lastCrimeMs >= this.settings.calmAfterMs;
    const escaped = nowMs - this.lastNearLawMs >= this.settings.escapeAfterMs;
    if (!calm || !escaped) return false;
    if (nowMs < this.nextDecayMs) return false;

    const before = this.stars;
    this.stars = clampStars(this.stars - 1);
    this.nextDecayMs = nowMs + this.settings.decayStepMs;
    if (this.stars === 0) {
      this.aggressiveToLaw = false;
      this.copKillsTowardNextStar = 0;
    }
    return this.stars !== before;
  }

  reset(): void {
    this.stars = 0;
    this.aggressiveToLaw = false;
    this.copKillsTowardNextStar = 0;
    this.lastCrimeMs = 0;
    this.lastNearLawMs = 0;
    this.nextDecayMs = 0;
  }
}
