/*
 * Client-side validation for the enquiry form.
 *
 * Client validation is only a convenience: the Apps Script backend repeats every
 * check (apps-script/Code.gs) and is the one that counts. The two copies are kept
 * in step by tests/vectors.json, which both test suites run.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EnquiryValidation = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var GRADES = ['Nursery', 'LKG', 'UKG'];
  for (var g = 1; g <= 12; g++) GRADES.push('Grade ' + g);

  var LIMITS = { parent: 80, child: 60, email: 120, message: 500, maxAheadDays: 120 };

  // ZWNJ/ZWJ (U+200C/U+200D) are kept on purpose: Indic-script names use them.
  var CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
  var NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}\u200C\u200D .'\u2019\-]*$/u;
  var EMAIL_RE = /^[A-Za-z0-9][A-Za-z0-9._%+\-]*@[A-Za-z0-9](?:[A-Za-z0-9\-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9\-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;

  function cleanLine(value, max) {
    var s = String(value).replace(CONTROL_RE, '').replace(/\s+/g, ' ').trim();
    return s.length > max ? s.slice(0, max + 1) : s;
  }

  function cleanText(value, max) {
    var s = String(value).replace(/\r\n?/g, '\n').replace(CONTROL_RE, '');
    s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return s.length > max ? s.slice(0, max + 1) : s;
  }

  function normalizePhone(value) {
    var s = String(value).replace(/[\s\-().]/g, '');
    if (!/^\+?\d{10,15}$/.test(s)) return null;
    var d = s.replace(/^\+/, '');
    if (d.length === 10 && !/^[6-9]/.test(d)) return null;
    if (d.length === 12 && d.slice(0, 2) === '91' && !/^[6-9]/.test(d.slice(2))) return null;
    if (/^(\d)\1+$/.test(d)) return null;
    return d;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isoUTC(d) { return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()); }

  function validDateString(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return false;
    var d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return isoUTC(d) === s;
  }

  /** Local calendar date as YYYY-MM-DD, `days` from today. Used for the date input's min/max. */
  function localDate(today, days) {
    var d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + (days || 0));
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  /**
   * @param {object} input  raw field values (strings, consent boolean)
   * @param {Date}   today  injectable clock (tests)
   * @returns {{ok:boolean, errors:Object<string,string>, clean:object}}
   */
  function validate(input, today) {
    today = today || new Date();
    var errors = {};
    var clean = {};

    var parent = cleanLine(input.parentName || '', LIMITS.parent);
    if (parent.length < 2) errors.parentName = 'Enter the parent or guardian name.';
    else if (parent.length > LIMITS.parent || !NAME_RE.test(parent)) errors.parentName = "Use letters, spaces, . ' or - only (max 80).";
    else clean.parentName = parent;

    var phone = normalizePhone(input.phone || '');
    if (!phone) errors.phone = 'Enter a valid mobile number (10 to 15 digits).';
    else clean.phone = phone;

    clean.email = '';
    var email = String(input.email || '').trim();
    if (email !== '') {
      if (email.length > LIMITS.email || !EMAIL_RE.test(email) || email.indexOf('..') !== -1) {
        errors.email = 'Enter a valid email address or leave it blank.';
      } else {
        clean.email = email.toLowerCase();
      }
    }

    var child = cleanLine(input.childName || '', LIMITS.child);
    if (child.length < 2) errors.childName = "Enter your child's name.";
    else if (child.length > LIMITS.child || !NAME_RE.test(child)) errors.childName = "Use letters, spaces, . ' or - only (max 60).";
    else clean.childName = child;

    if (GRADES.indexOf(input.grade) === -1) errors.grade = 'Choose the class you are applying for.';
    else clean.grade = input.grade;

    clean.visitDate = '';
    if (input.visitDate) {
      var min = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 1));
      var max = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + LIMITS.maxAheadDays + 1));
      if (!validDateString(input.visitDate) || input.visitDate < isoUTC(min) || input.visitDate > isoUTC(max)) {
        errors.visitDate = 'Choose a date from today up to ' + LIMITS.maxAheadDays + ' days ahead.';
      } else {
        clean.visitDate = input.visitDate;
      }
    }

    clean.message = '';
    var msg = cleanText(input.message || '', LIMITS.message);
    if (msg.length > LIMITS.message) errors.message = 'Keep the message under ' + LIMITS.message + ' characters.';
    else clean.message = msg;

    if (input.consent !== true) errors.consent = 'Please tick the box so we can contact you.';
    clean.consent = true;

    return { ok: Object.keys(errors).length === 0, errors: errors, clean: clean };
  }

  return {
    GRADES: GRADES,
    LIMITS: LIMITS,
    validate: validate,
    normalizePhone: normalizePhone,
    localDate: localDate
  };
});
