# Test report

Run date: 2026-10-25. Environment: Windows 11, Node v24.12.0, Python 3.11.9, the Claude desktop app's built-in preview browser (Chromium).
Everything below was actually executed unless it is listed under "Not executed".

## Headline

| Question | Answer |
|---|---|
| Does a test enquiry appear as a row in a real Google Sheet? | **Not tested.** Needs your Google account and deployment ([GOOGLE-SETUP.md](GOOGLE-SETUP.md) Steps 5-9) |
| Does the expected email arrive in a real inbox? | **Not tested**, same reason |
| Does the deployed Apps Script reply have browser-readable CORS headers? | **Not tested.** The page is designed not to depend on it (README) |
| Is the application logic correct against a simulation of Google's services? | Yes: 104 backend/validation tests, 11/11 mutations detected |
| Does the real page behave correctly (validation, duplicates, failures, spam, mobile)? | Yes against the simulated backend: 20/20 browser scenarios |

"Simulation" means `tests/gas-harness.js`: the real, unmodified `apps-script/Code.gs` running in a Node sandbox with in-memory fakes of
`SpreadsheetApp`, `MailApp`, `CacheService`, `PropertiesService`, `LockService`, `ContentService`, `Utilities`. The fakes enforce some real
constraints (cache TTL maximum 21600 s, `setValues` dimension checks, string-only cache values, signed digest bytes) but they cannot prove
real Google behaviour.

## 1. Backend and validation tests (Node, `npm test`)

**104 tests, 104 passed, 0 failed.** Covers:

- Happy path: one row with every column correct, UTC timestamp, plain-text cell format on all 13 cells, header row and frozen row, owner email
  (recipient, `replyTo`, subject limited to reference + allow-listed grade, body content), Tamil text intact, multi-line messages, case-insensitive ids, unknown fields ignored.
- **Duplicate submission:** same id twice gives one row and one email; still detected after cache eviction (sheet scan); uppercase replay; a save that throws *after* the write is
  recovered by the retry as `duplicate` (no second row).
- **Spam / abuse:** honeypot, too-fast / missing / NaN fill time, exact minimum accepted, malformed or missing ids, non-JSON / array / null / empty bodies, oversized body,
  per-phone limit (formatting variants count as one number), hourly cap with reset and pruning, daily cap with day rollover, rejected requests do not consume caps, lock not obtained.
- **Server-side validation:** per-field errors returned, non-string values rejected, formula-looking text neutralised (`= + - @`), control/bidi characters removed, email header injection rejected.
- **Email failure modes:** owner email missing/invalid, `MailApp` throwing, daily email quota low: in every case the row is still saved and the column records what happened; no personal data in logs.
- **Configuration problems:** no bound spreadsheet, unexpected exception (no detail leaked), `doGet` health check reveals nothing, `setup()` idempotent, `testSubmission()` end to end.
- **Client/server parity:** 60 shared vectors (`tests/vectors.js`) must give identical verdicts **and identical normalised output** in `site/validation.js` and `Code.gs`.

### Mutation check (are the tests able to fail?)

Eleven deliberate bugs were injected into temporary copies of `Code.gs`; each must make at least one test fail. **11 of 11 detected**:
honeypot removed, sheet-level dedupe removed, formula guard removed, minimum fill time removed, lock ignored, daily cap removed, email errors not caught,
consent made optional, row write skipped, ZWJ/ZWNJ stripped from names, name regex without ZWJ/ZWNJ. (Two mutants first failed to apply because my search pattern did not match the source text; they were corrected and re-run, not counted as passes.)

## 2. Browser end-to-end tests (real page in iframes against the fault-injecting local API)

**20 scenarios, 20 passed**, each run on the final files (`tests/browser/e2e.js`). The API is the real `Code.gs`; faults are injected at the HTTP layer.

