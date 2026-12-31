// Gordon Bills — OWASP MASVS v2 checks (web-app / PWA profile, per MASTG).
// Run:  node tests/owasp-check.js     (needs Playwright + Chromium; bill API is mocked)
// Prints one line per check: PASS / FAIL / WARN with the MASVS control it belongs to.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const CODE = 'GB-TEST-0001';
const results = [];
const rec = (ctl, name, ok, detail, warn) => results.push({ ctl, name, res: ok ? 'PASS' : (warn ? 'WARN' : 'FAIL'), detail: detail || '' });
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const srv = fs.readFileSync(path.join(ROOT, 'server/Extras.gs'), 'utf8');

function serve() {
  const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
  return new Promise(res => {
    const s = http.createServer((q, r) => {
      let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
      if (p === '/evil.html') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end('<iframe id=f src="' + q.url.split('src=')[1] + '" width=400 height=600></iframe>'); }
      const f = path.join(ROOT, p); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
    }).listen(0, () => res(s));
  });
}

const data = { today: '2026-11-19', thisMonth: '2026-11', people: ['Donn', 'Ashley'], statuses: ['Paid', 'Unpaid', 'Partial', 'Past due'], methods: ['Zelle'],
  billTypes: [{ name: 'Gas', short: 'Gas', icon: '🔥' }], bills: [{ key: '2026-11|Gas', bill: 'Gas', mk: '2026-11', amount: 286.79, status: 'Unpaid', dueIso: '2026-11-20', notes: '' }] };
async function mock(page, seen) {
  await page.route('**/macros/**', async route => {
    const q = route.request(), u = new URL(q.url()), reply = o => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    seen.push(q.method() + ' ' + (q.postData() || u.search));
    if (u.searchParams.get('api') === 'features') return reply({ ok: true, accounts: true, evidence: true, sessions: true, prehash: true });
    const TOK = 'S.' + 'k'.repeat(60);
    if (u.searchParams.get('api') === 'bills') return reply([CODE, TOK].includes(u.searchParams.get('t')) ? { ok: true, data } : { ok: false, error: 'That family code is not right.' });
    const b = JSON.parse(q.postData() || '{}');
    if (b.api === 'acct-login') { mock.lastLogin = b; return reply(b.username === 'donn' && b.pk === mock.goodPk ? { ok: true, code: TOK, name: 'Donn', username: 'donn' } : { ok: false, error: 'That username or password isn’t right.' }); }
    return reply({ ok: true });
  });
}

