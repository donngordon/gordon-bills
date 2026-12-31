/**
 * Gordon Bills extras — ONE file: accounts + receipts. Paste all of this into a new script file named "Extras".
 * Then add the two lines to doGet / doPost (see server/README.md).
 */

/**
 * Gordon Bills · Accounts (username & password) and the router for the app's extra features — app version 16+
 *
 * Works together with Evidence.gs (receipts). Setup is in server/README.md — in short:
 *   1. Add this file (name it "Accounts") and Evidence.gs to the Apps Script project.
 *   2. Services (+) › Drive API › Add.
 *   3. First line inside doGet(e):   var gbg = gbGet_(e); if (gbg) return gbg;
 *      First line inside doPost(e):  var gbp = gbRoute_(e); if (gbp) return gbp;
 *   4. Run gbSetupCheck once (approve permissions), then Deploy › Manage deployments › Edit › New version › Deploy.
 *
 * How it fits with the family code:
 *   - Creating an account needs the family code (so only family can make one).
 *   - Logging in with username + password hands the app the current family code, so everything else keeps working.
 *   - The family code is checked by YOUR existing doGet (same lockout and alerts), never copied into this file.
 *
 * Security (NIST SP 800-63B / OWASP ASVS):
 *   - Passwords: at least 8 characters, no forced symbols, blocked if very common; stored only as a salted
 *     PBKDF2-HMAC-SHA256 hash (never the password itself).
 *   - 5 wrong passwords → that account is locked for 15 minutes and its owner gets an email.
 *   - Forgot username / password never reveal whether an email or username exists.
 *   - Reset codes: 6 digits, emailed, stored hashed, valid 15 minutes, 5 tries, single use.
 */

var GB_ITER = 4000;                  // PBKDF2 rounds (Apps Script is slow; this keeps login under ~1 s)
var GB_MAX_ACCOUNTS = 6;
var GB_LOCK_FAILS = 5, GB_LOCK_MIN = 15, GB_RESET_MIN = 15;
var GB_COMMON = ['12345678', '123456789', '1234567890', 'qwertyuiop', 'qwerty123', '11111111', '00000000', 'abcd1234', 'iloveyou',
  'gordonbills', 'gordon123', 'password1', 'passw0rd', 'letmein1', 'welcome1', 'sunshine', 'football', 'baseball'];

/* ---------- Router: the two lines in doGet / doPost call these ---------- */
function gbJson_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function gbFeatures_() { return { ok: true, features: ['accounts', 'evidence', 'sessions', 'prehash', 'admin'], accounts: true, evidence: true, sessions: true, prehash: true, admin: true }; }

function gbGet_(e) {
  var p = (e && e.parameter) || {}, a = p.api;
  if (a === 'features' || a === 'evidence-ping') return gbJson_(gbFeatures_());
  var t = String(p.t || '');
  if (!gbIsSess_(t)) return null;                            // family code: your doGet carries on as before
  var code = gbSessCode_(t);
  if (!code) return gbJson_({ ok: false, expired: true, error: 'Your login has ended — please log in again.' });
  var np = {}; for (var k in p) np[k] = p[k]; np.t = code;   // swap the phone's login token for the real code, server-side only
  e.parameter = np;
  if (e.parameters) { var nps = {}; for (var k2 in e.parameters) nps[k2] = e.parameters[k2]; nps.t = [code]; e.parameters = nps; }
  if (e.queryString) e.queryString = String(e.queryString).replace(/(^|&)t=[^&]*/, '$1t=' + encodeURIComponent(code));
  if (!e.parameter || e.parameter.t !== code) return gbJson_({ ok: false, error: 'Something went wrong — please try again.' });
  return gbScrub_(doGet(e), code);                           // run your doGet, then take the family code out of the reply
}

