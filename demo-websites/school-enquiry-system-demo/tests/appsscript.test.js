'use strict';
/* Tests Code.gs logic against in-memory fakes of Google services (see gas-harness.js). */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createBackend, validPayload } = require('./gas-harness');
const { vectors, TODAY } = require('./vectors');
const V = require('../site/validation.js');

const COL = { RECEIVED: 0, REFERENCE: 1, ID: 2, PARENT: 3, PHONE: 4, EMAIL: 5, CHILD: 6, GRADE: 7, VISIT: 8, MESSAGE: 9, CONSENT: 10, EMAIL_STATUS: 11, STATUS: 12 };
const refOf = (id) => 'ENQ-' + id.slice(0, 8).toUpperCase();

describe('happy path', () => {
  test('valid enquiry is saved as one row and the owner is emailed', () => {
    const b = createBackend();
    const p = validPayload();
    const res = b.post(p);
    assert.deepEqual(res, { status: 'saved', reference: refOf(p.submissionId) });

    const rows = b.rows();
    assert.equal(rows.length, 1);
    const r = rows[0];
    assert.equal(r[COL.RECEIVED], '2026-03-10T10:00:00Z');
    assert.equal(r[COL.REFERENCE], refOf(p.submissionId));
    assert.equal(r[COL.ID], p.submissionId);
    assert.equal(r[COL.PARENT], 'Maya Thomas');
    assert.equal(r[COL.PHONE], '9876543210');
    assert.equal(r[COL.EMAIL], 'maya@example.com');
    assert.equal(r[COL.CHILD], 'Aarav');
    assert.equal(r[COL.GRADE], 'Grade 3');
    assert.equal(r[COL.VISIT], '2026-03-20');
    assert.equal(r[COL.MESSAGE], 'Is transport available?');
    assert.equal(r[COL.CONSENT], 'Yes');
    assert.equal(r[COL.STATUS], 'New');
    assert.match(r[COL.EMAIL_STATUS], /^sent 2026-03-10T10:00:00Z$/);

    assert.equal(b.state.mails.length, 1);
    const m = b.state.mails[0];
    assert.equal(m.to, 'owner@example.com');
    assert.equal(m.replyTo, 'maya@example.com');
    assert.match(m.subject, /^New enquiry ENQ-[0-9A-F]{8} - Grade 3$/);
    assert.match(m.body, /Aarav/);
    assert.match(m.body, /row 2/);
  });

  test('every stored cell is plain-text formatted', () => {
    const b = createBackend();
    b.post(validPayload());
    const sh = b.sheet();
    for (let c = 1; c <= 13; c++) assert.equal(sh.cell(2, c).fmt, '@', 'column ' + c);
  });

  test('header row is created once with the expected columns and frozen', () => {
    const b = createBackend();
    b.post(validPayload());
    const sh = b.sheet();
    assert.deepEqual(sh.rowValues(1), Array.from(b.ctx.HEADERS));
    assert.equal(sh.frozen, 1);
  });

  test('email subject only contains the reference and an allow-listed grade', () => {
    const b = createBackend();
    b.post(validPayload({ message: '<script>alert(1)</script> SUBJECT-INJECTION' }));
    assert.match(b.state.mails[0].subject, /^New enquiry ENQ-[0-9A-F]{8} - (Nursery|LKG|UKG|Grade \d+)$/);
  });

  test('optional email blank: row saved, no replyTo set', () => {
    const b = createBackend();
    b.post(validPayload({ email: '' }));
    assert.equal(b.state.mails[0].replyTo, undefined);
    assert.equal(b.rows()[0][COL.EMAIL], '');
  });

  test('Tamil text is stored intact', () => {
    const b = createBackend();
    const name = 'முருகன்';
    b.post(validPayload({ parentName: name, message: 'வணக்கம்' }));
    assert.equal(b.rows()[0][COL.PARENT], name);
    assert.equal(b.rows()[0][COL.MESSAGE], 'வணக்கம்');
  });

  test('multi-line message keeps its newlines in sheet and email', () => {
    const b = createBackend();
    b.post(validPayload({ message: 'line one\nline two' }));
    assert.equal(b.rows()[0][COL.MESSAGE], 'line one\nline two');
    assert.match(b.state.mails[0].body, /line one\nline two/);
  });

  test('uppercase submission id is accepted and lower-cased', () => {
    const b = createBackend();
    const id = crypto.randomUUID();
    const res = b.post(validPayload({ submissionId: id.toUpperCase() }));
    assert.equal(res.status, 'saved');
    assert.equal(b.rows()[0][COL.ID], id);
  });

  test('unknown extra fields are ignored and cannot set the status', () => {
    const b = createBackend();
    b.post(validPayload({ status: 'Contacted', isAdmin: true, Reference: 'ENQ-HACKED00' }));
    assert.equal(b.rows()[0][COL.STATUS], 'New');
    assert.notEqual(b.rows()[0][COL.REFERENCE], 'ENQ-HACKED00');
  });
});

