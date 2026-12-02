# Deploy on a VPS with Docker (closed to the internet)

The portal, its copy of the HIS records and the sync worker, in Docker. Nothing is reachable from the internet:
people open it through an SSH tunnel.

| Container | Port on the VPS's own `127.0.0.1` | What it is |
|---|---|---|
| `frontend` | **1005** | What people open (nginx, passes everything to the backend) |
| `api` | **2005** | Backend and web app |
| `mongo` | **3005** | The copy (password required) |
| `worker` | none | Keeps the copy within about 10 minutes of HIS |

> **Keep every port on `127.0.0.1`.** Sign-in is by UHID alone, so anyone who can open the portal can open any
> patient's records. Docker's published ports bypass `ufw`: changing a line to `"1005:8080"` would put every
> patient's records on the internet, whatever the firewall says.

> **On a VPS that also runs a website:** never point its nginx, Traefik or other proxy at ports 1005 or 2005, never
> join its Docker networks to this one, and run every command below from `/docker/aph-portal`.

> **No backups yet.** Until HIS is closed, the copy can be rebuilt from HIS in a few nights. After that it cannot.

## 1. What the VPS needs

- 2 vCPU, 4 GB RAM (8 GB is better), 50 GB disk, in India if possible; Docker with Compose.
- Outgoing access to HIS, PACS Connect and the report service.
- Encrypted disk if the provider offers it.

```bash
docker compose version          # any v2 or later
free -h && df -h /              # memory and disk left beside anything else on the VPS
sudo ss -ltnp | grep -E ':(1005|2005|3005) '   # must print nothing: the ports are free
```

## 2. Get the code

```bash
sudo git clone https://github.com/Nandhu-Mapims/patient_portal.git /docker/aph-portal
sudo chown -R $USER /docker/aph-portal
cd /docker/aph-portal
```

## 3. Settings: two files, never committed

**`/docker/aph-portal/.env`** (Docker):

```bash
cp .env.example .env
sed -i "s/^MONGO_ROOT_PASSWORD=.*/MONGO_ROOT_PASSWORD=$(openssl rand -hex 24)/; s/^MONGO_APP_PASSWORD=.*/MONGO_APP_PASSWORD=$(openssl rand -hex 24)/" .env
chmod 600 .env
nano .env        # set VITE_HOSPITAL_SITE_URL; MONGO_CACHE_GB=2 on an 8 GB VPS
```

Do not change the passwords after the first start: MongoDB sets them once, when its volume is created.

**`/docker/aph-portal/server/.env`** (portal): copy it from the development PC over SSH, then change these lines.

```bash
# On the PC:
scp c:/SOLAIRAM/APH-Patient-Portal/server/.env <user>@<vps>:/docker/aph-portal/server/.env
# On the VPS:
cd /docker/aph-portal
sed -i '/^DATA_SOURCE/d; /^JWT_SECRET=/d; /^COOKIE_SECURE=/d' server/.env
printf '\nDATA_SOURCE=live\nCOOKIE_SECURE=false\nJWT_SECRET=%s\n' "$(openssl rand -hex 48)" >> server/.env
sudo chown 1000:1000 server/.env && sudo chmod 600 server/.env     # 1000 = the user inside the containers
```

- `HIS_URL`, `HIS_CONN`, `REPORTS_API_URL` and `PACS_API_URL` must be set; the code has no defaults.
- `MONGO_URI` and `PORT` in this file are ignored: Docker sets them.
- `COOKIE_SECURE=false` because the tunnel is `http://localhost`; SSH does the encryption.

## 4. Build and start (the worker before the first copy)

```bash
docker compose build api
docker compose up -d
docker compose ps                       # api and mongo healthy, frontend and worker running
docker compose logs worker | tail -3    # wait for "[worker] scan: watermarks set for 30 tables (first run)"
```

**Check that it is closed.** From any other computer, all three must fail:

```bash
curl -m 5 http://<vps-address>:1005 ; curl -m 5 http://<vps-address>:2005 ; nc -zv -w 5 <vps-address> 3005
```

## 5. Open it

On your PC, keep this running, then open **http://localhost:1005**:

```bash
ssh -N -L 1005:127.0.0.1:1005 <user>@<vps>
```

At this point pages read live HIS, and the copy is empty.

## 6. First full copy: at night

Allow two or three nights (the first 9-hour night did 3 of 14 modules). Start it in the evening. It stops at 06:00 India time and continues the next
evening if it is run again. The worker and the copy together make up to 8 HIS queries at a time, so do not run it in
working hours.

```bash
docker compose run -d --no-deps --name aph-backfill worker node --env-file=/run/portal.env src/sync/cli.js backfill all --until 06:00
docker logs -f aph-backfill             # Ctrl+C only stops watching
```

In the morning:

```bash
docker compose exec worker node --env-file=/run/portal.env src/sync/cli.js status     # every backfill "done"
docker compose exec worker node --env-file=/run/portal.env src/sync/cli.js health     # OK
docker rm aph-backfill
```

## 7. Check the copy, then read from it

In the evening (it reads HIS heavily):

```bash
docker compose exec worker node --env-file=/run/portal.env src/sync/compare.js --sample 300
```

Every check should say MATCH. A few records that changed while it ran are normal; the same mismatch twice is not.
Then:

```bash
sudo sed -i 's/^DATA_SOURCE=.*/DATA_SOURCE=store+live/' server/.env
docker compose up -d --force-recreate api
```

To go back: `DATA_SOURCE=live` and the same command.

## 8. Day to day

| Task | Command in `/docker/aph-portal` |
|---|---|
| Is the copy current? | `docker compose exec worker node --env-file=/run/portal.env src/sync/cli.js health` |
| Worker log | `docker compose logs -f --tail 50 worker` |
| Stop / start everything | `docker compose stop` / `docker compose up -d` |
| New version of the code | `git pull && docker compose build api && docker compose up -d` |
| After changing `server/.env` | `docker compose up -d --force-recreate api worker` |
| Open the database | `docker compose exec mongo mongosh -u admin -p --authenticationDatabase admin aph_portal` |

- **Never run `docker compose down -v`:** `-v` deletes the whole copy.
- **Weekly full refresh:** Sunday 22:00 to 06:00, by itself. It reads every patient again.
- **Alerts:** set `SYNC_ALERT_WEBHOOK_URL` in `server/.env` (see `docs/vps-runbook.md`, step 8).

## Monitor page

`/monitor` (through the tunnel: http://localhost:1005/monitor) shows when the copy last synced with HIS, the queue,
the weekly refresh, record counts and disk use, and has the **HIS switch**. Switched off, no part of the portal
queries HIS: pages show only the copy, the worker pauses (no alerts), and the current admission shows as unavailable.
Switched on, the worker catches up. It is for IT only and has its own password:

```bash
printf '\nMONITOR_PASSWORD=%s\n' "$(openssl rand -base64 18 | tr -d '/+=')" >> server/.env
grep ^MONITOR_PASSWORD server/.env      # note it down, then:
docker compose up -d --force-recreate api
```

Without `MONITOR_PASSWORD` the page and its API do not exist. Changing it signs everyone out of the monitor.

## If something is wrong

| What you see | What to do |
|---|---|
| `set it in .env` on start | `.env` is missing, or a password is empty (step 3) |
| `api` restarts; `permission denied` or `not found` for `/run/portal.env` | `sudo chown 1000:1000 server/.env` |
| `api` restarts with `Missing required environment variable JWT_SECRET` | Step 3 |
| `localhost:1005` does not open | Is the SSH tunnel running? Then `docker compose ps` |
| `HIS_URL is not set`, or pages say records are unavailable | Check `HIS_URL` in `server/.env`; can the VPS reach it? |
| `unable to prepare context` or `pull access denied for aph-portal` | Run `docker compose build api` first |
