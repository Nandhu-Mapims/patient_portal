# Admin page (`/admin`)

For hospital administration. Opened at `/admin` on the portal's address (any letter case works). It has five sections:

| Section       | Who             | What it shows                                                                                       |
| ------------- | --------------- | --------------------------------------------------------------------------------------------------- |
| Overview      | all staff       | Hospital activity per day (OP visits, emergency, admissions, discharges, registrations, lab, scans, busiest departments) and portal use (sign-ins, active patients, pages viewed) |
| Patients      | all staff       | Search by UHID, mobile number, name or OP / IP number; the patient summary; the patient's portal, read-only |
| System health | all staff       | The same status as `/monitor`, without the HIS switch                                               |
| Audit log     | super admins    | Who did what: staff actions under their username, patient sign-ins and page views, monitor actions |
| Staff         | super admins    | Add accounts, reset passwords, disable accounts, change roles                                      |

Everything is read from the portal's copy of HIS (at most about 10 minutes behind). The admin page never queries HIS,
so it keeps working when HIS is slow or switched off on `/monitor`.

## Accounts

Each person has their own username and password. Every search, every patient summary and every "open patient's
portal" is in the audit log under their username.

- **First super admin:** made on the server (below). After that, super admins add people on the Staff page.
- A new account gets a **first password**, shown once. The person must choose their own (at least 10 characters) at
  their first sign-in; until then nothing else works.
- **Reset password** gives a new first password and signs the person out everywhere.
- **Disable** signs the person out at once. Their entries stay in the audit log. There is always at least one enabled
  super admin (the page will not disable or demote the last one).
- Sign-in is limited to 10 attempts per 15 minutes from one address. Sessions end after 30 minutes without use and
  always after 10 hours (`ADMIN_IDLE_MINUTES`, `ADMIN_MAX_HOURS` in `server/.env`).

## Patient search

| Search by     | How it matches                                                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------- |
| UHID          | Exactly.                                                                                                  |
| Mobile        | The last 10 digits, so `+91 98765 43210`, `09876543210` and `9876543210` are the same. Mobile and WhatsApp numbers both count. **Every patient registered under the number is listed** (often one family, each with their own UHID), oldest registration first, up to 200. |
| Name          | Every word typed must start a word of the name: `raj kum` finds `RAJ KUMAR S`. At least one word of 3 letters. Up to 50 results; type more to narrow down. |
| OP / IP no.   | The visit number as printed on the OP card or the admission.                                              |

Census entries (patient type 62) are never in the copy, so they are never found.

**Open patient's portal (read-only)** opens the patient's own pages in another tab, exactly as the patient sees them,
under a blue "Admin view, read-only" bar naming the staff member. Nothing can be changed there (no AI consent, no AI
analysis), the patient's "new since your last visit" markers are left as they are, every page opened is logged under
the staff username, and the view ends after 30 minutes (`ADMIN_VIEW_MINUTES`). Opening a second patient replaces the
first in the same tab. It uses the browser's patient sign-in, so do not use it in a browser where you are signed in
to the portal as a patient yourself.

## Setting it up on the VPS

Run from the portal folder on the VPS (the one with `docker-compose.prod.yml`).

1. **Update and restart** (as for any update). Best in the evening: when the api and worker start, MongoDB builds the
   new search and dashboard indexes on the copy (patients, visits, lab tests, scan orders), which takes a few minutes
   of disk and CPU. The pages keep working meanwhile.

   ```bash
   git pull
   docker compose build
   docker compose up -d
   ```

2. **Fill the search keys** for the patients copied before this update (new and changed patients get them from the
   sync worker anyway). Takes roughly half an hour for 48 lakh patients; safe to stop with Ctrl+C and run again.

   ```bash
   docker compose exec worker node --env-file=/run/portal.env src/admin/cli.js fill-search
   ```

   Until it has finished, mobile and name search find only patients registered or changed since the update.

3. **Make the first super admin** (prints a first password once; give it to the person):

   ```bash
   docker compose exec api node --env-file=/run/portal.env src/admin/cli.js add <username> --name "Full Name" --super
   ```

Other commands, same way: `reset <username>`, `disable <username>`, `enable <username>`, `list`.

The page is reached through the same address as the portal, so the address restriction on the portal applies to it
as well.