/* Replies to a phone that logged in with a token never contain the family code */
function gbScrub_(out, code) {
  var txt; try { txt = out.getContent(); } catch (x) { return out; }
  var o; try { o = JSON.parse(txt); } catch (x) { return out; }
  (function strip(v) { if (v && typeof v === 'object') for (var k in v) { if (k === 'familyCode' || k === 'code' && v[k] === code) delete v[k]; else strip(v[k]); } })(o);
  return ContentService.createTextOutput(JSON.stringify(o).split(code).join('')).setMimeType(ContentService.MimeType.JSON);
}

function gbRoute_(e) {
  var b; try { b = JSON.parse(e.postData.contents); } catch (x) { return null; }
  if (b && b.api === 'sess-end') { gbSessEnd_(String(b.t || '')); return gbJson_({ ok: true }); }
  if (b && /^adm-/.test(String(b.api))) {                    // accounts console: checked against the phone's own login, never the family code
    var al = LockService.getScriptLock();
    try { al.waitLock(20000); return gbJson_(gbAdmin_(b)); }
    catch (x) { console.error(x); return gbJson_({ ok: false, error: 'Something went wrong — please try again in a moment.' }); }
    finally { try { al.releaseLock(); } catch (x) {} }
  }
  if (b && gbIsSess_(String(b.t || ''))) {                  // swap the phone's login token for the real code, server-side only
    var code = gbSessCode_(b.t);
    if (!code) return gbJson_({ ok: false, expired: true, error: 'Your login has ended — please log in again.' });
    b.t = code;
    var body = JSON.stringify(b), pd = e.postData;
    e.postData = { contents: body, length: body.length, type: pd.type, name: pd.name };
    if (e.postData.contents !== body) return gbJson_({ ok: false, error: 'Something went wrong — please try again.' });
    if (b.api !== 'evidence') return gbScrub_(doPost(e), code);   // saves: run your doPost, then take the family code out of the reply
  }
  var routes = {
    'evidence':          function (b) { return gbCodeOk_(b.t) ? handleEvidence_(b) : { ok: false, error: 'That family code did not work.' }; },
    'acct-create':       gbCreate_,
    'acct-login':        gbLogin_,
    'acct-forgot-user':  gbForgotUser_,
    'acct-forgot-pass':  gbForgotPass_,
    'acct-reset':        gbReset_,
    'acct-sync':         function (b) { return { ok: gbCodeOk_(b.t) }; },
    'sess-code':         function (b) { return gbCodeOk_(b.t) ? { ok: true, code: gbSessNew_('family') } : { ok: false, error: 'That family code did not work.' }; }
  };
  var h = b && routes[b.api];
  if (!h) return null;                                      // not ours: your doPost carries on as before
  var lock = LockService.getScriptLock();
  try { lock.waitLock(20000); return gbJson_(h(b)); }
  catch (x) { console.error(x); return gbJson_({ ok: false, error: 'Something went wrong — please try again in a moment.' }); }
  finally { try { lock.releaseLock(); } catch (x) {} }
}

/* ---------- Family code: checked by the app's own doGet ---------- */
function gbCodeOk_(t) {
  t = String(t || '').toUpperCase();
  if (!/^GB-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(t)) return false;
  var r; try { r = JSON.parse(doGet({ parameter: { api: 'bills', t: t }, parameters: { api: ['bills'], t: [t] }, queryString: 'api=bills&t=' + t }).getContent()); } catch (x) { return false; }
  if (!r || !r.ok) return false;
  PropertiesService.getScriptProperties().setProperty('GB_LAST_CODE', t);   // remembered so a username login can open the app
  return true;
}

/* ---------- Storage ---------- */
function gbUsers_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('GB_USERS') || '{}'); } catch (x) { return {}; } }
function gbSave_(u) { PropertiesService.getScriptProperties().setProperty('GB_USERS', JSON.stringify(u)); }
function gbFindByEmail_(u, email) { var out = []; for (var k in u) if (u[k].email === email) out.push(k); return out; }

