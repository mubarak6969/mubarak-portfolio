/**
 * Smart Enquiry System - Demo V1: Google Apps Script backend.
 *
 * Receives enquiries from the static frontend, validates them, saves one row to
 * the bound Google Sheet and emails the owner. See docs/GOOGLE-SETUP.md.
 *
 * @OnlyCurrentDoc
 *
 * Contract (the browser sends JSON as text/plain so no CORS preflight happens):
 *   POST body: { submissionId, elapsedMs, website, parentName, phone, email,
 *                childName, grade, visitDate, message, consent }
 *   Response:  { status: 'saved' | 'duplicate', reference }
 *              { status: 'rejected', code, fieldErrors? }
 *              { status: 'rate_limited', code }
 *              { status: 'error', code }
 *
 * The response says 'saved' ONLY after the row has been written to the sheet.
 * Email is best effort and is recorded in the sheet ("Email notification"
 * column); it is deliberately not reported to the visitor.
 *
 * CONFIGURATION lives in Script Properties (Project Settings), never in code:
 *   OWNER_EMAIL  (required for email)  address that receives notifications
 *   HOURLY_CAP   (optional, default 30)  max saved enquiries per hour
 *   DAILY_CAP    (optional, default 100) max saved enquiries per day
 */

var VERSION = '1.0.0';
var SHEET_NAME = 'Enquiries';

var HEADERS = [
  'Received (UTC)', 'Reference', 'Submission ID', 'Parent name', 'Phone', 'Email',
  'Child name', 'Grade', 'Preferred visit', 'Message', 'Consent',
  'Email notification', 'Status'
];
var COL = {
  RECEIVED: 1, REFERENCE: 2, ID: 3, PARENT: 4, PHONE: 5, EMAIL: 6, CHILD: 7,
  GRADE: 8, VISIT: 9, MESSAGE: 10, CONSENT: 11, EMAIL_STATUS: 12, STATUS: 13
};

var GRADES = ['Nursery', 'LKG', 'UKG'];
(function () { for (var i = 1; i <= 12; i++) GRADES.push('Grade ' + i); })();

var LIMITS = {
  maxBodyChars: 8192,
  parentMax: 80,
  childMax: 60,
  emailMax: 120,
  messageMax: 500,
  maxAheadDays: 120,
  minFillMs: 3000,          // humans cannot fill the form faster (spoofable, see SECURITY doc)
  phoneMaxPer6h: 3,         // best effort: CacheService may evict entries
  defaultHourlyCap: 30,     // authoritative: PropertiesService counters
  defaultDailyCap: 100,
  mailQuotaReserve: 10,     // stop emailing when fewer sends than this remain today
  lockWaitMs: 10000,
  dedupeScanRows: 300
};

