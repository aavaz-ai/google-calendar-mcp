import { OAuth2Client } from 'google-auth-library';
import { calendar as createCalendarClient } from '@googleapis/calendar';
import { providerStatusOf, withProviderStatus } from '../utils/provider-error.js';

export const BROKER_BEARER_ENV = 'GOOGLE_CALENDAR_OAUTH_BEARER';
export const BROKER_ACCOUNT_ID = 'default';
export const BROKER_PROBE_TIMEOUT_MS = 10_000;

const brokerOAuthClients = new WeakSet<OAuth2Client>();

export const BROKER_ENABLED_TOOLS = [
  'list-calendars',
  'list-events',
  'search-events',
  'get-event',
  'create-event',
  'update-event',
  'delete-event',
  'get-freebusy',
  'get-current-time',
  'respond-to-event'
] as const;

export function readBrokerBearer(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(env, BROKER_BEARER_ENV)) {
    return undefined;
  }

  const bearer = env[BROKER_BEARER_ENV]?.trim();
  if (!bearer) {
    throw new Error(`${BROKER_BEARER_ENV} is present but empty`);
  }

  return bearer;
}

export function isBrokerBearerMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return Object.prototype.hasOwnProperty.call(env, BROKER_BEARER_ENV) &&
    Boolean(env[BROKER_BEARER_ENV]?.trim());
}

export function createBrokerAccount(bearer: string): Map<string, OAuth2Client> {
  const oauth2Client = new OAuth2Client();
  oauth2Client.setCredentials({ access_token: bearer });
  brokerOAuthClients.add(oauth2Client);
  return new Map([[BROKER_ACCOUNT_ID, oauth2Client]]);
}

export function isBrokerOAuthClient(oauth2Client: OAuth2Client): boolean {
  return brokerOAuthClients.has(oauth2Client);
}

export async function probeBrokerCalendarAccess(oauth2Client: OAuth2Client): Promise<void> {
  try {
    const calendar = createCalendarClient({
      version: 'v3',
      auth: oauth2Client,
      timeout: BROKER_PROBE_TIMEOUT_MS
    });
    await calendar.calendarList.list({ maxResults: 1 });
  } catch (error) {
    const status = providerStatusOf(error);
    const statusSuffix = typeof status === 'number' ? ` (HTTP ${status})` : '';
    const failure = new BrokerProbeError(
      `Broker-supplied Google Calendar token failed the calendar-list access probe${statusSuffix}`
    );
    throw status === undefined ? failure : withProviderStatus(failure, status);
  }
}

export class BrokerProbeError extends Error {}

/** Startup failed for a reason that a later attempt may not hit. */
export const TRANSIENT_STARTUP_EXIT_CODE = 2;

/**
 * 2 when the startup probe met a rate limit, a timeout, a 5xx or no answer at
 * all; 1 for refused credentials and every other startup failure.
 */
export function startupExitCode(error: unknown): number {
  if (!(error instanceof BrokerProbeError)) return 1;
  const status = providerStatusOf(error);
  return status === undefined || status === 408 || status === 429 || status >= 500
    ? TRANSIENT_STARTUP_EXIT_CODE
    : 1;
}