/* ---------- Login tokens: phones hold a token, never the family code ---------- */
var GB_SESS_DAYS = 30, GB_SESS_MAX = 30;
function gbIsSess_(t) { return /^S\.[A-Za-z0-9_-]{40,}$/.test(String(t || '')); }
function gbFamilyCode_() { return (typeof familyCode_ === 'function') ? familyCode_() : (PropertiesService.getScriptProperties().getProperty('GB_LAST_CODE') || ''); }
function gbSessAll_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('GB_SESS') || '{}'); } catch (x) { return {}; } }
function gbSessSave_(m) { PropertiesService.getScriptProperties().setProperty('GB_SESS', JSON.stringify(m)); }
function gbSessNew_(who) {
  var tok = 'S.' + (gbRandB64_(43) + gbRandB64_(43)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 64);
  var m = gbSessAll_(), now = Date.now(), keys;
  for (var k in m) if (m[k].exp < now) delete m[k];
  m[gbSha_(tok)] = { u: who, exp: now + GB_SESS_DAYS * 86400000, cf: gbSha_(gbFamilyCode_()), at: now };
  keys = Object.keys(m).sort(function (a, b) { return m[b].exp - m[a].exp; });
  keys.slice(GB_SESS_MAX).forEach(function (k) { delete m[k]; });
  gbSessSave_(m);
  return tok;
}
function gbSessCode_(tok) {   // the real family code for a valid token, or '' (ends if expired, or if the family code was changed)
  var s = gbSessAll_()[gbSha_(tok)], code = gbFamilyCode_();
  if (!s || s.exp < Date.now() || !code || s.cf !== gbSha_(code)) return '';
  if (s.u !== 'family' && !gbUsers_()[s.u]) return '';      // account removed
  return code;
}
function gbSessEnd_(tok) { if (!gbIsSess_(tok)) return; var m = gbSessAll_(); delete m[gbSha_(tok)]; gbSessSave_(m); }
/** Run from the editor if a phone is lost: logs every phone out (everyone logs in again). */
function gbEndAllSessions() { gbSessSave_({}); console.log('All phones are logged out.'); }

/* ---------- Rate limits (stop guessing usernames and email floods) ---------- */
function gbRate_(name, max, minutes) {
  var p = PropertiesService.getScriptProperties(), k = 'GB_RL_' + name, now = Date.now(), r;
  try { r = JSON.parse(p.getProperty(k) || 'null'); } catch (x) { r = null; }
  if (!r || now - r.start > minutes * 60000) r = { start: now, n: 0 };
  r.n++; p.setProperty(k, JSON.stringify(r));
  return r.n <= max;
}

/* ---------- Crypto helpers ---------- */
function gbRandB64_(n) {   // random bytes from the platform's UUID generator, hashed
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid() + Date.now())).slice(0, n || 24);
}
function gbHash_(pw, salt, iters) {  // PBKDF2-HMAC-SHA256, 32-byte output
  var key = Utilities.newBlob(String(pw)).getBytes();
  var u = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, Utilities.newBlob(salt).getBytes().concat([0, 0, 0, 1]), key);
  var t = u.slice();
  for (var i = 1; i < iters; i++) {
    u = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, u, key);
    for (var j = 0; j < t.length; j++) t[j] ^= u[j];
  }
  return Utilities.base64Encode(t);
}
function gbSame_(a, b) { a = String(a); b = String(b); var d = a.length ^ b.length; for (var i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
function gbSha_(s) { return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s))); }
function gbSixDigits_() { var h = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid()); var n = ((h[0] & 255) << 16 | (h[1] & 255) << 8 | (h[2] & 255)) % 1000000; return ('000000' + n).slice(-6); }