var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// \u200C/\u200D (ZWNJ/ZWJ) are allowed: Tamil, Malayalam and Hindi names legitimately use them.
var NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}\u200C\u200D .'\u2019\-]*$/u;
var EMAIL_RE = /^[A-Za-z0-9][A-Za-z0-9._%+\-]*@[A-Za-z0-9](?:[A-Za-z0-9\-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9\-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;
// Control characters, zero-width space, directional marks/overrides and BOM. Newline (\n) and tab are
// handled separately; ZWNJ/ZWJ are kept on purpose.
var CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

/* ------------------------------------------------------------------ */
/* Web app entry points                                                */
/* ------------------------------------------------------------------ */

function doGet() {
  // Health check only. Reveals nothing about the sheet or configuration.
  return json_({ ok: true, service: 'school-enquiry-endpoint', version: VERSION });
}

function doPost(e) {
  var result;
  try {
    result = handle_(e);
  } catch (err) {
    // Never log submitted data (personal information), only the error text.
    console.error('doPost failed: ' + (err && err.message ? err.message : err));
    result = { status: 'error', code: 'server_error' };
  }
  return json_(result);
}

/* ------------------------------------------------------------------ */
/* Request handling                                                    */
/* ------------------------------------------------------------------ */

function handle_(e) {
  if (!e || !e.postData || typeof e.postData.contents !== 'string') {
    return rejected_('bad_request');
  }
  var contents = e.postData.contents;
  if (contents.length > LIMITS.maxBodyChars) return rejected_('too_large');

  var raw;
  try { raw = JSON.parse(contents); } catch (parseErr) { return rejected_('bad_request'); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return rejected_('bad_request');

  // Honeypot: a real visitor never sees or fills this field.
  if (raw.website !== undefined && raw.website !== null && raw.website !== '') {
    return rejected_('spam');
  }

  var elapsed = Number(raw.elapsedMs);
  if (!isFinite(elapsed) || elapsed < LIMITS.minFillMs) return rejected_('too_fast');

  if (typeof raw.submissionId !== 'string' || !UUID_RE.test(raw.submissionId)) {
    return rejected_('bad_request');
  }
  var submissionId = raw.submissionId.toLowerCase();

  var checked = validate_(raw, new Date());
  if (!checked.ok) {
    return { status: 'rejected', code: 'validation', fieldErrors: checked.errors };
  }
  var data = checked.clean;
  var reference = 'ENQ-' + submissionId.substr(0, 8).toUpperCase();

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LIMITS.lockWaitMs)) return { status: 'error', code: 'busy' };

  var rowIndex;
  var sheet;
  var ss;
  try {
    ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) return { status: 'error', code: 'not_configured' };
    sheet = getOrCreateSheet_(ss);
    var cache = CacheService.getScriptCache();

    // Idempotency: a retry of an already saved submission must not add a row.
    if (cache.get('ID_' + submissionId) || idExistsInSheet_(sheet, submissionId)) {
      return { status: 'duplicate', reference: reference };
    }

    var now = new Date();
    var props = PropertiesService.getScriptProperties();
    var caps = readCaps_(props);
    var counters = readCounters_(props, now);
    if (counters.hour >= caps.hour || counters.day >= caps.day) {
      return { status: 'rate_limited', code: 'capacity' };
    }
    var phoneKey = 'PH_' + sha256Hex_(data.phone);
    var phoneCount = Number(cache.get(phoneKey) || 0);
    if (phoneCount >= LIMITS.phoneMaxPer6h) {
      return { status: 'rate_limited', code: 'too_many' };
    }

    rowIndex = sheet.getLastRow() + 1;
    var row = [
      Utilities.formatDate(now, 'UTC', "yyyy-MM-dd'T'HH:mm:ss'Z'"),
      reference,
      submissionId,
      sheetSafe_(data.parentName),
      data.phone,
      sheetSafe_(data.email),
      sheetSafe_(data.childName),
      data.grade,
      data.visitDate,
      sheetSafe_(data.message),
      'Yes',
      'pending',
      'New'
    ];
    var range = sheet.getRange(rowIndex, 1, 1, HEADERS.length);
    range.setNumberFormat('@'); // plain text: nothing typed by a visitor is evaluated as a formula
    range.setValues([row]);

    writeCounters_(props, now, counters);
    cache.put('ID_' + submissionId, '1', 21600);
    cache.put(phoneKey, String(phoneCount + 1), 21600);
  } finally {
    lock.releaseLock();
  }

  // The row is saved. Email is best effort and never changes the outcome.
  var emailStatus = notifyOwner_(data, reference, rowIndex, ss);
  recordEmailStatus_(sheet, rowIndex, submissionId, emailStatus);

  return { status: 'saved', reference: reference };
}

/* ------------------------------------------------------------------ */
/* Validation (kept in step with site/validation.js; tests/vectors.json) */
/* ------------------------------------------------------------------ */

function cleanLine_(value, max) {
  var s = String(value).replace(CONTROL_RE, '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max + 1) : s; // keep one extra char so over-length is detectable
}

function cleanText_(value, max) {
  var s = String(value).replace(/\r\n?/g, '\n').replace(CONTROL_RE, '');
  s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return s.length > max ? s.slice(0, max + 1) : s;
}

function normalizePhone_(value) {
  var s = String(value).replace(/[\s\-().]/g, '');
  if (!/^\+?\d{10,15}$/.test(s)) return null;
  var d = s.replace(/^\+/, '');
  if (d.length === 10 && !/^[6-9]/.test(d)) return null;
  if (d.length === 12 && d.slice(0, 2) === '91' && !/^[6-9]/.test(d.slice(2))) return null;
  if (/^(\d)\1+$/.test(d)) return null;
  return d;
}

function isoDate_(d) {
  return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
}
function pad2_(n) { return (n < 10 ? '0' : '') + n; }

function validDateString_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  var d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return isoDate_(d) === s;
}

