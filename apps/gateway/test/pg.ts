import postgres, { type Sql } from 'postgres';
import { readFile, readdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

const MIGRATIONS = new URL('../../../infra/supabase/migrations/', import.meta.url);

export const testDatabaseUrl = (): string => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set');
  return url;
};

const withDatabase = (url: string, name: string): string => {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
};

export const withUser = (url: string, user: string, password: string): string => {
  const parsed = new URL(url);
  parsed.username = user;
  parsed.password = password;
  return parsed.toString();
};

export const setupTestDb = async (): Promise<{ url: string; sql: Sql; teardown(): Promise<void> }> => {
  const adminUrl = testDatabaseUrl();
  const name = `libertino_test_${randomBytes(4).toString('hex')}`;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${name}`);

  const url = withDatabase(adminUrl, name);
  const sql = postgres(url, { max: 2, onnotice: () => {} });
  await sql.unsafe(`
    create schema if not exists auth;
    create table auth.users (id uuid primary key);
    create or replace function auth.uid() returns uuid language sql stable as 'select null::uuid';
    do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    end $$;
  `);
  // Every migration, in name order, as apply.sh runs them on the server.
  const files = (await readdir(MIGRATIONS)).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) await sql.unsafe(await readFile(new URL(file, MIGRATIONS), 'utf8'));

  return {
    url,
    sql,
    async teardown() {
      await sql.end();
      await admin.unsafe(`drop database if exists ${name} with (force)`);
      await admin.end();
    },
  };
};