describe('duplicate submission', () => {
  test('same submission id twice: one row, one email, second answer is duplicate', () => {
    const b = createBackend();
    const p = validPayload();
    assert.equal(b.post(p).status, 'saved');
    const second = b.post(p);
    assert.deepEqual(second, { status: 'duplicate', reference: refOf(p.submissionId) });
    assert.equal(b.rows().length, 1);
    assert.equal(b.state.mails.length, 1);
  });

  test('still detected when the cache has been evicted (sheet scan)', () => {
    const b = createBackend();
    const p = validPayload();
    b.post(p);
    b.state.cache.clear();
    assert.equal(b.post(p).status, 'duplicate');
    assert.equal(b.rows().length, 1);
  });

  test('uppercase replay of a lowercase id is still a duplicate', () => {
    const b = createBackend();
    const p = validPayload();
    b.post(p);
    assert.equal(b.post(Object.assign({}, p, { submissionId: p.submissionId.toUpperCase() })).status, 'duplicate');
  });

  test('different ids with the same content are separate enquiries', () => {
    const b = createBackend();
    b.post(validPayload());
    assert.equal(b.post(validPayload()).status, 'saved');
    assert.equal(b.rows().length, 2);
  });

  test('a save that threw after the write is recoverable: retry returns duplicate, not a second row', () => {
    const b = createBackend();
    const p = validPayload();
    b.state.failCachePut = true;                       // makes doPost fail AFTER the row was written
    const first = b.post(p);
    assert.deepEqual(first, { status: 'error', code: 'server_error' });
    assert.equal(b.rows().length, 1, 'row was written');
    b.state.failCachePut = false;
    const retry = b.post(p);
    assert.equal(retry.status, 'duplicate');
    assert.equal(b.rows().length, 1);
  });
});

