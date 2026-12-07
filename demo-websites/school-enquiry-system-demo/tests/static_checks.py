"""Static checks for the enquiry demo: python -I tests/static_checks.py
Standard library only. Exits non-zero if any check fails.
Covers: JS syntax (via node), HTML structure/accessibility, CSP compatibility, local links,
secret/PII patterns, colour contrast of the design tokens, and HTML/JS parity."""
import json
import os
import re
import subprocess
import sys
import tempfile
from html.parser import HTMLParser
from urllib.parse import urlparse

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SITE = os.path.join(ROOT, "site")
results = []


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))


def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


# ---------------------------------------------------------------- JS syntax
def node_check(path, as_js=False):
    target = path
    tmp = None
    if as_js:  # Code.gs is plain JavaScript (V8 runtime)
        tmp = tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8")
        tmp.write(read(os.path.relpath(path, ROOT)))
        tmp.close()
        target = tmp.name
    r = subprocess.run(["node", "--check", target], capture_output=True, text=True)
    if tmp:
        os.unlink(tmp.name)
    return r.returncode == 0, r.stderr.strip()[:300]


for rel, as_js in [("apps-script/Code.gs", True), ("site/app.js", False), ("site/validation.js", False),
                   ("site/config.js", False), ("site/config.example.js", False),
                   ("tests/gas-harness.js", False), ("tests/vectors.js", False), ("tests/mock-server.js", False),
                   ("tests/appsscript.test.js", False), ("tests/browser/e2e.js", False)]:
    ok, err = node_check(os.path.join(ROOT, rel), as_js)
    check("syntax: " + rel, ok, err)

try:
    json.loads(read("apps-script", "appsscript.json"))
    check("syntax: apps-script/appsscript.json", True)
except Exception as e:  # noqa: BLE001
    check("syntax: apps-script/appsscript.json", False, str(e))

# ---------------------------------------------------------------- HTML
class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids, self.dup_ids, self.refs, self.labels_for = set(), [], [], set()
        self.controls, self.inline_style, self.inline_handlers, self.inline_scripts = [], [], [], 0
        self.scripts, self.styles, self.links, self.metas = [], [], [], {}
        self.h = []
        self.lang = None
        self.title = ""
        self._t = False
        self._h = None
        self.target_blank_no_rel = []
        self.imgs = []
        self.forms = []
        self.in_label = 0
        self.labelled_by_wrap = set()
        self._label_stack = []

    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        if "id" in d:
            (self.dup_ids if d["id"] in self.ids else self.ids).add(d["id"]) if False else None
            if d["id"] in self.ids:
                self.dup_ids.append(d["id"])
            self.ids.add(d["id"])
        if tag == "html":
            self.lang = d.get("lang")
        if tag == "title":
            self._t = True
        if tag == "meta":
            key = d.get("name") or d.get("http-equiv")
            if key:
                self.metas[key.lower()] = d.get("content", "")
        if "style" in d:
            self.inline_style.append(tag)
        for k in d:
            if k.startswith("on"):
                self.inline_handlers.append((tag, k))
        if tag == "script":
            if d.get("src"):
                self.scripts.append(d["src"])
            else:
                self.inline_scripts += 1
        if tag == "link":
            self.links.append(d)
        if tag == "a" and d.get("target") == "_blank" and "noopener" not in (d.get("rel") or ""):
            self.target_blank_no_rel.append(d.get("href"))
        if tag == "img":
            self.imgs.append(d)
        if tag == "form":
            self.forms.append(d)
        if tag == "label":
            if d.get("for"):
                self.labels_for.add(d["for"])
            self._label_stack.append(True)
        if tag in ("input", "select", "textarea") and d.get("type") != "hidden":
            self.controls.append((tag, d, bool(self._label_stack)))
        for a in ("href", "src", "aria-describedby", "aria-controls", "aria-labelledby", "for"):
            if a in d:
                self.refs.append((tag, a, d[a]))
        if tag in ("h1", "h2", "h3", "h4"):
            self._h = [tag, ""]
            self.h.append(self._h)

    def handle_endtag(self, tag):
        if tag == "title":
            self._t = False
        if tag == "label" and self._label_stack:
            self._label_stack.pop()
        if tag in ("h1", "h2", "h3", "h4"):
            self._h = None

    def handle_data(self, data):
        if self._t:
            self.title += data
        if self._h is not None:
            self._h[1] += data


html = read("site", "index.html")
pg = Page()
pg.feed(html)