/** Returns { ok, errors, clean }. `today` is injectable for tests. */
function validate_(raw, today) {
  var errors = {};
  var clean = {};
  var fields = ['parentName', 'phone', 'email', 'childName', 'grade', 'visitDate', 'message'];
  for (var i = 0; i < fields.length; i++) {
    var v = raw[fields[i]];
    if (v !== undefined && v !== null && typeof v !== 'string') errors[fields[i]] = 'Invalid value.';
  }

  if (!errors.parentName) {
    var parent = cleanLine_(raw.parentName || '', LIMITS.parentMax);
    if (parent.length < 2) errors.parentName = 'Enter the parent or guardian name.';
    else if (parent.length > LIMITS.parentMax || !NAME_RE.test(parent)) errors.parentName = 'Use letters, spaces, . \' or - only (max 80).';
    else clean.parentName = parent;
  }

  if (!errors.phone) {
    var phone = normalizePhone_(raw.phone || '');
    if (!phone) errors.phone = 'Enter a valid mobile number (10 to 15 digits).';
    else clean.phone = phone;
  }

  clean.email = '';
  if (!errors.email && raw.email !== undefined && raw.email !== null && String(raw.email).trim() !== '') {
    var email = String(raw.email).trim();
    if (email.length > LIMITS.emailMax || !EMAIL_RE.test(email) || email.indexOf('..') !== -1) {
      errors.email = 'Enter a valid email address or leave it blank.';
    } else {
      clean.email = email.toLowerCase();
    }
  }

  if (!errors.childName) {
    var child = cleanLine_(raw.childName || '', LIMITS.childMax);
    if (child.length < 2) errors.childName = "Enter your child's name.";
    else if (child.length > LIMITS.childMax || !NAME_RE.test(child)) errors.childName = 'Use letters, spaces, . \' or - only (max 60).';
    else clean.childName = child;
  }

  if (!errors.grade) {
    if (GRADES.indexOf(raw.grade) === -1) errors.grade = 'Choose the class you are applying for.';
    else clean.grade = raw.grade;
  }

  clean.visitDate = '';
  if (!errors.visitDate && raw.visitDate !== undefined && raw.visitDate !== null && raw.visitDate !== '') {
    var vd = raw.visitDate;
    var min = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 1));
    var max = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + LIMITS.maxAheadDays + 1));
    if (!validDateString_(vd) || vd < isoDate_(min) || vd > isoDate_(max)) {
      errors.visitDate = 'Choose a date from today up to ' + LIMITS.maxAheadDays + ' days ahead.';
    } else {
      clean.visitDate = vd;
    }
  }

  clean.message = '';
  if (!errors.message && raw.message !== undefined && raw.message !== null) {
    var msg = cleanText_(raw.message, LIMITS.messageMax);
    if (msg.length > LIMITS.messageMax) errors.message = 'Keep the message under ' + LIMITS.messageMax + ' characters.';
    else clean.message = msg;
  }

  if (raw.consent !== true) errors.consent = 'Please tick the box so we can contact you.';
  clean.consent = true;

  var ok = true;
  for (var k in errors) { if (Object.prototype.hasOwnProperty.call(errors, k)) ok = false; }
  return { ok: ok, errors: errors, clean: clean };
}

/* ------------------------------------------------------------------ */
/* Sheet, counters, email                                              */
/* ------------------------------------------------------------------ */

function getOrCreateSheet_(ss) {
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADERS.length).setNumberFormat('@').setValues([HEADERS]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/** Neutralise spreadsheet formula injection in text exported to CSV/Excel. */
function sheetSafe_(s) {
  s = String(s);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

function idExistsInSheet_(sheet, id) {
  var last = sheet.getLastRow();
  if (last < 2) return false;
  var start = Math.max(2, last - LIMITS.dedupeScanRows + 1);
  var values = sheet.getRange(start, COL.ID, last - start + 1, 1).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]).toLowerCase() === id) return true;
  }
  return false;
}

function readCaps_(props) {
  var h = Number(props.getProperty('HOURLY_CAP'));
  var d = Number(props.getProperty('DAILY_CAP'));
  return {
    hour: h > 0 ? h : LIMITS.defaultHourlyCap,
    day: d > 0 ? d : LIMITS.defaultDailyCap
  };
}

function counterKeys_(now) {
  return {
    hour: 'RL_H_' + Utilities.formatDate(now, 'UTC', 'yyyyMMddHH'),
    day: 'RL_D_' + Utilities.formatDate(now, 'UTC', 'yyyyMMdd')
  };
}