describe('spam and abuse protection', () => {
  test('filled honeypot is rejected and nothing is stored or emailed', () => {
    const b = createBackend();
    const res = b.post(validPayload({ website: 'http://spam.example' }));
    assert.deepEqual(res, { status: 'rejected', code: 'spam' });
    assert.equal(b.rows().length, 0);
    assert.equal(b.state.mails.length, 0);
  });

  test('instant submissions (elapsedMs too small / missing / not a number) are rejected', () => {
    const b = createBackend();
    for (const v of [0, 100, 2999, -5, 'abc', null, undefined, NaN]) {
      const p = validPayload({ elapsedMs: v });
      if (v === undefined) delete p.elapsedMs;
      assert.deepEqual(b.post(p), { status: 'rejected', code: 'too_fast' }, String(v));
    }
    assert.equal(b.rows().length, 0);
  });

  test('exactly the minimum fill time is accepted', () => {
    const b = createBackend();
    assert.equal(b.post(validPayload({ elapsedMs: 3000 })).status, 'saved');
  });

  test('missing or malformed submission id is rejected', () => {
    const b = createBackend();
    for (const id of [undefined, '', 'abc', 123, 'ENQ-12345678', crypto.randomUUID() + 'x', '../../etc/passwd']) {
      const p = validPayload({ submissionId: id });
      if (id === undefined) delete p.submissionId;
      assert.deepEqual(b.post(p), { status: 'rejected', code: 'bad_request' }, String(id));
    }
  });

  test('bodies that are not a JSON object are rejected', () => {
    const b = createBackend();
    for (const body of ['not json', '[]', 'null', '"str"', '42', '']) {
      assert.deepEqual(b.post(body), { status: 'rejected', code: 'bad_request' }, JSON.stringify(body));
    }
    assert.deepEqual(JSON.parse(b.ctx.doPost({}).getContent()), { status: 'rejected', code: 'bad_request' });
    assert.deepEqual(JSON.parse(b.ctx.doPost({ postData: {} }).getContent()), { status: 'rejected', code: 'bad_request' });
    assert.deepEqual(JSON.parse(b.ctx.doPost(undefined).getContent()), { status: 'rejected', code: 'bad_request' });
  });

  test('oversized body is rejected before parsing', () => {
    const b = createBackend();
    const res = b.post(JSON.stringify(validPayload({ message: 'x'.repeat(9000) })));
    assert.deepEqual(res, { status: 'rejected', code: 'too_large' });
  });

  test('same phone number is limited to 3 enquiries per window', () => {
    const b = createBackend();
    for (let i = 0; i < 3; i++) assert.equal(b.post(validPayload()).status, 'saved');
    assert.deepEqual(b.post(validPayload()), { status: 'rate_limited', code: 'too_many' });
    assert.equal(b.rows().length, 3);
    assert.equal(b.post(validPayload({ phone: '9123456780' })).status, 'saved', 'other phone unaffected');
  });

  test('phone limit treats formatting variants as the same number', () => {
    const b = createBackend();
    const variants = ['9876543210', '98765 43210', '98765-43210', '(98765) 43210'];
    variants.slice(0, 3).forEach((ph) => assert.equal(b.post(validPayload({ phone: ph })).status, 'saved'));
    assert.equal(b.post(validPayload({ phone: variants[3] })).code, 'too_many');
  });

  test('hourly cap stops new rows and resets in the next hour; old counters are pruned', () => {
    const b = createBackend({ props: { HOURLY_CAP: '2' } });
    assert.equal(b.post(validPayload({ phone: '9000000001' })).status, 'saved');
    assert.equal(b.post(validPayload({ phone: '9000000002' })).status, 'saved');
    assert.deepEqual(b.post(validPayload({ phone: '9000000003' })), { status: 'rate_limited', code: 'capacity' });
    assert.equal(b.rows().length, 2);
    b.advance(3600 * 1000);
    assert.equal(b.post(validPayload({ phone: '9000000003' })).status, 'saved');
    const hourKeys = Object.keys(b.state.props).filter((k) => k.startsWith('RL_H_'));
    assert.equal(hourKeys.length, 1, 'expired hourly counter removed');
  });

  test('daily cap stops new rows', () => {
    const b = createBackend({ props: { DAILY_CAP: '3', HOURLY_CAP: '50' } });
    for (let i = 1; i <= 3; i++) assert.equal(b.post(validPayload({ phone: '90000000' + pad2(i) })).status, 'saved');
    assert.equal(b.post(validPayload({ phone: '9000000009' })).code, 'capacity');
    b.advance(3600 * 1000);
    assert.equal(b.post(validPayload({ phone: '9000000009' })).code, 'capacity', 'same day, next hour');
    b.advance(24 * 3600 * 1000);
    assert.equal(b.post(validPayload({ phone: '9000000009' })).status, 'saved', 'next day');
  });

  test('rejected / spam requests do not consume the caps', () => {
    const b = createBackend({ props: { HOURLY_CAP: '1' } });
    b.post(validPayload({ website: 'x' }));
    b.post(validPayload({ elapsedMs: 10 }));
    b.post(validPayload({ parentName: '' }));
    assert.equal(b.post(validPayload()).status, 'saved');
  });

  test('lock not obtained: nothing saved, caller told to retry', () => {
    const b = createBackend();
    b.state.lockAvailable = false;
    assert.deepEqual(b.post(validPayload()), { status: 'error', code: 'busy' });
    assert.equal(b.rows().length, 0);
  });
});

