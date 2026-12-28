import { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

/** Google answers some rate limits with 403; these reasons identify them. */
const RATE_LIMIT_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded']);

/**
 * The provider's HTTP status behind an error, or undefined when the provider
 * never answered. A rate limit sent as 403 is reported as 429 so callers wait
 * and retry instead of asking the user to re-authorize.
 */
export function providerStatusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;

  const candidate = error as {
    providerStatus?: unknown;
    response?: { status?: unknown; data?: { error?: { errors?: Array<{ reason?: unknown }> } } };
    status?: unknown;
    code?: unknown;
    errors?: Array<{ statusCode?: unknown }>;
  };
  const status = [
    candidate.providerStatus,
    candidate.response?.status,
    candidate.status,
    candidate.code,
    Array.isArray(candidate.errors) ? candidate.errors[0]?.statusCode : undefined
  ].find((value): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 400 && value <= 599
  );

  const reasons = candidate.response?.data?.error?.errors;
  if (status === 403 && Array.isArray(reasons) &&
      reasons.some(item => RATE_LIMIT_REASONS.has(String(item?.reason)))) {
    return 429;
  }
  return status;
}

export function withProviderStatus<T extends Error>(error: T, providerStatus: number): T {
  return Object.assign(error, { providerStatus });
}

/** Refusals and outages that must never be folded into a successful result. */
export function isProviderRefusal(status: number | undefined): boolean {
  return status !== undefined && (status === 401 || status === 403 || status === 429 || status >= 500);
}

export function providerErrorResult(error: unknown, status: number): CallToolResult {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [
      { type: 'text', text: message },
      { type: 'text', text: JSON.stringify({ status }) }
    ],
    structuredContent: { status },
    isError: true
  };
}
