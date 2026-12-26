interface Bucket {
  failures: number;
  resetAt: number;
}

/** 登录失败的简单内存限速（单实例适用）。 */
export class LoginRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly maxFailures = 5,
    private readonly windowMs = 60_000,
  ) {}

  isBlocked(key: string, now = Date.now()): boolean {
    const bucket = this.buckets.get(key);
    if (!bucket) {
      return false;
    }
    if (now >= bucket.resetAt) {
      this.buckets.delete(key);
      return false;
    }
    return bucket.failures >= this.maxFailures;
  }

  recordFailure(key: string, now = Date.now()): void {
    const bucket = this.buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      this.buckets.set(key, { failures: 1, resetAt: now + this.windowMs });
      return;
    }
    bucket.failures += 1;
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }
}