| Area | Scenario | Result |
|---|---|---|
| Validation | Empty submit: 5 fields flagged, summary listed and focused, **no network request**, nothing saved; editing clears the field's error | Pass |
| Validation | Bad values (formula name, short phone, bad email, digit name, past date): flagged, no request | Pass |
| Spam | Instant submit rejected by server ("very quick"), nothing saved; succeeds after waiting | Pass |
| Spam | Filled honeypot: not saved, no success shown; honeypot hidden and not tabbable | Pass |
| Valid submit | Button disabled + "Sending", fields locked, `aria-busy`; success panel focused; row data, owner email, **reference on screen equals reference in sheet**; no email claim in the text | Pass |
| Duplicate | Two clicks + a forged submit event: **one request, one row** | Pass |
| Failure | **Row saved but reply unreadable (no CORS)**: page says "could not confirm", does *not* claim success; retry returns `duplicate`; still one row, one email | Pass |
| Failure | Connection dropped before save; retry succeeds; one row | Pass |
| Failure | Connection dropped after save; retry succeeds; **no duplicate** | Pass |
| Failure | HTML error page; HTTP 500; wrong reference in a `saved` reply; server error after save: none claims success; retry ends with exactly one row | Pass (4) |
| Failure | Hang: timeout fires at about 3 s, no success claimed | Pass |
| Abuse | 4th enquiry from the same phone refused with an honest message and no pointless retry button | Pass |
| Safety | `<img onerror>` / `<script>` in the message: nothing executes, nothing injected, message not reflected, stored verbatim as inert text | Pass |
| Dates | Date input min/max set; visit date saved | Pass |
| Shipped state | With the placeholder `config.js`: "Backend not connected" banner, honest message instead of success, **no network request** | Pass |
| Mobile/desktop | At 320, 375, 768 and 1280 px (client width verified): no horizontal overflow; all form controls at least 44 px tall; inputs at least 16 px (no iOS zoom); single column below 760 px, two above; hamburger only below 760 px and it opens/closes; bottom bar only on mobile | Pass |
| Keyboard/ARIA | Roving-tabindex tabs with arrow keys, FAQ toggles, unique ids, all `aria-*` references resolve, every control labelled | Pass |

### Frontend mutation check

Four bugs were injected into temporary copies of `app.js`; each had to fail the browser tests. **4 of 4 detected**: accept any reference as success, treat network errors as success, remove the in-flight guard, generate a new id per attempt (this one produced a duplicate row, showing why idempotency matters).

### Visual check

Screenshots were taken at 390 px width (hero, form, error state). The preview pane is narrow, so I could not screenshot a true 1280 px desktop render; desktop layout is verified by the measured checks above, not by eye.

## 3. Static, accessibility and security checks (`python -I tests/static_checks.py`)

**66 checks, 66 passed.** JavaScript syntax (Code.gs checked as V8 JavaScript, all other scripts), JSON manifest, `lang`, title, viewport, one `h1`, heading order, unique ids, ARIA/anchor references,
every control labelled, autocomplete and `aria-required`, skip link, live regions, honeypot hidden from assistive tech, CSP present with `form-action 'none'` and no `unsafe-*`, no inline script/style/handlers,
no `innerHTML`/`eval`, only Google Fonts as third-party hosts, form has no `action`, all local files exist, grade list parity (HTML, JS, Code.gs), no keys/tokens/deployment ids/private keys anywhere,
only `example.com` addresses in shipped files, owner email absent from frontend and read from Script Properties in the backend, reduced-motion and focus styles present, and **19 WCAG colour-contrast pairs** (text at least 4.5:1, UI components at least 3:1; lowest text pair 4.61:1, lowest UI pair 4.08:1 after the fix below).

## 4. Problems found and fixed during testing

1. **Invisible characters in source.** My editing tool converted some `\uXXXX` escapes into literal zero-width/BOM characters in `Code.gs` and `validation.js`. Behaviour was unchanged, but invisible characters in code are unreviewable. Restored to explicit escapes and verified the source is plain ASCII.
2. **Input borders failed WCAG 1.4.11** (2.61:1 against 3:1). Changed to `#6b8379` (4.08:1 on white).
3. **Invalid-field styling never applied** (red border/background lost to a more specific CSS rule). Found by looking at a screenshot; fixed and confirmed by computed style.
4. **Sticky bottom bar could hide a focused field.** Added `scroll-padding-bottom`.
5. The static checker itself had two false positives (a code comment, test-only email addresses); the checker was corrected rather than the code.

## 5. Not executed (be aware)

- **Any run against Google**: no real Sheet row, no real email, no real deployment, no authorisation flow, no check that the formula guard behaves as intended in real Sheets cells, no check of the real `/exec` redirect/CORS behaviour.
- **Real quota behaviour** (email quota exhaustion, concurrent executions).
- **Safari, Firefox, real iOS/Android devices, screen readers** (VoiceOver/TalkBack/NVDA). Keyboard and ARIA structure were checked programmatically only.
- **Lighthouse / axe-core**: not available here; the static checker is a partial substitute, not an equivalent.
- **True concurrency**: the script lock is tested only as "lock unavailable gives `busy`"; simultaneous real requests were not generated.
- **Network conditions** such as slow 3G, and the page when Google Fonts are blocked (system font fallbacks are specified, not exercised).

## 6. Reproduce

```bash
npm test                              # 104 tests
python -I tests/static_checks.py      # 66 checks
node tests/mock-server.js             # then open http://127.0.0.1:8788/__tests/runner.html and run: await runE2E('validSubmission')
node tests/mock-server.js --real-config --api-port 8797 --site-port 8789   # run runE2E('notConnected') from http://127.0.0.1:8789/__tests/runner.html
```
