-- Scribe accounts (email and password through Better Auth). They live in their own schema, apart from the
-- chat's Clerk users in public. No table here holds visit audio, transcripts or notes: those stay in the browser.
-- Sessions keep no IP address or user agent: the gateway blanks both before a session is saved.

create schema if not exists scribe;
revoke all on schema scribe from public;

create table scribe."user" (
  "id" uuid default pg_catalog.gen_random_uuid() not null primary key,
  "name" text not null,
  "email" text not null unique,
  "emailVerified" boolean not null,
  "image" text,
  "createdAt" timestamptz default current_timestamp not null,
  "updatedAt" timestamptz default current_timestamp not null,
  "specialty" text,
  "noteStyle" text
);

create table scribe."session" (
  "id" uuid default pg_catalog.gen_random_uuid() not null primary key,
  "expiresAt" timestamptz not null,
  "token" text not null unique,
  "createdAt" timestamptz default current_timestamp not null,
  "updatedAt" timestamptz not null,
  "ipAddress" text,
  "userAgent" text,
  "userId" uuid not null references scribe."user" ("id") on delete cascade
);

create table scribe."account" (
  "id" uuid default pg_catalog.gen_random_uuid() not null primary key,
  "accountId" text not null,
  "providerId" text not null,
  "userId" uuid not null references scribe."user" ("id") on delete cascade,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  "scope" text,
  "password" text,
  "createdAt" timestamptz default current_timestamp not null,
  "updatedAt" timestamptz not null
);

create table scribe."verification" (
  "id" uuid default pg_catalog.gen_random_uuid() not null primary key,
  "identifier" text not null,
  "value" text not null,
  "expiresAt" timestamptz not null,
  "createdAt" timestamptz default current_timestamp not null,
  "updatedAt" timestamptz default current_timestamp not null
);

create index "session_userId_idx" on scribe."session" ("userId");
create index "account_userId_idx" on scribe."account" ("userId");
create index "verification_identifier_idx" on scribe."verification" ("identifier");

-- The gateway runs Better Auth, so its role reads and writes these four tables and nothing else in the schema.
grant usage on schema scribe to libertino_gateway;
grant select, insert, update, delete on scribe."user", scribe."session", scribe."account", scribe."verification"
  to libertino_gateway;