/* ---------- Rules ---------- */
function gbCleanUser_(s) { return String(s || '').trim().toLowerCase(); }
function gbCleanEmail_(s) { return String(s || '').trim().toLowerCase(); }
function gbUserOk_(s) { return /^[a-z0-9][a-z0-9._-]{2,23}$/.test(s); }
function gbEmailOk_(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) && s.length <= 120; }
function gbPwProblem_(pw, user) {
  pw = String(pw || '');
  if (pw.length < 8) return 'Use at least 8 characters — a short sentence works well.';
  if (pw.length > 128) return 'That is too long — 128 characters at most.';
  var low = pw.toLowerCase();
  if (low === user || GB_COMMON.indexOf(low) >= 0 || /^(.)\1+$/.test(pw)) return 'That one is too easy to guess — try a short sentence instead.';
  return '';
}
function gbMail_(to, subject, html) {
  MailApp.sendEmail({ to: to, subject: subject, name: 'Gordon Bills',
    htmlBody: '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e3dccd;border-radius:10px;overflow:hidden">' +
      '<div style="background:#0E1A2B;color:#fff;padding:16px 20px;font-size:18px">Gordon <span style="color:#B8975A">Bills</span></div>' +
      '<div style="padding:18px 20px;color:#0E1A2B;font-size:15px;line-height:1.5">' + html + '</div></div>' });
}
function gbSession_(u, key) {   // the phone gets its own login token — never the family code
  if (!gbFamilyCode_()) return { ok: false, needCode: true, error: 'Log in once with the family code from the Gordon Bills email.' };
  return { ok: true, code: gbSessNew_(key), name: u[key].name, username: key, admin: gbIsAdmin_(u, key) };
}

/* The phone stretches the password first (PBKDF2-SHA256, 600,000 rounds, OWASP 2023); the server never stores or sees the
   stretched value without adding its own salt and rounds on top. */
function gbPk_(b) { var k = String(b.pk || ''); return /^[A-Za-z0-9+/=_-]{40,90}$/.test(k) ? k : ''; }
var GB_UPDATE = { ok: false, error: 'Please update Gordon Bills (tap “Update” or reopen the app), then try again.' };

/* ---------- Create account ---------- */
function gbCreate_(b) {
  if (!gbRate_('create', 10, 60)) return { ok: false, error: 'Too many tries — please wait an hour and try again.' };
  if (!gbPk_(b)) return GB_UPDATE;
  var key = gbCleanUser_(b.username), email = gbCleanEmail_(b.email), name = String(b.name || '').trim().slice(0, 30);
  if (!name) return { ok: false, error: 'Type your name.' };
  if (!gbUserOk_(key)) return { ok: false, error: 'Usernames are 3–24 letters or numbers (dots, dashes and underscores are fine).' };
  if (!gbEmailOk_(email)) return { ok: false, error: 'Type a working email — it’s how you get a forgotten username or password.' };
  var p = b.password != null ? gbPwProblem_(b.password, key) : ''; if (p) return { ok: false, error: p };   // rules are checked on the phone; the password itself never reaches the server
  if (!gbCodeOk_(b.t)) return { ok: false, error: 'That family code did not work — it’s in the Gordon Bills email.' };
  var u = gbUsers_();
  if (u[key]) return { ok: false, error: 'That username can’t be used — try another.' };
  if (Object.keys(u).length >= GB_MAX_ACCOUNTS) return { ok: false, error: 'This household already has the most accounts allowed.' };
  var salt = gbRandB64_(24);
  u[key] = { name: name, email: email, salt: salt, iter: GB_ITER, hash: gbHash_(gbPk_(b), salt, GB_ITER), pre: 1, fails: 0, lockUntil: 0, created: Date.now() };
  gbSave_(u);
  try { gbMail_(email, 'Welcome to Gordon Bills, ' + name, 'Your Gordon Bills account is ready.<br><br>Username: <b>' + key + '</b><br><br>If you didn’t create this, reply to this email right away.'); } catch (x) {}
  return gbSession_(u, key);
}

