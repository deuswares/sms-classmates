# SMS to Classmates

A mobile-first static site (GitHub Pages) where classmates register with their name and Iranian mobile number, and anyone can write a news update and send it to **all members** by SMS, using the official [sms.ir](https://sms.ir/rest-api/) API. No build step — plain HTML, CSS, and JavaScript.

> **Language note:** the site UI itself is in Persian. This guide and `setup.bat` are in English. The Persian guide is `README.md`.

## What it does (v2)

1. **Registration:** anyone who opens the site enters their name and Iranian mobile number and becomes a member. Numbers are validated and normalized with the same rule in the site and in the Worker (`09xxxxxxxxx`, `+989xxxxxxxxx`, `989xxxxxxxxx`, `00989xxxxxxxxx` all become `09xxxxxxxxx`; Persian/Arabic digits are converted to Latin digits).
2. **Member list:** a compact list shows every registered member's name and mobile number. Members who ticked "don't show my number" at registration are shown with `***` instead of their number.
3. **Broadcast:** anyone can write a news update and send it to **all members** with one button, with a live character counter, SMS-part count, credit estimate, ready-made templates, and scheduled send.

## Architecture

```
Static site (GitHub Pages — no secrets)
        │
        ▼
Cloudflare Worker + KV  (API key and sender line in secrets; members in KV)
        │
        ▼
api.sms.ir  (POST /v1/send/bulk)
```

- **The site** shows member names and mobile numbers from the Worker — anyone who opens the site can see them, except members who chose to hide their number at registration — those are shown as `***`.
- **The Worker** holds the API key and sender line number in its own secrets and stores members in KV (key = `m:` + normalized mobile, value = `{name, createdAt, hidden}`).
- **The GitHub Actions path** (owner only) still exists in the repo and reads its list from `classmates.json`; it has no online registration.

## ⚠️ Important warning — broadcast is open

By request, sending a broadcast is **open to anyone who has the site link** — any visitor can send an SMS and spend your sms.ir credit. The Worker therefore has these protections:

- **Global cooldown:** at least **10 minutes** must pass between two broadcasts. The cooldown is only recorded after a fully successful send, so if sms.ir fails you can retry right away (the per-IP counter below still counts).
- **Per-IP limits:** each device can send at most **3 broadcasts per hour** and register at most **5 times per hour**.

If you want only yourself (or a few specific people) to be able to send, set a **broadcast password**:

- Set the secret `BROADCAST_PASSWORD` on the Worker;
- Enter the password in the site settings (it is stored only in your own browser).

Registration stays open for everyone; only sending requires the password.

## Security notes

**The API key is never in the site files and must never be put there. Phone numbers are never hard-coded in the site files either — they come from the Worker — but they are shown in the member list, unless the member chose to hide their number at registration.**

1. Everything on the site (GitHub Pages) is public; a key inside browser JavaScript would be visible to everyone and could drain your credit.
2. The site never calls `api.sms.ir` directly (sms.ir sends no CORS headers, so the browser would block the request).
3. The site fetches member names **and mobile numbers** from the Worker (`GET /members` returns `{name, mobile, hidden, joinedAt}`; for members who hid their number, `mobile` is `***`). Anyone who opens the site can see every member's number except the hidden ones — that is how the member list was requested; keep the link among classmates only.

## Getting the API key and sender line

1. Sign up and sign in at [sms.ir](https://sms.ir).
2. **API key:** panel menu **Developers** → create a new key. This is the `X-API-KEY`.
3. **Sender line number:** panel menu **Lines** → take your line number (for example `30004505000017`).

## Prerequisites

- Windows 10 or 11
- [Node.js LTS](https://nodejs.org) (install it, then run `setup.bat`)
- A free [Cloudflare](https://dash.cloudflare.com) account (the browser opens during login so you can sign in)
- The sms.ir API key and sender line number (see above)
- (Optional) Git and [GitHub CLI](https://cli.github.com) — without them the GitHub part is skipped and the rest of the setup still completes

## One-click setup with `setup.bat`

If you are on Windows, you do not need the manual steps; `setup.bat` does everything itself and you only type in what is needed.

### Step by step

1. **Download and extract** the project files, so `setup.bat` sits next to `wrangler.toml` in the project folder.
2. **Double-click `setup.bat`.** It first checks the prerequisites (Node.js is required; Git and GitHub CLI are optional) and that `wrangler.toml` is next to it.
3. **It asks you** whether a GitHub repo should also be created and Pages enabled (`y`/`n`, default `n`) — only asked if Git and GitHub CLI are installed. If yes: the repo name (empty means `sms-classmates`) and your GitHub username. The sms.ir line number is asked later, in step [4 of 5], and only if its secret is not already saved.
4. **Step [1 of 5] — Cloudflare login.** It first checks whether you are already logged in (`wrangler whoami`); if so, it skips the login. Otherwise a browser window opens; sign in to your Cloudflare account. If you are already signed in, this passes quickly.
5. **Step [2 of 5] — KV namespace.** If the KV id is already in `wrangler.toml`, this step is skipped. Otherwise it first lists the namespaces in your Cloudflare account (`wrangler kv namespace list`) and reuses the one titled `MEMBERS` if it exists; only if there is none does it create a new one with `npx -y wrangler kv namespace create MEMBERS` and writes the returned id into `wrangler.toml`.
6. **Step [3 of 5] — Deploy.** It always runs `npx -y wrangler deploy`, so the latest `worker.js` is live after every run. It takes the Worker URL from the output (e.g. `https://sms-classmates.<username>.workers.dev`), writes it into `config.js` (which only holds the public Worker URL — no secrets), saves it to `worker-url.txt`, and records the `worker.js` hash in `worker-hash.txt`. Deploying first matters: the Worker must exist before the secrets are saved, otherwise `wrangler secret put` tries to auto-create the Worker and can fail with a connectivity error. If the deploy itself fails, it checks whether the Worker already exists (`wrangler deployments list`); if it does, it asks for the Worker URL, verifies that it answers, and continues with it instead of stopping.
7. **Step [4 of 5] — Secrets.** It first lists the secrets already saved on the Worker (`wrangler secret list`) and only asks for and saves the missing ones; a secret that is already set is left untouched. Each save retries up to 3 times, 5 seconds apart, if the connection is flaky:
   - `SMSIR_API_KEY` — typed in a hidden prompt (PowerShell `Read-Host -AsSecureString`); it is piped straight into `npx -y wrangler secret put SMSIR_API_KEY` in the same call, so it never lands in a batch variable, a file, or on screen.
   - `SMSIR_LINE_NUMBER` — the line number you entered.
   - `BROADCAST_PASSWORD` — typed in a hidden prompt; empty means broadcast stays open for everyone, and the secret is skipped.
   - `ALLOWED_ORIGIN` — only if you gave GitHub info: `https://<username>.github.io` (origin only, no path — the Worker compares it exactly against the browser `Origin` header, which carries no path).
8. **Step [5 of 5] — GitHub** (only if you asked for it and GitHub CLI exists). It initializes a git repo if needed, sets a local git identity from your GitHub username if git has none, commits the files, creates the public repo with `gh repo create <name> --public --source=. --remote=origin`, pushes to `main`, and enables Pages with `gh api repos/<username>/<repo>/pages -X POST -f "source[branch]=main" -f "source[path]=/"`. Before enabling Pages it checks whether Pages is already on; if the enable call fails it waits 15 seconds and retries once, and if it still fails it prints the API error and the manual steps instead of stopping. At the end it prints the site URL `https://<username>.github.io/<repo>/`.
9. **Summary.** It prints the Worker URL and the site URL (if any) and the next steps: open the site, register yourself, send one test broadcast, then share the link with your classmates.

**Rerunning `setup.bat` is safe:** it detects what is already done — Cloudflare login, KV namespace (it reuses an existing `MEMBERS` namespace instead of creating a new one), and each secret — and skips those steps. The Worker is deployed on every run, so the latest `worker.js` is always live. If the deploy fails but the Worker already exists in Cloudflare, it asks for the Worker URL and continues with it. It skips the commit if there is nothing to commit.

**GitHub only:** if the Cloudflare part is already done and you only want to publish the site, run `publish-pages.bat` instead. It does only the GitHub steps — commit, push, enable Pages — and never touches Cloudflare. It needs Git and GitHub CLI (`gh auth login` first).

### Common errors

| Problem | Fix |
|---|---|
| `Error: Node.js not found.` | Install Node.js LTS from https://nodejs.org and run again. |
| Cloudflare login fails | Check the browser window that opened and sign in to your Cloudflare account; if you were already signed in it passes quickly. |
| `Error: failed to create the KV namespace.` | Read the printed output; if the namespace already exists, put its id in `wrangler.toml` manually and run again. |
| GitHub CLI not found | The GitHub part is skipped; the rest of the setup completes. To create the repo automatically, install GitHub CLI and run again, or create the repo manually and enable Pages. |
| Failed to enable Pages automatically | Enable it manually: repo → Settings → Pages → Deploy from a branch. If Pages was already enabled, ignore this warning. |
| `Error: Worker URL not found.` | Look at `wrangler_deploy.txt`; the deploy may have failed. |

## Updating saved values later with `update-settings.bat`

Run `update-settings.bat` in the project folder whenever you need to change something you registered earlier. It shows the secrets saved on the Worker, then offers a menu:

1. **sms.ir API key** — the new key is tested against sms.ir (it only reads your account credit; it sends no SMS) before it is saved. If the key is rejected, it asks whether to save it anyway.
2. **Sender line number** — digits only, as before.
3. **Broadcast password** — empty means open broadcast; leaving it empty asks whether to delete the saved password.
4. **Allowed site origin** — must be origin-only, e.g. `https://deuswares.github.io`.
5. **Redeploy the Worker** — picks up changes to `worker.js` and regenerates `config.js`.
6. **Test the Worker** — checks that it answers and shows the member count.
0. **Exit**

It never prints a secret value on screen, and it never touches GitHub Pages.

## Manual setup — Path A: Cloudflare Worker + KV (recommended)

### With the dashboard (nothing to install)

1. Create a free account at [Cloudflare](https://dash.cloudflare.com).
2. **KV:** menu **Workers & Pages → KV** → **Create a namespace** named `MEMBERS` → copy its ID.
3. **Worker:** menu **Workers & Pages → Create → Worker** → name it `sms-classmates` → **Deploy** → **Edit code** → replace the contents with `worker.js` → **Deploy**.
4. **Bind KV:** on the Worker page, **Settings → Variables → KV Namespace Bindings → Add binding** → variable name `MEMBERS` and the `MEMBERS` namespace → **Deploy** (again).
5. **Secrets:** on the same page, **Settings → Variables → Add secret**:
   - `SMSIR_API_KEY` — the API key from the sms.ir panel
   - `SMSIR_LINE_NUMBER` — the sender line number (digits only, e.g. `30004505000017`)
   - `BROADCAST_PASSWORD` — (optional) broadcast password; leave unset for open broadcast
   - `ALLOWED_ORIGIN` — (optional) your site address, e.g. `https://deuswares.github.io`; leave unset to allow all origins
6. **Site:** create a repo, push the files, and enable GitHub Pages (**Settings → Pages → Deploy from a branch**). On the site, in Settings, choose the **Cloudflare Worker** method and enter the Worker URL (e.g. `https://sms-classmates.<username>.workers.dev`) and the broadcast password (if you set one).

### With the Wrangler CLI (replaces steps 2–5 above)

```bash
npx -y wrangler login
npx -y wrangler kv namespace create MEMBERS
# Put the id it prints into wrangler.toml, replacing REPLACE_WITH_YOUR_KV_NAMESPACE_ID
npx -y wrangler secret put SMSIR_API_KEY
npx -y wrangler secret put SMSIR_LINE_NUMBER
npx -y wrangler secret put BROADCAST_PASSWORD   # optional
npx -y wrangler secret put ALLOWED_ORIGIN       # optional
npx -y wrangler deploy
```

`wrangler.toml` in this project already has the Worker name (`sms-classmates`), the KV binding (`MEMBERS`), and the placeholder id; only the id needs replacing.

## Manual setup — Path B: GitHub Actions (owner only)

No extra service; just this repo. It has no online registration; recipients come from `classmates.json`:

1. Create a GitHub repo and put this project's files in it.
2. In the repo, create secrets (**Settings → Secrets and variables → Actions → New repository secret**):
   - `SMSIR_API_KEY` — the API key from the sms.ir panel
   - `SMSIR_LINE_NUMBER` — the sender line number (digits only)
   - `NUMBERS_JSON` — a JSON map of id to mobile number:
     ```json
     {"c1": "09123456789", "c2": "09129876543"}
     ```
     The ids (`c1`, `c2`) must match the `id` fields in `classmates.json`.
3. (Optional) Create the label `send-sms` in the repo (Issues → Labels). Not required; the workflow also works with the `send-sms:` title prefix.
4. Enable GitHub Pages and, on the site, choose the **GitHub Actions** method and enter the owner and repo.
5. Edit `classmates.json`: write the classmates' names (names and ids only — no numbers).

**How it works:** click Send → a prefilled GitHub issue page opens → click **Submit new issue** → the `send-sms.yml` workflow sends the SMS → the result is written as a comment on the same issue and the issue is closed. The workflow still accepts templated (Verify) sends, but the v2 site only sends group broadcasts.

## How to use the site

The panel is ordered: **Register** (green, compact) first, then **Broadcast**, then the compact **Members** list. Everything else — templates, message details, scheduled send, history, settings, service status, and the log — lives inside one closed **More sections** accordion at the end.

1. **Register:** enter your name (max 60 characters) and Iranian mobile number, and click **Register**. A number that is already registered is rejected — each number can register only once, so every number appears once in the member list.
2. **Broadcast:** write the news in the text box and click **Send to all members**. The result shows how many members there were, how many were sent, the packId(s), and the credit spent.
3. **Send with password:** this option is inside a closed accordion in the Broadcast card and its fields are disabled by default. If a broadcast password is set on the Worker and you did not enter it, sending fails with 401 — the accordion then opens and its fields are enabled so you can enter the password and retry. (You can also save the password in Settings.)
4. **Members:** a compact list shows every registered member's name and mobile number, plus the total count. Use **Refresh list** if it looks stale. If no Worker URL is set yet, the site asks you to enter it in Settings first.
5. **More sections:** templates (class reminder, exam reminder, custom), live message details (characters, SMS parts, recipients, estimated credit cost — parts × recipients; Persian 70/67, Latin 160/153), scheduled send (1 hour to 365 days ahead; empty means send now), history (last 50 sends, browser only), settings (backend Worker/GitHub Actions/Dry run, Worker URL, broadcast password), and service status.
6. **Service status:** in More sections, **Check service status** verifies the Worker address answers, the sms.ir API key is valid, and the sender line is set — before you send. It never shows the key, the line number, or the account credit. If the Worker is too old to have the `/status` route, it tells you to run `setup.bat` to redeploy it.
7. **Log:** at the end of More sections, the log records everything the site does — page load, member-list loads, registrations, sends, and status checks — with time, level (info/success/error/warn), and details, newest first (last 100, kept in the browser). Use **Copy log** to copy it and send it when reporting a problem.

## Configuration reference

### Worker secrets / environment variables

| Name | Required | Description |
|---|---|---|
| `SMSIR_API_KEY` | Yes | The sms.ir API key (`X-API-KEY`). |
| `SMSIR_LINE_NUMBER` | Yes | The sender line number, digits only (e.g. `30004505000017`). |
| `BROADCAST_PASSWORD` | No | If set, `/send` requires this password (401 otherwise). If unset, broadcast is open. |
| `ALLOWED_ORIGIN` | No | Exact origin allowed for CORS (e.g. `https://deuswares.github.io`). Default `*` (all origins). |

### Worker routes

| Route | Description |
|---|---|
| `GET /` or `GET /health` | Health check; returns `{ok: true, members: <count>}`. |
| `GET /members` | Returns `{ok: true, total, members: [{name, mobile, joinedAt}]}` — names and mobile numbers. |
| `GET /status` | Diagnostics for the site's status check; returns `{ok: true, worker: true, members, apiKeyConfigured, apiKeyValid, lineConfigured, smsirError}`. It never returns the key, the line number, or the credit. |
| `POST /register` | Body `{name, mobile}`; returns `{ok: true, registered: true, updated: false, name, mobile}`. A number that is already registered gets `409 {ok: false, error: "already_registered"}` — each number can register only once. |
| `POST /send` | Body `{message, sendDateTime, password}`; returns `{ok: true, total, sent, packIds, cost}`. |

### Rate limits (in the Worker)

| Limit | Value |
|---|---|
| Time between two broadcasts | 10 minutes (global) |
| Broadcasts per IP | 3 per hour |
| Registrations per IP | 5 per hour |
| Max members | 1000 |
| Max message length | 1000 characters |
| Max name length | 60 characters |
| sms.ir request size | 100 mobiles per request; the Worker splits recipients into chunks of 100 automatically |

## sms.ir API reference

Full documentation: <https://sms.ir/rest-api/> — summary of what is used here:

| Task | Request |
|---|---|
| Group send | `POST https://api.sms.ir/v1/send/bulk` |
| Templated send | `POST https://api.sms.ir/v1/send/verify` |
| Remaining credit | `GET https://api.sms.ir/v1/credit` |
| Sender lines | `GET https://api.sms.ir/v1/line` |
| Delivery report | `GET https://api.sms.ir/v1/send/{messageId}` |

Authentication uses the header `X-API-KEY: <key>`.

**Group-send body:**

```json
{
  "lineNumber": 30004505000017,
  "messageText": "...",
  "mobiles": ["09123456789", "09129876543"],
  "sendDateTime": null
}
```

At most 100 numbers per request. `sendDateTime` is a Unix timestamp (seconds); empty means send now; a scheduled time must be 1 hour to 365 days in the future.

**Successful group-send response:**

```json
{"status": 1, "message": "...", "data": {"packId": "guid", "messageIds": [86522023], "cost": 2.0}}
```

The `message` field contains a success message in Persian.

**Meaning of `messageIds` values:** a positive number means sent; `0` means the number is on the sms.ir blacklist; `null` means the number is invalid or the text is too long.

**HTTP codes:** `200` success, `400` logic error, `401` authentication error, `429` rate limit, `500` unexpected error.

## Testing

1. First choose the **Dry run** method and click Send; you will see exactly what would have been sent, with no real send.
2. Register yourself from the site and check that your name appears in the member list.
3. Send one test broadcast (only you are a member) and make sure the SMS arrives.
4. Then share the site link with your classmates so they can register.

## Troubleshooting

| Problem | Cause and fix |
|---|---|
| The setup window closes right after Cloudflare login | Fixed in v2.3: `setup.bat` used to call `npx` without `CALL`, so control never returned to the script. Download the latest zip and run `setup.bat` again (rerunning is safe). |
| `publish-pages.bat` or `update-settings.bat` closes as soon as it runs | Fixed in v2.14: if the file was run from a folder other than the project folder (for example where the attachment was downloaded), it used to stop at the "file not found" check. It now asks for the project folder path and continues there. Enter the folder that has `index.html` / `wrangler.toml`, or copy the file into the project folder. If it still closes instantly, run it from cmd (`cd` to the project folder, then type the file name) and send the output. |
| Pushing from Muse fails with 403 "Resource not accessible by integration" | The Muse GitHub App cannot write to the repo. Use setup.bat instead — its GitHub step pushes with your own GitHub account (gh CLI). Fixed in v2.5: if the repo already exists, setup.bat adds it as the remote, merges its history, and pushes instead of skipping the push. |
| `wrangler secret put` fails with "fetch failed" / a connectivity warning | The Worker did not exist yet and wrangler's auto-create call failed. Fixed in v2.4: `setup.bat` now deploys the Worker before saving secrets, and each secret save retries up to 3 times. If it still happens, check your connection/VPN and run `setup.bat` again (rerunning is safe). |
| The KV step fails with an error | The step used to create a new namespace even when one named `MEMBERS` already existed. Fixed in v2.8: `setup.bat` first lists your namespaces and reuses the existing `MEMBERS` namespace; if the deploy fails but the Worker already exists, it asks for the Worker URL and continues. |
| `git push` fails with "src refspec main does not match any" | The local commit never happened, usually because git has no user name/email set yet. Fixed in v2.9: `setup.bat` and `publish-pages.bat` now set a local git identity from your GitHub username and retry the commit, verify the `main` branch exists, and stop with a clear error if the push fails. To use your real name/email instead, run once: `git config --global user.name "Hamid Habibi"` and `git config --global user.email "deuswares@gmail.com"`. |
| The commit step fails with "nothing added to commit" | The check only matched "nothing to commit". Fixed in v2.10: it now matches both wordings, the commit log is written to the temp folder instead of the project folder, and the push first merges any commits the remote already has. `publish-pages.bat` was also hardened (runs from its own folder, no delayed expansion, same Pages flow as `setup.bat`). |
| The site shows 404 after a successful push | GitHub Pages was not enabled. Fixed in v2.11: `setup.bat` and `publish-pages.bat` now check whether Pages is already on, and retry the enable call once after 15 seconds if the first attempt fails; if it still fails they print the real API error. If it still does not work, enable it manually: repo Settings > Pages > Build and deployment > Source: Deploy from a branch > Branch: main, /(root) > Save, then wait a few minutes. |
| Local helper files (.wrangler/, wrangler_deploy.txt, worker-url.txt, ...) were committed to the repo | They are only needed on your machine. Fixed in v2.11: a `.gitignore` keeps them out, and the scripts remove them from the repo on the next run. No secret was in them (the wrangler account file only holds the account id and name). |
| Sending fails with "کلید وب سرویس نامعتبر است" (invalid API key) | The `SMSIR_API_KEY` Worker secret is wrong — it was typed or pasted incorrectly, or it is a different credential from the sms.ir panel. Fixed in v2.12: when the key is already set, `setup.bat` now asks whether to keep it or replace it (press Enter to keep, or type a new key). Copy the key exactly from the sms.ir panel, Developers section, with no extra spaces. Fixed in v2.17: the key is trimmed (leading/trailing spaces removed) before saving, so a stray space from pasting can no longer break it. To test a key before saving, use `update-settings.bat` option 1 — it calls sms.ir and tells you right away whether the key is valid. You can also delete the secret first (`npx -y wrangler secret delete SMSIR_API_KEY`) and rerun setup. |
| `wrangler` fails with `The package "@cloudflare/workerd-windows-64" could not be found` | The wrangler copy in the npx cache is incomplete — its Windows binary package is missing (often a partial download). Fixed in v2.18: `setup.bat` and `update-settings.bat` detect this, clear the npx cache (`%LOCALAPPDATA%\npm-cache\_npx`), and download wrangler again. If the download keeps failing, turn the VPN on and try again, or run `npm install -g wrangler`. You can also clear the cache yourself: `rmdir /s /q "%LOCALAPPDATA%\npm-cache\_npx"`. |
| `wrangler login` opens the browser, but after signing in the browser says it cannot reach `localhost:8976` | Wrangler starts a local server on port 8976 for the login callback, and the browser cannot reach it — usually because localhost is sent through a proxy/VPN, or the command window was closed too early. Fixed in v2.19: the scripts now print this hint when login fails. Fix: turn the VPN off for the login step, keep the command window open until the login finishes, and make sure localhost is not sent through a proxy (in Firefox: Settings → Network → No proxy for: `localhost, 127.0.0.1`). If the tab already failed, change `localhost` to `127.0.0.1` in its address bar and load it again — if wrangler is still running, the login completes. You can also use Chrome or Edge for the login. |
| The site loads but the member list is empty without a VPN | The Worker lives on `*.workers.dev`, which is often unreachable from Iranian networks without a VPN, while GitHub Pages still loads. The Worker and the site are fine — the connection to `workers.dev` is the problem. Workaround: keep the VPN on. Robust fix: attach a custom domain to the Worker (Cloudflare Workers → Custom Domains); the site then uses that domain instead of `workers.dev`. |
| "Iranian mobile must start with 09 and be 11 digits" | Enter the number as `09123456789`; `+98` and `0098` forms are also accepted. |
| Member list is empty / does not load | Is the Worker URL in Settings correct? Did you deploy the Worker and bind the KV namespace to it? |
| `kv_not_configured` error | The KV namespace is not bound to the Worker; do step 4 of Path A. |
| 401 (wrong password) | `BROADCAST_PASSWORD` on the Worker does not match the password entered on the site; enter the password in the inline password row. |
| 429 (cooldown) | Less than 10 minutes have passed since the last broadcast; the message tells you how many minutes are left. |
| `no_members` error | Nobody has registered yet. |
| `smsir_error` | The problem is on the sms.ir side; the error detail is shown (e.g. a wrong key gives a 401 from sms.ir). |
| `messageId` is 0 | That recipient is on the sms.ir blacklist; the SMS will not reach them. |
| `messageId` is null | That number is invalid, or the message text is too long. |
| Issue is created but no SMS goes out (Path B) | The issue title must start with `send-sms:`; check the workflow run in the repo's Actions tab. |
| Worker returns a CORS error | Set `ALLOWED_ORIGIN` to your site's origin (e.g. `https://deuswares.github.io`). |
| History is empty | History is stored only in the same browser; it is not visible from another browser. |

## Project structure

```
index.html                  Main page (Persian, right-to-left, mobile-first)
styles.css                  Dark theme with amber accent
app.js                      Site logic (no framework)
setup.bat                   One-click setup on Windows (Cloudflare + KV + deploy + GitHub)
publish-pages.bat           GitHub-only setup: commit, push, enable Pages
config.js                   Generated by setup.bat — only the public Worker URL (committed)
config.example.js           Example of config.js
worker-url.txt              Generated by setup.bat — the Worker URL
worker-hash.txt             Generated by setup.bat — hash of worker.js at the last deploy
wrangler_deploy.txt         Output of the last deploy done by setup.bat
classmates.json             Only for the GitHub Actions path — names and ids (no numbers)
worker.js                   Cloudflare Workers + KV backend (register, members, broadcast)
wrangler.toml               Worker and KV configuration
.github/workflows/send-sms.yml   GitHub Actions backend (owner only)
README.md                   This guide in Persian
README_EN.md                This guide in English
```
