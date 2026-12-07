'use strict';
/*
 * Shared validation vectors. Both the client validator (site/validation.js) and the
 * server validator (apps-script/Code.gs) must give the same verdict for every entry.
 * `errors` lists the fields expected to fail ([] = valid). `clean` is an optional
 * partial check of the normalised output.
 * Reference clock: 2026-03-10T10:00:00Z.
 */
const TODAY = '2026-03-10T10:00:00Z';

function base(over) {
  return Object.assign({
    parentName: 'Maya Thomas', phone: '9876543210', email: 'maya@example.com', childName: 'Aarav',
    grade: 'Grade 3', visitDate: '2026-03-20', message: 'Hello', consent: true
  }, over || {});
}

const vectors = [
  // ---- valid ----
  { name: 'fully valid', input: base(), errors: [], clean: { phone: '9876543210', email: 'maya@example.com' } },
  { name: 'minimal valid (optional fields blank)', input: base({ email: '', visitDate: '', message: '' }), errors: [], clean: { email: '', visitDate: '', message: '' } },
  { name: 'phone with +91 and dashes', input: base({ phone: '+91 98765-43210' }), errors: [], clean: { phone: '919876543210' } },
  { name: 'phone with brackets', input: base({ phone: '(98765) 43210' }), errors: [], clean: { phone: '9876543210' } },
  { name: 'apostrophe and hyphen in names', input: base({ parentName: "Anne D'Souza-Rao", childName: 'Mary-Jane' }), errors: [] },
  { name: 'Tamil names', input: base({ parentName: 'முருகன்', childName: 'அர்ஜுன்' }), errors: [] },
  { name: 'Malayalam name with ZWJ preserved', input: base({ parentName: 'സിനി\u200D' }), errors: [], clean: { parentName: 'സിനി\u200D' } },
  { name: 'email upper-case is lower-cased', input: base({ email: 'Maya.T@Example.COM' }), errors: [], clean: { email: 'maya.t@example.com' } },
  { name: 'visit date = yesterday UTC (timezone tolerance)', input: base({ visitDate: '2026-03-09' }), errors: [] },
  { name: 'visit date = last allowed day', input: base({ visitDate: '2026-07-09' }), errors: [] },
  { name: 'message of exactly 500 chars', input: base({ message: 'x'.repeat(500) }), errors: [] },
  { name: 'grade Nursery', input: base({ grade: 'Nursery' }), errors: [] },
  { name: 'grade Grade 12', input: base({ grade: 'Grade 12' }), errors: [] },
  { name: 'control chars stripped from name', input: base({ parentName: 'Maya\u0000 \u202ETh\u0007omas' }), errors: [], clean: { parentName: 'Maya Thomas' } },
  { name: 'newlines in message kept (max 2 blank lines)', input: base({ message: 'a\r\n\r\n\r\n\r\nb' }), errors: [], clean: { message: 'a\n\nb' } },

  // ---- parent / child name ----
  { name: 'parent empty', input: base({ parentName: '' }), errors: ['parentName'] },
  { name: 'parent 1 char', input: base({ parentName: 'A' }), errors: ['parentName'] },
  { name: 'parent whitespace only', input: base({ parentName: '    ' }), errors: ['parentName'] },
  { name: 'parent with digits', input: base({ parentName: 'R2D2' }), errors: ['parentName'] },
  { name: 'parent formula injection', input: base({ parentName: '=SUM(A1:A9)' }), errors: ['parentName'] },
  { name: 'parent html', input: base({ parentName: '<script>alert(1)</script>' }), errors: ['parentName'] },
  { name: 'parent 81 chars', input: base({ parentName: 'a'.repeat(81) }), errors: ['parentName'] },
  { name: 'child empty', input: base({ childName: '' }), errors: ['childName'] },
  { name: 'child 61 chars', input: base({ childName: 'a'.repeat(61) }), errors: ['childName'] },
  { name: 'child starts with plus', input: base({ childName: '+Aarav' }), errors: ['childName'] },

  // ---- phone ----
  { name: 'phone too short', input: base({ phone: '12345' }), errors: ['phone'] },
  { name: 'phone empty', input: base({ phone: '' }), errors: ['phone'] },
  { name: 'phone all zeros', input: base({ phone: '0000000000' }), errors: ['phone'] },
  { name: 'phone repeated digit', input: base({ phone: '9999999999' }), errors: ['phone'] },
  { name: 'phone 10 digits starting with 5', input: base({ phone: '5876543210' }), errors: ['phone'] },
  { name: 'phone 91 prefix then 0', input: base({ phone: '910876543210' }), errors: ['phone'] },
  { name: 'phone letters', input: base({ phone: '98765abcde' }), errors: ['phone'] },
  { name: 'phone 16 digits', input: base({ phone: '9'.repeat(1) + '876543210123456' }), errors: ['phone'] },
  { name: 'phone only a plus', input: base({ phone: '+' }), errors: ['phone'] },

  // ---- email ----
  { name: 'email no @', input: base({ email: 'not-an-email' }), errors: ['email'] },
  { name: 'email no tld', input: base({ email: 'a@b' }), errors: ['email'] },
  { name: 'email double dot', input: base({ email: 'a@b..com' }), errors: ['email'] },
  { name: 'email 1-char tld', input: base({ email: 'x@y.z' }), errors: ['email'] },
  { name: 'email with space', input: base({ email: 'a b@c.com' }), errors: ['email'] },
  { name: 'email header injection', input: base({ email: 'a@b.co\nBcc: x@y.com' }), errors: ['email'] },
  { name: 'email starts with plus', input: base({ email: '+a@b.com' }), errors: ['email'] },
  { name: 'email too long', input: base({ email: 'a'.repeat(115) + '@b.com' }), errors: ['email'] },

  // ---- grade ----
  { name: 'grade blank', input: base({ grade: '' }), errors: ['grade'] },
  { name: 'grade 13', input: base({ grade: 'Grade 13' }), errors: ['grade'] },
  { name: 'grade wrong case', input: base({ grade: 'grade 3' }), errors: ['grade'] },
  { name: 'grade trailing space', input: base({ grade: 'Grade 3 ' }), errors: ['grade'] },
  { name: 'grade injection', input: base({ grade: '<b>Grade 3</b>' }), errors: ['grade'] },

  // ---- visit date ----
  { name: 'date impossible (30 Feb)', input: base({ visitDate: '2026-02-30' }), errors: ['visitDate'] },
  { name: 'date wrong format', input: base({ visitDate: '10/03/2026' }), errors: ['visitDate'] },
  { name: 'date unpadded', input: base({ visitDate: '2026-3-15' }), errors: ['visitDate'] },
  { name: 'date in the past', input: base({ visitDate: '2026-03-01' }), errors: ['visitDate'] },
  { name: 'date two days ago', input: base({ visitDate: '2026-03-08' }), errors: ['visitDate'] },
  { name: 'date one day too far', input: base({ visitDate: '2026-07-10' }), errors: ['visitDate'] },
  { name: 'date far future', input: base({ visitDate: '2027-01-01' }), errors: ['visitDate'] },
  { name: 'date garbage', input: base({ visitDate: 'tomorrow' }), errors: ['visitDate'] },

  // ---- message / consent ----
  { name: 'message 501 chars', input: base({ message: 'x'.repeat(501) }), errors: ['message'] },
  { name: 'consent false', input: base({ consent: false }), errors: ['consent'] },
  { name: 'consent missing', input: (() => { const i = base(); delete i.consent; return i; })(), errors: ['consent'] },
  { name: 'consent string "true" is not true', input: base({ consent: 'true' }), errors: ['consent'] },

  // ---- several at once ----
  { name: 'everything wrong', input: { parentName: '', phone: '1', email: 'x', childName: '', grade: '', visitDate: 'x', message: 'x'.repeat(600), consent: false },
    errors: ['parentName', 'phone', 'email', 'childName', 'grade', 'visitDate', 'message', 'consent'] }
];

module.exports = { vectors, TODAY };