/* ---------- Log in ---------- */
function gbLogin_(b) {
  if (!gbPk_(b)) return GB_UPDATE;
  var key = gbCleanUser_(b.username), u = gbUsers_(), now = Date.now();
  if (!u[key] && key.indexOf('@') > 0) key = gbFindByEmail_(u, key)[0] || key;   // log in with username or email
  var a = u[key];
  var bad = { ok: false, error: 'That username or password isn’t right.' };
  if (!a) { gbHash_(gbPk_(b), 'x', GB_ITER); return bad; }           // same effort either way
  if (a.lockUntil && a.lockUntil > now) return { ok: false, error: 'Too many tries — this account is locked for ' + Math.ceil((a.lockUntil - now) / 60000) + ' more minutes. You can reset your password instead.' };
  if (!gbSame_(gbHash_(gbPk_(b), a.salt, a.iter || GB_ITER), a.hash)) {
    a.fails = (a.fails || 0) + 1;
    if (a.fails >= GB_LOCK_FAILS) {
      a.fails = 0; a.lockUntil = now + GB_LOCK_MIN * 60000;
      try { gbMail_(a.email, '⚠️ Gordon Bills: your account was locked', 'Someone typed the wrong password for <b>' + key + '</b> ' + GB_LOCK_FAILS + ' times, so the account is locked for ' + GB_LOCK_MIN + ' minutes.<br><br>If it wasn’t you, reset your password from the app (“Forgot password?”).'); } catch (x) {}
    }
    gbSave_(u); return bad;
  }
  a.fails = 0; a.lockUntil = 0; a.last = now; gbSave_(u);
  return gbSession_(u, key);
}

/* ---------- Forgot username ---------- */
function gbForgotUser_(b) {
  var email = gbCleanEmail_(b.email), done = { ok: true, message: 'If that email is on a Gordon Bills account, your username is on its way. Check your inbox (and spam).' };
  if (!gbEmailOk_(email)) return { ok: false, error: 'Type the email you used for your account.' };
  if (!gbRate_('mail', 20, 60)) return done;
  var keys = gbFindByEmail_(gbUsers_(), email);
  if (keys.length) try { gbMail_(email, 'Your Gordon Bills username', 'Your username' + (keys.length > 1 ? 's are' : ' is') + ': <b>' + keys.join('</b>, <b>') + '</b>'); } catch (x) {}
  return done;
}

/* ---------- Forgot password: email a 6-digit code ---------- */
function gbForgotPass_(b) {
  var id = gbCleanUser_(b.who), u = gbUsers_(), now = Date.now();
  var keys = u[id] ? [id] : gbFindByEmail_(u, id);
  var done = { ok: true, message: 'If that matches an account, a 6-digit code is on its way to its email. It works for 15 minutes.' };
  if (!id) return { ok: false, error: 'Type your username or email.' };
  if (!gbRate_('mail', 20, 60)) return done;
  keys.forEach(function (k) {
    var a = u[k];
    if (a.reset && a.reset.sent && now - a.reset.sent < 60000) return;                 // at most one email a minute
    var code = gbSixDigits_();
    a.reset = { hash: gbSha_(k + ':' + code), exp: now + GB_RESET_MIN * 60000, tries: 0, sent: now };
    try { gbMail_(a.email, 'Your Gordon Bills reset code: ' + code, 'Your code to set a new password for <b>' + k + '</b> is:<div style="font-size:30px;letter-spacing:8px;font-weight:bold;margin:14px 0;color:#0E1A2B">' + code + '</div>It works for ' + GB_RESET_MIN + ' minutes. If you didn’t ask for this, you can ignore this email — your password hasn’t changed.'); } catch (x) {}
  });
  if (keys.length) gbSave_(u);
  return done;
}

/* ---------- Reset password with the code ---------- */
function gbReset_(b) {
  if (!gbPk_(b)) return GB_UPDATE;
  var id = gbCleanUser_(b.who), u = gbUsers_(), now = Date.now();
  var key = u[id] ? id : (gbFindByEmail_(u, id)[0] || ''), a = u[key];
  var bad = { ok: false, error: 'That code isn’t right or has expired — ask for a new one.' };
  if (!a || !a.reset || a.reset.exp < now || a.reset.tries >= 5) return bad;
  if (!gbSame_(gbSha_(key + ':' + String(b.code || '').replace(/\D/g, '')), a.reset.hash)) { a.reset.tries++; gbSave_(u); return bad; }
  var p = b.password != null ? gbPwProblem_(b.password, key) : ''; if (p) return { ok: false, error: p };   // rules are checked on the phone; the password itself never reaches the server
  a.salt = gbRandB64_(24); a.iter = GB_ITER; a.hash = gbHash_(gbPk_(b), a.salt, GB_ITER); a.pre = 1;
  a.reset = null; a.fails = 0; a.lockUntil = 0; gbSave_(u);
  try { gbMail_(a.email, 'Your Gordon Bills password was changed', 'The password for <b>' + key + '</b> was just changed. If this wasn’t you, reset it again right away from the app.'); } catch (x) {}
  return gbSession_(u, key);
}

