import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const google = vi.hoisted(() => ({
  calendarList: { list: vi.fn(), get: vi.fn() },
  events: { get: vi.fn(), list: vi.fn() },
  freebusy: { query: vi.fn() }
}));

vi.mock('@googleapis/calendar', () => ({ calendar: () => google }));

import { GoogleCalendarMcpServer } from '../../../server.js';

const refusal = (status: number, reason?: string) => ({
  message: 'refused',
  response: { status, data: { error: { errors: reason ? [{ reason }] : [] } } }
});

const window = { timeMin: '2026-01-15T00:00:00', timeMax: '2026-01-16T00:00:00' };

const calls = [
  ['get-event', { calendarId: 'primary', eventId: 'event1' }],
  ['list-events', { calendarId: 'primary', ...window }],
  ['search-events', { calendarId: 'primary', query: 'sync', ...window }],
  ['get-freebusy', { calendars: [{ id: 'primary' }], ...window }],
  ['list-calendars', {}]
] as const;

describe('provider refusals in broker mode', () => {
  let client: Client;

  beforeEach(async () => {
    vi.stubEnv('GOOGLE_CALENDAR_OAUTH_BEARER', 'test-bearer');
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    google.calendarList.list.mockResolvedValue({ data: { items: [] } });
    google.calendarList.get.mockResolvedValue({ data: { timeZone: 'UTC' } });

    const server = new GoogleCalendarMcpServer({ transport: { type: 'stdio' } } as any);
    await server.initialize();
    client = new Client({ name: 'test', version: '0.0.0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await (server as any).server.connect(serverSide);
    await client.connect(clientSide);

    for (const method of [google.calendarList.list, google.events.get, google.events.list, google.freebusy.query]) {
      method.mockReset();
    }
  });

  afterEach(async () => {
    await client.close();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  function providerRefuses(error: unknown) {
    for (const method of [google.calendarList.list, google.events.get, google.events.list, google.freebusy.query]) {
      method.mockRejectedValue(error);
    }
  }

  describe.each([401, 403, 429, 503])('HTTP %i', (status) => {
    it.each(calls)('%s returns isError with the status', async (name, args) => {
      providerRefuses(refusal(status));

      const result = await client.callTool({ name, arguments: args });

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toEqual({ status });
    });
  });

  it('reports a rate limit that Google sends as 403 as 429', async () => {
    providerRefuses(refusal(403, 'userRateLimitExceeded'));

    const result = await client.callTool({ name: 'get-event', arguments: calls[0][1] });

    expect(result.structuredContent).toEqual({ status: 429 });
  });

  it('does not set isError on a successful response', async () => {
    google.events.list.mockResolvedValue({ data: { items: [] } });

    const result = await client.callTool({ name: 'list-events', arguments: calls[1][1] });

    expect(result.isError).toBeUndefined();
  });
});
