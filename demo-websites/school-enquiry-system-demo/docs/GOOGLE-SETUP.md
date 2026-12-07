# Google setup guide (about 15 minutes)

Nothing here is pre-configured. You need to do these steps yourself, because they require **your**
Google account, your authorisation and your deployment.

**Prerequisites**
- A Google account (a free Gmail account works). Google Workspace accounts work too, but an admin may block
  deploying a web app for "Anyone" or sending mail from scripts; if a step is greyed out, that is why.
- A computer browser. Use one Google account only: with several accounts signed in, Apps Script deployments
  sometimes misbehave. If something odd happens, retry in a private window.

Each step says what you should **see**. If you do not see it, go to [Troubleshooting](#troubleshooting).

---

## Step 1. Create the spreadsheet

1. Go to <https://sheets.new> (creates a blank spreadsheet).
2. Rename it, for example `School Enquiries (Demo)`. Keep it **private** (do not share it publicly): it will hold personal data.

*You see:* an empty spreadsheet with one tab called `Sheet1`. (The script creates an `Enquiries` tab itself.)

## Step 2. Open Apps Script from the spreadsheet

1. In the spreadsheet menu choose **Extensions > Apps Script**.
2. A new tab opens with a project called "Untitled project" containing a file `Code.gs`.

> It must be opened **from the spreadsheet** (a "container-bound" script). A project created at script.google.com
> directly is not bound to a sheet and will answer `not_configured`.

## Step 3. Paste the backend code

1. In the editor, open `Code.gs`, select everything and delete it, then paste the whole contents of
   `apps-script/Code.gs` from this project. Click **Save** (disk icon).
2. Click the gear **Project Settings** (left bar) and tick **Show "appsscript.json" manifest file in editor**.
3. Back in **Editor**, open `appsscript.json`, replace its contents with `apps-script/appsscript.json`, save.
   (It sets the V8 runtime and the time zone; change `Asia/Kolkata` if you wish.)
4. Rename the project (top left), e.g. `Enquiry endpoint`.

## Step 4. Set the owner email (Script Properties)

1. **Project Settings** (gear) > scroll to **Script Properties** > **Add script property**.
2. Property `OWNER_EMAIL`, value = the address that should receive a message for every enquiry. Save.
3. Optional properties: `HOURLY_CAP` (default 30) and `DAILY_CAP` (default 100): the maximum number of
   enquiries the endpoint will save per hour/day. Keep `DAILY_CAP` at or below your email quota (see
   [SECURITY-AND-QUOTAS.md](SECURITY-AND-QUOTAS.md)).

The address lives only here. It is not in the website, so visitors cannot see it.

## Step 5. Authorise and initialise (run `setup`)

1. In the editor toolbar choose the function **`setup`** in the dropdown and click **Run**.
2. Google asks to **Review permissions**. Choose your account.
3. You will probably see **"Google hasn't verified this app"**. That is expected for your own script. Click
   **Advanced** > **Go to Enquiry endpoint (unsafe)** > **Allow**. You are authorising *your own code* to:
   - view and edit **only this spreadsheet** (the `@OnlyCurrentDoc` line limits it to the bound sheet), and
   - send email **as you**.
4. Open **Execution log**.

*You see:* `Sheet "Enquiries" is ready. Remaining email quota today: 100` (or 1500) and
`OWNER_EMAIL is set. Next: run testSubmission()...`. In the spreadsheet a tab **Enquiries** appeared with a
frozen header row of 13 columns.

If the log says `OWNER_EMAIL is NOT set`, redo Step 4.

## Step 6. Run the built-in test (real row + real email)

1. Choose function **`testSubmission`** and click **Run**.

*You see:*
- Execution log: `{"status":"saved","reference":"ENQ-XXXXXXXX"}`
- A new row in the `Enquiries` tab ("Test Parent", "Test Child", message "Editor test from testSubmission()").
  The **Email notification** column reads `sent 2026-...Z`.
- An email in the `OWNER_EMAIL` inbox titled `New enquiry ENQ-XXXXXXXX - Grade 1` (check Spam the first time).

Delete the test row afterwards. **Only after this works** continue.

## Step 7. Deploy as a web app

1. **Deploy > New deployment**. Click the gear next to "Select type" and choose **Web app**.
2. Description: `v1`. **Execute as: Me** (your account). **Who has access: Anyone**.
   - It must be **Anyone** (anonymous). "Anyone with Google account" would force visitors to sign in.
3. Click **Deploy** (authorise again if asked). Copy the **Web app URL**. It ends in `/exec`.

*You see:* a URL like `https://script.google.com/macros/s/AKfycb.../exec`.

**Check it:** paste the URL into a new browser tab. You should see `{"ok":true,"service":"school-enquiry-endpoint","version":"1.0.0"}`.
If you see a Google sign-in page, the access setting is not "Anyone".

> Treat the URL as public. It is not a secret and cannot be made one (see the security document). Do not
> commit it anywhere you would not publish it, but there is no credential in it.

## Step 8. Verify the things only Google can prove (do not skip)

These behaviours are implemented but could only be tested against a simulation here. Run them on the real deployment
(Step 9 first, then these using the page):

| # | Do this | Expected | If not |
|---|---|---|---|
| a | Submit a normal enquiry on the page | "Enquiry recorded" + reference; a row appears; email arrives | See Troubleshooting |
| b | Submit with message `=1+1` | The sheet cell shows `'=1+1` as plain text, not `2` | Tell me: the cell format guard needs changing |
| c | Double-click **Send enquiry** quickly | Exactly one row | Report it |
| d | Submit 4 enquiries with the same phone number | The 4th shows "Please try again later" (best-effort limit) | Cache evicted: acceptable, see limits |
| e | Open **Executions** (left bar) | Each run listed, status Completed, no personal data in logs | |
| f | Check the `Email notification` column | `sent ...` for each | `failed` / `skipped` explained below |

## Step 9. Connect the page and test end to end

1. Open `site/config.js` and set `ENDPOINT_URL` to your `/exec` URL (keep the quotes).
2. Serve the site locally: `cd site && python -m http.server 8000`, then open <http://localhost:8000>.
   (A `file://` page also works for a quick look, but use a server for realistic behaviour.)
3. Scroll to **Admission enquiry**, fill it with sample data, wait a few seconds, and press **Send enquiry**.

*You see:* the green "Enquiry recorded" panel with a reference like `ENQ-1A2B3C4D`, matching the **Reference** column of the new row.

**If the page says "We could not confirm that your enquiry was received" but the row is in the sheet:** the browser
could not read Google's reply (see the README section on confirmation). The data is safe and a retry will not duplicate it, but you
need one of the alternatives in [Reply not readable](#reply-not-readable-from-the-browser).

## Step 10. Publish the frontend

Upload the contents of `site/` to your static host. Remove the two `localhost` entries from the CSP `connect-src`
in `index.html` (see README). Re-run Step 8 on the live URL.

## Updating the script later

Editing `Code.gs` does **not** change the live endpoint. Use **Deploy > Manage deployments > pencil (Edit) >
Version: New version > Deploy**. The URL stays the same. (The `/dev` "test deployment" URL only works for you.)

## Switching it off

**Deploy > Manage deployments > archive** the deployment. The URL stops working immediately, the site shows
"could not confirm" and no more data is collected. Create a new deployment for a new URL and update `config.js`.

---

## Reply not readable from the browser

Only relevant if Step 9 shows "could not confirm" while rows still arrive. Options, simplest first. None of these
are implemented in V1:

1. **Accept the degraded mode.** Saves still work and nothing is duplicated; visitors see "could not confirm",
   which is honest but not great for a client demo.
2. **Hidden form + iframe + `postMessage`.** Switch the page to a native form POST into a hidden iframe and have
   `doPost` return an HTML page that `postMessage`s the result to the parent (via `HtmlService`). Works without CORS, needs a
   code change in `app.js` and `Code.gs`.
3. **Tiny proxy** (for example a free-tier Cloudflare Worker) that forwards the POST and adds CORS headers.
   Adds a second service to maintain.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Page shows **"Backend not connected"** | `ENDPOINT_URL` still the placeholder, or not an `https://script.google.com/.../exec` URL | Step 9.1 |
| Opening the `/exec` URL shows a **Google sign-in / "unable to open file"** page | Access is not "Anyone", or the deployment was archived | Step 7; redeploy |
| Page always says **"could not confirm"**, rows do appear | Reply not readable (CORS) | [Reply not readable](#reply-not-readable-from-the-browser) |
| Page always says "could not confirm", **no rows** | Wrong URL, `/dev` URL used, or redeploy missing after editing | Use the `/exec` URL; Deploy > New version |
| Run says **"You do not have permission to call MailApp.sendEmail"** or similar | Authorisation not completed | Step 5; run `setup` again and accept |
| `setup` throws "Open this script from the spreadsheet" | Script not bound to a sheet | Step 2: recreate via Extensions > Apps Script |
| Response `{"status":"error","code":"not_configured"}` | No bound spreadsheet | Same as above |
| Row saved but **Email notification = `not configured`** | `OWNER_EMAIL` missing/invalid | Step 4 (no redeploy needed) |
| **Email notification = `failed`** | MailApp error (quota, policy) | **Executions** > open the run for the message |
| **Email notification = `skipped: daily email quota low`** | Fewer than 11 email sends left today | Wait (quota resets in 24 hours) or use a Workspace account |
| No email in inbox | Spam folder, or status says failed/skipped | Check the column and spam |
| Visitors get "Please try again later" immediately | `HOURLY_CAP`/`DAILY_CAP` reached (or same phone 3 times in 6 hours) | Raise the caps (Step 4) or wait |
| `{"status":"rejected","code":"too_fast"}` while testing | Submitted within 3 s of loading the page | Wait a few seconds |
| `{"status":"error","code":"busy"}` | Another submission held the lock for 10 s | Retry |
| Changes to code have no effect | Not redeployed | "Updating the script later" |
| Time in the sheet looks 5.5 h behind | Timestamps are UTC (`Z`) | Intended; convert in the sheet if needed |
| Sheet tab `Enquiries` missing | Deleted or `setup` never run | Run `setup`; the endpoint also recreates it on the next enquiry |

Logs: **Executions** (left bar) lists every run. The script logs only error messages and references, never names, phone numbers or message text.
