# Smart Enquiry System - Demo V1 (school admissions)

A static enquiry page for a **fictional** school ("Maple Grove Demo School") that saves each enquiry
as a row in a **Google Sheet** and emails the owner, using only free Google services (Sheets +
Apps Script). It is the working version of the "Website Enquiry System for Service Businesses" offer.

> **Status: built and tested locally; not yet connected to Google.** The page, the Apps Script code and
> the test rig are complete and tested against a faithful local simulation. Nobody has yet run it
> against a real Google account, so "a real row appears in the sheet and a real email arrives" is
> **not verified**. Follow [docs/GOOGLE-SETUP.md](docs/GOOGLE-SETUP.md) to do that (about 15 minutes).

## Folder layout

```
school-enquiry-system-demo/
  site/                      <- the static frontend: upload this folder to any static host
    index.html  styles.css  app.js  validation.js
    config.js                placeholder endpoint (edit after deploying the backend)
    config.example.js        documented template
  apps-script/               <- the backend, pasted into Google Apps Script (never hosted with the site)
    Code.gs  appsscript.json
  docs/
    GOOGLE-SETUP.md          step-by-step setup, deployment, troubleshooting
    SECURITY-AND-QUOTAS.md   threat model, safeguards, limits, what is NOT protected
    TEST-REPORT.md           what was tested, how, results, and what was not tested
  tests/                     <- local test rig (not deployed)
    appsscript.test.js  gas-harness.js  vectors.js     backend + validation tests (Node)
    mock-server.js  browser/e2e.js  browser/runner.html  browser end-to-end rig
    static_checks.py                                    syntax / accessibility / CSP / secrets / contrast
  package.json               convenience scripts (no dependencies)
```

## Architecture and data flow

```
 Visitor's browser (static site: GitHub Pages / Netlify / any file host)
   |  1. validates (validation.js), builds JSON + a random submission id (UUID)
   |  2. POST text/plain  --------------------------------------------+
   |                                                                  v
   |                                          Google Apps Script web app  (Code.gs, runs as the owner)
   |                                          3. size, JSON, honeypot, fill-time checks
   |                                          4. server-side validation (same rules, own copy)
   |                                          5. script lock; duplicate check (cache + sheet)
   |                                          6. caps: per-phone (6h), per-hour, per-day
   |                                          7. write ONE row to the bound Google Sheet (plain-text cells)
   |                                          8. email the owner (best effort, outcome logged in the sheet)
   |  <---------- JSON {status, reference} ---------------------------+
   |  9. shows "recorded" ONLY if status is saved/duplicate AND the reference matches this request
   v     otherwise shows an honest "could not confirm" state with a safe retry
```

Why `text/plain`? A "simple" cross-origin request needs no CORS preflight, which Apps Script web
apps cannot answer. The body is still JSON.

### The "can we trust the confirmation?" problem, and how it is handled

Browsers only expose the response if the endpoint sends CORS headers, and the final response of an
Apps Script POST comes after a redirect. Whether that is readable from your site on the real
deployment is **not something this repository can prove from here** (Step 9 of the setup guide tests
it). So the design never depends on it:

| What the browser learns | What the page says | Safe? |
|---|---|---|
| JSON `saved` with the matching reference | "Enquiry recorded" + reference | The row exists: the server only answers `saved` after the write |
| JSON `duplicate` with the matching reference | "Already recorded, nothing added twice" | Row exists from an earlier attempt |
| JSON `rejected` / `rate_limited` / `error: busy` / `not_configured` | Specific message; says nothing was saved | Server states nothing was written |
| Network error, timeout, HTML error page, unknown status, wrong reference, `server_error` | **"We could not confirm... please do not assume it was saved"** + Try again + office contact | Outcome unknown, so no claim is made |

