const sensitiveKey =
  /^(?:password|passwd|secret|clientSecret|token|accessToken|refreshToken|api[_-]?key|authorization|cookie|set-cookie|privateKey)$/i;
export function redactSensitiveText(value: string, literals?: readonly string[]): string {
  if (value.length > 1000000) return '[REDACTED_OVERSIZE]';
  let configured = literals;
  if (configured === undefined) {
    try {
      const parsed: unknown = JSON.parse(process.env['PII_REDACTION_LITERALS_JSON'] ?? '[]');
      if (
        !Array.isArray(parsed) ||
        parsed.length > 100 ||
        parsed.some((v) => typeof v !== 'string' || v.length < 3 || v.length > 1024)
      )
        throw new Error();
      configured = parsed as string[];
    } catch {
      return '[REDACTION_CONFIGURATION_INVALID]';
    }
  }
  let result = value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\bnexus_live_[A-Za-z0-9_-]{43}\b/g, '[REDACTED_API_KEY]')
    .replace(
      /(["']?(?:password|secret|clientSecret|accessToken|refreshToken|api[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
      '$1[REDACTED]'
    )
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED_EMAIL]')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED_SSN]')
    .replace(/\+\d[\d ().-]{7,22}\d/g, '[REDACTED_PHONE]')
    .replace(/\(\d{3}\) ?\d{3}-\d{4}/g, '[REDACTED_PHONE]');
  for (const literal of configured) result = result.split(literal).join('[REDACTED_CONFIGURED]');
  return result;
}
export function redactSensitive(value: unknown): unknown {
  const seen = new WeakSet<object>();
  let nodes = 0;
  const visit = (item: unknown, depth: number): unknown => {
    if (++nodes > 10000 || depth > 20) return '[REDACTED_LIMIT]';
    if (typeof item === 'string') return redactSensitiveText(item);
    if (typeof item !== 'object' || item === null) return item;
    if (seen.has(item)) return '[CIRCULAR]';
    seen.add(item);
    if (Array.isArray(item)) return item.map((entry) => visit(entry, depth + 1));
    const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [key, entry] of Object.entries(item))
      result[key] = sensitiveKey.test(key) ? '[REDACTED]' : visit(entry, depth + 1);
    return result;
  };
  return visit(value, 0);
}
export function safeLogJson(value: unknown): string {
  return JSON.stringify(redactSensitive(value)) ?? 'null';
}
