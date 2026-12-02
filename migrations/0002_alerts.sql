create table if not exists alert_keys (
  id smallint primary key,
  public_key text not null,
  private_key text not null
);

create table if not exists alert_devices (
  endpoint text primary key,
  p256dh text not null,
  auth_secret text not null,
  settings_json text not null,
  journal_json text not null default '[]',
  welcomed boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists alert_sent (
  endpoint text not null,
  signal_id text not null,
  sent_at timestamptz not null default now(),
  primary key (endpoint, signal_id)
);

create index if not exists alert_sent_sent_at_idx on alert_sent (sent_at);
