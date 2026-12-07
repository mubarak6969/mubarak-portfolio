'use strict';
/*
 * Loads the REAL apps-script/Code.gs into a Node vm sandbox and gives it in-memory
 * fakes of the Google services it uses. This tests Code.gs's own logic. It does NOT
 * prove how Google's real services behave (formula handling in cells, email delivery,
 * CORS on the deployed URL, quotas). Those need the manual checks in docs/GOOGLE-SETUP.md.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const CODE_PATH = process.env.GAS_CODE_PATH || path.join(__dirname, '..', 'apps-script', 'Code.gs');

function pad(n, w) { return String(n).padStart(w || 2, '0'); }

function formatDate(date, tz, fmt) {
  if (tz !== 'UTC') throw new Error('fake formatDate supports UTC only');
  const map = {
    yyyy: date.getUTCFullYear(), MM: pad(date.getUTCMonth() + 1), dd: pad(date.getUTCDate()),
    HH: pad(date.getUTCHours()), mm: pad(date.getUTCMinutes()), ss: pad(date.getUTCSeconds())
  };
  return fmt.replace(/'([^']*)'|yyyy|MM|dd|HH|mm|ss/g, (m, lit) => (lit !== undefined ? lit : map[m]));
}

function createBackend(options) {
  options = options || {};
  const state = {
    nowMs: options.nowMs || Date.parse('2026-03-10T10:00:00Z'),
    mails: [], logs: [], errors: [],
    props: Object.assign({ OWNER_EMAIL: 'owner@example.com' }, options.props || {}),
    cache: new Map(),
    sheets: {},
    mailQuota: 100,
    failMail: false,
    lockAvailable: true,
    hasSpreadsheet: true,
    failCachePut: false,
    sheetWrites: 0,
    clock: options.liveClock ? () => Date.now() : null
  };

  class Range {
    constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
    getValues() {
      const out = [];
      for (let i = 0; i < this.nr; i++) {
        const row = [];
        for (let j = 0; j < this.nc; j++) row.push(this.sheet.cell(this.r + i, this.c + j).v);
        out.push(row);
      }
      return out;
    }
    getValue() { return this.getValues()[0][0]; }
    setValues(values) {
      if (values.length !== this.nr || values.some((row) => row.length !== this.nc)) {
        throw new Error('Exception: The number of rows/columns in the data does not match the range.');
      }
      values.forEach((row, i) => row.forEach((v, j) => { this.sheet.cell(this.r + i, this.c + j).v = v; }));
      state.sheetWrites++;
      return this;
    }
    setValue(v) { return this.setValues([[v]]); }
    setNumberFormat(f) {
      for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sheet.cell(this.r + i, this.c + j).fmt = f;
      return this;
    }
  }
  class Sheet {
    constructor(name) { this.name = name; this.cells = new Map(); this.max = 0; this.frozen = 0; }
    cell(r, c) {
      const k = r + ':' + c;
      if (!this.cells.has(k)) this.cells.set(k, { v: '', fmt: 'General' });
      if (r > this.max && (this.cells.get(k).v !== '')) this.max = r;
      return this.cells.get(k);
    }
    getLastRow() {
      let last = 0;
      this.cells.forEach((cell, k) => { if (cell.v !== '') last = Math.max(last, Number(k.split(':')[0])); });
      return last;
    }
    getRange(r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); }
    setFrozenRows(n) { this.frozen = n; }
    rowValues(r, n) { return this.getRange(r, 1, 1, n || 13).getValues()[0]; }
  }
  const spreadsheet = {
    getSheetByName: (n) => state.sheets[n] || null,
    insertSheet: (n) => { state.sheets[n] = new Sheet(n); return state.sheets[n]; },
    getUrl: () => 'https://docs.google.com/spreadsheets/d/FAKE_SHEET_ID/edit'
  };

  const sandbox = {
    console: {
      log: (...a) => state.logs.push(a.join(' ')),
      error: (...a) => state.errors.push(a.join(' '))
    },
    SpreadsheetApp: { getActiveSpreadsheet: () => (state.hasSpreadsheet ? spreadsheet : null) },
    MailApp: {
      sendEmail(opts) {
        if (state.failMail) throw new Error('Service invoked too many times for one day: email.');
        state.mails.push(JSON.parse(JSON.stringify(opts)));
      },
      getRemainingDailyQuota: () => state.mailQuota
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (state.cache.has(k) ? state.cache.get(k) : null),
        put: (k, v, ttl) => {
          if (state.failCachePut) throw new Error('Exception: cache unavailable');
          if (typeof v !== 'string') throw new Error('cache values must be strings');
          if (ttl > 21600) throw new Error('Exception: Invalid argument: expirationInSeconds (max 21600)');
          state.cache.set(k, v);
        }
      })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (Object.prototype.hasOwnProperty.call(state.props, k) ? state.props[k] : null),
        getKeys: () => Object.keys(state.props),
        deleteProperty(k) { delete state.props[k]; },
        setProperties(o) { Object.assign(state.props, o); }
      })
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => state.lockAvailable, releaseLock: () => {} })
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (s) => ({ setMimeType() { return this; }, getContent: () => s })
    },
    Utilities: {
      formatDate,
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      // Real Apps Script returns SIGNED bytes (-128..127); mimic that.
      computeDigest: (alg, text) => Array.from(new Int8Array(crypto.createHash('sha256').update(String(text), 'utf8').digest()))
    }
  };

  class FakeDate extends Date {
    constructor(...a) { if (a.length === 0) super(state.clock ? state.clock() : state.nowMs); else super(...a); }
    static now() { return state.clock ? state.clock() : state.nowMs; }
  }
  sandbox.Date = FakeDate;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(CODE_PATH, 'utf8'), ctx, { filename: 'Code.gs' });

  function post(body) {
    const contents = typeof body === 'string' ? body : JSON.stringify(body);
    return JSON.parse(ctx.doPost({ postData: { contents, type: 'text/plain' } }).getContent());
  }

  return {
    ctx, state, post,
    get: () => JSON.parse(ctx.doGet({}).getContent()),
    rows: () => {
      const sh = state.sheets.Enquiries;
      if (!sh) return [];
      const out = [];
      for (let r = 2; r <= sh.getLastRow(); r++) out.push(sh.rowValues(r));
      return out;
    },
    sheet: () => state.sheets.Enquiries,
    advance: (ms) => { state.nowMs += ms; }
  };
}

function validPayload(over) {
  return Object.assign({
    submissionId: crypto.randomUUID(),
    elapsedMs: 9000,
    website: '',
    parentName: 'Maya Thomas',
    phone: '98765 43210',
    email: 'maya@example.com',
    childName: 'Aarav',
    grade: 'Grade 3',
    visitDate: '2026-03-20',
    message: 'Is transport available?',
    consent: true
  }, over || {});
}

module.exports = { createBackend, validPayload };