describe('server-side validation', () => {
  test('field errors are returned and nothing is stored', () => {
    const b = createBackend();
    const res = b.post(validPayload({ parentName: '', phone: '123', grade: 'Grade 99', consent: false }));
    assert.equal(res.status, 'rejected');
    assert.equal(res.code, 'validation');
    assert.deepEqual(Object.keys(res.fieldErrors).sort(), ['consent', 'grade', 'parentName', 'phone']);
    assert.equal(b.rows().length, 0);
    assert.equal(b.state.mails.length, 0);
  });

  test('non-string values are rejected (objects, arrays, numbers)', () => {
    const b = createBackend();
    for (const [field, value] of [['parentName', { a: 1 }], ['phone', 9876543210], ['email', ['a@b.co']], ['childName', 5], ['grade', ['Grade 1']], ['message', { x: 1 }], ['visitDate', 20260320]]) {
      const res = b.post(validPayload({ [field]: value }));
      assert.equal(res.status, 'rejected', field);
      assert.ok(res.fieldErrors && res.fieldErrors[field], field);
    }
    assert.equal(b.rows().length, 0);
  });

  test('formula-looking message is stored with a leading apostrophe', () => {
    const b = createBackend();
    const messages = ['=HYPERLINK("http://evil.example","x")', '+1+1', '-2+3', '@SUM(1,1)'];
    messages.forEach((msg, i) => b.post(validPayload({ message: msg, phone: '980000000' + i })));
    const stored = b.rows().map((r) => r[COL.MESSAGE]);
    assert.deepEqual(stored, ["'=HYPERLINK(\"http://evil.example\",\"x\")", "'+1+1", "'-2+3", "'@SUM(1,1)"]);
  });

  test('a message that merely contains = later in the text is not altered', () => {
    const b = createBackend();
    b.post(validPayload({ message: '2+2=4 is fine' }));
    assert.equal(b.rows()[0][COL.MESSAGE], '2+2=4 is fine');
  });

  test('control and bidi characters are removed before storing', () => {
    const b = createBackend();
    b.post(validPayload({ message: 'hi\u0000 th\u202Eere\u0007' }));
    assert.equal(b.rows()[0][COL.MESSAGE], 'hi there');
  });

  test('email header injection attempts are rejected', () => {
    const b = createBackend();
    const res = b.post(validPayload({ email: 'a@b.co\r\nBcc: attacker@evil.example' }));
    assert.equal(res.code, 'validation');
    assert.ok(res.fieldErrors.email);
    assert.equal(b.state.mails.length, 0);
  });
});

describe('email notification', () => {
  test('saved even if the owner email is not configured; status says so', () => {
    const b = createBackend({ props: { OWNER_EMAIL: '' } });
    assert.equal(b.post(validPayload()).status, 'saved');
    assert.equal(b.state.mails.length, 0);
    assert.equal(b.rows()[0][COL.EMAIL_STATUS], 'not configured');
  });

  test('saved even if the owner email is invalid', () => {
    const b = createBackend({ props: { OWNER_EMAIL: 'not-an-address' } });
    assert.equal(b.post(validPayload()).status, 'saved');
    assert.equal(b.rows()[0][COL.EMAIL_STATUS], 'not configured');
  });

  test('saved even if MailApp throws; the failure is recorded and no personal data is logged', () => {
    const b = createBackend();
    b.state.failMail = true;
    const res = b.post(validPayload());
    assert.equal(res.status, 'saved');
    assert.equal(b.rows()[0][COL.EMAIL_STATUS], 'failed');
    const logged = b.state.errors.concat(b.state.logs).join('\n');
    assert.doesNotMatch(logged, /Maya|9876543210|Aarav|maya@example/);
  });

  test('daily email quota nearly used: row saved, email skipped', () => {
    const b = createBackend();
    b.state.mailQuota = 5;
    assert.equal(b.post(validPayload()).status, 'saved');
    assert.equal(b.state.mails.length, 0);
    assert.equal(b.rows()[0][COL.EMAIL_STATUS], 'skipped: daily email quota low');
  });

  test('email status is only written to the row that belongs to this submission', () => {
    const b = createBackend();
    const p = validPayload();
    b.post(p);
    const sh = b.sheet();
    // simulate the owner deleting/sorting so row 2 now holds a different id
    sh.getRange(2, 3).setValue('someone-else');
    sh.getRange(2, 12).setValue('untouched');
    // recordEmailStatus_ must refuse to write when the id in that row does not match
    b.ctx.recordEmailStatus_(sh, 2, p.submissionId, 'sent later');
    assert.equal(sh.getRange(2, 12).getValue(), 'untouched');
  });
});

