# Security, privacy and quota notes

Plain statement first: this is a **demo-grade** system built on free services. It is reasonable for a
small enquiry form. It is not a substitute for a hardened, monitored backend.

## 1. The core fact: a public Apps Script endpoint is public

To let anonymous visitors submit the form, the web app must be deployed with **Who has access: Anyone**.
Consequences you should understand:

- **Anyone who finds the URL can POST to it**, with or without your website. The URL is visible in the page source
  (`config.js`). It cannot be hidden and is not a credential.
- **It cannot be restricted by website (origin) or IP.** Apps Script does not expose request headers or the client
  IP to `doPost`. CORS controls only what *browsers* may read; it does not stop `curl` or scripts.
- It **runs as you** ("Execute as: Me"). The script is limited by the permissions you granted (the one bound sheet
  and sending email as you), and the code only ever emails the fixed `OWNER_EMAIL`. Visitors cannot choose a recipient, so this is not an open mail relay.
- The only things a stranger can do through it are: add rows to *this one sheet*, and trigger notification emails to *you*, within the caps below.

### Safeguards implemented (all in `apps-script/Code.gs`, all tested)

| Threat | Safeguard | Honest strength |
|---|---|---|
| Garbage / oversized input | 8 KB body cap, JSON-object only, per-field type, length and format checks, allow-listed grade, real calendar-date check | Strong |
| Simple form bots | Hidden honeypot field; submissions faster than 3 s after page load rejected | Stops casual bots only. A targeted attacker simply leaves the field empty and sends a large `elapsedMs` |
| Floods | Authoritative per-hour (30) and per-day (100) caps (counters in Script Properties, under a script lock); per-phone limit of 3 per 6 h | Hour/day caps are solid. Per-phone is best effort: CacheService may evict entries and attackers vary numbers |
| Double submission / retries | Client in-flight guard + disabled button + a UUID per submission; server answers `duplicate` (cache **and** sheet scan of the last 300 rows) | Strong against accidental duplicates. Not meant to stop deliberate repeats with new ids |
| Race conditions | `LockService` script lock around check-and-write | Strong; a busy lock returns a retryable `busy` |
| Spreadsheet formula injection (when the sheet is exported to CSV/Excel) | Cells forced to plain-text format **and** values starting with `= + - @ tab CR` get a leading `'`; names/phones/emails cannot start with those characters at all | Standard mitigation. **Verify on real Sheets (setup Step 8b)**; it was only simulated here |
| Email header injection | Recipient fixed server-side; subject contains only the reference and an allow-listed grade; visitor email is validated (no CR/LF) and used only as `replyTo` | Strong |
| XSS | Frontend writes all dynamic text with `textContent`; no `innerHTML` anywhere (checked); strict CSP via `<meta>` (`script-src 'self'`, no inline script/style, `form-action 'none'`); email is plain text | Strong. A `<meta>` CSP cannot set `frame-ancestors`, so framing/clickjacking is not prevented on hosts that cannot send headers |
| Control / bidi / zero-width characters | Stripped before storage (ZWJ/ZWNJ deliberately kept for Indic scripts) | Strong |
| Information leakage | `doGet` returns only `{ok, service, version}`; errors return generic codes; logs contain references and error text only, never names, phones or messages | Strong |
| Secrets in the frontend | None exist. `OWNER_EMAIL`, caps are Script Properties. `static_checks.py` scans for keys/tokens/real emails | Strong |
| PII in URLs | The form has `method="post"`, no `action`, CSP `form-action 'none'`; submission is a `fetch` POST body | Strong |

### Residual risks you accept (and cheap upgrades)

- **Quota exhaustion by an attacker.** Up to 30 rows and emails per hour can be injected, up to 100 per day, which also
  uses your daily email quota and can temporarily lock out genuine visitors ("Please try again later").
  *Upgrades:* lower the caps; add a CAPTCHA (Cloudflare Turnstile or reCAPTCHA, verified server-side with `UrlFetchApp` and a
  secret stored in Script Properties, never in the page); archive the deployment as a kill switch and issue a new URL.
