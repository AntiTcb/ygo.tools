import type { D1Database } from '@cloudflare/workers-types/index';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { expect, it } from 'vitest';
import type { ScrapedEvent } from './parse';
import { writeEvents } from './run';

const MIGRATIONS = 'migrations/event-map';

const event: ScrapedEvent = {
  id: 'e1',
  type: 'ycs',
  region: 'na',
  host: 'YCS Test',
  date: '2027-02-01',
  endDate: null,
  startTime: null,
  tzNote: null,
  formats: [],
  venue: null,
  isRemote: true,
  remoteUrl: null,
  state: null,
  country: 'United States',
  capacity: null,
  email: null,
  phone: null,
  dragonDuel: null,
  vendorInfo: null,
  sourceUrl: 'https://example.com/ycs',
};

it('saves a venue that is announced after the event was first listed', async () => {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS).sort()) sqlite.exec(readFileSync(`${MIGRATIONS}/${file}`, 'utf8'));
  // The two D1 calls writeEvents makes, on a real SQLite with the real schema.
  const db = {
    prepare: (sql: string) => ({
      bind:
        (...args: SQLInputValue[]) =>
        () =>
          sqlite.prepare(sql).run(...args),
    }),
    batch: async (statements: (() => unknown)[]) => statements.map((run) => run()),
  } as unknown as D1Database;

  await writeEvents(db, [event], '2027-01-01');
  const venue = { id: 'v1', name: 'Hall', address: '1 Main St', city: 'Lima', state: null, country: 'Peru' };
  await writeEvents(db, [{ ...event, region: 'latam', country: 'Peru', isRemote: false, venue }], '2027-01-02');

  expect({ ...sqlite.prepare('SELECT venue_id, is_remote, region FROM events').get() }).toEqual({ venue_id: 'v1', is_remote: 0, region: 'latam' });
});