describe('configuration problems', () => {
  test('no bound spreadsheet: clear error, nothing thrown to the caller', () => {
    const b = createBackend();
    b.state.hasSpreadsheet = false;
    assert.deepEqual(b.post(validPayload()), { status: 'error', code: 'not_configured' });
  });

  test('unexpected exception becomes a generic error without leaking details', () => {
    const b = createBackend();
    b.ctx.SpreadsheetApp.getActiveSpreadsheet = () => { throw new Error('secret internal detail 12345'); };
    const out = b.ctx.doPost({ postData: { contents: JSON.stringify(validPayload()) } }).getContent();
    assert.deepEqual(JSON.parse(out), { status: 'error', code: 'server_error' });
    assert.doesNotMatch(out, /secret/);
  });

  test('doGet is a health check that reveals no configuration', () => {
    const b = createBackend();
    const r = b.get();
    assert.deepEqual(Object.keys(r).sort(), ['ok', 'service', 'version']);
    assert.equal(r.ok, true);
  });
});

describe('editor helper functions', () => {
  test('setup() creates the sheet once and is safe to run repeatedly', () => {
    const b = createBackend();
    b.ctx.setup();
    b.ctx.setup();
    assert.deepEqual(b.sheet().rowValues(1), Array.from(b.ctx.HEADERS));
    assert.equal(b.sheet().getLastRow(), 1);
    assert.match(b.state.logs.join('\n'), /OWNER_EMAIL is set/);
  });

  test('setup() warns when OWNER_EMAIL is missing', () => {
    const b = createBackend({ props: { OWNER_EMAIL: '' } });
    b.ctx.setup();
    assert.match(b.state.logs.join('\n'), /OWNER_EMAIL is NOT set/);
  });

  test('setup() fails with guidance when the script is not bound to a sheet', () => {
    const b = createBackend();
    b.state.hasSpreadsheet = false;
    assert.throws(() => b.ctx.setup(), /Extensions > Apps Script/);
  });

  test('testSubmission() exercises the real path: one row and one email', () => {
    const b = createBackend();
    b.ctx.testSubmission();
    assert.equal(b.rows().length, 1);
    assert.equal(b.state.mails.length, 1);
    assert.match(b.state.logs.join('\n'), /"status":"saved"/);
  });
});

describe('client/server validation parity (shared vectors)', () => {
  const b = createBackend();
  const today = new Date(TODAY);
  for (const v of vectors) {
    test(v.name, () => {
      const server = b.ctx.validate_(JSON.parse(JSON.stringify(v.input)), today);
      const client = V.validate(v.input, today);
      const sKeys = Object.keys(server.errors).sort();
      const cKeys = Object.keys(client.errors).sort();
      assert.deepEqual(sKeys, v.errors.slice().sort(), 'server verdict');
      assert.deepEqual(cKeys, v.errors.slice().sort(), 'client verdict');
      if (v.errors.length === 0) {
        for (const k of Object.keys(v.clean || {})) {
          assert.equal(server.clean[k], v.clean[k], 'server clean.' + k);
          assert.equal(client.clean[k], v.clean[k], 'client clean.' + k);
        }
        assert.deepEqual(JSON.parse(JSON.stringify(server.clean)), client.clean, 'identical normalised output');
      }
    });
  }
});

function pad2(n) { return String(n).padStart(2, '0'); }