- **Spam content below the caps.** Content is validated for shape, not intent. Review the sheet periodically.
- **Ownership concentration.** Everything runs under one Google account. Use an account you control, enable 2-step verification, and do not
  share the spreadsheet more widely than necessary: anyone with edit access to the sheet or script can read all enquiries, and **script editors can read the `OWNER_EMAIL` property**.
- **Email is not a guarantee.** `MailApp.sendEmail` returning without error means Google accepted the message, not that it reached an inbox. The sheet is the source of truth; the "Email notification" column records only what the script saw.
- **Google Fonts** are loaded from Google (the visitor's IP reaches Google). Self-host the two fonts to avoid that.
- **The demo's own text** tells visitors to use sample data. If you present this to a real school you must replace the privacy copy with their own.

## 2. Privacy

- Personal data collected: parent name, mobile number, optional email, child's name, class, optional visit date and message. This is personal data (it concerns a child).
- It is stored in **your** Google Sheet and sent by email to `OWNER_EMAIL`. There is no analytics, no cookies and no third-party script on the page.
- The page asks for consent with a required checkbox and shows a short privacy notice next to the button. In a real deployment, the school
  (data fiduciary under India's DPDP Act 2023, or the controller under other laws) should supply its own notice, retention period and
  a way to request deletion. This project does not implement automatic deletion: delete rows manually. *This is not legal advice.*
- The success/failure messages never echo the message text; only the parent's first name and the reference are shown.

## 3. Quotas and limits that apply

Verified against Google's documentation on **2026-10-25** (pages: *Apps Script > Quotas*, *Cache reference*, *web app manifest*).
Google changes these; re-check before relying on them.

| Limit | Consumer (gmail.com) | Google Workspace | Effect on this system |
|---|---|---|---|
| Email recipients per day (`MailApp`) | **100** | **1,500** | One owner email per enquiry. The script stops emailing when 10 or fewer sends remain (row is still saved, column says `skipped: daily email quota low`) |
| Script runtime per execution | 6 min | 6 min | Each enquiry takes about a second or two |
| Properties read/write per day | 50,000 | 500,000 | About 5 operations per enquiry; the 100/day cap keeps this tiny |
| Properties value / store size | 9 KB per value / 500 KB | same | Only a few small counters are stored; old ones are pruned |
| CacheService | max 6 hours expiry, 100 KB per key, **1,000 items, may evict** | same | Used for duplicate/phone limits as a *best-effort* layer only |
| Triggers total runtime | 90 min/day | 6 h/day | No triggers are used |
| URL Fetch calls | 20,000 | 100,000 | None used (would matter if you add CAPTCHA) |

Not verified here, check on Google's quota page: limits on simultaneous executions of a web app, and the exact Google Sheets cell limit (documented as
10 million cells per spreadsheet; one enquiry uses 13). At these volumes neither is a practical constraint.

**Practical capacity:** about 100 enquiries per day on a free Gmail account (the email quota is the binding limit), about 100/day with the default `DAILY_CAP` on Workspace
unless you raise it. That is plenty for a small school or tutor; it is not a high-traffic system.

## 4. Deployment settings that matter

| Setting | Value | Why |
|---|---|---|
| Execute as | **Me** | The script must write to your sheet and send as you; visitors have no Google access |
| Who has access | **Anyone** | Visitors are anonymous. Anything else shows them a Google sign-in page |
| Spreadsheet sharing | **Private** (only you) | Contains personal data; the script already has access as you |
| `OWNER_EMAIL` | Script Property | Keeps the address out of public files |
| Caps | `HOURLY_CAP`, `DAILY_CAP` properties | Tune to your volume; keep the daily cap at or below your email quota |

## 5. What was and was not tested

See [TEST-REPORT.md](TEST-REPORT.md). In short: all application logic, validation, duplicate handling, caps, failure handling and the
browser behaviour were exercised against a local simulation of Google's services. **Nothing was run against Google itself.**
