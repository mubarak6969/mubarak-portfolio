/*
 * Browser end-to-end checks. Run against the local test rig (tests/mock-server.js):
 *   open http://127.0.0.1:8788/__tests/runner.html, then in the console:  await runE2E('all')
 * The page under test runs in iframes of exact widths; the backend is the REAL Code.gs on
 * in-memory fakes, with fault injection. This does not touch Google.
 */
(function () {
  'use strict';
  var API = new URLSearchParams(location.search).get('api') || 'http://127.0.0.1:8787';
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  function ctl(path, body) {
    return fetch(API + path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'text/plain' } : {}, body: body ? JSON.stringify(body) : undefined }).then(function (r) { return r.json(); });
  }
  var reset = function () { return ctl('/__reset', {}); };
  var state = function () { return ctl('/__state'); };
  var setFault = function (mode) { return ctl('/__fault', { mode: mode }); };

  async function openPage(width, opts) {
    opts = opts || {};
    var fr = document.createElement('iframe');
    fr.style.cssText = 'position:absolute;left:0;top:0;width:' + width + 'px;height:900px;border:0';
    document.body.appendChild(fr);
    fr.src = (opts.path || '/index.html') + '?cb=' + Date.now();
    await new Promise(function (r) { fr.onload = r; });
    await sleep(250);
    var p = { fr: fr, win: fr.contentWindow, doc: fr.contentDocument, loadedAt: Date.now(), calls: { n: 0 }, close: function () { fr.remove(); } };
    var original = p.win.fetch;
    p.win.fetch = function () { p.calls.n++; return original.apply(this, arguments); };
    return p;
  }

  var GOOD = { parentName: 'Maya Thomas', phone: '9876543210', email: 'maya@example.com', childName: 'Aarav', grade: 'Grade 3', visitDate: '', message: 'Is transport available?', consent: true };

  function fill(p, v) {
    Object.keys(v).forEach(function (id) {
      var e = p.doc.getElementById(id);
      if (e.type === 'checkbox') { e.checked = !!v[id]; e.dispatchEvent(new p.win.Event('change', { bubbles: true })); }
      else { e.value = v[id]; e.dispatchEvent(new p.win.Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }
    });
  }
  var $ = function (p, id) { return p.doc.getElementById(id); };
  var shown = function (p, id) { return !$(p, id).classList.contains('hidden'); };
  var click = function (p, id) { $(p, id).click(); };

  async function waitFor(fn, timeout) {
    var end = Date.now() + (timeout || 6000);
    while (Date.now() < end) { try { if (fn()) return true; } catch (e) { /* keep waiting */ } await sleep(60); }
    return false;
  }
  // The server rejects submissions faster than 3s after page load (anti-bot), so honest tests wait.
  async function humanDelay(p) { var wait = 3300 - (Date.now() - p.loadedAt); if (wait > 0) await sleep(wait); }

  function expect(cond, msg, fails) { if (!cond) fails.push(msg); }

  var tests = {};

  tests.clientValidationEmpty = async function (f) {
    await reset(); var p = await openPage(390);
    click(p, 'submitBtn'); await sleep(150);
    var invalid = ['parentName', 'phone', 'childName', 'grade', 'consent'].filter(function (k) { return $(p, k).getAttribute('aria-invalid') === 'true'; });
    expect(invalid.length === 5, 'expected 5 invalid fields, got ' + invalid.join(','), f);
    expect(shown(p, 'errorSummary') && p.doc.activeElement.id === 'errorSummary', 'error summary visible and focused', f);
    expect(p.doc.querySelectorAll('#errorSummary li').length === 5, 'summary lists 5 items', f);
    expect($(p, 'phone-error').textContent.length > 0, 'inline phone error text', f);
    expect(p.calls.n === 0, 'no network call for invalid form', f);
    expect((await state()).rows.length === 0, 'nothing saved', f);
    // typing clears that field's error
    fill(p, { parentName: 'Maya' });
    expect($(p, 'parentName').getAttribute('aria-invalid') === null && $(p, 'parentName-error').textContent === '', 'editing a field clears its error', f);
    p.close();
  };

  tests.clientValidationBadValues = async function (f) {
    await reset(); var p = await openPage(390);
    fill(p, { parentName: '=SUM(A1)', phone: '12345', email: 'nope', childName: 'R2D2', grade: 'Grade 3', visitDate: '2020-01-01', message: 'ok', consent: true });
    click(p, 'submitBtn'); await sleep(150);
    ['parentName', 'phone', 'email', 'childName', 'visitDate'].forEach(function (k) { expect($(p, k).getAttribute('aria-invalid') === 'true', k + ' flagged', f); });
    expect($(p, 'grade').getAttribute('aria-invalid') === null, 'valid grade not flagged', f);
    expect(p.calls.n === 0, 'no network call', f);
    p.close();
  };

  tests.tooFastThenOk = async function (f) {
    await reset(); var p = await openPage(390);
    fill(p, GOOD); click(p, 'submitBtn');   // well under 3s after load
    await waitFor(function () { return !$(p, 'submitBtn').disabled && /very quick/.test($(p, 'formStatus').textContent); });
    expect(/very quick/.test($(p, 'formStatus').textContent), 'too-fast message shown', f);
    expect(!shown(p, 'resultSaved'), 'no success claimed', f);
    expect((await state()).rows.length === 0, 'nothing saved when too fast', f);
    await humanDelay(p); click(p, 'submitBtn');
    expect(await waitFor(function () { return shown(p, 'resultSaved'); }), 'saved after waiting', f);
    expect((await state()).rows.length === 1, 'one row after retry', f);
    p.close();
  };

  tests.validSubmission = async function (f) {
    await reset(); var p = await openPage(390);
    await humanDelay(p); fill(p, GOOD); click(p, 'submitBtn');
    expect($(p, 'submitBtn').disabled && /Sending/.test($(p, 'submitBtn').textContent), 'button disabled and says Sending immediately', f);
    expect($(p, 'fields').disabled, 'fields locked while sending', f);
    expect($(p, 'enquiryForm').getAttribute('aria-busy') === 'true', 'aria-busy set', f);
    expect(/Sending/.test($(p, 'formStatus').textContent), 'live status announces sending', f);
    expect(await waitFor(function () { return shown(p, 'resultSaved'); }), 'success panel shown', f);
    var s = await state(); var row = s.rows[0];
    expect(s.rows.length === 1, 'exactly one row', f);
    expect(row && row[3] === 'Maya Thomas' && row[4] === '9876543210' && row[6] === 'Aarav' && row[7] === 'Grade 3', 'row holds the submitted data', f);
    expect(s.mails.length === 1 && s.mails[0].to === 'owner@example.com', 'one owner email recorded by the fake mailer', f);
    expect($(p, 'savedRef').textContent === row[1], 'reference shown equals reference stored in the sheet', f);
    expect(!shown(p, 'enquiryForm') && p.doc.activeElement.id === 'resultSaved', 'form hidden, success panel focused', f);
    expect(/Thank you, Maya\./.test($(p, 'savedText').textContent) && !/email/i.test($(p, 'savedText').textContent), 'success text names parent and makes no email claim', f);
    click(p, 'again'); await sleep(100);
    expect(shown(p, 'enquiryForm') && $(p, 'parentName').value === '' && $(p, 'submitBtn').disabled === false, 'Send another resets the form', f);
    p.close();
  };

  tests.doubleSubmit = async function (f) {
    await reset(); var p = await openPage(390);
    await humanDelay(p); fill(p, GOOD);
    click(p, 'submitBtn'); click(p, 'submitBtn');
    $(p, 'enquiryForm').dispatchEvent(new p.win.Event('submit', { bubbles: true, cancelable: true })); // bypass the disabled button
    await waitFor(function () { return shown(p, 'resultSaved'); });
    expect(p.calls.n === 1, 'only one request sent (got ' + p.calls.n + ')', f);
    expect((await state()).rows.length === 1, 'only one row', f);
    p.close();
  };

  tests.savedButUnreadableThenRetry = async function (f) {
    await reset(); await setFault('unreadable'); var p = await openPage(390);
    await humanDelay(p); fill(p, GOOD); click(p, 'submitBtn');
    expect(await waitFor(function () { return shown(p, 'resultProblem'); }), 'unconfirmed panel shown', f);
    expect(!shown(p, 'resultSaved'), 'success is NOT claimed when the reply is unreadable', f);
    expect(/could not confirm/i.test($(p, 'problemText').textContent) && /do not assume/i.test($(p, 'problemText').textContent), 'honest wording', f);
    expect((await state()).rows.length === 1, '(server really did save it)', f);
    expect(!$(p, 'retry').classList.contains('hidden') && $(p, 'fallback').textContent.length > 0, 'retry button and fallback contact offered', f);
    await setFault('none'); click(p, 'retry');
    expect(await waitFor(function () { return shown(p, 'resultSaved'); }), 'retry reaches success', f);
    expect(/already been recorded/.test($(p, 'savedText').textContent), 'retry reported as duplicate, not new', f);
    var s = await state();
    expect(s.rows.length === 1 && s.mails.length === 1, 'still exactly one row and one email', f);
    expect(p.calls.n === 2, 'two requests were made', f);
    p.close();
  };

  tests.dropBeforeSave = async function (f) {
    await reset(); await setFault('drop-before'); var p = await openPage(390);
    await humanDelay(p); fill(p, GOOD); click(p, 'submitBtn');
    expect(await waitFor(function () { return shown(p, 'resultProblem'); }), 'problem panel after network failure', f);
    expect(!shown(p, 'resultSaved') && (await state()).rows.length === 0, 'nothing claimed, nothing saved', f);
    await setFault('none'); click(p, 'retry');
    expect(await waitFor(function () { return shown(p, 'resultSaved'); }), 'retry succeeds', f);
    expect((await state()).rows.length === 1, 'one row after retry', f);
    p.close();
  };

  tests.dropAfterSave = async function (f) {
    await reset(); await setFault('drop-after-save'); var p = await openPage(390);
    await humanDelay(p); fill(p, GOOD); click(p, 'submitBtn');
    expect(await waitFor(function () { return shown(p, 'resultProblem'); }), 'problem panel', f);
    expect((await state()).rows.length === 1, 'server saved it', f);
    await setFault('none'); click(p, 'retry');
    expect(await waitFor(function () { return shown(p, 'resultSaved'); }), 'retry succeeds', f);
    expect((await state()).rows.length === 1, 'no duplicate row', f);
    p.close();
  };

  ['html', 'http500', 'wrongref', 'server-error'].forEach(function (mode) {
    tests['fault_' + mode] = async function (f) {
      await reset(); await setFault(mode); var p = await openPage(390);
      await humanDelay(p); fill(p, GOOD); click(p, 'submitBtn');
      expect(await waitFor(function () { return shown(p, 'resultProblem'); }), 'problem panel for ' + mode, f);
      expect(!shown(p, 'resultSaved'), 'no success claimed for ' + mode, f);
      var saved = (mode === 'wrongref' || mode === 'server-error') ? 1 : 0;
      expect((await state()).rows.length === saved, 'rows = ' + saved + ' for ' + mode, f);
      await setFault('none'); click(p, 'retry');
      expect(await waitFor(function () { return shown(p, 'resultSaved'); }), 'retry succeeds after ' + mode, f);
      expect((await state()).rows.length === 1, 'exactly one row after retry', f);
      p.close();
    };
  });

  tests.timeout = async function (f) {
    await reset(); await setFault('hang'); var p = await openPage(390);
    await humanDelay(p); fill(p, GOOD); var t0 = Date.now(); click(p, 'submitBtn');
    expect(await waitFor(function () { return shown(p, 'resultProblem'); }, 8000), 'problem panel after timeout', f);
    var took = Date.now() - t0;
    expect(took >= 2800 && took < 6000, 'timeout fired at ~3s (took ' + took + ' ms)', f);
    expect(!shown(p, 'resultSaved'), 'no success claimed', f);
    await setFault('none'); p.close();
  };

  tests.honeypot = async function (f) {
    await reset(); var p = await openPage(390);
    await humanDelay(p); fill(p, GOOD); fill(p, { contactWebsite: 'http://spam.example' }); click(p, 'submitBtn');
    await waitFor(function () { return /not accepted/.test($(p, 'formStatus').textContent); });
    expect(/not accepted/.test($(p, 'formStatus').textContent), 'rejection message shown', f);
    expect(!shown(p, 'resultSaved') && (await state()).rows.length === 0, 'bot submission not saved, no success shown', f);
    var hp = $(p, 'contactWebsite').closest('.hp'); var r = hp.getBoundingClientRect();
    expect(hp.getAttribute('aria-hidden') === 'true' && (r.right < 0 || r.width <= 2), 'honeypot hidden from people and assistive tech', f);
    expect($(p, 'contactWebsite').tabIndex === -1, 'honeypot not tabbable', f);
    p.close();
  };

  tests.rateLimitSamePhone = async function (f) {
    await reset(); var p = await openPage(390); await humanDelay(p);
    for (var i = 1; i <= 3; i++) {
      fill(p, Object.assign({}, GOOD, { childName: 'Child' + String.fromCharCode(64 + i) })); click(p, 'submitBtn');
      expect(await waitFor(function () { return shown(p, 'resultSaved'); }), 'enquiry ' + i + ' saved', f);
      click(p, 'again'); await sleep(80);
    }
    fill(p, Object.assign({}, GOOD, { childName: 'ChildD' })); click(p, 'submitBtn');
    expect(await waitFor(function () { return shown(p, 'resultProblem'); }), 'fourth enquiry gets a clear refusal', f);
    expect(/Nothing new was saved/.test($(p, 'problemText').textContent) && $(p, 'retry').classList.contains('hidden'), 'honest text, no pointless retry button', f);
    expect((await state()).rows.length === 3, 'only 3 rows', f);
    p.close();
  };

  tests.outputIsSafe = async function (f) {
    await reset(); var p = await openPage(390);
    await humanDelay(p);
    fill(p, Object.assign({}, GOOD, { message: '<img src=x onerror="window.__xss=1"><script>window.__xss=2<\/script>' }));
    click(p, 'submitBtn');
    expect(await waitFor(function () { return shown(p, 'resultSaved'); }), 'saved', f);
    expect(p.win.__xss === undefined, 'no script from the message ran', f);
    expect(p.doc.querySelector('#resultSaved img, #resultSaved script') === null, 'nothing injected into the success panel', f);
    expect(p.doc.body.innerHTML.indexOf('onerror') === -1, 'message text is not reflected anywhere in the page', f);
    var row = (await state()).rows[0];
    expect(row && row[9].indexOf('<img') === 0, 'stored verbatim as inert text', f);
    p.close();
  };

  tests.visitDate = async function (f) {
    await reset(); var p = await openPage(390); await humanDelay(p);
    var min = $(p, 'visitDate').min, max = $(p, 'visitDate').max;
    expect(/^\d{4}-\d{2}-\d{2}$/.test(min) && /^\d{4}-\d{2}-\d{2}$/.test(max) && max > min, 'date input has min/max (' + min + ' .. ' + max + ')', f);
    fill(p, Object.assign({}, GOOD, { visitDate: min })); click(p, 'submitBtn');
    expect(await waitFor(function () { return shown(p, 'resultSaved'); }), 'saved with a visit date', f);
    expect((await state()).rows[0][8] === min, 'visit date stored', f);
    p.close();
  };

  tests.responsive = async function (f) {
    var widths = [320, 375, 768, 1280]; var detail = [];
    for (var i = 0; i < widths.length; i++) {
      var w = widths[i]; var p = await openPage(w + 15); // +15: the iframe scrollbar takes 15px
      var de = p.doc.documentElement; var cw = de.clientWidth;
      expect(cw === w, 'client width ' + cw + ' = ' + w, f);
      expect(de.scrollWidth <= cw, 'no horizontal overflow at ' + w + ' (scrollWidth ' + de.scrollWidth + ')', f);
      var controls = [].slice.call(p.doc.querySelectorAll('#enquiryForm input:not([type=hidden]):not(.hp input), #enquiryForm select, #enquiryForm textarea, #submitBtn'));
      var small = controls.filter(function (e) { if (e.closest('.hp')) return false; var r = e.getBoundingClientRect(); return e.type === 'checkbox' ? (r.height < 22) : r.height < 44; });
      expect(small.length === 0, 'all form controls >= 44px tall at ' + w + ' (' + small.map(function (e) { return e.id; }).join(',') + ')', f);
      var tiny = controls.filter(function (e) { return e.type !== 'checkbox' && parseFloat(p.win.getComputedStyle(e).fontSize) < 16 && e.tagName !== 'BUTTON'; });
      expect(tiny.length === 0, 'inputs >= 16px (no iOS zoom) at ' + w, f);
      var menuVisible = p.win.getComputedStyle($(p, 'menuBtn')).display !== 'none';
      expect(menuVisible === (w < 760), 'hamburger visible only on narrow screens at ' + w, f);
      if (w < 760) {
        click(p, 'menuBtn'); await sleep(100);
        expect($(p, 'links').classList.contains('open') && $(p, 'menuBtn').getAttribute('aria-expanded') === 'true', 'menu opens at ' + w, f);
        $(p, 'links').querySelector('a[href="#faq"]').click(); await sleep(100);
        expect(!$(p, 'links').classList.contains('open'), 'menu closes after choosing a link at ' + w, f);
        expect(p.win.getComputedStyle(p.doc.querySelector('.bar')).display !== 'none', 'bottom quick bar visible at ' + w, f);
      } else {
        expect(p.win.getComputedStyle(p.doc.querySelector('.bar')).display === 'none', 'bottom bar hidden at ' + w, f);
      }
      var grid = p.win.getComputedStyle(p.doc.querySelector('.two')).gridTemplateColumns.split(' ').length;
      expect(grid === (w < 760 ? 1 : 2), 'form columns ' + grid + ' at ' + w, f);
      detail.push(w + 'px page height ' + de.scrollHeight);
      p.close();
    }
    return detail.join('; ');
  };

  tests.keyboardAndAria = async function (f) {
    await reset(); var p = await openPage(1295);
    var tabs = [].slice.call(p.doc.querySelectorAll('[role=tab]'));
    expect(tabs.length === 4 && tabs.filter(function (t) { return t.tabIndex === 0; }).length === 1, 'tabs use roving tabindex', f);
    tabs[0].focus(); tabs[0].dispatchEvent(new p.win.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); await sleep(60);
    expect(p.doc.activeElement.id === 'tab-1' && p.doc.getElementById('tab-1').getAttribute('aria-selected') === 'true', 'ArrowRight moves to next tab', f);
    var q = p.doc.querySelector('.acc-q'); q.click();
    expect(q.getAttribute('aria-expanded') === 'true', 'FAQ opens', f);
    q.click(); expect(q.getAttribute('aria-expanded') === 'false', 'FAQ closes', f);
    var ids = {}; var dup = []; [].forEach.call(p.doc.querySelectorAll('[id]'), function (e) { if (ids[e.id]) dup.push(e.id); ids[e.id] = 1; });
    expect(dup.length === 0, 'unique ids', f);
    var broken = []; [].forEach.call(p.doc.querySelectorAll('[aria-describedby],[aria-controls],[aria-labelledby]'), function (e) {
      ['aria-describedby', 'aria-controls', 'aria-labelledby'].forEach(function (a) { (e.getAttribute(a) || '').split(/\s+/).filter(Boolean).forEach(function (id) { if (!p.doc.getElementById(id)) broken.push(a + '->' + id); }); });
    });
    expect(broken.length === 0, 'all aria references resolve: ' + broken.join(','), f);
    var unlabeled = [].filter.call(p.doc.querySelectorAll('input:not([type=hidden]), select, textarea'), function (e) { return !(e.labels && e.labels.length); });
    expect(unlabeled.length === 0, 'every control has a label: ' + unlabeled.map(function (e) { return e.id; }).join(','), f);
    p.close();
  };

  tests.notConnected = async function (f) {
    // Run this one from the --real-config site (see README): the shipped config has a placeholder URL.
    var p = await openPage(390, {}); await humanDelay(p);
    expect(shown(p, 'notConnected'), 'banner says the backend is not connected', f);
    fill(p, GOOD); click(p, 'submitBtn'); await sleep(200);
    expect(/not connected/.test($(p, 'formStatus').textContent) && /nothing was sent or saved/.test($(p, 'formStatus').textContent), 'honest message instead of fake success', f);
    expect(p.calls.n === 0, 'no network request attempted', f);
    expect(!shown(p, 'resultSaved'), 'no success panel', f);
    p.close();
  };

  window.runE2E = async function (which) {
    var names = which === 'all' ? Object.keys(tests).filter(function (n) { return n !== 'notConnected'; }) : [which];
    var out = [];
    for (var i = 0; i < names.length; i++) {
      var fails = []; var note = '';
      try { note = (await tests[names[i]](fails)) || ''; } catch (e) { fails.push('EXCEPTION ' + (e && e.message)); }
      out.push({ test: names[i], pass: fails.length === 0, fails: fails, note: note });
    }
    var failed = out.filter(function (r) { return !r.pass; });
    return JSON.stringify({ total: out.length, passed: out.length - failed.length, failed: failed }, null, 1);
  };
})();
