# VPS runbook: the portal and its copy of the HIS records

How to run the patient portal on the VPS with its own copy of the HIS records. Background:
`docs/data-store-plan.md`.

**What runs:**
- **Portal API + web app** (`aph-portal-api`): what patients use.
- **Sync worker** (`aph-portal-sync`): keeps the copy within about 10 minutes of HIS.
- **MongoDB:** the copy (about 6 GB) plus the portal's own data (audit log, consent, queue).

HIS and PACS are only ever **read**. Scan reports stay live from PACS.

> **Not yet:** backups of the copy (planned later). Until they exist, the copy can be rebuilt from HIS in one
> night with the backfill. **Once HIS is closed, that is no longer possible**, so backups must be in place
> before HIS is switched off.

> **Do not open the portal to the internet yet.** Sign-in is still the development login (`AUTH_MODE=uhid`, the
> default): a UHID alone opens that patient's records. Until OTP sign-in is built, allow only the hospital
> network or a VPN to reach ports 80/443. The worker and the backfill do not need the portal to be public.

---

## 1. Server

- **Linux** (Ubuntu 22.04/24.04 or similar), **2 vCPU, 8 GB RAM, 50 GB SSD**. Use full-disk encryption if
  the provider offers it.
- **Location:** a data centre in India (patient records).
- **Software:**
  - **Node.js 22 LTS** (20.6 or later is the minimum: the services use `--env-file`).
  - **MongoDB 7.**
  - A reverse proxy with HTTPS (nginx or Caddy) in front of port 4100.
- **Network:**
  - **HIS** and **PACS Connect** must be reachable from the VPS.
  - **Firewall:** 80/443 open to the hospital network or VPN only until OTP sign-in is live (see above), then to
    the internet. MongoDB and 4100 are never open to the internet.

## 2. MongoDB, locked down

In `/etc/mongod.conf`:

```yaml
net:
  bindIp: 127.0.0.1        # never reachable from outside the VPS
security:
  authorization: enabled
```

Create an admin user, then the portal's own user (enter the passwords when asked, and keep them only in the
password manager and `.env`):

```bash
sudo systemctl restart mongod
mongosh admin --eval 'db.createUser({ user: "admin", pwd: passwordPrompt(), roles: ["root"] })'
mongosh aph_portal -u admin --authenticationDatabase admin \
  --eval 'db.createUser({ user: "aphportal", pwd: passwordPrompt(), roles: [{ role: "readWrite", db: "aph_portal" }] })'
```

## 3. The portal code

```bash
sudo useradd --system --no-create-home --home-dir /opt/aph-portal aphportal
sudo install -d -o aphportal -g aphportal -m 750 /opt/aph-portal     # empty, so the clone works
sudo -u aphportal git clone <repository> /opt/aph-portal       # or copy the release
cd /opt/aph-portal/client && sudo -u aphportal npm ci && sudo -u aphportal npm run build
cd /opt/aph-portal/server && sudo -u aphportal npm ci --omit=dev
```

**Before building the client:** `client/.env` must **not** contain `VITE_PRIVACY_GUARD=off`. That setting is
for development only.

## 4. Settings: `/opt/aph-portal/server/.env`

Owner `aphportal`, mode `600`. Start from `server/.env.example`. Values that matter here:

```ini
NODE_ENV=production
PORT=4100
COOKIE_SECURE=true
JWT_SECRET=<long random value>
MONGO_URI=mongodb://aphportal:<password>@127.0.0.1:27017/aph_portal?authSource=aph_portal
HIS_URL=...           # as now
PACS_API_URL=...      # scan reports (stay live)

# Where pages read records. Start on live HIS; switch after the backfill (step 7).
DATA_SOURCE=live

# Alerts (step 8)
SYNC_ALERT_WEBHOOK_URL=<webhook of the IT channel>
SYNC_HEALTH_TOKEN=<random value, for the uptime monitor>
# Weekly full refresh of the copy, IST night window (defaults shown)
# SYNC_REFRESH_DAY=0
# SYNC_REFRESH_START=22:00
# SYNC_REFRESH_END=06:00
```

`REPORTS_API_URL` (the report service) is only needed while pages read live HIS. With
`DATA_SOURCE=store+live`, discharge summaries and lab charts come from the copy.

## 5. Start the services: the worker first

```bash
sudo cp /opt/aph-portal/deploy/aph-portal-api.service /opt/aph-portal/deploy/aph-portal-sync.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now aph-portal-sync      # FIRST: its first scan records where HIS is
sudo systemctl enable --now aph-portal-api
journalctl -u aph-portal-sync -n 20              # "[worker] scan: watermarks set for 25 tables (first run)"
```

The worker must be running **before** the backfill. Anything added to HIS while the backfill runs is then
found by its scans. On the development PC the copy was made first, and the patients admitted in between were
exactly the mismatches the checks found.

## 6. First full copy (backfill): at night