Because the retry re-sends the **same submission id**, the server answers `duplicate` if the first
attempt actually landed. A retry can therefore never create a second row (tested, including the
"row saved but reply unreadable" case). If your real deployment turns out not to be readable, the
page will keep showing the "could not confirm" state even for successful saves: that is the visible
symptom and the setup guide lists the fallback options.

The page never claims an email was sent. Email is internal to the school office; its outcome is in
the sheet's "Email notification" column (`sent <time>`, `failed`, `not configured`, `skipped: ...`).

## What works vs. what is unconfigured

| Item | State |
|---|---|
| Landing page, responsive layout, enquiry form, validation, states, privacy notice | Built and tested |
| Apps Script backend logic (validation, dedupe, caps, sheet write, email call) | Built; tested against in-memory fakes (104 tests, mutation-checked) |
| Real Google Sheet row / real email delivery | **Not verified: needs your Google account** |
| Whether the deployed `/exec` reply is readable from the browser | **Not verified** |
| Formula neutralisation inside real Google Sheets cells | Implemented; **verify on real Sheets** (setup guide Step 8) |
| `ENDPOINT_URL` | Placeholder: the page says "Backend not connected" until you set it |
| Owner email | Not set: configured in Apps Script Script Properties, never in the frontend |
| Hosting | Not deployed anywhere. Nothing was committed, pushed or published |

## Run locally

Needs Node 21+ (the built-in test runner expands glob patterns itself; tested on Node 24) and Python 3.

```bash
# 1. all backend + validation tests (no network, no Google)
node --test "tests/*.test.js"      # or: npm test

# 2. static / accessibility / security / contrast checks
python -I tests/static_checks.py

# 3. try the page against the local simulation of the backend (real Code.gs on in-memory fakes)
node tests/mock-server.js
#    page:  http://127.0.0.1:8788/      mock API: http://127.0.0.1:8787/exec
#    (the rig serves a test config.js pointing at the mock; the files in site/ are not changed)
#    wait ~3 seconds before pressing send: the server rejects instant submissions, like a bot.
#    inspect saved rows / emails:  http://127.0.0.1:8787/__state

# 4. see the page exactly as shipped (placeholder endpoint -> "Backend not connected")
node tests/mock-server.js --real-config --api-port 8797 --site-port 8789
```

Browser end-to-end scenarios: open `http://127.0.0.1:8788/__tests/runner.html`, then run
`await runE2E('validSubmission')` in the console (names are listed in `tests/browser/e2e.js`;
`runE2E('all')` runs everything except `notConnected`, which must be run from the `--real-config` site).

To serve only the static page with the real config (no mock): `cd site && python -m http.server 8000`.

## Deploy the frontend

1. Complete [docs/GOOGLE-SETUP.md](docs/GOOGLE-SETUP.md) and put the `/exec` URL in `site/config.js`.
2. Upload the **contents of `site/`** to any static host (GitHub Pages, Netlify, Cloudflare Pages...).
   Do **not** upload `apps-script/`, `tests/` or `docs/` (harmless but unnecessary).
3. Open the live URL, submit a test enquiry (use sample data) and confirm the row and email.

Notes: the page ships a `<meta>` Content-Security-Policy. It allows `http://127.0.0.1:*` and
`http://localhost:*` in `connect-src` so the local test rig works; remove those two entries from
`index.html` for a production deployment. The page is `noindex` because it is a demo.

## Reusing it for a client

Replace the school name, colours and copy in `index.html`/`styles.css`, the class list in `app.js`,
the grade list in all three places (`index.html` options, `validation.js`, `Code.gs`) and re-run both test suites
(a parity test fails if they drift). Create a new Sheet + Apps Script project per client so each client's data and
email quota stay separate.

## Known limitations

See [docs/SECURITY-AND-QUOTAS.md](docs/SECURITY-AND-QUOTAS.md). The important ones: the endpoint is
public by design and cannot be limited by origin or IP; the honeypot and fill-time checks stop casual
bots only; the per-phone limit is best-effort; consumer Gmail allows roughly 100 emails per day.
