# VendorSetu local operations

Use the [clean start and walkthrough](README.md#first-start) with fictional data only. Run the app and database on this computer. The app listens on `127.0.0.1`. Keep MongoDB on loopback as well. Do not open firewall ports or start a tunnel for the demo.

## Local security and storage

| Area | Behavior and operator checks |
| --- | --- |
| Secrets | `demo:init` generates random values in `.env` without printing them or replacing an existing file. The template has blank secrets. Git ignores local env files, common private key formats, generated samples, backups, uploads, logs and test results. Check with `git check-ignore -v .env server.key backups/example.archive.gz` and `git ls-files -- .env '*.key' '*.pem'`. The second command should return nothing. Git ignore rules do not affect existing history or cloud sync. |
| Credentials | Existing installs keep their password hashes. Anyone who used the former shared example password should replace that demo account before further use. On a disposable demo, back up first and reset with new local credentials. A repeated seed leaves the password unchanged. Never reuse a real password. |
| Database | Use persistent MongoDB storage. Accounts, applications, registrations, products, re-encoded product photos, schemes, reports, complaints, notifications and sessions live in MongoDB. Demo codes have expiry checks and TTL cleanup. Restrict access to the local OS user and database. The CLI outboxes can show other demo users' active codes. |
| Private uploads | File bytes live in the server account's `~/.vendorsetu/documents` directory, outside `public/`. MongoDB stores metadata and UUIDs. Preserve the same OS account and storage across restarts. Restrict the directory with Windows permissions or private Unix permissions. A repository copy alone cannot restore documents. |
| Access | The app checks ownership or current assignment before download. Image previews and thumbnails require an authorized officer. Document checks limit size, count, type and decodability. There is no malware scanning. Use the generated sample PDF. Product images follow separate visibility and consent checks. |
| HTTPS | Local development uses HTTP. In production mode the app rejects non-HTTPS requests, trusts a loopback proxy, emits HSTS, requires a session secret and sets Secure, HttpOnly, SameSite=Lax session cookies. The app itself does not terminate TLS. The production check simulates a proxy. |

If a future deployment is authorized, isolate the backend from direct clients, terminate TLS at a controlled proxy and have it overwrite incoming forwarding headers. Review the [Express proxy guidance](https://expressjs.com/en/guide/behind-proxies/). Use an approved HTTPS origin for printed QR links. Setting `PUBLIC_BASE_URL` alone cannot establish HTTPS.

### Troubleshooting

- If startup fails, check the MongoDB service, port and URI. The app waits for MongoDB before listening. A port conflict requires stopping the prior server or changing `PORT`. Avoid copying connection strings into tickets.
- `GET /health` returns 200 when MongoDB responds and 503 if unavailable. It does not test document storage. Download the fictional PDF as its owner to check the filesystem.
- A 403 can mean an expired form or wrong role. Reopen the form with the correct account. Private resources can return 404 to an unauthorized viewer. A 413 indicates oversized input. A 422 can indicate an invalid sample file or code.
- Unexpected errors return a generic response and log the error type. Keep terminal output private. If sign-in codes are unavailable, check development mode, empty SMTP values and whether the app and outbox use the same database. Request a new code after a restart.

## Backup and restore

Stop the application before copying data. Keep database and upload backups from the same point in time in a restricted, encrypted location outside the repository. Keep configuration, app version, lockfile and credentials separately. Backups can contain password hashes, documents, sessions and verification tokens. Use a fresh session secret on a recovered instance and request new codes.

### A shared local MongoDB service

Use [MongoDB Database Tools](https://www.mongodb.com/docs/database-tools/) for a database-scoped backup. These optional tools are installed separately from the npm dependencies. The example assumes the default source port. Confirm that no other application is writing to this database. On a shared OS account, the documents folder can include uploads from multiple demo copies. Protect the entire backup.

```powershell
$ErrorActionPreference = 'Stop'
$backup = Join-Path $HOME ('VendorSetu-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $backup | Out-Null
$archive = Join-Path $backup 'demo.archive.gz'
mongodump --host 127.0.0.1 --port 27017 --db vendorsetu_demo --gzip "--archive=$archive"
if ($LASTEXITCODE -ne 0) { throw 'Database backup failed' }
$docs = Join-Path $HOME '.vendorsetu/documents'
if (Test-Path -LiteralPath $docs) {
  Copy-Item -LiteralPath $docs -Destination (Join-Path $backup 'documents') -Recurse
}
```

If uploads were expected and the folder is missing, stop and locate the original server account's files. Verify the archive using a restore rehearsal. Use a **new empty local instance** on a separate port and a fresh private OS profile for the restored documents. In a new shell set `$backup` to the exact saved directory. This example assumes the empty server is already listening on 27018.

```powershell
$ErrorActionPreference = 'Stop'
$archive = Join-Path $backup 'demo.archive.gz'
$docs = Join-Path $HOME '.vendorsetu/documents'
if (Test-Path -LiteralPath $docs) { throw 'Use an empty restore profile' }
mongorestore --host 127.0.0.1 --port 27018 --gzip "--archive=$archive" --nsInclude 'vendorsetu_demo.*' --nsExclude 'vendorsetu_demo.sessions' --nsExclude 'vendorsetu_demo.logincodes' --nsExclude 'vendorsetu_demo.demosms' --stopOnError
if ($LASTEXITCODE -ne 0) { throw 'Database restore failed' }
if (Test-Path -LiteralPath (Join-Path $backup 'documents')) {
  New-Item -ItemType Directory -Path (Split-Path -Parent $docs) -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $backup 'documents') -Destination $docs -Recurse
}
```

Check the [archive options for mongodump](https://www.mongodb.com/docs/database-tools/mongodump/) and [namespace filters for mongorestore](https://www.mongodb.com/docs/database-tools/mongorestore/) when changing these commands.

### A dedicated standalone MongoDB instance

For a local instance used **only by this demo**, an offline directory copy is another option. The directory contains every database on that instance.

1. Stop the app and shut down that dedicated MongoDB instance cleanly. Confirm its process has exited. See [MongoDB backup guidance](https://www.mongodb.com/docs/manual/core/backups/).
2. Copy the complete configured MongoDB `dbPath`, including the journal, to a new private backup directory. Copy the matching `.vendorsetu/documents` folder alongside it. Keep the originals.
3. Restore those copies into a fresh data directory and a fresh server profile's `.vendorsetu/documents` folder. Start the same MongoDB version with the restored `--dbpath`, `--bind_ip 127.0.0.1` and a separate unused port. The offline copy includes old sessions and codes. Regenerate the session secret and let active codes expire before reuse.

### Verify either restore

In a clean copy set `MONGO_URI` to the restored local port and database, restore the officer email, keep SMTP blank and use a fresh session secret. Run `npm.cmd start` without running the seed or reset commands. Check health, record counts, a known application reference and status, an authorized PDF download and a signed-out denial. Keep the original storage until these checks pass.

## Mock integrations and external calls

| Feature | What the demo uses |
| --- | --- |
| Municipal registry and officer assignment | Local MongoDB records, fictional mobile numbers, sample wards, locally seeded officers and simulated decisions. No government registry lookup, identity proofing or official submission. |
| Registration and ID | Local registration numbers, demo validity dates, a PDF marked DEMO and a random QR verification URL showing status and expiry. No government-issued credential or official signature. |
| Mobile verification | Fake SMS messages in a development or test outbox. Production disables this linking flow until a provider exists. |
| Sign-in email | A private local outbox with blank SMTP settings. Configured SMTP uses a real sender. Automated delivery tests stub that sender. |
| Announcements and support | Labelled fictional posts, local officer replies, local reports and in-app notifications. No benefit checks, payments, municipal help desk or external notifications. |
| Location and directions | Fictional seeded pins. The browser can request real location after a click. Leaflet loads real OpenStreetMap tiles, and directions open Google Maps when selected. Browser tests use simulated coordinates and stub tiles. Manual search works without these services. |

## Before real municipal use

The municipality would need to authorize access and define its authoritative register, officer roles, ward and trade data, evidence requirements, review and appeal rules, expiry and revocation policies. Agree on authenticated sandbox APIs, stable identifiers, record matching, conflict resolution, retry behavior, reconciliation and audit evidence with the data owner.

Plan verified officer provisioning and identity checks, approved messaging providers, credential signing and revocation, privacy and retention review, document scanning, managed secrets, encrypted storage, monitored backups and incident response. Validate accessibility, security, failure recovery and end-to-end decisions with the municipality in a sandbox before any use of real records. These are integration planning items. This repository has no live municipal access.