function readCounters_(props, now) {
  var keys = counterKeys_(now);
  return {
    hour: Number(props.getProperty(keys.hour) || 0),
    day: Number(props.getProperty(keys.day) || 0)
  };
}

function writeCounters_(props, now, counters) {
  var keys = counterKeys_(now);
  var all = props.getKeys();
  for (var i = 0; i < all.length; i++) {          // prune expired counters
    if (all[i].indexOf('RL_') === 0 && all[i] !== keys.hour && all[i] !== keys.day) {
      props.deleteProperty(all[i]);
    }
  }
  var update = {};
  update[keys.hour] = String(counters.hour + 1);
  update[keys.day] = String(counters.day + 1);
  props.setProperties(update);
}

function sha256Hex_(text) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  var hex = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    hex += (b < 16 ? '0' : '') + b.toString(16);
  }
  return hex;
}

/** Returns the text stored in the "Email notification" column. */
function notifyOwner_(data, reference, rowIndex, ss) {
  var owner = String(PropertiesService.getScriptProperties().getProperty('OWNER_EMAIL') || '').trim();
  if (!owner || !EMAIL_RE.test(owner)) return 'not configured';
  try {
    if (MailApp.getRemainingDailyQuota() <= LIMITS.mailQuotaReserve) return 'skipped: daily email quota low';
    var lines = [
      'A new enquiry was submitted through the enquiry form (demonstration system).',
      '',
      'Reference:        ' + reference,
      'Parent/guardian:  ' + data.parentName,
      'Phone:            ' + data.phone,
      'Email:            ' + (data.email || '(not given)'),
      'Child:            ' + data.childName,
      'Class applying:   ' + data.grade,
      'Preferred visit:  ' + (data.visitDate || '(not given)'),
      '',
      'Message:',
      data.message || '(none)',
      '',
      'Saved in the "' + SHEET_NAME + '" sheet, row ' + rowIndex + '.',
      ss.getUrl()
    ];
    var options = { to: owner, subject: 'New enquiry ' + reference + ' - ' + data.grade, body: lines.join('\n'), name: 'Enquiry form' };
    if (data.email) options.replyTo = data.email;
    MailApp.sendEmail(options);
    return 'sent ' + Utilities.formatDate(new Date(), 'UTC', "yyyy-MM-dd'T'HH:mm:ss'Z'");
  } catch (err) {
    console.error('Email failed for ' + reference + ': ' + (err && err.message ? err.message : err));
    return 'failed';
  }
}

function recordEmailStatus_(sheet, rowIndex, submissionId, text) {
  try {
    var idCell = String(sheet.getRange(rowIndex, COL.ID).getValue()).toLowerCase();
    if (idCell === submissionId) sheet.getRange(rowIndex, COL.EMAIL_STATUS).setValue(text);
  } catch (err) {
    console.error('Could not record email status: ' + (err && err.message ? err.message : err));
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function rejected_(code) { return { status: 'rejected', code: code }; }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ------------------------------------------------------------------ */
/* Functions you run by hand from the Apps Script editor               */
/* ------------------------------------------------------------------ */

/** Run once: creates the sheet/headers and triggers the authorisation prompt. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Open this script from the spreadsheet: Extensions > Apps Script.');
  getOrCreateSheet_(ss);
  var owner = String(PropertiesService.getScriptProperties().getProperty('OWNER_EMAIL') || '').trim();
  var quota = MailApp.getRemainingDailyQuota(); // also makes Google ask for the email permission
  console.log('Sheet "' + SHEET_NAME + '" is ready. Remaining email quota today: ' + quota);
  console.log(owner && EMAIL_RE.test(owner)
    ? 'OWNER_EMAIL is set. Next: run testSubmission(), then deploy as a web app.'
    : 'OWNER_EMAIL is NOT set (or invalid). Add it under Project Settings > Script Properties.');
}

/** Sends one synthetic enquiry through the real code path (adds a real row and sends a real email). */
function testSubmission() {
  var id = Utilities.getUuid();
  var payload = {
    submissionId: id, elapsedMs: 8000, website: '',
    parentName: 'Test Parent', phone: '9876543210', email: '',
    childName: 'Test Child', grade: 'Grade 1', visitDate: '',
    message: 'Editor test from testSubmission()', consent: true
  };
  var out = doPost({ postData: { contents: JSON.stringify(payload), type: 'text/plain' } });
  console.log(out.getContent());
}