/* ---------- Accounts console (household manager only) ---------- */
/* The manager is any account marked admin. Until someone is marked, the oldest account is the manager.
   Every request carries the phone's own login token; the family code is never used or returned here. */
function gbIsAdmin_(u, key) {
  if (!u[key]) return false;
  var marked = Object.keys(u).filter(function (k) { return u[k].admin; });
  if (marked.length) return !!u[key].admin;
  var oldest = Object.keys(u).sort(function (a, b) { return (u[a].created || 0) - (u[b].created || 0); })[0];
  return key === oldest;
}
function gbAdmin_(b) {
  var tok = String(b.t || ''), deny = { ok: false, error: 'Only the household manager can open the accounts console.' };
  if (!gbIsSess_(tok) || !gbSessCode_(tok)) return { ok: false, expired: true, error: 'Your login has ended — please log in again.' };
  var s = gbSessAll_()[gbSha_(tok)], me = s && s.u, u = gbUsers_();
  if (!me || me === 'family' || !gbIsAdmin_(u, me)) return deny;
  var who = gbCleanUser_(b.who), a = u[who], now = Date.now();
  var need = function () { return a ? null : { ok: false, error: 'That account no longer exists.' }; };
  switch (b.api) {
    case 'adm-list': break;
    case 'adm-unlock': if (need()) return need(); a.fails = 0; a.lockUntil = 0; gbSave_(u); break;
    case 'adm-logout': if (need()) return need(); gbEndUserSessions_(who); break;
    case 'adm-reset':
      if (need()) return need(); if (a.reset) a.reset.sent = 0; gbSave_(u);
      gbForgotPass_({ who: who }); u = gbUsers_(); break;
    case 'adm-role':
      if (need()) return need();
      if (!b.on && who === me && Object.keys(u).filter(function (k) { return gbIsAdmin_(u, k); }).length < 2) return { ok: false, error: 'Make someone else a manager first.' };
      Object.keys(u).forEach(function (k) { if (gbIsAdmin_(u, k)) u[k].admin = 1; });   // keep the current manager when the first one is marked
      if (b.on) a.admin = 1; else delete a.admin;
      gbSave_(u); break;
    case 'adm-remove':
      if (need()) return need(); if (who === me) return { ok: false, error: 'You can’t remove your own account here.' };
      if (gbIsAdmin_(u, who)) Object.keys(u).forEach(function (k) { if (k !== who && gbIsAdmin_(u, k)) u[k].admin = 1; });
      delete u[who]; gbSave_(u); gbEndUserSessions_(who); break;
    case 'adm-add':
      var name = String(b.name || '').trim().slice(0, 30), email = gbCleanEmail_(b.email);
      if (!name) return { ok: false, error: 'Type their first name.' };
      if (!gbUserOk_(who)) return { ok: false, error: 'Usernames are 3–24 letters or numbers (dots, dashes and underscores are fine).' };
      if (!gbEmailOk_(email)) return { ok: false, error: 'Type their email — it’s where their invitation goes.' };
      if (a) return { ok: false, error: 'That username is taken — try another.' };
      if (Object.keys(u).length >= GB_MAX_ACCOUNTS) return { ok: false, error: 'This household already has the most accounts allowed (' + GB_MAX_ACCOUNTS + ').' };
      u[who] = { name: name, email: email, salt: '', iter: GB_ITER, hash: '', pre: 1, fails: 0, lockUntil: 0, created: now, invited: me };
      gbSave_(u);
      try { gbMail_(email, u[me].name + ' added you to Gordon Bills', 'Hi ' + name + ', ' + u[me].name + ' made you a Gordon Bills account.<br><br>Username: <b>' + who + '</b><br><br>' +
        'To set your password: open Gordon Bills, tap <b>Forgot password?</b>, type your username, and use the 6-digit code we email you. After that, you can turn on fingerprint or Face ID.'); } catch (x) {}
      break;
    default: return { ok: false, error: 'Please update Gordon Bills, then try again.' };
  }
  return gbAdminList_(me);
}
function gbEndUserSessions_(who) { var m = gbSessAll_(); for (var k in m) if (m[k].u === who) delete m[k]; gbSessSave_(m); }
function gbAdminList_(me) {
  var u = gbUsers_(), m = gbSessAll_(), now = Date.now(), phones = {};
  for (var k in m) if (m[k].exp > now) phones[m[k].u] = (phones[m[k].u] || 0) + 1;
  var list = Object.keys(u).sort(function (a, b) { return (u[a].created || 0) - (u[b].created || 0); }).map(function (k) {
    var a = u[k];
    return { username: k, name: a.name, email: a.email, created: a.created || 0, last: a.last || 0, locked: !!(a.lockUntil && a.lockUntil > now),
      admin: gbIsAdmin_(u, k), invited: !a.hash, phones: phones[k] || 0, me: k === me };
  });
  return { ok: true, accounts: list, max: GB_MAX_ACCOUNTS, familyPhones: phones.family || 0 };
}
/** Run once from the editor to choose the household manager, e.g. gbMakeAdmin('donn'). */
function gbMakeAdmin(username) {
  var u = gbUsers_(), k = gbCleanUser_(username); if (!u[k]) { console.log('No account called ' + username); return; }
  u[k].admin = 1; gbSave_(u); console.log(k + ' is now a manager.');
}