Allow **two or three nights** for all patients (census "Zpatients" are left out). Start it in the evening. It stops by
itself at 06:00 and resumes where it stopped if run again.

```bash
sudo -u aphportal tmux new -s backfill
cd /opt/aph-portal/server
TZ=Asia/Kolkata node --env-file=.env src/sync/cli.js backfill all --until 06:00
# detach: Ctrl+B then D; come back: sudo -u aphportal tmux attach -t backfill
```

**Next morning:**

```bash
node --env-file=.env src/sync/cli.js status       # every backfill:<module> "done"; record counts
node --env-file=.env src/sync/cli.js health       # OK
```

If a module is not done, run the same `backfill all --until 06:00` the next evening. It continues.

## 7. Check the copy, then switch the pages to it

```bash
cd /opt/aph-portal/server
npm run compare -- --sample 300            # every check should say MATCH
npm run compare -- --recent 150 --queue    # the worker's latest copies; mismatches are queued for repair
```

**Reading the result:**
- A few records "newer than copy", or changed in the minutes the comparison takes, are normal.
- The same mismatch twice in a row is not. Keep the pages on live HIS and investigate first.

**Then switch** in `.env`, and restart:

```ini
DATA_SOURCE=store+live
```

```bash
sudo systemctl restart aph-portal-api
```

Pages now read the copy. A patient who isn't in it yet (just registered) is read from HIS. Above each page
patients see "Records updated <time>".

**To go back at any time:** `DATA_SOURCE=live`, then restart the API.

## 8. Alerts

- **Webhook** (`SYNC_ALERT_WEBHOOK_URL`). The portal API posts `{ "text": "APH patient portal: ..." }`:
  - when a problem starts;
  - every 6 hours while it lasts;
  - when it clears.

  Slack, Microsoft Teams and Google Chat incoming webhooks take this as it is. So do most SMS or WhatsApp
  gateways that accept a JSON webhook.
- **Test it:** `npm run sync -- health --test-alert`.

| Problem code | Meaning | First thing to check |
|---|---|---|
| `WORKER_STOPPED` | No heartbeat from the worker for 5 min | `systemctl status aph-portal-sync`, `journalctl -u aph-portal-sync -n 50` |
| `WORKER_NEVER_STARTED` | The worker has never run on this database | Start `aph-portal-sync` |
| `SCAN_STALE` | No successful change scan for 25 min | HIS reachable from the VPS? (`curl -I` the host in `HIS_URL`) |
| `SCAN_FAILING` | 3 scans in a row failed (the message says why) | HIS down or slow; the worker retries by itself |
| `QUEUE_BACKLOG` | Over 3,000 patients waiting for 30 min | HIS slow; check the worker log for errors |
| `DATABASE_DOWN` | The portal cannot reach MongoDB | `systemctl status mongod`, disk space (`df -h`) |

- **Uptime monitor** (UptimeRobot or similar). Watch:
  - `https://<portal>/api/health` (the API is up);
  - `https://<portal>/api/health/sync?token=<SYNC_HEALTH_TOKEN>` (the copy is being kept current).

  The second answers 503 with the problem codes when something is wrong. This also covers the case where
  both the API and the worker are down, when no webhook can be sent.
- Alerts and the health check carry problem codes, times and counts only, never patient data.

## 9. Day to day

| Task | Command (in `/opt/aph-portal/server`) |
|---|---|
| Is everything current? | `node --env-file=.env src/sync/cli.js health` |
| Progress, queue, record counts | `node --env-file=.env src/sync/cli.js status` |
| Worker log | `journalctl -u aph-portal-sync -f` |
| Re-copy one patient now | `node --env-file=.env src/sync/cli.js patient <UHID>` |
| Spot check against HIS, repair mismatches | `npm run compare -- --sample 300 --queue` |
| After updating the code | `npm ci`, `npm run build` (client), then `sudo systemctl restart aph-portal-sync aph-portal-api` |

- **Weekly full refresh:** Sunday 22:00–06:00 IST by default. It re-copies everything and catches edits that
  add no new row (a cancelled bill, a corrected address). Its progress shows in `status` as "weekly refresh".
- **Load on HIS:** at most 4 queries at a time **per process**. The worker and a backfill or `compare` together make 8,
  so run those at night. A daytime cycle is about 30 seconds of work every 10 minutes.

## 10. If HIS is closed

1. **Backups first** (not built yet: see the note at the top).
2. One last check that the copy is current: `health` OK, and `compare --sample 300` all MATCH.
3. In `.env`: `DATA_SOURCE=store`, then restart the API. Pages read only the copy, sign-in included.
4. Stop the worker: `sudo systemctl disable --now aph-portal-sync`.
5. "Records updated" then shows the date of the last scan, which is when the records were last current.

Scan reports still need PACS Connect. If PACS closes too, copying its final PDFs (about 20–35 GB) can be added
then.
