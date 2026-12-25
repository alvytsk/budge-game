# Running budge

§1.1's deployment profile: one machine on an isolated LAN, plain HTTP, one
operator. Everything below assumes that.

## First run

```bash
cp .env.example .env
# Fill in BUDGE_SECRET_KEY with a long random string:
#   openssl rand -hex 32
# Fill in BUDGE_HOST_PASSWORD with the hash of the operator's password:
#   echo -n 'the password' | docker compose run --rm --no-deps api budge hash-password
docker compose up -d
```

The console is at `http://<this machine>:8080/host`. The stage screen's
link is shown on the match's setup screen — open it on the projector.

`migrate` runs to completion before `api` starts (§10); if `api` will not
come up, read `docker compose logs migrate` first.

## Health

```bash
curl -sS http://127.0.0.1:8080/health
```

`{"status":"ok","checks":{"database":true,"storage":true}}`. A `503` names
which of the two is down.

## Backups

The `backup` service takes one backup an hour and runs one restore drill a
day, into the `backups` volume:

```
dumps/20260823T200000Z.dump    the archive
dumps/20260823T200000Z.json    the digests it references, and the schema revision
media/aa/aaaa…                 the shared blob mirror, never pruned
drills/20260823T210000Z.json   what the last drill found
```

Check the drills, not the dumps — an archive nobody has restored is a file,
not a backup:

```bash
docker compose exec backup sh -c 'cat "$(ls -1 /backups/drills/*.json | tail -1)"'
```

`"passed": true` means: the archive restored, the schema is at a revision,
every match's event log still folds through the current domain code, and
every picture the database references was mirrored. A `false` names which
of those failed.

Take one by hand:

```bash
docker compose exec backup budge backup --to /backups
docker compose exec backup budge restore-drill --from /backups
```

## Restoring for real

The drill deliberately cannot do this — it only ever writes to a scratch
database (I1). Restoring over the live one is a decision a person makes:

```bash
docker compose stop api backup
# `sh -c` on each: the variables live in the postgres container's
# environment, and an unquoted expansion here would be the host shell's
# empty string.
docker compose exec postgres sh -c 'dropdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker compose exec postgres sh -c 'createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker compose cp backup:/backups/dumps/<stamp>.dump ./restore.dump
docker compose cp ./restore.dump postgres:/tmp/restore.dump
docker compose exec postgres sh -c 'pg_restore --no-owner --no-privileges \
  -U "$POSTGRES_USER" -d "$POSTGRES_DB" /tmp/restore.dump'
docker compose start api backup
```

The pictures live in the object store, not in the dump. If MinIO's volume
is also gone, copy the mirror back into the bucket before starting `api` —
`/backups/media/<first two characters>/<digest>`, uploaded under the same
digest as its key.

## Demo match

Fill an empty system and assemble a playable match:

```bash
docker compose exec api budge seed-demo --start
```

The command is idempotent by category title: a second run does not
duplicate the library, it assembles a second match. Flags: `--board 4x3`,
`--players 3`, `--images 3`, `--start`.

It prints a console link and a stage link. Those are built from
`--public-url`, which defaults to `http://127.0.0.1:8080` — the port
`compose.yaml` publishes, i.e. the one a browser on the host can reach.
`--api` is a separate address: it is where the command sends its own HTTP
calls, and its default is where the API listens inside the container. Pass
`--public-url` when the operator's browser reaches this deployment by some
other name, e.g. `--public-url http://budge.office:8080`.

To run the same match again without assembling it from scratch, the
console has "Replay" (roster and secrets stay) and "Full reset".

## Importing real pictures

`seed-demo` fills the library with flat colours. A real theme arrives as a
zip: the archive's name is the theme, each file inside it is one picture and
its name is the answer, underscores standing in for spaces.

```
Советское_кино.zip
├── Золотой_телёнок.jpg
└── Формула_любви.jpg
```

The container cannot see the operator's disk, so the archive is copied in
first:

```bash
docker compose cp Советское_кино.zip api:/tmp/
docker compose exec api budge import-pack /tmp/Советское_кино.zip
```

Several archives in one call are fine. Flags: `--secret` imports the theme
as a secret one (§8's `is_secret`), `--title` names the theme when the
archive is not named after it (one archive only), `--api` is the address the
command sends its calls to, as in `seed-demo`.

It is idempotent, and meant to be re-run: the theme is matched by title and
each picture by its answer, so adding five files to the zip and running it
again adds five pictures. A picture switched off in the console is not
brought back by a re-import — the answer is still taken.

PNG, JPEG, GIF, WebP and AVIF are imported; anything else in the archive is
ignored, as are macOS's `__MACOSX/` resource forks. Names written in cp866
by Explorer on a Russian Windows are decoded — an archive that says nothing
about its encoding is not assumed to be UTF-8.

An upload is refused above `BUDGE_MAX_UPLOAD_BYTES` (20 MB by default); the
message names the file, and re-running after fixing the archive picks up
where it stopped.

## Changing the operator's password

```bash
echo -n 'the new password' | docker compose run --rm --no-deps api budge hash-password
```

Put the output in `.env` and `docker compose up -d api`. Existing sessions
survive: they are signed with `BUDGE_SECRET_KEY`, which has not
changed. Changing *that* invalidates every session and every stage link.

## If you are restoring a deployment older than the budge rename

Three things changed name, and none of them fails with a message that
names the rename.

**The Postgres role and database.** `compose.yaml` now asks for `budge`,
and Postgres applies `POSTGRES_USER`/`POSTGRES_DB` only when it
initialises an *empty* data directory. An existing `postgres-data` volume
still holds the old `podvinsya` role, so the API fails to authenticate.
Either keep the old values in `.env`, or rename the role and database in
place before starting:

```bash
docker compose up -d postgres
docker compose exec postgres psql -U podvinsya -d postgres \
  -c 'ALTER ROLE podvinsya RENAME TO budge' \
  -c 'ALTER DATABASE podvinsya_test RENAME TO budge'
```

**The compose project name.** It is now `budge`, so volumes are
`budge_postgres-data` and so on. A machine that ran the stack before the
rename still holds `podvinsya_postgres-data`, and no `docker compose`
command — `down -v` included — can see it. The data is not lost, but it is
stranded until you copy it across or rename the volume by hand. Check with
`docker volume ls | grep podvinsya` before assuming a fresh start is fresh.

**The media bucket.** Objects were stored in a bucket called
`podvinsya-media`, and the default
is now `budge-media`. Either set `BUDGE_S3_BUCKET=podvinsya-media` in
`.env`, or copy the objects across before starting `api`. A mismatch here
does not error — every picture simply 404s, and the game comes back
looking empty.