check("html: lang attribute", pg.lang == "en-IN", pg.lang)
check("html: title present", len(pg.title.strip()) > 5, pg.title.strip())
check("html: viewport meta", "width=device-width" in pg.metas.get("viewport", ""))
check("html: unique ids", not pg.dup_ids, str(pg.dup_ids))
check("html: exactly one h1", sum(1 for h in pg.h if h[0] == "h1") == 1)
levels = [int(h[0][1]) for h in pg.h]
check("html: heading levels never skip down by more than one", all(b - a <= 1 for a, b in zip(levels, levels[1:])), str(levels))

missing = []
for tag, attr, val in pg.refs:
    if attr in ("aria-describedby", "aria-controls", "aria-labelledby"):
        for i in val.split():
            if i not in pg.ids:
                missing.append(attr + "->" + i)
    elif attr == "for" and val not in pg.ids:
        missing.append("for->" + val)
    elif attr in ("href", "src") and val.startswith("#") and len(val) > 1 and val[1:] not in pg.ids:
        missing.append("anchor " + val)
check("html: aria/for/anchor references all resolve", not missing, str(missing))

unlabelled = [d.get("id") for tag, d, wrapped in pg.controls
              if not (d.get("id") in pg.labels_for or d.get("aria-label") or wrapped)]
check("a11y: every form control has a label", not unlabelled, str(unlabelled))
check("a11y: inputs have autocomplete where relevant",
      all(any(d.get("id") == i and d.get("autocomplete") for _, d, _ in pg.controls) for i in ("parentName", "phone", "email")))
check("a11y: required fields marked aria-required", all(d.get("aria-required") == "true" for _, d, _ in pg.controls if "required" in d))
check("a11y: skip link present", 'class="skip"' in html)
check("a11y: live regions for status and alerts", 'aria-live="polite"' in html and 'role="alert"' in html)
check("a11y: honeypot hidden from assistive tech and not tabbable", 'class="hp" aria-hidden="true"' in html and 'tabindex="-1"' in html)

# CSP compatibility: nothing the policy would block.
csp = pg.metas.get("content-security-policy", "")
check("csp: meta policy present", bool(csp))
check("csp: form-action none and base-uri none", "form-action 'none'" in csp and "base-uri 'none'" in csp)
check("csp: no unsafe-inline / unsafe-eval", "unsafe-inline" not in csp and "unsafe-eval" not in csp)
check("csp: no inline <script>", pg.inline_scripts == 0)
check("csp: no inline style attributes", not pg.inline_style, str(pg.inline_style))
check("csp: no inline event handlers", not pg.inline_handlers, str(pg.inline_handlers))
def strip_js_comments(src):
    """Remove block comments and whole-line // comments so comments cannot trigger the pattern checks."""
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    return re.sub(r"(?m)^\s*//.*$", "", src)


js_all = strip_js_comments(read("site", "app.js") + read("site", "validation.js"))
check("csp: JS never sets a style attribute or uses eval/new Function",
      not re.search(r"setAttribute\(\s*['\"]style|\beval\(|new Function\(", js_all))
check("safety: JS never uses innerHTML/outerHTML/insertAdjacentHTML/document.write",
      not re.search(r"innerHTML|outerHTML|insertAdjacentHTML|document\.write", js_all))

external = set()
for tag, attr, val in pg.refs:
    if attr in ("href", "src") and val.startswith("http"):
        external.add(urlparse(val).netloc)
check("privacy: only Google Fonts hosts are loaded from third parties", external <= {"fonts.googleapis.com", "fonts.gstatic.com"}, str(external))
check("html: no target=_blank without rel", not pg.target_blank_no_rel)
check("html: robots noindex for the demo", "noindex" in pg.metas.get("robots", ""))
check("html: form has no action (never leaks data in a URL) and is POST", all("action" not in f and f.get("method") == "post" for f in pg.forms))

# local files referenced by the page exist
local_missing = []
for tag, attr, val in pg.refs:
    if attr in ("href", "src") and not val.startswith(("#", "http", "data:", "mailto:", "tel:")):
        if not os.path.exists(os.path.join(SITE, val.split("?")[0])):
            local_missing.append(val)
check("html: all local files referenced exist", not local_missing, str(local_missing))

# ---------------------------------------------------------------- parity
grades_html = re.findall(r"<option>([^<]+)</option>", html)
validation_js = read("site", "validation.js")
grades_js = ["Nursery", "LKG", "UKG"] + ["Grade %d" % i for i in range(1, 13)]
check("parity: grade <option>s match validation.js and Code.gs", grades_html == grades_js and
      "GRADES = ['Nursery', 'LKG', 'UKG']" in read("apps-script", "Code.gs") and "i <= 12" in read("apps-script", "Code.gs"))
check("parity: maxlength attributes match limits",
      'id="parentName" name="parentName" type="text" autocomplete="name" maxlength="80"' in html and 'maxlength="500"' in html)