/* ---------- Run once from the editor ---------- */
function gbSetupCheck() {
  console.log('Drive API service: ' + (typeof Drive !== 'undefined' ? 'on ✓' : 'MISSING — add it under Services'));
  console.log('Accounts so far: ' + Object.keys(gbUsers_()).join(', '));
  console.log('Phones logged in: ' + Object.keys(gbSessAll_()).length + ' · family code available to tokens: ' + (gbFamilyCode_() ? 'yes ✓' : 'NO'));
  console.log('Password hashing speed: ' + (function () { var t = Date.now(); gbHash_('test-phrase', 'salt', GB_ITER); return (Date.now() - t) + ' ms'; })());
  try { receiptFolder_(); console.log('Receipts folder ready ✓'); } catch (x) { console.log('Receipts folder: ' + x); }
  console.log('Email quota left today: ' + MailApp.getRemainingDailyQuota());
}

/** If someone forgets everything: run this from the editor to remove one account (they can create it again). */
function gbRemoveAccount(username) {
  var u = gbUsers_(); delete u[gbCleanUser_(username)]; gbSave_(u); console.log('Removed ' + username);
}


/**
 * Gordon Bills · Proof of payment (receipts, screenshots, PDFs)  — app version 10
 *
 * Saves the receipt to Google Drive › "Gordon Bills Receipts", reads the text on it
 * with Google's OCR, and sends the text back so the app can fill in the amount paid,
 * the status (Paid / Partial), the confirmation # and the payment method.
 *
 * SET UP: see server/README.md (one paste for receipts + accounts, together with Accounts.gs).
 * Uploads reach handleEvidence_ only through gbRoute_ in Accounts.gs, after the family code is checked.
 */

var RECEIPT_FOLDER = 'Gordon Bills Receipts';
var RECEIPT_VIEWERS = [];             // e.g. ['ashley.example@gmail.com'] — Google accounts that may open the receipts
var RECEIPT_MAX_BYTES = 15 * 1024 * 1024;
var RECEIPT_TYPES = /^(image\/(jpeg|png|webp|gif|heic|heif)|application\/pdf)$/;

