// Gordon Bills — automated end-to-end tests.
// Run:  node tests/run-tests.js          (needs Playwright + Chromium; serves the app locally, bill API is mocked)
// Writes tests/results.json and prints a pass/fail summary.
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CODE = 'GB-TEST-0001';
// The app version comes from the service worker's cache name (gordon-bills-vNN), so the home-screen label check never goes stale
const APP_VERSION = (fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').match(/gordon-bills-v(\d+)/) || [])[1];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

function server() {
  return new Promise(res => {
    const s = http.createServer((req, rsp) => {
      let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
      const f = path.join(ROOT, p);
      if (!f.startsWith(ROOT) || !fs.existsSync(f)) { rsp.writeHead(404); return rsp.end(); }
      rsp.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      if (p.endsWith('/sw.js') && global.SW_BUMP) return rsp.end(fs.readFileSync(f, 'utf8') + '\n// bump ' + global.SW_BUMP);
      fs.createReadStream(f).pipe(rsp);
    }).listen(0, () => res(s));
  });
}

function sampleData() {
  return {
    today: '2026-11-19', thisMonth: '2026-11', people: ['Donn', 'Ashley'],
    statuses: ['Paid', 'Unpaid', 'Partial', 'Past due', 'Carried over'],
    methods: ['Online / app', 'AutoPay', 'Zelle', 'Cash'],
    billTypes: [{ name: 'Electric – Pepco', short: 'Electric', icon: '⚡' }, { name: 'Gas', short: 'Gas', icon: '🔥' }, { name: 'Mortgage', short: 'Mortgage', icon: '🏠' }],
    bills: [
      { key: '2026-11|Electric – Pepco', bill: 'Electric – Pepco', mk: '2026-11', amount: 388.30, status: 'Unpaid', dueIso: '2026-11-20', notes: '' },
      { key: '2026-11|Gas', bill: 'Gas', mk: '2026-11', amount: 286.79, status: 'Past due', dueIso: '2026-11-10', notes: '' },
      { key: '2026-12|Mortgage', bill: 'Mortgage', mk: '2026-12', amount: 4942.54, status: 'Unpaid', dueIso: '2026-12-01', notes: '' },
      { key: '2026-11|Kumon', bill: 'Kumon', mk: '2026-11', amount: 440, status: 'Paid', paidAmt: 440, paidBy: 'Ashley', method: 'Zelle', paidDate: '2026-11-19', dueIso: '2026-11-15', notes: '' },
    ],
  };
}

// Mock of the Apps Script API: validates the family code, applies saves, can simulate Google's email limit.
function mockApi(page, state) {
  return page.route('**/macros/**', async route => {
    const req = route.request();
    const reply = o => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (req.method() === 'POST') {
      const b = JSON.parse(req.postData()); state.posts.push(b);
      // mock of the login tokens in server/Extras.gs (only when the server has accounts)
      const newTok = who => { const tk = 'S.' + ('tok' + (++state.tokN) + 'x'.repeat(60)).slice(0, 60); state.toks.add(tk); state.tokUser[tk] = who || 'family'; return tk; };
      if (b.api === 'sess-end') { state.toks.delete(b.t); state.ended.push(b.t); return reply({ ok: true }); }
      if (b.api === 'sess-code') return reply(state.accountsOn && b.t === CODE ? { ok: true, code: newTok() } : { ok: false, error: 'That family code did not work.' });
      if (/^adm-/.test(b.api)) {   // mock of the accounts console in server/Extras.gs
        const U = state.users, me = state.toks.has(b.t) && state.tokUser[b.t];
        if (b.t === CODE || /^GB-/.test(String(b.t))) state.errors.push('console was sent the family code');
        if (!me) return reply({ ok: false, expired: true, error: 'Your login has ended — please log in again.' });
        const isAdm = k => { const ks = Object.keys(U); return !!U[k] && (ks.some(x => U[x].admin) ? !!U[k].admin : k === ks[0]); };
        if (!isAdm(me)) return reply({ ok: false, error: 'Only the household manager can open the accounts console.' });
        const a = U[b.who];
        if (b.api === 'adm-add') { if (a) return reply({ ok: false, error: 'That username is taken — try another.' }); U[b.who] = { name: b.name, email: b.email, pw: '', invited: true }; state.mails.push({ to: b.email, kind: 'invite' }); }
        if (b.api === 'adm-unlock') a.locked = false;
        if (b.api === 'adm-reset') state.mails.push({ to: a.email, kind: 'reset' });
        if (b.api === 'adm-role') { Object.keys(U).forEach(k => { if (isAdm(k)) U[k].admin = true; }); a.admin = !!b.on; }
        if (b.api === 'adm-logout') Object.keys(state.tokUser).forEach(t => { if (state.tokUser[t] === b.who) state.toks.delete(t); });
        if (b.api === 'adm-remove') { if (b.who === me) return reply({ ok: false, error: 'You can’t remove your own account here.' }); delete U[b.who]; }
        return reply({ ok: true, max: 6, familyPhones: 0, accounts: Object.keys(U).map(k => ({ username: k, name: U[k].name, email: U[k].email, created: 0, last: 0, locked: !!U[k].locked,
          admin: isAdm(k), invited: !!U[k].invited, phones: Object.keys(state.tokUser).filter(t => state.toks.has(t) && state.tokUser[t] === k).length, me: k === me })) });
      }
      if (/^S\./.test(String(b.t || ''))) { if (!state.toks.has(b.t)) return reply({ ok: false, expired: true, error: 'Your login has ended — please log in again.' }); b.t = CODE; }
      if (/^acct-/.test(b.api) && b.password !== undefined) state.errors.push('plain password was sent to the server');
      if (/^acct-(create|login|reset)$/.test(b.api) && !/^[A-Za-z0-9+/=]{40,90}$/.test(String(b.pk || ''))) state.errors.push('password was not stretched on the phone');
      if (/^acct-/.test(b.api)) {   // mock of server/Accounts.gs
        const U = state.users, sess = k => reply({ ok: true, code: newTok(k), name: U[k].name, username: k, admin: Object.keys(U).some(x => U[x].admin) ? !!U[k].admin : k === Object.keys(U)[0] });
        if (b.api === 'acct-create') { if (b.t !== CODE) return reply({ ok: false, error: 'That family code did not work.' });
          if (U[b.username]) return reply({ ok: false, error: 'That username is taken — try another.' });
          U[b.username] = { name: b.name, email: b.email, pw: b.pk }; return sess(b.username); }
        if (b.api === 'acct-login' && state.hangLogin) return;   // server never answers
        if (b.api === 'acct-login') { const id = String(b.username).toLowerCase(); if (!U[id]) { const k = Object.keys(U).find(k => U[k].email === id); if (k) b.username = k; } const a = U[String(b.username).toLowerCase()]; return a && a.pw === b.pk ? sess(String(b.username).toLowerCase()) : reply({ ok: false, error: 'That username or password isn’t right.' }); }
        if (b.api === 'acct-forgot-user') { state.mails.push({ to: b.email, kind: 'username' }); return reply({ ok: true, message: 'If that email is on a Gordon Bills account, your username is on its way.' }); }
        if (b.api === 'acct-forgot-pass') { state.resetFor = b.who; state.mails.push({ kind: 'reset', code: '482913' }); return reply({ ok: true, message: 'If that matches an account, a 6-digit code is on its way.' }); }
        if (b.api === 'acct-reset') { const k = Object.keys(U).find(k => k === b.who || U[k].email === b.who);
          if (!k || b.code !== '482913') return reply({ ok: false, error: 'That code isn’t right or has expired — ask for a new one.' }); U[k].pw = b.pk; return sess(k); }
        if (b.api === 'acct-sync') return reply({ ok: b.t === CODE });
      }
      if (b.t !== CODE) return reply({ ok: false, error: 'That family code did not work.' });
      if (b.api === 'evidence') {
        state.uploads.push(b);
        if (!b.data || !/^(image\/|application\/pdf)/.test(b.mime)) return reply({ ok: false, error: 'Only photos, screenshots or PDF files can be attached.' });
        return reply({ ok: true, url: 'https://drive.google.com/file/d/TESTFILE123/view?usp=drivesdk', name: b.name, text: state.receiptText });
      }
      const key = b.newBill ? b.month + '|' + b.newBill : b.key;
      let bill = state.D.bills.find(x => x.key === key);
      if (!bill) { bill = { key, bill: key.slice(8), mk: b.month }; state.D.bills.push(bill); }
      Object.assign(bill, { status: b.status, paidBy: b.paidBy, method: b.method, amount: Number(b.amount) || bill.amount, dueIso: b.due || bill.dueIso,
        paidAmt: Number(b.paidAmt) || 0, paidDate: b.paidDate, conf: b.conf, notes: b.notes });
      if (state.quota) return reply({ ok: false, error: 'Service invoked too many times for one day: email.' });
      return reply({ ok: true, data: state.D, result: { key } });
    }
    const t = new URL(req.url()).searchParams.get('t');
    if (new URL(req.url()).searchParams.get('api') === 'features') { state.pings++; return reply(state.evidenceOn || state.accountsOn ? { ok: true, evidence: state.evidenceOn, accounts: state.accountsOn, admin: state.accountsOn, sessions: state.accountsOn, prehash: state.accountsOn } : { ok: false, error: 'That family code did not work.' }); }
    if (/^S\./.test(String(t || ''))) return reply(state.toks.has(t) ? { ok: true, data: state.D } : { ok: false, expired: true, error: 'Your login has ended — please log in again.' });
    if (t !== CODE) return reply({ ok: false, error: 'That family code did not work.' });
    return reply({ ok: true, data: state.D });
  });
}

const results = []; let current = '';
function check(cond, msg) { if (!cond) throw new Error(msg); }

async function run() {
  const srv = await server(); const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const browser = await chromium.launch();
  const profiles = [['iPhone 14', devices['iPhone 14']], ['Pixel 7', devices['Pixel 7']], ['Desktop', { viewport: { width: 1280, height: 800 } }]];

  async function fresh(profile, opts = {}) {
    const ctx = await browser.newContext({ ...profile, serviceWorkers: opts.sw ? 'allow' : 'block' });
    const page = await ctx.newPage();
    const state = { D: sampleData(), posts: [], uploads: [], quota: false, errors: [], csp: [], receiptText: '', evidenceOn: opts.evidenceOn !== false, accountsOn: !!opts.accounts, users: {}, mails: [], pings: 0, toks: new Set(), tokN: 0, tokUser: {}, ended: [] };
    page.on('pageerror', e => state.errors.push(e.message));
    page.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) state.csp.push(m.text()); });
    page.on('dialog', d => { state.errors.push('browser pop-up shown: ' + d.message()); d.accept(); });
    if (!opts.fresh) await ctx.addInitScript(() => { try { if (!sessionStorage.getItem('t_init')) { sessionStorage.setItem('t_init', '1'); sessionStorage.setItem('gb_unlocked', '1'); } } catch (e) {} });
    if (opts.me !== false) await ctx.addInitScript(() => { try { if (!localStorage.getItem('gb_me') && !sessionStorage.getItem('t_noMe')) localStorage.setItem('gb_me', 'Donn'); } catch (e) {} });
    await mockApi(page, state);
    if (opts.signedIn !== false) await page.goto(base + '?k=' + CODE); else await page.goto(base);
    await page.waitForTimeout(600);
    return { ctx, page, state };
  }

  async function test(name, profile, fn, opts) {
    const t0 = Date.now(); let r;
    try { r = await fresh(profile[1], opts); await fn(r.page, r.state); check(!r.state.errors.length, 'Page errors: ' + r.state.errors.join(' | ')); check(!r.state.csp.length, 'CSP violations: ' + r.state.csp.join(' | '));
      results.push({ test: name, device: profile[0], pass: true, ms: Date.now() - t0 }); }
    catch (e) { results.push({ test: name, device: profile[0], pass: false, error: e.message.split('\n')[0], ms: Date.now() - t0 }); }
    finally { if (r) await r.ctx.close(); }
  }

  for (const prof of profiles) {
    await test('Home shows what is owed, next bill and open bills', prof, async p => {
      check((await p.textContent('#owed')).includes('$5,617.63'), 'wrong total owed: ' + await p.textContent('#owed'));
      check((await p.textContent('#next')).includes('Gas'), 'next-up should be the late Gas bill');
      check(await p.locator('#openList .card').count() === 3, 'expected 3 open bills');
      check(await p.locator('#paidList .card').count() === 1, 'expected 1 paid bill');
      check(APP_VERSION && (await p.textContent('.ver')).includes('VERSION ' + APP_VERSION), 'version label should say VERSION ' + APP_VERSION + ' (to match sw.js)');
    });
    await test('Code stays in the address for Add to Home Screen', prof, async p => {
      check((await p.evaluate(() => location.search)).includes('k=' + CODE), 'code not kept in URL');
    });
    await test('Bill card opens payment screen; Back button returns home', prof, async p => {
      await p.click('#openList .card >> nth=0'); check(await p.isVisible('#pay'), 'pay screen not shown');
      check(await p.isVisible('#backBtn'), 'Back button not visible'); await p.click('#backBtn'); await p.waitForTimeout(200);
      check(await p.isVisible('#home'), 'Back did not return home');
    });
    await test('Phone back gesture returns home', prof, async p => {
      await p.click('#openList .card >> nth=0'); await p.goBack(); await p.waitForTimeout(200); check(await p.isVisible('#home'), 'history back did not return home');
    });
    await test('Validation: asks for status and who paid', prof, async p => {
      await p.click('#recordBtn'); await p.click('#saveBtn');
      check((await p.textContent('#payErr')).includes('Choose a status'), 'status validation missing');
      await p.click('.st[data-v="Paid"]'); await p.click('#saveBtn');
      check((await p.textContent('#payErr')).includes('Tap who paid'), 'payer validation missing');
    });
    await test('Receipt reader: payment arrangement fills amount, date, method, conf # and a note; warns on the wrong bill', prof, async (p, s) => {
      s.receiptText = fs.readFileSync(path.join(ROOT, 'tests/receipts/pepco-payment-arrangement.txt'), 'utf8');
      await p.evaluate(() => localStorage.setItem('gb_me', 'Donn'));
      await p.click('#openList .card[data-key="2026-11|Electric – Pepco"]');
      await p.setInputFiles('#proofIn', path.join(ROOT, 'icons', 'icon-192.png'));
      await p.waitForFunction(() => !document.getElementById('proofBox').classList.contains('busy'));
      check(await p.inputValue('#paidAmt') === '399.61', 'down payment not picked: ' + await p.inputValue('#paidAmt'));
      check(await p.inputValue('#paidDate') === '2026-11-29', 'date not filled');
      check(await p.inputValue('#conf') === '5319468006', 'confirmation # on the next line not filled');
      check(await p.locator('#method .on[data-v="Online / app"]').count() === 1, 'method not set from "bank account"');
      check(/Payment arrangement.*\$99\.90 installment added to the next bill/.test(await p.inputValue('#notes')), 'plan note missing');
      check(!(await p.textContent('#proofS')).includes('⚠️'), 'warned on the right bill');
      await p.goBack(); await p.waitForTimeout(300);
      await p.click('#openList .card[data-key="2026-11|Gas"]');
      await p.setInputFiles('#proofIn', path.join(ROOT, 'icons', 'icon-192.png'));
      await p.waitForFunction(() => !document.getElementById('proofBox').classList.contains('busy'));
      check((await p.textContent('#proofS')).includes('looks like an Electric receipt'), 'no wrong-bill warning');
    });
    await test('Receipt: amount read automatically, bill marked Paid, proof saved', prof, async (p, s) => {
      s.receiptText = 'PEPCO\nPayment Confirmation\nConfirmation #: PX48213\nAccount 1234-5678\nPrevious balance $500.00\nPayment amount\n$388.30\nPaid with Zelle on 11/19/2026';
      await p.evaluate(() => localStorage.setItem('gb_me', 'Donn'));
      await p.click('#openList .card[data-key="2026-11|Electric – Pepco"]');
      await p.setInputFiles('#proofIn', path.join(ROOT, 'icons', 'icon-192.png'));
      await p.waitForFunction(() => !document.getElementById('proofBox').classList.contains('busy'));
      const up = s.uploads.at(-1); check(up && up.mime === 'image/jpeg' && up.key === '2026-11|Electric – Pepco' && up.data.length > 100, 'bad upload ' + JSON.stringify(up && { ...up, data: (up.data || '').length }));
      check(await p.inputValue('#paidAmt') === '388.30', 'amount not filled: ' + await p.inputValue('#paidAmt'));
      check(await p.locator('.st.on[data-v="Paid"]').count() === 1, 'status not set to Paid');
      check(await p.inputValue('#conf') === 'PX48213', 'confirmation # not filled');
      check((await p.textContent('#proofS')).includes('$388.30'), 'no found-amount message');
      await p.click('#saveBtn'); await p.waitForTimeout(400);
      const b = s.posts.filter(x => x.api === 'save').at(-1);
      check(b && b.status === 'Paid' && b.paidAmt === '388.30' && b.paidBy === 'Donn' && b.method === 'Zelle', 'bad save ' + JSON.stringify(b));
      check(b.evidence.includes('TESTFILE123') && /📎 Receipt · Donn · .+ — https:\/\/drive\.google\.com\//.test(b.notes), 'proof not saved on the bill: ' + b.notes);
      check((await p.textContent('#doneP')).includes('Receipt attached'), 'confirmation does not mention the receipt');
      await p.waitForTimeout(2500); if (await p.isVisible('.tabs3')) await p.click('.tabs3 [data-col="colPaid"]'); await p.click('#paidList .card[data-key="2026-11|Electric – Pepco"]');
      check((await p.textContent('#proofs')).includes('Receipt from Donn'), 'saved receipt not listed on the bill');
      check(await p.getAttribute('#proofs a', 'href') === 'https://drive.google.com/file/d/TESTFILE123/view?usp=drivesdk', 'receipt link wrong');
    });
    await test('Receipt: smaller amount becomes a partial payment; bad links never shown', prof, async (p, s) => {
      s.receiptText = 'Washington Gas\nAmount due $286.79\nYou paid $100.00\nRef: WG77120';
      s.D.bills[1].notes = '📎 Receipt · X · Nov 1 — javascript:alert(1)';
      await p.click('#openList .card[data-key="2026-11|Gas"]');
      check(await p.locator('#proofs a').count() === 0, 'unsafe receipt link rendered');
      await p.setInputFiles('#proofIn', { name: 'receipt.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
      await p.waitForFunction(() => !document.getElementById('proofBox').classList.contains('busy'));
      check(s.uploads.at(-1).mime === 'application/pdf', 'pdf not uploaded as pdf');
      check(await p.inputValue('#paidAmt') === '100.00', 'amount not filled: ' + await p.inputValue('#paidAmt'));
      check(await p.locator('.st.on[data-v="Partial"]').count() === 1, 'status not set to Partial');
      check((await p.textContent('#hint')).includes('$186.79'), 'remaining balance not shown');
    });
    await test('Receipt button stays hidden until the server supports it', prof, async (p, s) => {
      await p.click('#openList .card >> nth=0');
      check(s.pings > 0, 'server was never asked'); check(!(await p.isVisible('#proofSec')), 'receipt button shown on an old server');
      check(!s.posts.some(x => x.api === 'evidence'), 'evidence was posted to an old server');
    }, { evidenceOn: false });
    await test('Full payment saves and confirms', prof, async (p, s) => {
      await p.click('#openList .card[data-key="2026-11|Electric – Pepco"]'); await p.click('.person[data-v="Ashley"]'); await p.click('#quick .chip'); await p.click('.chip.small[data-v="Zelle"]');
      await p.click('#saveBtn'); await p.waitForTimeout(400);
      const b = s.posts.at(-1); check(b && b.status === 'Paid' && b.paidBy === 'Ashley' && b.method === 'Zelle' && b.paidAmt === '388.30', 'bad save payload ' + JSON.stringify(b));
      check((await p.textContent('#doneT')).includes('Payment confirmed'), 'no confirmation');
    });
    await test('Partial payments add up correctly', prof, async (p, s) => {
      await p.click('#openList .card[data-key="2026-11|Electric – Pepco"]'); await p.click('.person[data-v="Donn"]'); await p.fill('#paidAmt', '100'); await p.dispatchEvent('#paidAmt', 'input');
      check(await p.locator('.st.on[data-v="Partial"]').count() === 1, 'partial not auto-selected');
      await p.click('#saveBtn'); await p.waitForTimeout(2600);
      await p.click('#openList .card[data-key="2026-11|Electric – Pepco"]'); await p.click('.person[data-v="Ashley"]'); await p.fill('#paidAmt', '288.30'); await p.dispatchEvent('#paidAmt', 'input');
      check(await p.locator('.st.on[data-v="Paid"]').count() === 1, 'second payment should complete the bill');
      await p.click('#saveBtn'); await p.waitForTimeout(400);
      check(s.posts.at(-1).paidAmt === '388.30', 'cumulative paid amount wrong: ' + s.posts.at(-1).paidAmt);
    });
    await test('Add a new "other" bill', prof, async (p, s) => {
      await p.click('#recordBtn'); await p.click('#billChips .chip >> text=+ Other bill'); await p.fill('#newBill', 'Internet'); await p.click('.st[data-v="Unpaid"]');
      await p.click('#saveBtn'); await p.waitForTimeout(400); check(s.posts.at(-1).newBill === 'Internet', 'new bill not sent');
    });
    await test('Email limit reached: payment still saved, friendly message', prof, async (p, s) => {
      s.quota = true; await p.click('#openList .card >> nth=0'); await p.click('.person[data-v="Donn"]'); await p.click('#quick .chip'); await p.click('#saveBtn'); await p.waitForTimeout(800);
      check((await p.textContent('#doneT')).includes('Saved'), 'no Saved message'); check(!(await p.textContent('#payErr')).includes('Service invoked'), 'raw Google error shown');
    });
    await test('Questions: ask, reply, resolve; home shows question tag', prof, async (p, s) => {
      await p.click('#openList .card >> nth=0'); await p.click('#conv [data-k=question]'); await p.click('#askWho [data-v=Donn]');
      await p.fill('#askText', 'Did we cancel this?'); await p.click('#askSend'); await p.waitForTimeout(2200);
      check(/💬 Donn · .+ — Did we cancel this\?/.test(s.posts.at(-1).notes), 'question not saved: ' + s.posts.at(-1).notes);
      check(await p.locator('#conv .bub').count() === 1, 'bubble missing');
      await p.click('#conv [data-k=reply]'); await p.click('#askWho [data-v=Ashley]'); await p.fill('#askText', 'Final bill, OK to pay'); await p.click('#askSend'); await p.waitForTimeout(2200);
      await p.click('#conv [data-k=resolved]'); await p.click('#askSend'); await p.waitForTimeout(2200);
      check((await p.textContent('#conv')).includes('Resolved by Ashley'), 'not resolved');
    });
    await test('Security: bill names cannot inject code (XSS)', prof, async (p, s) => {
      s.D.bills.push({ key: '2026-11|<img src=x onerror=window.__x=1>', bill: '<img src=x onerror=window.__x=1>', mk: '2026-11', amount: 5, status: 'Unpaid', notes: '💬 <b>x</b> · now — <script>window.__y=1</script>' });
      await p.click('#refresh'); await p.waitForTimeout(500);
      check(!(await p.evaluate(() => window.__x || window.__y)), 'injected code ran');
      check((await p.textContent('#openList')).includes('<img src=x'), 'name not shown as plain text');
    });
    await test('Unexpected status value does not crash', prof, async (p, s) => {
      s.D.bills[0].status = 'Weird'; await p.click('#refresh'); await p.waitForTimeout(400); check(await p.isVisible('#home'), 'home crashed');
    });
    await test('Sign out of this phone, then wrong and right codes', prof, async p => {
      await p.click('#signOut'); await p.waitForTimeout(200); check(await p.isVisible('#gate'), 'gate not shown after sign out');
      check(!(await p.evaluate(() => localStorage.getItem('gb_code'))), 'code not cleared');
      await p.fill('#codeIn', 'gbtest9999'); check((await p.inputValue('#codeIn')) === 'GB-TEST-9999', 'code not auto-formatted');
      await p.click('#codeGo'); await p.waitForTimeout(300); check((await p.textContent('#codeErr')).length > 0, 'wrong code accepted');
      await p.fill('#codeIn', 'gb-test-0001'); await p.click('#codeGo'); await p.waitForTimeout(400); check(await p.isVisible('#home'), 'right code rejected');
    });
    await test('New sign-in screen; fingerprint / face unlock locks and unlocks the app', prof, async p => {
      const cdp = await p.context().newCDPSession(p); await cdp.send('WebAuthn.enable');
      await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
      await p.goto(p.url().replace('127.0.0.1', 'localhost')); await p.waitForTimeout(500);   // passkeys need a real host name, not an IP
      await p.click('#signOut'); await p.waitForTimeout(200);
      check(await p.isVisible('#signIn') && (await p.textContent('#gate h1')) === 'Welcome back', 'new sign-in screen missing');
      check((await p.textContent('#codeGo')) === 'Log in', 'Log in button missing');
      await p.click('#forgotBtn'); check((await p.textContent('#forgotBox')).includes('Search your email'), 'forgot-code help missing');
      await p.fill('#codeIn', 'gb-test-0001'); await p.click('#codeGo'); await p.waitForTimeout(600);
      check(await p.isVisible('#home'), 'code sign-in failed');
      check(await p.isVisible('#whoSheet'), 'app did not ask who is using this phone');
      await p.click('#whoBtns button:has-text("Ashley")'); await p.waitForTimeout(1000);
      check((await p.textContent('#hello')) === 'Hi, Ashley', 'home does not greet the person');
      check(await p.isVisible('#bioSheet'), 'fingerprint offer not shown after sign-in');
      await p.click('#bioOn'); await p.waitForTimeout(500);
      check(!!(await p.evaluate(() => localStorage.getItem('gb_bio'))), 'fingerprint unlock not turned on');
      await p.evaluate(() => sessionStorage.removeItem('gb_unlocked')); await p.reload(); await p.waitForTimeout(1000);
      check(await p.isVisible('#home'), 'reopening did not ask for the fingerprint straight away');
      await p.click('#acctBtn'); await p.click('#acctLock'); await p.waitForTimeout(200);
      check(await p.isVisible('#unlock') && !(await p.isVisible('#home')), 'app not locked');
      check((await p.textContent('#unlockT')) === 'Welcome back, Ashley', 'greeting wrong');
      await p.click('#bioGo'); await p.waitForTimeout(800);
      check(await p.isVisible('#home'), 'fingerprint did not unlock');
      // fingerprint key deleted from the phone: family code still gets in, and fingerprint is set up fresh
      await p.evaluate(() => { localStorage.setItem('gb_bio', 'AAAAAAAAAAAAAAAAAAAAAA'); sessionStorage.removeItem('gb_unlocked'); });
      await p.reload(); await p.waitForTimeout(1000);
      check(await p.isVisible('#unlock'), 'missing key should stay locked');
      await p.click('#bioGo'); await p.waitForTimeout(800);
      check((await p.textContent('#bioMsg')).includes('didn’t work'), 'no friendly failure message');
      await p.click('#useCode'); await p.fill('#codeIn', 'gb-test-0001'); await p.click('#codeGo'); await p.waitForTimeout(1200);
      check(await p.isVisible('#home') && await p.isVisible('#bioSheet'), 'code did not get in or fingerprint not offered again');
      await p.click('#bioOn'); await p.waitForTimeout(500);
      check((await p.evaluate(() => localStorage.getItem('gb_bio'))) !== 'AAAAAAAAAAAAAAAAAAAAAA', 'fingerprint not set up fresh');
      await p.click('#signOut'); await p.waitForTimeout(200);
      check(!(await p.evaluate(() => localStorage.getItem('gb_bio'))), 'sign out did not remove fingerprint unlock');
    });
    await test('Fingerprint button: tap turns it on and opens; hold asks "Approve to use your fingerprint?"', prof, async p => {
      const cdp = await p.context().newCDPSession(p); await cdp.send('WebAuthn.enable');
      await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
      await p.goto(p.url().replace('127.0.0.1', 'localhost')); await p.waitForTimeout(500);
      // saved code, fingerprint never turned on, app asks to log in again
      await p.evaluate(() => { localStorage.setItem('gb_bio_no', '1'); sessionStorage.removeItem('gb_unlocked'); }); await p.reload(); await p.waitForTimeout(800);
      check(await p.isVisible('#signIn') && !(await p.isVisible('#home')), 'app not asking to log in');
      await p.click('#bioSmall'); await p.waitForTimeout(800);
      check(!!(await p.evaluate(() => localStorage.getItem('gb_bio'))), 'tap did not turn fingerprint on');
      check(await p.isVisible('#home'), 'tap did not open the app');
      // hold: approval prompt, then Approve turns it on and opens
      await p.evaluate(() => { localStorage.removeItem('gb_bio'); sessionStorage.removeItem('gb_unlocked'); }); await p.reload(); await p.waitForTimeout(800);
      const b = await p.$('#bioSmall'); const box = await b.boundingBox();
      await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.mouse.down(); await p.waitForTimeout(900); await p.mouse.up(); await p.waitForTimeout(300);
      check(await p.isVisible('#bioSheet') && (await p.textContent('#bioSheetT')) === 'Approve to use your fingerprint?', 'hold did not ask for approval');
      check(!(await p.evaluate(() => localStorage.getItem('gb_bio'))), 'hold turned it on without approval');
      await p.click('#bioOn'); await p.waitForTimeout(800);
      check(!!(await p.evaluate(() => localStorage.getItem('gb_bio'))) && await p.isVisible('#home'), 'Approve did not turn fingerprint on and open');
      // brand-new phone (no code yet): tap remembers, and approval shows right after logging in
      await p.click('#signOut'); await p.waitForTimeout(200);
      await p.click('#bioSmall'); await p.waitForTimeout(300);
      check((await p.textContent('#codeErr')).includes('Log in once'), 'no guidance on a new phone');
      await p.fill('#codeIn', 'gb-test-0001'); await p.click('#codeGo'); await p.waitForTimeout(1200);
      if (await p.isVisible('#whoSheet')) { await p.click('#whoBtns button:has-text("Donn")'); await p.waitForTimeout(400); }
      check(await p.isVisible('#bioSheet') && (await p.textContent('#bioOn')) === 'Approve', 'approval not offered after first log-in');
    });
    await test('Fingerprint button also on the username & password screen', prof, async p => {
      await p.evaluate(() => { localStorage.setItem('gb_feat_acct', '1'); sessionStorage.removeItem('gb_unlocked'); }); await p.reload(); await p.waitForTimeout(800);
      check(await p.isVisible('#userForm') && await p.isVisible('#bioSmall2'), 'no fingerprint on the username screen');
    }, { accounts: true });
    await test('Login never hangs: wrong login says so; a silent server times out with a message', prof, async (p, st) => {
      await p.evaluate(() => { localStorage.setItem('gb_feat_acct', '1'); sessionStorage.removeItem('gb_unlocked'); }); await p.reload(); await p.waitForTimeout(800);
      await p.fill('#userIn', 'donn.cyber@gmail.com'); await p.fill('#passIn', 'wrongpass1234'); await p.click('#acctGo'); await p.waitForTimeout(800);
      check((await p.textContent('#codeErr')).includes('isn’t right') && (await p.textContent('#acctGo')) === 'Log in', 'wrong login gave no message');
      st.hangLogin = true; await p.evaluate(() => { window.GB_TIMEOUT = 1500; });
      await p.click('#acctGo'); await p.waitForTimeout(2500);
      check((await p.textContent('#codeErr')).includes('took too long') && (await p.textContent('#acctGo')) === 'Log in', 'login stuck on One moment');
    }, { accounts: true });
    await test('Account button: choose who I am, lock now, log out', prof, async p => {
      const cdp = await p.context().newCDPSession(p); await cdp.send('WebAuthn.enable');
      await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
      await p.goto(p.url().replace('127.0.0.1', 'localhost')); await p.waitForTimeout(500);
      check(await p.isVisible('#acctBtn'), 'account button not visible on home');
      await p.click('#acctBtn'); check(await p.isVisible('#acctSheet'), 'account sheet did not open');
      check((await p.textContent('#acctT')) === 'Donn', 'should show only my name');
      check(!(await p.textContent('#acctSheet')).includes('Ashley'), 'account menu shows the other person');
      check((await p.textContent('#hello')) === 'Hi, Donn', 'home does not greet me');
      check(!(await p.isVisible('#acctLock')), 'lock shown before fingerprint is on');
      await p.click('#acctBio'); await p.waitForTimeout(800);
      check(!!(await p.evaluate(() => localStorage.getItem('gb_bio'))), 'fingerprint not turned on from account sheet');
      check(await p.isVisible('#acctLock'), 'Lock now missing'); await p.click('#acctLock'); await p.waitForTimeout(200);
      check(await p.isVisible('#unlock') && !(await p.isVisible('#home')), 'Lock now did not lock');
      await p.click('#bioGo'); await p.waitForTimeout(800); check(await p.isVisible('#home'), 'did not unlock');
      await p.click('#acctBtn'); await p.click('#acctOut'); await p.waitForTimeout(300);
      check(await p.isVisible('#signIn'), 'log out did not return to sign-in');
      check((await p.textContent('#codeErr')).includes('Logged out'), 'no logged-out message');
      check(!(await p.evaluate(() => localStorage.getItem('gb_code') || localStorage.getItem('gb_data') || localStorage.getItem('gb_bio'))), 'log out left data on the phone');
    });
    await test('Recognises who is using the phone: asks once, then only my name', prof, async (p, s) => {
      await p.waitForTimeout(800);
      check(await p.isVisible('#whoSheet'), 'did not ask who is using this phone');
      check(!(await p.textContent('#hello')).includes('Hi'), 'greeted before knowing who');
      await p.click('#whoBtns button:has-text("Donn")'); await p.waitForTimeout(300);
      check((await p.textContent('#hello')) === 'Hi, Donn', 'no greeting');
      await p.reload(); await p.waitForTimeout(1200);
      check(!(await p.isVisible('#whoSheet')), 'asked again after it already knew');
      check((await p.textContent('#hello')) === 'Hi, Donn', 'did not remember me');
      await p.click('#acctBtn'); await p.click('#acctSwitch'); await p.click('#whoBtns button:has-text("Ashley")'); await p.waitForTimeout(200);
      check((await p.textContent('#hello')) === 'Hi, Ashley', 'switch person failed');
    }, { me: false });
    await test('Accounts: create account, log out, log back in with username & password', prof, async (p, s) => {
      await p.click('#acctBtn'); await p.click('#acctOut'); await p.waitForTimeout(500);
      check(await p.isVisible('#userForm'), 'username login not shown when the server has accounts');
      check(await p.getAttribute('#passIn', 'type') === 'password' && await p.getAttribute('#passIn', 'autocomplete') === 'current-password', 'password field not set up for password managers');
      await p.click('#mkBtn'); check((await p.textContent('#siT')) === 'Create your account', 'create screen missing');
      await p.fill('#mkName', 'Donn'); await p.fill('#mkUser', 'donn.gordon'); await p.fill('#mkEmail', 'donn@example.com');
      await p.fill('#mkPass', '12345678'); await p.fill('#mkCode', 'gbtest0001'); await p.click('#mkGo');
      check((await p.textContent('#codeErr')).includes('too easy'), 'weak password accepted');
      await p.fill('#mkPass', 'blue kitchen at noon'); check(/strong/i.test(await p.textContent('#mkHint')), 'strength meter not working');
      await p.click('#mkGo'); await p.waitForTimeout(800);
      check(await p.isVisible('#home') && (await p.textContent('#hello')) === 'Hi, Donn', 'account login did not open the app as Donn');
      check(!(await p.isVisible('#whoSheet')), 'asked who I am even though the account knows');
      check(!s.posts.some(x => x.api === 'acct-create' && JSON.stringify(x).includes('GB-TEST-0001') && x.t !== 'GB-TEST-0001'), 'bad create payload');
      await p.click('#acctBtn'); check((await p.textContent('#acctSub')).includes('@donn.gordon'), 'username not shown in account menu');
      await p.click('#acctOut'); await p.waitForTimeout(400);
      await p.fill('#userIn', 'donn.gordon'); await p.fill('#passIn', 'wrong one here'); await p.click('#acctGo'); await p.waitForTimeout(300);
      check((await p.textContent('#codeErr')).includes('isn’t right'), 'wrong password not refused');
      await p.click('[data-eye="passIn"]'); check(await p.getAttribute('#passIn', 'type') === 'text', 'show password did not work');
      await p.fill('#passIn', 'blue kitchen at noon'); await p.click('#acctGo'); await p.waitForTimeout(800);
      check(await p.isVisible('#home') && (await p.textContent('#hello')) === 'Hi, Donn', 'username login failed');
      // phone keeps its own login token — never the family code, and nothing in the address
      const kept = await p.evaluate(() => JSON.stringify(localStorage));
      check(!kept.includes('GB-TEST-0001') && /S\.tok/.test(kept), 'family code still stored on the phone');
      check(!/[?&]k=/.test(p.url()), 'code still in the address');
      // bills and saves still work with the token
      await p.click('#refresh'); await p.waitForTimeout(500); check(await p.isVisible('#home'), 'refresh with token failed');
      const tok = await p.evaluate(() => localStorage.getItem('gb_code'));
      await p.click('#acctBtn'); await p.click('#acctOut'); await p.waitForTimeout(500);
      check(s.ended.includes(tok), 'log out did not end the login on the server');
      // an ended or expired login sends you back to sign in
      await p.fill('#userIn', 'donn@example.com'); await p.fill('#passIn', 'blue kitchen at noon'); await p.click('#acctGo'); await p.waitForTimeout(800);
      check(await p.isVisible('#home'), 'email login failed');
      s.toks.clear(); await p.click('#refresh'); await p.waitForTimeout(500);
      check(await p.isVisible('#signIn') && (await p.textContent('#codeErr')).includes('log in again'), 'expired login not handled');
    }, { accounts: true });
    await test('Accounts: forgot username and forgot password (reset code)', prof, async (p, s) => {
      s.users['ashley'] = { name: 'Ashley', email: 'ashley@example.com', pw: 'old garden gate' }; s.ashleyOldPw = 'old garden gate';
      await p.click('#acctBtn'); await p.click('#acctOut'); await p.waitForTimeout(500);
      await p.click('#fuBtn'); await p.fill('#fuEmail', 'ashley@example.com'); await p.click('#fuGo'); await p.waitForTimeout(300);
      check(await p.isVisible('#userForm') && (await p.textContent('#siOk')).includes('on its way'), 'forgot username did not confirm');
      check(s.mails.some(m => m.kind === 'username'), 'username email not requested');
      await p.click('#fpBtn'); await p.fill('#fpWho', 'ashley'); await p.click('#fpGo'); await p.waitForTimeout(300);
      check(await p.isVisible('#rsForm'), 'reset code screen not shown');
      check(await p.getAttribute('#rsCode', 'autocomplete') === 'one-time-code', 'code field cannot auto-fill from email/SMS');
      await p.fill('#rsCode', '111111'); await p.fill('#rsPass', 'new river stones'); await p.click('#rsGo'); await p.waitForTimeout(300);
      check((await p.textContent('#codeErr')).includes('isn’t right'), 'wrong reset code accepted');
      await p.fill('#rsCode', '482913'); await p.click('#rsGo'); await p.waitForTimeout(800);
      check(await p.isVisible('#home') && (await p.textContent('#hello')) === 'Hi, Ashley', 'reset did not log in as Ashley');
      check(/^[A-Za-z0-9+/=]{40,90}$/.test(s.users.ashley.pw) && s.users.ashley.pw !== 'new river stones' && s.users.ashley.pw !== s.ashleyOldPw, 'password not changed (or not stretched)');
    }, { accounts: true, me: false });
    await test('Sign-in with accounts: username & password, Face ID wording, no family code on screen', prof, async p => {
      await p.click('#acctBtn'); await p.click('#acctOut'); await p.waitForTimeout(500);
      check(await p.isVisible('#userForm') && !(await p.isVisible('#codeForm')) && !(await p.isVisible('#toCode')), 'family code still offered on the sign-in screen');
      const txt = await p.textContent('#gate');
      check(!/family code/i.test(await p.textContent('#siOnly')) && !/family code/i.test(await p.textContent('#siFine')), 'sign-in text still mentions the family code');
      check(/Create your account/.test(txt) && await p.isVisible('#mkBtn'), 'no way to create an account');
      check(/Face ID/.test(await p.getAttribute('#bioSmall2', 'aria-label')), 'Face ID not mentioned');
    }, { accounts: true });
    await test('Accounts console: manager adds, unlocks and removes people; others never see it', prof, async (p, s) => {
      await p.click('#acctBtn'); await p.click('#acctOut'); await p.waitForTimeout(400);
      await p.click('#mkBtn'); await p.fill('#mkName', 'Donn'); await p.fill('#mkUser', 'donn'); await p.fill('#mkEmail', 'donn@example.com');
      await p.fill('#mkPass', 'blue kitchen at noon'); await p.fill('#mkCode', 'gbtest0001'); await p.click('#mkGo'); await p.waitForTimeout(900);
      if (await p.isVisible('#bioSheet')) await p.click('#bioLater');
      await p.click('#acctBtn'); check(await p.isVisible('#acctAdm'), 'manager has no Manage accounts entry');
      await p.click('#acctAdm'); await p.waitForTimeout(500);
      check(await p.isVisible('#admSheet') && await p.locator('#admList .acard').count() === 1, 'console did not list the account');
      check((await p.textContent('#admList')).includes('Manager'), 'manager badge missing');
      await p.click('#admAddBtn'); await p.fill('#admName', 'Ashley'); await p.fill('#admUser', 'Bad name!'); await p.click('#admAddGo');
      check((await p.textContent('#admErr')).includes('Usernames'), 'bad username accepted');
      await p.fill('#admUser', 'ashley'); await p.fill('#admEmail', 'ashley@example.com'); await p.click('#admAddGo'); await p.waitForTimeout(500);
      check(await p.locator('#admList .acard').count() === 2 && (await p.textContent('#admList')).includes('Invited'), 'person not added');
      check(s.mails.some(m => m.kind === 'invite' && m.to === 'ashley@example.com'), 'invitation not sent');
      s.users.ashley.locked = true; await p.click('#admClose'); await p.click('#acctBtn'); await p.click('#acctAdm'); await p.waitForTimeout(500);
      await p.click('.acard[data-u="ashley"] [data-a="unlock"]'); await p.waitForTimeout(400);
      check(!s.users.ashley.locked && !(await p.textContent('.acard[data-u="ashley"]')).includes('Locked'), 'unlock did not work');
      await p.click('.acard[data-u="ashley"] [data-a="remove"]');
      check((await p.textContent('.acard[data-u="ashley"] [data-a="remove"]')).includes('Tap again'), 'remove did not ask to confirm');
      await p.click('.acard[data-u="ashley"] [data-a="remove"]'); await p.waitForTimeout(400);
      check(!s.users.ashley && await p.locator('#admList .acard').count() === 1, 'remove did not work');
      check(!(await p.isVisible('.acard[data-u="donn"] [data-a="remove"]')), 'manager can remove themselves');
      // someone who is not the manager never sees the console, and the server refuses it anyway
      s.users.ashley = { name: 'Ashley', email: 'ashley@example.com', pw: s.users.donn.pw };
      await p.click('#admClose'); await p.click('#acctBtn'); await p.click('#acctOut'); await p.waitForTimeout(400);
      await p.fill('#userIn', 'ashley'); await p.fill('#passIn', 'blue kitchen at noon'); await p.click('#acctGo'); await p.waitForTimeout(900);
      if (await p.isVisible('#bioSheet')) await p.click('#bioLater');
      await p.click('#acctBtn'); check(!(await p.isVisible('#acctAdm')), 'non-manager sees Manage accounts');
      const r = await p.evaluate(() => fetch('https://script.google.com/macros/s/x/exec', { method: 'POST', body: JSON.stringify({ api: 'adm-list', t: localStorage.getItem('gb_code') }) }).then(r => r.json()));
      check(!r.ok, 'server let a non-manager open the console');
    }, { accounts: true });
    await test('Accounts stay hidden on a server without them (family code still works)', prof, async p => {
      await p.click('#acctBtn'); await p.click('#acctOut'); await p.waitForTimeout(500);
      check(await p.isVisible('#codeForm') && !(await p.isVisible('#userForm')) && !(await p.isVisible('#toUser')), 'account screens shown on an older server');
    }, { evidenceOn: false });
    await test('Privacy: must log in every time the app opens; nothing shows behind menus', prof, async p => {
      check(await p.isVisible('#gate') && !(await p.isVisible('#home')), 'bills shown without logging in');
      check(!(await p.isVisible('#owed')), 'amount owed visible before login');
      check((await p.textContent('#siS')).includes('log in each time'), 'no explanation on the login screen');
      await p.fill('#codeIn', 'gb-test-0001'); await p.click('#codeGo'); await p.waitForTimeout(800);
      check(await p.isVisible('#home'), 'login did not open the bills');
      await p.click('#acctBtn'); await p.waitForTimeout(100);
      check(await p.evaluate(() => document.body.classList.contains('sheetopen') && getComputedStyle(document.getElementById('home')).filter.includes('blur')), 'amounts not hidden behind the account menu');
      await p.click('#acctClose'); await p.waitForTimeout(100);
      check(!(await p.evaluate(() => document.body.classList.contains('sheetopen'))), 'blur stayed after closing');
      await p.reload(); await p.waitForTimeout(600); check(await p.isVisible('#home'), 'reload in the same session should not ask again');
    }, { fresh: true });
    await test('Install page: one page for every phone, signs in, never shows the family code', prof, async p => {
      await p.goto(p.url().split('?')[0] + 'install.html?k=' + CODE); await p.waitForTimeout(300);
      check((await p.getAttribute('#openBtn1', 'href')).includes('k=' + CODE), 'open link lacks code');
      check(!(await p.textContent('body')).includes(CODE) && !/[?&]k=/.test(p.url()), 'family code shown on the install page');
      check(!(await p.isVisible('text=Android')) && !(await p.isVisible('text=iPhone')), 'install page still asks iPhone or Android');
      check(await p.isVisible('#openBtn1') && (await p.textContent('#afterP')).length > 10, 'no install guidance');
    });
  }
  // Offline: the app shell should load with no network once installed (service worker).
  await test('Works offline after first visit (service worker)', profiles[0], async p => {
    await p.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 8000 }).catch(() => {});
    await p.reload(); await p.waitForTimeout(500);
    await p.context().setOffline(true); await p.reload(); await p.waitForTimeout(600);
    check(await p.isVisible('#home'), 'app did not open offline'); check((await p.textContent('#owed')).includes('$'), 'cached bills not shown offline');
  }, { sw: true });

  await test('New version pushed: "New update ready" banner appears and updates', profiles[0], async p => {
    await p.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 8000 }).catch(() => {});
    await p.reload(); await p.waitForTimeout(500);
    check(!(await p.isVisible('#upd')), 'banner shown with no update');
    global.SW_BUMP = Date.now(); await p.click('#checkUpd');
    await p.waitForSelector('#upd:not(.hide)', { timeout: 8000 }).catch(() => {});

    check(await p.isVisible('#upd'), 'update banner did not appear');
    check((await p.textContent('#upd')).includes('New update ready'), 'banner text wrong');
    await Promise.all([p.waitForNavigation({ timeout: 8000 }), p.click('#upd')]); await p.waitForTimeout(400);
    const st = { home: await p.isVisible('#home'), upd: await p.isVisible('#upd'), gate: await p.isVisible('#gate'), url: p.url() };
    check(st.home && !st.upd, 'did not reload into the new version ' + JSON.stringify(st));
  }, { sw: true });

  global.SW_BUMP = 0; await browser.close(); srv.close();
  fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify(results, null, 2));
  const fail = results.filter(r => !r.pass);
  results.forEach(r => console.log((r.pass ? 'PASS' : 'FAIL') + '  [' + r.device + '] ' + r.test + (r.pass ? '' : '  → ' + r.error)));
  console.log('\n' + (results.length - fail.length) + '/' + results.length + ' passed');
  process.exit(fail.length ? 1 : 0);
}
run().catch(e => { console.error(e); process.exit(2); });