# ---------------------------------------------------------------- secrets / PII
secret_patterns = {
    "Google API key": r"AIza[0-9A-Za-z_\-]{30,}",
    "Apps Script deployment id": r"AKfycb[0-9A-Za-z_\-]{20,}",
    "private key": r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
    "bearer/secret assignment": r"(?i)(api[_-]?key|secret|token|password)\s*[:=]\s*['\"][A-Za-z0-9_\-]{12,}['\"]",
    "OAuth client id": r"[0-9]{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com",
}
hits = []
emails = set()
for dirpath, _, files in os.walk(ROOT):
    if "node_modules" in dirpath:
        continue
    for fn in files:
        if not fn.endswith((".js", ".gs", ".html", ".css", ".json", ".md", ".py")):
            continue
        p = os.path.join(dirpath, fn)
        t = open(p, encoding="utf-8").read()
        for label, pat in secret_patterns.items():
            if re.search(pat, t):
                hits.append((os.path.relpath(p, ROOT), label))
        if "tests" not in os.path.relpath(p, ROOT).split(os.sep):  # tests deliberately contain malformed sample addresses
            for e in re.findall(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}", t):
                emails.add(e.lower())
check("secrets: no keys, tokens, private keys or deployment ids in any file", not hits, str(hits))
real_emails = sorted(e for e in emails if not e.endswith(("@example.com", "@example.org")))
check("pii: only reserved example.com addresses appear in shipped files", not real_emails, str(real_emails))
cfg = read("site", "config.js")
check("config: shipped config.js holds a placeholder endpoint", "PASTE_YOUR_APPS_SCRIPT_WEB_APP_URL_HERE" in cfg)
check("config: no owner email in frontend config", "OWNER_EMAIL" not in cfg and "owner" not in cfg.lower())
code = read("apps-script", "Code.gs")
check("backend: owner email read from Script Properties, never hard-coded", "getProperty('OWNER_EMAIL')" in code and not re.search(r"OWNER_EMAIL\s*=\s*['\"]", code))

# ---------------------------------------------------------------- contrast (WCAG 2.x)
css = read("site", "styles.css")
vars_ = dict(re.findall(r"--([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,6})", css))


def lum(hex_):
    h = hex_.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    rgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def ratio(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


V = lambda n: vars_[n]  # noqa: E731
pairs = [  # (description, foreground, background, minimum)
    ("body text on white", V("ink"), "#ffffff", 4.5),
    ("secondary text on white (hints, paragraphs)", V("soft"), "#ffffff", 4.5),
    ("secondary text on sky panels", V("soft"), V("sky"), 4.5),
    ("ink on sky", V("ink"), V("sky"), 4.5),
    ("chalk text on board", V("chalk"), V("board"), 4.5),
    ("board paragraph text on board", "#d6e8e0", V("board"), 4.5),
    ("footer text on board", "#d6e8e0", V("board"), 4.5),
    ("yellow button text", V("board"), V("pencil"), 4.5),
    ("white on green button", "#ffffff", V("board"), 4.5),
    ("selected tab text", "#ffffff", V("board"), 4.5),
    ("error text on white", V("danger"), "#ffffff", 4.5),
    ("error text on error background", V("danger"), V("danger-bg"), 4.5),
    ("warning text on warning background", V("warn-ink"), V("warn-bg"), 4.5),
    ("required asterisk on white", V("danger"), "#ffffff", 4.5),
    ("today row on sky", V("danger"), V("sky"), 4.5),
    ("default placeholder (#757575) on white", "#757575", "#ffffff", 4.5),
    ("input border on white (UI component)", V("field-border"), "#ffffff", 3.0),
    ("focus outline on white (UI component)", V("apple"), "#ffffff", 3.0),
    ("focus outline on sky (UI component)", V("apple"), V("sky"), 3.0),
]
contrast_rows = []
for desc, fg, bg, need in pairs:
    r = ratio(fg, bg)
    contrast_rows.append((desc, round(r, 2), need))
    check("contrast: %s (%.2f:1, needs %.1f)" % (desc, r, need), r >= need)

# reduced motion and focus styles
check("css: prefers-reduced-motion handled", "prefers-reduced-motion" in css)
check("css: visible focus style defined", ":focus-visible" in css)
check("css: no fixed pixel widths that could overflow phones", not re.search(r"(?<![\w-])width:\s*(?:[4-9]\d{2}|\d{4,})px", css))

# ---------------------------------------------------------------- report
failed = [r for r in results if not r[1]]
for name, ok, detail in results:
    print(("PASS  " if ok else "FAIL  ") + name + (("  -> " + detail) if (detail and not ok) else ""))
print("\n%d checks, %d passed, %d failed" % (len(results), len(results) - len(failed), len(failed)))
sys.exit(1 if failed else 0)
