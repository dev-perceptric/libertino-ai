-- How many notes each scribe account wrote in a month, for the Free plan's limit.
-- A count only: no audio, transcript or note text is ever stored on the server.

create table scribe.note_counts (
  user_id uuid not null references scribe."user" ("id") on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  notes integer not null default 0 check (notes >= 0),
  primary key (user_id, month)
);

grant select, insert, update on scribe.note_counts to libertino_gateway;