function handleEvidence_(body) {
  try {
    var mime = String(body.mime || '').toLowerCase();
    if (!RECEIPT_TYPES.test(mime)) return { ok: false, error: 'Only photos, screenshots or PDF files can be attached.' };
    if (!body.data) return { ok: false, error: 'The file was empty — please try again.' };
    var bytes = Utilities.base64Decode(String(body.data));
    if (!bytes.length || bytes.length > RECEIPT_MAX_BYTES) return { ok: false, error: 'That file is too big — please use one under 15 MB.' };

    var clean = function (s, n) { return String(s || '').replace(/[^\w .,&()'\-–]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n); };
    var when = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HHmm');
    var ext = mime === 'application/pdf' ? '.pdf' : mime === 'image/jpeg' ? '.jpg' : '.' + mime.split('/')[1];
    var title = when + ' · ' + (clean(body.bill, 60) || 'Bill') + ' · ' + clean(body.month, 7) + ' · ' + (clean(String(body.name || '').replace(/\.[^.]+$/, ''), 60) || 'receipt') + ext;

    var file = receiptFolder_().createFile(Utilities.newBlob(bytes, mime, title));
    file.setDescription('Gordon Bills receipt for ' + clean(body.bill, 60) + ' (' + clean(body.month, 7) + ')');

    var text = '';
    try { text = receiptText_(file); } catch (e) { console.warn('Receipt OCR failed: ' + e); }

    try {   // keep a simple log next to the bills (only if this script is attached to the bill tracker sheet)
      var ss = SpreadsheetApp.getActive();
      if (ss) {
        var sh = ss.getSheetByName('Receipts') || ss.insertSheet('Receipts');
        if (sh.getLastRow() === 0) sh.appendRow(['Added', 'Bill', 'Month', 'File', 'Link']);
        sh.appendRow([new Date(), clean(body.bill, 60), clean(body.month, 7), file.getName(), file.getUrl()]);
      }
    } catch (e) {}

    return { ok: true, url: file.getUrl(), id: file.getId(), name: clean(body.name, 80) || file.getName(), text: String(text).slice(0, 20000) };
  } catch (e) {
    return { ok: false, error: 'Could not save the receipt (' + String(e.message || e).slice(0, 120) + '). You can still record the payment.' };
  }
}

/** Turns the photo / PDF into text with Google Drive's built-in OCR, then deletes the temporary copy. */
function receiptText_(file) {
  var blob = file.getBlob(), id;
  if (Drive.Files.create) {          // Drive API v3 (default for new projects)
    id = Drive.Files.create({ name: 'gb-ocr-temp', mimeType: MimeType.GOOGLE_DOCS }, blob, { ocrLanguage: 'en', fields: 'id' }).id;
  } else {                           // Drive API v2
    id = Drive.Files.insert({ title: 'gb-ocr-temp', mimeType: MimeType.GOOGLE_DOCS }, blob, { ocr: true, ocrLanguage: 'en' }).id;
  }
  try { return DocumentApp.openById(id).getBody().getText(); }
  finally { try { DriveApp.getFileById(id).setTrashed(true); } catch (e) {} }
}

function receiptFolder_() {
  var it = DriveApp.getFoldersByName(RECEIPT_FOLDER);
  if (it.hasNext()) return it.next();
  var f = DriveApp.createFolder(RECEIPT_FOLDER);
  RECEIPT_VIEWERS.forEach(function (email) { try { f.addViewer(email); } catch (e) {} });
  return f;
}

/** Run once from the editor to approve the new Drive permission and check OCR works. */
function testReceiptSetup() {
  var f = receiptFolder_();
  RECEIPT_VIEWERS.forEach(function (email) { try { f.addViewer(email); } catch (e) {} });
  var probe = f.createFile(Utilities.newBlob('Payment amount $12.34', 'text/plain', 'gb-setup-check.txt'));
  console.log('Receipts folder: ' + f.getUrl());
  console.log('Drive API service: ' + (typeof Drive !== 'undefined' ? 'on ✓' : 'MISSING — add it under Services'));
  probe.setTrashed(true);
}
