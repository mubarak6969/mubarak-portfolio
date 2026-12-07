/*
 * Maple Grove Demo School - enquiry page behaviour.
 *
 * Submission contract (see apps-script/Code.gs):
 *   POST <ENDPOINT_URL>  Content-Type: text/plain  body: JSON
 *   The page says "recorded" ONLY when the response is JSON with status 'saved' or
 *   'duplicate' AND a reference that matches the one derived from our own
 *   submission id. Anything else (network error, timeout, HTML error page, unknown
 *   status) is shown as "unconfirmed". Retrying is always safe: the same submission
 *   id is reused and the server answers 'duplicate' instead of saving twice.
 *
 * All user-supplied text is written with textContent, never innerHTML.
 */
(function () {
  'use strict';

  var V = window.EnquiryValidation;
  var CFG = window.ENQUIRY_CONFIG || {};

  function $(id) { return document.getElementById(id); }

  /* ---------------- Page chrome: menu, classes, FAQ, hours ---------------- */

  var menuBtn = $('menuBtn');
  var links = $('links');
  function setMenu(open) {
    links.classList.toggle('open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
    menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }
  menuBtn.addEventListener('click', function () { setMenu(!links.classList.contains('open')); });
  links.addEventListener('click', function (e) { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && links.classList.contains('open')) { setMenu(false); menuBtn.focus(); }
  });

  var STAGES = [
    { name: 'Pre-primary', grades: 'Nursery, LKG, UKG', age: 'Ages 3 to 5', firstGrade: 'Nursery',
      note: 'Warm, small groups with two adults in every room.',
      subs: ['Play-based learning', 'Phonics and early numbers', 'Art, music and movement', 'Story time and show-and-tell'] },
    { name: 'Primary', grades: 'Grades 1 to 5', age: 'Ages 6 to 10', firstGrade: 'Grade 1',
      note: 'Strong basics in reading, writing and number sense.',
      subs: ['English, Maths, Environmental Science', 'Second language and computers', 'Weekly library and sports periods', 'Reading and handwriting support'] },
    { name: 'Middle', grades: 'Grades 6 to 8', age: 'Ages 11 to 13', firstGrade: 'Grade 6',
      note: 'Hands-on projects that build confidence and teamwork.',
      subs: ['Science, Social Studies, Maths, English', 'Coding and robotics club', 'Group projects and science fair', 'Languages: Hindi, Tamil or French'] },
    { name: 'Secondary', grades: 'Grades 9 to 12', age: 'Ages 14 to 17', firstGrade: 'Grade 9',
      note: 'Focused exam support alongside leadership activities.',
      subs: ['Streams: Science, Commerce, Humanities', 'Board exam preparation and mock tests', 'Career counselling and internships', 'Debate, Model UN and sports teams'] }
  ];

  var tabsEl = $('tabs');
  var panelEl = $('panel');
  var stageIndex = 0;

  function el(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function renderStages(focusTab) {
    tabsEl.textContent = '';
    STAGES.forEach(function (s, i) {
      var b = el('button', 'tab', s.name);
      b.type = 'button';
      b.id = 'tab-' + i;
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(i === stageIndex));
      b.setAttribute('aria-controls', 'panel');
      b.tabIndex = i === stageIndex ? 0 : -1;
      b.addEventListener('click', function () { stageIndex = i; renderStages(true); });
      b.addEventListener('keydown', function (ev) {
        var next = null;
        if (ev.key === 'ArrowRight') next = (i + 1) % STAGES.length;
        if (ev.key === 'ArrowLeft') next = (i - 1 + STAGES.length) % STAGES.length;
        if (next !== null) { ev.preventDefault(); stageIndex = next; renderStages(true); }
      });
      tabsEl.appendChild(b);
    });
    var s = STAGES[stageIndex];
    panelEl.setAttribute('aria-labelledby', 'tab-' + stageIndex);
    panelEl.textContent = '';
    panelEl.appendChild(el('h3', '', s.name));
    var meta = el('div', 'meta');
    meta.appendChild(el('span', 'pill', s.grades));
    meta.appendChild(el('span', 'pill', s.age));
    panelEl.appendChild(meta);
    panelEl.appendChild(el('p', '', s.note));
    var ul = el('ul');
    s.subs.forEach(function (x) { ul.appendChild(el('li', '', x)); });
    panelEl.appendChild(ul);
    var cta = el('a', 'btn btn-green', 'Enquire about ' + s.name);
    cta.href = '#enquire';
    cta.addEventListener('click', function () {
      if (!$('grade').value) $('grade').value = s.firstGrade;
    });
    panelEl.appendChild(cta);
    if (focusTab) $('tab-' + stageIndex).focus();
  }
  renderStages(false);

  var questions = Array.prototype.slice.call(document.querySelectorAll('.acc-q'));
  questions.forEach(function (q) {
    q.addEventListener('click', function () {
      var wasOpen = q.getAttribute('aria-expanded') === 'true';
      questions.forEach(function (x) { x.setAttribute('aria-expanded', 'false'); });
      q.setAttribute('aria-expanded', String(!wasOpen));
    });
  });

  var now = new Date();
  var todayRow = document.querySelector('#hours tr[data-d="' + now.getDay() + '"]');
  if (todayRow) todayRow.classList.add('today');
  $('yr').textContent = now.getFullYear();

  /* ---------------- Enquiry form ---------------- */

  var form = $('enquiryForm');
  var fieldset = $('fields');
  var submitBtn = $('submitBtn');
  var statusEl = $('formStatus');
  var summaryEl = $('errorSummary');
  var inputs = {
    parentName: $('parentName'), phone: $('phone'), email: $('email'), childName: $('childName'),
    grade: $('grade'), visitDate: $('visitDate'), message: $('message'), consent: $('consent')
  };
  var FIELD_LABELS = {
    parentName: 'Parent or guardian name', phone: 'Mobile number', email: 'Email', childName: "Child's name",
    grade: 'Class', visitDate: 'Visit date', message: 'Message', consent: 'Consent'
  };
  var SUBMIT_LABEL = submitBtn.textContent;

  var pageStart = Date.now();   // sent as elapsedMs: the server rejects instant submissions
  var state = 'idle';           // idle | sending | saved | problem
  var attempt = { id: null, key: null, clean: null };

  inputs.visitDate.min = V.localDate(now, 0);
  inputs.visitDate.max = V.localDate(now, V.LIMITS.maxAheadDays);

  function endpointReady() {
    var u = CFG.ENDPOINT_URL;
    if (typeof u !== 'string') return false;
    return /^https:\/\/script\.google\.com\/(?:a\/macros\/[^\/]+\/|macros\/)s\/[A-Za-z0-9_-]+\/exec$/.test(u) ||
           /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/exec$/.test(u); // local test server only
  }
  if (!endpointReady()) $('notConnected').classList.remove('hidden');

  function newId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    var b = new Uint8Array(16);
    window.crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = Array.prototype.map.call(b, function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  function setState(next) {
    state = next;
    var sending = next === 'sending';
    submitBtn.disabled = sending;
    submitBtn.textContent = sending ? 'Sending\u2026' : SUBMIT_LABEL;
    fieldset.disabled = sending;
    form.setAttribute('aria-busy', String(sending));
  }

  function show(node) { node.classList.remove('hidden'); }
  function hide(node) { node.classList.add('hidden'); }

  function clearErrors() {
    Object.keys(inputs).forEach(function (k) {
      inputs[k].removeAttribute('aria-invalid');
      $(k + '-error').textContent = '';
    });
    summaryEl.textContent = '';
    hide(summaryEl);
  }

  function showErrors(errors) {
    var keys = Object.keys(errors).filter(function (k) { return inputs[k]; });
    if (!keys.length) return false;
    keys.forEach(function (k) {
      inputs[k].setAttribute('aria-invalid', 'true');
      $(k + '-error').textContent = errors[k];
    });
    summaryEl.textContent = '';
    summaryEl.appendChild(el('p', '', 'Please fix ' + (keys.length === 1 ? 'this field' : 'these ' + keys.length + ' fields') + ':'));
    var ul = el('ul');
    keys.forEach(function (k) {
      var li = el('li');
      var a = el('a', '', FIELD_LABELS[k] + ': ' + errors[k]);
      a.href = '#' + k;
      a.addEventListener('click', function (ev) { ev.preventDefault(); inputs[k].focus(); });
      li.appendChild(a);
      ul.appendChild(li);
    });
    summaryEl.appendChild(ul);
    show(summaryEl);
    summaryEl.focus();
    return true;
  }

  Object.keys(inputs).forEach(function (k) {
    var evt = inputs[k].type === 'checkbox' || inputs[k].tagName === 'SELECT' ? 'change' : 'input';
    inputs[k].addEventListener(evt, function () {
      inputs[k].removeAttribute('aria-invalid');
      $(k + '-error').textContent = '';
    });
  });
  inputs.message.addEventListener('input', function () {
    $('message-count').textContent = inputs.message.value.length + ' / ' + V.LIMITS.message;
  });

  function readValues() {
    return {
      parentName: inputs.parentName.value,
      phone: inputs.phone.value,
      email: inputs.email.value,
      childName: inputs.childName.value,
      grade: inputs.grade.value,
      visitDate: inputs.visitDate.value,
      message: inputs.message.value,
      consent: inputs.consent.checked
    };
  }

  function buildFallback() {
    var box = $('fallback');
    box.textContent = '';
    var f = CFG.FALLBACK || {};
    var parts = [];
    if (f.phoneDisplay) {
      var p = el('span');
      p.appendChild(document.createTextNode('Call: '));
      if (/^\d{10,15}$/.test(f.phoneTel || '')) {
        var a = el('a', '', f.phoneDisplay);
        a.href = 'tel:+' + f.phoneTel;
        p.appendChild(a);
      } else {
        p.appendChild(document.createTextNode(f.phoneDisplay));
      }
      parts.push(p);
    }
    if (/^\d{10,15}$/.test(f.whatsapp || '')) {
      var w = el('a', '', 'WhatsApp the office');
      w.href = 'https://wa.me/' + f.whatsapp;
      w.rel = 'noopener noreferrer';
      parts.push(w);
    }
    if (f.email && /^[^\s@<>"]+@[^\s@<>"]+\.[A-Za-z]{2,}$/.test(f.email)) {
      var m = el('span');
      m.appendChild(document.createTextNode('Email: '));
      var ma = el('a', '', f.email);
      ma.href = 'mailto:' + f.email;
      m.appendChild(ma);
      parts.push(m);
    }
    if (!parts.length) { box.appendChild(el('span', '', 'Please contact the school office directly.')); return; }
    box.appendChild(el('span', '', 'You can also reach the office directly: '));
    parts.forEach(function (n, i) {
      if (i) box.appendChild(document.createTextNode(' \u00b7 '));
      box.appendChild(n);
    });
  }

  function showProblem(title, text, allowRetry) {
    setState('problem');
    $('problemTitle').textContent = title;
    $('problemText').textContent = text;
    buildFallback();
    $('retry').classList.toggle('hidden', !allowRetry);
    hide(form);
    hide($('resultSaved'));
    show($('resultProblem'));
    statusEl.textContent = '';
    $('resultProblem').focus();
  }

  function showSaved(reference, duplicate) {
    setState('saved');
    var first = (attempt.clean && attempt.clean.parentName ? attempt.clean.parentName : '').split(' ')[0];
    $('savedTitle').textContent = 'Enquiry recorded';
    $('savedText').textContent = (first ? 'Thank you, ' + first + '. ' : 'Thank you. ') +
      (duplicate ? 'This enquiry had already been recorded, so nothing was added twice.' : 'Your enquiry has been recorded.');
    $('savedRef').textContent = reference;
    hide(form);
    hide($('resultProblem'));
    show($('resultSaved'));
    statusEl.textContent = '';
    $('resultSaved').focus();
    attempt = { id: null, key: null, clean: null }; // a later enquiry gets a new id
  }

  function backToForm() {
    hide($('resultProblem'));
    hide($('resultSaved'));
    show(form);
    setState('idle');
    statusEl.textContent = '';
  }

  function send(clean, honeypot) {
    var key = JSON.stringify(clean);
    if (!attempt.id || attempt.key !== key) attempt = { id: newId(), key: key, clean: clean };
    var expectedRef = 'ENQ-' + attempt.id.slice(0, 8).toUpperCase();
    var payload = {};
    Object.keys(clean).forEach(function (k) { payload[k] = clean[k]; });
    payload.submissionId = attempt.id;
    payload.elapsedMs = Date.now() - pageStart;
    payload.website = honeypot;

    setState('sending');
    statusEl.textContent = 'Sending your enquiry\u2026';

    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, CFG.REQUEST_TIMEOUT_MS || 20000);

    fetch(CFG.ENDPOINT_URL, {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      redirect: 'follow',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // "simple" request: no CORS preflight
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined
    }).then(function (res) {
      return res.text();
    }).then(function (text) {
      clearTimeout(timer);
      var data;
      try { data = JSON.parse(text); } catch (e) { data = null; }
      handleResponse(data, expectedRef);
    }).catch(function () {
      clearTimeout(timer);
      handleResponse(null, expectedRef);
    });
  }

  var UNCONFIRMED_TEXT = 'We could not confirm that your enquiry was received. It may or may not have been saved, so please do not assume it was. ' +
    'You can try again: the same enquiry will not be recorded twice.';

  function handleResponse(data, expectedRef) {
    if (!data || typeof data !== 'object' || typeof data.status !== 'string') {
      return showProblem("We couldn't confirm your enquiry", UNCONFIRMED_TEXT, true);
    }
    if (data.status === 'saved' || data.status === 'duplicate') {
      if (data.reference === expectedRef) return showSaved(data.reference, data.status === 'duplicate');
      return showProblem("We couldn't confirm your enquiry", UNCONFIRMED_TEXT, true);
    }
    // Everything below means the server told us the enquiry was NOT saved.
    if (data.status === 'rejected') {
      if (data.code === 'validation' && data.fieldErrors && typeof data.fieldErrors === 'object') {
        setState('idle'); statusEl.textContent = '';
        if (showErrors(data.fieldErrors)) return;
      }
      setState('idle');
      statusEl.textContent = data.code === 'too_fast'
        ? 'That was very quick. Please check your details and press send again.'
        : 'Your enquiry was not accepted. Please check the details and try again.';
      return;
    }
    if (data.status === 'rate_limited') {
      return showProblem('Please try again later',
        data.code === 'too_many'
          ? 'Several enquiries have already been received from this number. Nothing new was saved.'
          : 'The office is receiving many enquiries right now. Nothing was saved.', false);
    }
    if (data.status === 'error' && data.code === 'busy') {
      setState('idle');
      statusEl.textContent = 'The system was busy and nothing was saved. Please press send again in a moment.';
      return;
    }
    if (data.status === 'error' && data.code === 'not_configured') {
      return showProblem('This demo is not set up yet',
        'The backend is not fully configured, so nothing was saved or sent.', false);
    }
    return showProblem("We couldn't confirm your enquiry", UNCONFIRMED_TEXT, true); // server_error and anything unknown
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (state === 'sending') return;            // duplicate-submit guard (button is also disabled)
    clearErrors();
    statusEl.textContent = '';
    var result = V.validate(readValues(), new Date());
    if (!result.ok) { showErrors(result.errors); return; }
    if (!endpointReady()) {
      statusEl.textContent = 'Your details look fine, but the backend is not connected, so nothing was sent or saved.';
      return;
    }
    send(result.clean, $('contactWebsite').value);
  });

  $('retry').addEventListener('click', function () {
    if (state === 'sending' || !attempt.clean) return;
    hide($('resultProblem'));
    show(form);
    send(attempt.clean, $('contactWebsite').value);
  });
  $('edit').addEventListener('click', function () { backToForm(); inputs.parentName.focus(); });
  $('again').addEventListener('click', function () {
    form.reset();
    $('message-count').textContent = '0 / ' + V.LIMITS.message;
    clearErrors();
    backToForm();
    inputs.parentName.focus();
  });
})();