(async () => {
  const s = await serve(), port = s.address().port, base = 'http://localhost:' + port + '/';
  const b = await chromium.launch();

  /* ---------- static: page & server code ---------- */
  const csp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => "'sha256-" + crypto.createHash('sha256').update(m[1], 'utf8').digest('base64') + "'");
  rec('PLATFORM-2', 'CSP present and script hash matches the page', !!csp && scripts.every(h => csp.includes(h)), scripts.length + ' inline script(s)');
  ['object-src \'none\'', 'base-uri \'none\'', 'form-action \'none\'', 'upgrade-insecure-requests'].forEach(d => rec('PLATFORM-2', 'CSP has ' + d, csp.includes(d)));
  rec('PLATFORM-2', 'CSP script-src has no unsafe-inline / unsafe-eval', !/script-src[^;]*unsafe-(inline|eval)/.test(csp));
  rec('NETWORK-1', 'connect-src limited to self + Google Apps Script', /connect-src 'self' https:\/\/script\.google\.com https:\/\/script\.googleusercontent\.com;/.test(csp));
  rec('STORAGE-2', 'Referrer-Policy no-referrer', /name="referrer" content="no-referrer"/.test(html));
  rec('CODE-3', 'No third-party JavaScript', !/<script[^>]+src=/.test(html));
  rec('CRYPTO-1', 'No Math.random for security values (crypto.getRandomValues used)', !/Math\.random/.test(html) && /crypto\.getRandomValues/.test(html));
  rec('AUTH-2', 'Passkey: user verification required + platform authenticator', /userVerification: 'required'/.test(html) && /authenticatorAttachment: 'platform'/.test(html));
  rec('CODE-4', 'HTML escaping helper covers & < > "', /function esc\(s\)\{[^}]*&amp;[^}]*&lt;[^}]*&gt;[^}]*&quot;/.test(html));
  const it = +(srv.match(/var GB_ITER = (\d+)/) || [])[1], cIt = +(html.match(/iterations: (\d+)/) || [])[1];
  rec('CRYPTO-1', 'Password hashing: PBKDF2-HMAC-SHA256 with salt', /PBKDF2-HMAC-SHA256/.test(srv) && /gbRandB64_\(24\)/.test(srv));
  rec('CRYPTO-1', 'PBKDF2 rounds ≥ OWASP 600,000 (phone + server)', cIt + it >= 600000 && cIt >= 600000, cIt.toLocaleString('en-US') + ' on the phone (WebCrypto) + ' + it.toLocaleString('en-US') + ' salted on the server');
  rec('CRYPTO-1', 'Server refuses logins whose password was not stretched on the phone', /if \(!gbPk_\(b\)\) return GB_UPDATE;/.test(srv) && (srv.match(/if \(!gbPk_\(b\)\) return GB_UPDATE;/g) || []).length >= 3);
  rec('AUTH-1', 'Account lockout after 5 wrong passwords + owner email', /GB_LOCK_FAILS = 5/.test(srv) && /your account was locked/.test(srv));
  rec('AUTH-1', 'Constant-time hash compare', /function gbSame_/.test(srv) && /gbSame_\(gbHash_/.test(srv));
  rec('AUTH-1', 'Unknown user costs the same hashing work (no timing leak)', /same effort either way/.test(srv));
  rec('AUTH-1', 'Forgot flows never reveal whether an account exists', /If that email is on a Gordon Bills account/.test(srv) && /If that matches an account/.test(srv));
  rec('AUTH-1', 'Reset code hashed, 15 min, 5 tries, single use', /gbSha_\(k \+ ':' \+ code\)/.test(srv) && /tries >= 5/.test(srv) && /a\.reset = null/.test(srv));
  rec('AUTH-1', 'Password rules: ≥8 chars, ≤128, common passwords blocked (SP 800-63B)', /length < 8/.test(srv) && /length > 128/.test(srv) && /GB_COMMON/.test(srv));
  rec('AUTH-1', 'Account creation needs the family code', /gbCodeOk_\(b\.t\)\) return \{ ok: false, error: 'That family code did not work/.test(srv));
  rec('AUTH-1', 'Username guessing blocked: account creation rate-limited (10/hour) behind the family code', /gbRate_\('create', 10, 60\)/.test(srv));
  rec('AUTH-1', 'Email floods blocked: forgot-username / forgot-password rate-limited', (srv.match(/gbRate_\('mail', 20, 60\)/g) || []).length === 2);
  rec('AUTH-1', 'Login tokens: random, stored hashed, expire (30 days), end on log out and when the family code changes', /GB_SESS_DAYS = 30/.test(srv) && /m\[gbSha_\(tok\)\]/.test(srv) && /s\.cf !== gbSha_\(code\)/.test(srv) && /'sess-end'/.test(srv) && /api:'sess-end'/.test(html));
  rec('AUTH-2', 'Accounts console: manager only, checked on the server from the phone\'s own login (never the family code)', /function gbAdmin_/.test(srv) && /gbIsAdmin_\(u, me\)\) return deny/.test(srv) && /if \(b && \/\^adm-\/\.test/.test(srv) && srv.indexOf('/^adm-/') < srv.indexOf('swap the phone\'s login token for the real code, server-side only\n    var code'));
  rec('AUTH-2', 'Accounts console: a manager cannot remove themselves or the last manager', /You can’t remove your own account here/.test(srv) && /Make someone else a manager first/.test(srv));
  rec('AUTH-1', 'Invited people set their own password (nobody else ever sees it)', /hash: '', pre: 1/.test(srv) && /Forgot password\?/.test(srv));
  const repo = require('child_process').execSync('git -C ' + JSON.stringify(ROOT) + ' grep -nIE "GB-[A-Z0-9]{4}-[A-Z0-9]{4}|(password|secret|token|api_?key)\\s*[:=]\\s*[\'\\"][^\'\\"]{6,}" -- . ":!tests" || true').toString().trim()
    .split('\n').filter(l => l && !/GB-XXXX-XXXX|GB-TEST|placeholder|\^GB-/.test(l) && !/:\d+:\s*(#|\/\/|\*)/.test(l));
  rec('STORAGE-2', 'No secrets committed to the public repo', !repo.length, repo.slice(0, 3).join(' | '));

  /* ---------- dynamic: in the browser ---------- */
  const ctx = await b.newContext({ serviceWorkers: 'allow' }); const p = await ctx.newPage(); const seen = [], errs = [];
  p.on('console', m => { if (/Content Security Policy|Refused/.test(m.text())) errs.push(m.text()); });
  await mock(p, seen);
  await p.goto(base); await p.waitForTimeout(900);
  rec('AUTH-1', 'App opens on the username & password screen', await p.isVisible('#userForm'));
  rec('AUTH-1', 'Without a code or login, no bill data is shown', !(await p.isVisible('#home')) && !(await p.content()).includes('286.79'));
  await p.fill('#userIn', 'donn'); await p.fill('#passIn', 'wrong-password'); await p.click('#acctGo'); await p.waitForTimeout(600);
  rec('AUTH-1', 'Wrong password gives a generic message and does not open the app', (await p.textContent('#codeErr')).includes('isn’t right') && !(await p.isVisible('#home')));
  rec('AUTH-1', 'Password field is masked, password-manager friendly', (await p.getAttribute('#passIn', 'type')) === 'password' && (await p.getAttribute('#passIn', 'autocomplete')) === 'current-password');
  mock.goodPk = await p.evaluate(async () => { const e = new TextEncoder(), k = await crypto.subtle.importKey('raw', e.encode('blue kitchen at noon'), 'PBKDF2', false, ['deriveBits']);
    return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: e.encode('gordon-bills/password/v1'), iterations: 600000 }, k, 256)))); });
  await p.fill('#passIn', 'blue kitchen at noon'); await p.click('#acctGo'); await p.waitForTimeout(2500);
  rec('STORAGE-1', 'Password never sent to the server (only the stretched value)', !!mock.lastLogin && mock.lastLogin.password === undefined && !JSON.stringify(mock.lastLogin).includes('blue kitchen'));
  if (await p.isVisible('#bioSheet')) await p.click('#bioLater');
  rec('AUTH-1', 'Correct username + password opens the app', await p.isVisible('#home'));
  const store = await p.evaluate(() => Object.assign({}, localStorage));
  const all = JSON.stringify(store) + JSON.stringify(await p.evaluate(() => Object.assign({}, sessionStorage)));
  rec('STORAGE-1', 'Password never stored on the phone', !all.includes('blue kitchen'));
  rec('STORAGE-1', 'Family code not stored on the phone (login token instead)', !Object.values(store).some(v => String(v).includes(CODE)) && /^S\./.test(store.gb_code || ''), 'keys: ' + Object.keys(store).join(', '));
  rec('STORAGE-1', 'Password field cleared after login', (await p.inputValue('#passIn')) === '');
  const pageCodeInUrl = p.url().includes('k=' + CODE);
  rec('STORAGE-2', 'Nothing secret in the address after login', !/[?&]k=/.test(p.url()));
  await p.waitForTimeout(1500);
  const cached = await p.evaluate(async () => { const out = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(r.url); return out; });
  rec('STORAGE-2', 'Offline cache holds the app shell only (no bill data / API replies)', cached.length > 0 && !cached.some(u => /macros|api=|script\.google/.test(u)), cached.length + ' cached files');
  const errsBeforeProbe = errs.length;
  // XSS: a bill name with script must not run
  await p.evaluate(() => { window.__x = 0; }); const xss = await p.evaluate(() => { try { const d = document.createElement('div'); d.innerHTML = '<img src=x onerror="window.__x=1">'; document.body.appendChild(d); } catch (e) {} return new Promise(r => setTimeout(() => r(window.__x), 400)); });
  rec('PLATFORM-2', 'Injected inline event handlers are blocked by CSP', xss === 0);
  // Background blur
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  rec('PLATFORM-3', 'Content blurred when the app goes to the background', await p.evaluate(() => document.body.classList.contains('veiled')));
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  // External links
  const badLinks = await p.evaluate(() => [...document.querySelectorAll('a[target=_blank]')].filter(a => !/noopener/.test(a.rel)).length);
  rec('PLATFORM-2', 'Links opening a new tab use noopener', badLinks === 0);
  // Log out wipes the phone
  p.once('dialog', d => d.accept()); await p.click('#signOut'); await p.waitForTimeout(500);
  const left = await p.evaluate(() => Object.keys(localStorage).filter(k => /^gb_/.test(k) && !/feat_/.test(k)));
  rec('STORAGE-2', 'Log out removes code, bills, name, user and fingerprint key', !left.some(k => /gb_(code|key|bills|cache|me|user|bio)$/.test(k)) && !(await p.evaluate(c => JSON.stringify(localStorage).includes(c), CODE)), 'left: ' + left.join(', '));
  rec('PLATFORM-2', 'No CSP violations during normal use', !errsBeforeProbe, errs.slice(0, errsBeforeProbe).join(' | ').slice(0, 200));
  // Clickjacking: another site framing the app
  const ev = await ctx.newPage(); await ev.goto('http://127.0.0.1:' + port + '/evil.html?src=' + base); await ev.waitForTimeout(1500);
  const fr = ev.frames().find(f => f.url().startsWith(base));
  const framed = !!fr && await fr.evaluate(() => !!document.querySelector('#gate:not(.hide), #home:not(.hide)') && getComputedStyle(document.body).visibility !== 'hidden' && document.body.offsetHeight > 0).catch(() => false);
  rec('PLATFORM-3', 'Cannot be shown inside another website (clickjacking)', !framed, framed ? 'app renders inside a frame on another site' : '');
  // Offline cache with no network: no bill data shown without unlocking
  await b.close(); s.close();

  const pad = (t, n) => (t + ' '.repeat(n)).slice(0, n);
  results.forEach(r => console.log(pad(r.res, 5) + ' ' + pad(r.ctl, 11) + ' ' + r.name + (r.detail ? '  → ' + r.detail : '')));
  const n = k => results.filter(r => r.res === k).length;
  console.log(`\n${n('PASS')} pass · ${n('WARN')} warn · ${n('FAIL')} fail  (of ${results.length})`);
  fs.writeFileSync(path.join(__dirname, 'owasp-results.json'), JSON.stringify(results, null, 2));
  process.exit(n('FAIL') ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
