/* Sign-in. Everyone except the public must sign in.
 *
 * - With a server (deployed system): username and password, checked by the server
 *   (api.js). The role, facility and zone come from the account.
 * - Without a server (offline demonstration, single web page): the screen says so and
 *   offers the demonstration accounts. They have no password because there is nothing
 *   to protect them against in a browser-only demo; the deployed system always uses
 *   real passwords.
 * - Public reporters never sign in: they reach the event-report form directly.
 */
(function () {
  'use strict';
  var B = window.BDBV;
  var L = function (f, e) { return B.L(f, e); };
  var esc = function (x) { return B.esc(x); };
  var KEY = 'bdbv_demo_session';
  // Same accounts as backend/src/seed.js
  var DEMO = [
    ['reco.aru', 'reco', 'RECO ARU1-001', null, 'Z-aru'],
    ['nurse.aru', 'soignant', 'N. Kahindo', 'Z-aru-A1-F', 'Z-aru'],
    ['clinician.aru', 'clinician', 'Dr K. Lusamba', 'Z-aru-A1-F', 'Z-aru'],
    ['surveillance', 'surveillant', 'J. Mapendo', null, null],
    ['lab', 'lab', 'P. Ndjoli', null, null],
    ['labmgr', 'lab_manager', 'B. Kasongo', null, null],
    ['head.aru', 'facility_head', 'M. Furaha', 'Z-aru-A1-F', 'Z-aru'],
    ['zone.aru', 'zone_officer', 'R. Kambale', null, 'Z-aru'],
    ['admin.ph', 'decideur', 'A. Baraka', null, null],
    ['sysadmin', 'sysadmin', 'T. Ilunga', null, null]
  ];

  // Apply an identity (from the server or a demo account).
  B.applyAuth = function (u, mode) {
    B.st.auth = { mode: mode, username: u.username, name: u.name, role: u.role, facility: u.facility || null, zone: u.zone || null, must_change: !!u.must_change_password };
    B.st.role = u.role;
    B.USER_NAMES[u.role] = [u.name, u.name];
    B.USER_CTX[u.role] = { facility: u.facility || undefined, zone: u.zone || undefined, lab: u.role === 'lab' ? u.name : undefined };
  };
  function store(v) { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch (e) { /* private mode */ } }

  B.signInDemo = function (username) {
    if (B.server && B.server.deployed) return false; // never on a deployment
    var a = DEMO.filter(function (x) { return x[0] === username; })[0];
    if (!a) return false;
    var u = { username: a[0], role: a[1], name: a[2] + ' [DEMO]', facility: a[3], zone: a[4] };
    B.applyAuth(u, 'demo'); store(u);
    B.audit('login', 'session', u.username, 'demo');
    B.st.tab = B.ROLES[u.role][0]; B.st.editing = null; B.st.prefill = null;
    B.render();
    return true;
  };
  B.signOut = function () {
    if (B.st.auth && B.st.auth.mode === 'server' && B.serverLogout) { B.serverLogout(false); return; }
    if (B.st.auth) B.audit('logout', 'session', B.st.auth.username);
    B.st.auth = null; store(null);
    B.st.role = 'public'; B.st.tab = 'login'; B.st.editing = null; B.st.prefill = null;
    B.render();
  };
  B.reportAsPublic = function () { B.st.role = 'public'; B.st.tab = 'rumour'; B.render(); };

  // Restore a demonstration session (not when a server session exists: api.js handles that).
  if (!B.serverMode && !(B.server && B.server.deployed)) {
    try { var saved = JSON.parse(localStorage.getItem(KEY) || 'null'); if (saved && saved.role) B.applyAuth(saved, 'demo'); } catch (e) { /* ignore */ }
  }
  if (!B.st.auth && B.restoreServerSession) B.restoreServerSession(); // session kept after a refresh
  if (!B.st.auth) { B.st.role = 'public'; B.st.tab = 'login'; }

  // Messages for the account endpoints (api.js passes the server's error code).
  var ERR = {
    account_pending: ['Votre demande de compte attend l\'approbation de l\'administrateur.', 'Your account request is waiting for the administrator\'s approval.'],
    account_rejected: ['Cette demande de compte a été refusée. Contactez l\'administrateur.', 'This account request was refused. Contact the administrator.'],
    account_disabled: ['Ce compte est désactivé. Contactez l\'administrateur.', 'This account is disabled. Contact the administrator.'],
    username_taken: ['Cet identifiant est déjà utilisé. Choisissez-en un autre.', 'This username is already taken. Choose another one.'],
    invalid_username: ['Identifiant : 3 à 32 caractères, lettres minuscules, chiffres, point, tiret.', 'Username: 3 to 32 characters, lower-case letters, digits, dot, dash.'],
    password_too_short: ['Mot de passe : au moins 10 caractères.', 'Password: at least 10 characters.'],
    password_needs_letters_and_digits: ['Le mot de passe doit contenir des lettres et des chiffres.', 'The password must contain letters and digits.'],
    password_contains_username: ['Le mot de passe ne doit pas contenir l\'identifiant.', 'The password must not contain the username.'],
    password_unchanged: ['Choisissez un mot de passe différent de l\'actuel.', 'Choose a password different from the current one.'],
    name_required: ['Indiquez votre nom.', 'Enter your name.'],
    contact_required: ['Indiquez un téléphone ou un e-mail.', 'Enter a phone number or e-mail.'],
    invalid_role: ['Choisissez une fonction.', 'Choose a role.'],
    rate_limited: ['Trop de tentatives. Réessayez plus tard.', 'Too many attempts. Try again later.'],
    mismatch: ['Les deux mots de passe ne sont pas identiques.', 'The two passwords do not match.'],
    offline_unknown_account: ['Pas de réseau. Sans réseau, seul un compte déjà utilisé sur ce téléphone peut se connecter. Connectez-vous une première fois avec le réseau.', 'No network. Without a network, only an account already used on this phone can sign in. Sign in once with the network first.'],
    server_unreachable_no_offline: ['Le serveur ne répond pas, et ce compte n\'a pas encore été utilisé sur ce téléphone. Connectez-vous une première fois quand le serveur répond.', 'The server is not answering, and this account has not been used on this phone yet. Sign in once while the server answers.'],
    offline_too_old: ['La connexion hors ligne a expiré pour ce compte sur ce téléphone. Connectez-vous avec le réseau.', 'Offline sign-in has expired for this account on this phone. Sign in with the network.'],
    invalid_credentials: ['Identifiant ou mot de passe incorrect.', 'Wrong username or password.']
  };
  B.authError = function (err) {
    var code = err && (err.message || err), m = ERR[code];
    if (m) return L(m[0], m[1]);
    return err && err.status ? L('Erreur du serveur (' + code + ').', 'Server error (' + code + ').') : L('Serveur injoignable. Réessayez.', 'Server unreachable. Try again.');
  };
  var mode = 'signin'; // signin | request | forgot

  // Slowly drifting virus particles behind the sign-in panels (decorative; still when motion is reduced).
  var particleRun = 0;
  function particles(cv) {
    if (!cv || !cv.getContext) return;
    var run = ++particleRun, ctx = cv.getContext('2d'), dpr = Math.min(window.devicePixelRatio || 1, 2);
    var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var col = getComputedStyle(document.documentElement).getPropertyValue('--brand').trim() || '#0f3d5e';
    var P = [], n = window.innerWidth < 700 ? 8 : 16, w = 0, h = 0, last = 0;
    function size() { w = cv.clientWidth; h = cv.clientHeight; cv.width = w * dpr; cv.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
    size();
    for (var i = 0; i < n; i++) P.push({ x: Math.random() * w, y: Math.random() * h, r: 7 + Math.random() * 15, vx: (Math.random() - .5) * 0.18, vy: (Math.random() - .5) * 0.18, a: Math.random() * 6.28, va: (Math.random() - .5) * 0.004, o: 0.09 + Math.random() * 0.1 });
    function draw(p) {
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.globalAlpha = p.o; ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = Math.max(1, p.r / 9);
      ctx.beginPath(); ctx.arc(0, 0, p.r, 0, 6.2832); ctx.stroke();
      for (var k = 0; k < 10; k++) { var t = k * 0.6283, x1 = Math.cos(t) * p.r, y1 = Math.sin(t) * p.r, x2 = Math.cos(t) * p.r * 1.45, y2 = Math.sin(t) * p.r * 1.45; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.beginPath(); ctx.arc(x2, y2, p.r / 8, 0, 6.2832); ctx.fill(); }
      ctx.beginPath(); ctx.arc(p.r * .25, -p.r * .2, p.r / 6, 0, 6.2832); ctx.arc(-p.r * .3, p.r * .25, p.r / 7, 0, 6.2832); ctx.fill();
      ctx.restore();
    }
    function frame(ts) {
      if (run !== particleRun || !document.body.contains(cv)) return; // stops when the sign-in screen is left
      if (cv.clientWidth !== w || cv.clientHeight !== h) size();
      if (!document.hidden && ts - last > 33) {
        last = ts; ctx.clearRect(0, 0, w, h);
        P.forEach(function (p) { p.x += p.vx; p.y += p.vy; p.a += p.va; if (p.x < -40) p.x = w + 40; if (p.x > w + 40) p.x = -40; if (p.y < -40) p.y = h + 40; if (p.y > h + 40) p.y = -40; draw(p); });
      }
      requestAnimationFrame(frame);
    }
    if (still) { P.forEach(draw); return; }
    requestAnimationFrame(frame);
  }
  var REQ_ROLES = ['soignant', 'clinician', 'reco', 'surveillant', 'zone_officer', 'lab', 'lab_manager', 'facility_head', 'decideur'];

  // Line icons (inline SVG, inherit the text colour).
  var IC = {
    user: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg>',
    lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/><circle cx="12" cy="16" r="1.2"/></svg>',
    eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7c1.6 0 3-.4 4.3-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
    signin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10v4a1 1 0 0 0 1 1h3l6 4V5L7 9H4a1 1 0 0 0-1 1z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/><path d="M13 6l6 6-6 6"/></svg>'
  };
  B.ICONS = IC;
  function field(label, inputHTML, icon) { return '<label class="fld"><span class="fld-l">' + label + '</span><span class="inwrap' + (icon ? ' has-ic' : '') + '">' + (icon ? '<span class="in-ic">' + icon + '</span>' : '') + inputHTML + '</span></label>'; }
  // Show / hide button on every password field of a screen (the value is never changed or stored).
  B.passwordEyes = function (root) {
    Array.prototype.forEach.call((root || document).querySelectorAll('input[type=password]'), function (inp) {
      if (inp.dataset.eye) return; inp.dataset.eye = '1'; inp.setAttribute('data-nodraft', ''); // never kept as a draft, even while shown
      var wrap = inp.parentNode;
      if (!wrap.classList || !wrap.classList.contains('inwrap')) { wrap = document.createElement('span'); wrap.className = 'inwrap'; inp.parentNode.insertBefore(wrap, inp); wrap.appendChild(inp); }
      wrap.classList.add('has-eye');
      var b = document.createElement('button'); b.type = 'button'; b.className = 'eyebtn';
      var set = function (shown) { inp.type = shown ? 'text' : 'password'; b.innerHTML = shown ? IC.eyeOff : IC.eye; b.setAttribute('aria-pressed', String(shown)); b.setAttribute('aria-label', shown ? L('Masquer le mot de passe', 'Hide password') : L('Afficher le mot de passe', 'Show password')); b.title = b.getAttribute('aria-label'); };
      set(false);
      b.onclick = function () { var pos = inp.selectionStart; set(inp.type === 'password'); inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } };
      // never leave a password readable when the form is sent
      if (inp.form) inp.form.addEventListener('submit', function () { set(false); }, true);
      wrap.appendChild(b);
    });
  };
  // Reporting panel artwork: realistic virus particles drawn on a canvas (virus-art.js).
  function virusArt() { return '<canvas class="pub-art" aria-hidden="true"></canvas>'; }

  // On laptops and desktops the sign-in screen fits the window: the spacing scales with the screen
  // height (styles.css); if it is still taller (small or zoomed window), the two panels are shown a
  // little smaller, never below 80 %.
  function fitLogin() {
    var sg = document.querySelector('.signin'); if (!sg || B.st.tab !== 'login') return;
    sg.style.zoom = '';
    if (window.innerWidth < 900) return;
    var over = document.documentElement.scrollHeight - window.innerHeight;
    if (over <= 0) return;
    var h = sg.getBoundingClientRect().height;
    sg.style.zoom = Math.max(0.8, (h - over - 2) / h).toFixed(3);
  }
  var fitTimer = null;
  if (typeof window.addEventListener === 'function') window.addEventListener('resize', function () { clearTimeout(fitTimer); fitTimer = setTimeout(fitLogin, 120); });
  B.fitLogin = fitLogin;

  // Account request: the workplace is chosen from the lists (health zone, then its facilities).
  var FAC_ROLES = ['soignant', 'clinician', 'facility_head'], ZONE_ROLES = ['zone_officer', 'reco'];
  function zoneOptions() {
    var G = B.G, zs = G.zones.filter(function (z) { return z.supplied !== false; }).slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    return '<option value="">-</option>' + zs.map(function (z) { var pr = B.byId(G.provinces, z.province); return '<option value="' + esc(z.id) + '">' + esc(z.name) + (pr ? ' (' + esc(pr.name) + ')' : '') + '</option>'; }).join('') +
      '<option value="_national">' + L('Niveau provincial ou national (pas une seule zone)', 'Provincial or national level (not one zone)') + '</option>';
  }
  function facilityOptions(zone) {
    var G = B.G;
    var list = G.facilities.filter(function (f) { var a = B.byId(G.areas, f.area); return a && a.zone === zone; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
    return '<option value="">-</option>' + list.map(function (f) { return '<option value="' + esc(f.id) + '">' + esc(f.name) + '</option>'; }).join('') +
      '<option value="_none">' + L('Pas rattaché à une formation sanitaire (zone, province)', 'Not attached to one facility (zone or province level)') + '</option>' +
      '<option value="_other">' + L('Ma formation sanitaire n\'est pas dans la liste', 'My facility is not in the list') + '</option>';
  }
  function bindRequestPlace(v) {
    var z = B.$('#rq-zone', v), f = B.$('#rq-fac', v), wl = B.$('#rq-work-l', v);
    if (!z || !f) return;
    var other = function () { wl.hidden = f.value !== '_other'; B.$('#rq-work', v).required = f.value === '_other'; };
    z.onchange = function () {
      var nat = z.value === '_national';
      f.disabled = !z.value || nat;
      f.innerHTML = !z.value ? '<option value="">' + L('- choisissez d\'abord la zone -', '- choose the zone first -') + '</option>' : (nat ? '<option value="_none">' + L('Pas de formation sanitaire', 'No facility') + '</option>' : facilityOptions(z.value));
      if (nat) f.value = '_none';
      other();
    };
    f.onchange = other;
  }
  function requestPlace(v, role) {
    var z = B.$('#rq-zone', v).value, f = B.$('#rq-fac', v).value, other = B.$('#rq-work', v).value.trim();
    if (!z) return { error: L('Choisissez votre zone de santé.', 'Choose your health zone.') };
    if (ZONE_ROLES.indexOf(role) >= 0 && z === '_national') return { error: L('Cette fonction travaille dans une zone de santé : choisissez-la.', 'This role works in one health zone: choose it.') };
    if (FAC_ROLES.indexOf(role) >= 0 && (!f || f === '_none')) return { error: L('Cette fonction travaille dans une formation sanitaire : choisissez-la, ou « n\'est pas dans la liste ».', 'This role works in a health facility: choose it, or "not in the list".') };
    if (f === '_other' && other.length < 3) return { error: L('Écrivez le nom de votre formation sanitaire.', 'Write the name of your facility.') };
    var G = B.G, zn = z === '_national' ? L('niveau provincial ou national', 'provincial or national level') : B.nm(G.zones, z);
    var fn = f === '_other' ? other + L(' (pas dans la liste)', ' (not in the list)') : (f && f !== '_none' ? B.nm(G.facilities, f) : '');
    return { zone: z === '_national' ? '' : z, facility: f && f.charAt(0) !== '_' ? f : '', workplace: (fn ? fn + ' · ' : '') + zn };
  }

  B.VIEWS.login = function (v) {
    var srv = B.server || {}, checking = srv.checking, server = srv.available, deployed = !!srv.deployed;
    var langs = [['en', 'English'], ['fr', 'Français'], ['sw', 'Kiswahili']];
    var CFG = window.BDBV_CONFIG || {};
    var live = CFG.demoCopy && CFG.liveUrl ? '<div class="livecard"><b>' + L('Ceci est une copie de démonstration, sans serveur.', 'This is a demonstration copy with no server.') + '</b> ' + L('Le système réel, avec les vrais comptes, est ici :', 'The real system, with real accounts, is here:') + ' <a href="' + esc(CFG.liveUrl) + '" target="_blank" rel="noopener">' + esc(CFG.liveUrl.replace(/^https?:\/\//, '')) + '</a></div>' : '';
    var html = live + '<div class="signin"><section class="panel signin-main"><img class="signin-logo" src="assets/logo.png" alt="IDΣMU, Mathematical Modelling Unit, Uganda" width="640" height="310">' +
      '<p class="eyebrow">' + L('Accès réservé', 'Restricted access') + '</p>' +
      '<div class="authtabs" role="tablist"><button type="button" role="tab" data-mode="signin" aria-selected="' + (mode !== 'request') + '">' + L('Se connecter', 'Sign in') + '</button><button type="button" role="tab" data-mode="request" aria-selected="' + (mode === 'request') + '">' + L('Demander un compte', 'Request an account') + '</button></div>' +
      '<label class="inl langrow">' + L('Langue', 'Language') + ' <select id="login-lang">' + langs.map(function (l) { return '<option value="' + l[0] + '"' + (B.st.lang === l[0] ? ' selected' : '') + '>' + l[1] + '</option>'; }).join('') + '</select></label>';
    var demoNote = !server && !checking && !deployed ? '<p class="note">' + L('Mode démonstration : aucun serveur n\'est connecté, la demande n\'est donc pas envoyée. Sur le système déployé, elle va à l\'administrateur du système.', 'Demonstration mode: no server is connected, so this request is not sent. On the deployed system it goes to the system administrator.') + '</p>' : '';
    var real = server || deployed; // the deployed system: always the password form, never the demonstration
    var status = !deployed ? '' : (!B.st.online ? '<p class="connected"><span class="dot off"></span> ' + L('Pas de réseau : vous pouvez vous connecter avec un compte déjà utilisé sur ce téléphone.', 'No network: you can sign in with an account already used on this phone.') + '</p>' : checking ? '<p class="connected"><span class="dot"></span> ' + L('Connexion au serveur… (un serveur en veille peut mettre jusqu\'à une minute)', 'Connecting to the server… (a server that was asleep can take up to a minute)') + '</p>'
      : (server ? '<p class="connected sr"><span class="dot on"></span> ' + L('Connecté au serveur', 'Connected to the server') + ' · ' + esc(location.host) + '</p>'
        : '<p class="connected"><span class="dot off"></span> ' + L('Le serveur ne répond pas pour l\'instant.', 'The server is not answering yet.') + ' <button type="button" class="linkbtn" id="srv-retry">' + L('Réessayer', 'Try again') + '</button></p>'));
    if (mode === 'request' || mode === 'forgot') {
      html += '';
      if (mode === 'request') {
      html += '<form id="reqform" class="authform" autocomplete="on"><p class="small">' + L('Votre demande est examinée par l\'administrateur du système, qui attribue votre fonction et votre structure. Vous pourrez vous connecter après approbation.', 'Your request is reviewed by the system administrator, who assigns your role and workplace. You can sign in once it is approved.') + '</p>' +
        '<label>' + L('Nom complet', 'Full name') + '<input id="rq-name" autocomplete="name" required maxlength="80"></label>' +
        '<label>' + L('Téléphone ou e-mail', 'Phone or e-mail') + '<input id="rq-contact" autocomplete="tel" required maxlength="120"></label>' +
        '<label>' + L('Fonction demandée', 'Role requested') + '<select id="rq-role" required><option value="">-</option>' + REQ_ROLES.map(function (r) { return '<option value="' + r + '">' + esc(B.t('role_' + r)) + '</option>'; }).join('') + '</select></label>' +
        '<label>' + L('Zone de santé', 'Health zone') + '<select id="rq-zone" required>' + zoneOptions() + '</select></label>' +
        '<label>' + L('Formation sanitaire (lieu de travail)', 'Health facility (workplace)') + '<select id="rq-fac" disabled><option value="">' + L('- choisissez d\'abord la zone -', '- choose the zone first -') + '</option></select></label>' +
        '<label id="rq-work-l" hidden>' + L('Nom de votre structure', 'Name of your workplace') + '<input id="rq-work" maxlength="200" placeholder="' + L('ex. CS Mont Awa', 'e.g. HC Mont Awa') + '"></label>' +
        '<label>' + L('Identifiant souhaité', 'Username') + '<input id="rq-user" autocomplete="username" autocapitalize="none" required pattern="[a-z0-9._\\-]{3,32}" maxlength="32"></label>' +
        '<label>' + L('Mot de passe (10 caractères ou plus, lettres et chiffres)', 'Password (10+ characters, letters and digits)') + '<input id="rq-pass" type="password" autocomplete="new-password" required minlength="10"></label>' +
        '<label>' + L('Confirmer le mot de passe', 'Confirm password') + '<input id="rq-pass2" type="password" autocomplete="new-password" required minlength="10"></label>' +
        '<button class="primary" type="submit">' + L('Envoyer la demande', 'Send request') + '</button></form>' + demoNote;
    } else if (mode === 'forgot') {
      html += '<form id="fgform" class="authform"><h2>' + L('Mot de passe oublié', 'Forgot password') + '</h2><p class="small">' + L('Indiquez votre identifiant et un moyen de vous joindre. L\'administrateur du système vérifie votre identité et vous remet un mot de passe temporaire, à changer à la première connexion.', 'Enter your username and a way to reach you. The system administrator checks who you are and gives you a temporary password, which you change at your first sign-in.') + '</p>' +
        '<label>' + L('Identifiant', 'Username') + '<input id="fg-user" autocomplete="username" autocapitalize="none" required maxlength="32"></label>' +
        '<label>' + L('Téléphone ou e-mail', 'Phone or e-mail') + '<input id="fg-contact" required maxlength="120"></label>' +
        '<button class="primary" type="submit">' + L('Envoyer', 'Send') + '</button> <button type="button" class="ghost" data-mode="signin">' + L('Retour', 'Back') + '</button></form>' + demoNote;
      }
    } else if (real) {
      html += '<form id="loginform" class="authform" autocomplete="on">' +
        field(L('Identifiant', 'Username'), '<input id="login-user" autocomplete="username" autocapitalize="none" required placeholder="' + L('Saisissez votre identifiant', 'Enter your username') + '">', IC.user) +
        field(L('Mot de passe', 'Password'), '<input id="login-pass" type="password" autocomplete="current-password" required placeholder="' + L('Saisissez votre mot de passe', 'Enter your password') + '">', IC.lock) +
        '<button class="primary block" type="submit">' + IC.signin + '<span>' + L('Se connecter', 'Sign in') + '</span></button>' +
        '<div class="formlinks"><button type="button" class="linkbtn" data-mode="forgot">' + L('Mot de passe oublié ?', 'Forgot password?') + '</button>' +
        '<details class="rolepick"' + (B.$('#login-user') && B.$('#login-user').value ? ' open' : '') + '><summary>' + L('Choisir votre fonction (remplit l\'identifiant)', 'Choose your role (fills in the username)') + '</summary>' +
        '<div class="accounts">' + DEMO.map(function (a) { return '<button type="button" class="account" data-pick="' + a[0] + '"><span class="acc-role">' + esc(B.t('role_' + a[1])) + '</span><span class="acc-user">' + esc(a[0]) + '</span></button>'; }).join('') + '</div></details></div></form>' + status +
        '<p class="disclaimer small pilot">' + L('Pilote : données synthétiques uniquement. Ne saisissez pas de données réelles de patients.', 'Pilot: synthetic data only. Do not enter real patient data.') + '</p>';
    } else if (checking) {
      html += '<p class="muted">' + L('Recherche du serveur…', 'Looking for the server…') + '</p>';
    } else {
      html += '<p class="note">' + L('Mode démonstration : aucun serveur n\'est connecté. Choisissez un compte de démonstration. Dans le système déployé, chaque personne se connecte avec son propre mot de passe.', 'Demonstration mode: no server is connected. Choose a demonstration account. In the deployed system each person signs in with their own password.') + '</p>' +
        '<div class="accounts">' + DEMO.map(function (a) { return '<button class="account" data-demo="' + a[0] + '"><span class="acc-role">' + esc(B.t('role_' + a[1])) + '</span><span class="acc-user">' + esc(a[0]) + '</span></button>'; }).join('') + '</div>' +
        '<button type="button" class="linkbtn" data-mode="forgot">' + L('Mot de passe oublié ?', 'Forgot password?') + '</button>';
    }
    html += '<div id="authmsg" aria-live="polite"></div></section><section class="panel signin-public">' + virusArt() + '<div class="pub-body"><p class="eyebrow tag">' + L('Pas de compte nécessaire', 'No account needed') + '</p><h2>' + L('Signaler un évènement de santé', 'Report a health event') + '</h2>' +
      '<p class="pub-lead">' + L('Un décès inexpliqué, plusieurs malades dans une famille, une inhumation à risque ? Tout le monde peut le signaler, de façon anonyme si vous le souhaitez.', 'An unexplained death, several sick people in one family, a risky burial? Anyone can report it, anonymously if you wish.') + '</p>' +
      '<button class="big cta" id="go-public"><span>' + L('Faire un signalement', 'Make a report') + '</span>' + IC.arrow + '</button></div></section></div>';
    v.innerHTML = '<canvas class="particles" aria-hidden="true"></canvas>' + html;
    particles(B.$('canvas.particles', v));
    fitLogin(); setTimeout(fitLogin, 0); if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitLogin);
    if (B.drawVirusScene) B.drawVirusScene(B.$('canvas.pub-art', v), B.$('.signin-public', v));
    B.passwordEyes(v);
    var msg = function (text, kind) { B.$('#authmsg', v).innerHTML = '<p class="' + (kind === 'ok' ? 'card ok' : 'flag') + '">' + esc(text) + '</p>'; };
    B.$('#login-lang', v).onchange = function () { B.st.lang = this.value; try { localStorage.setItem('bdbv_proto_lang', this.value); } catch (e) { /* ignore */ } B.render(); };
    B.$('#go-public', v).onclick = B.reportAsPublic;
    B.$$('[data-mode]', v).forEach(function (b) { b.onclick = function () { mode = b.getAttribute('data-mode'); B.VIEWS.login(v); }; });
    B.$$('[data-demo]', v).forEach(function (b) { b.onclick = function () { B.signInDemo(b.getAttribute('data-demo')); }; });
    B.$$('[data-pick]', v).forEach(function (b) {
      b.onclick = function () {
        B.$$('[data-pick]', v).forEach(function (x) { x.classList.toggle('on', x === b); });
        B.$('#login-user', v).value = b.getAttribute('data-pick');
        B.$('#login-pass', v).value = ''; B.$('#login-pass', v).focus();
      };
    });
    if (B.$('#srv-retry', v)) B.$('#srv-retry', v).onclick = function () { B.retryServer(); };
    var f = B.$('#loginform', v);
    if (f) {
      B.$('#login-user', v).focus();
      f.onsubmit = function (e) {
        e.preventDefault();
        var btn = f.querySelector('button[type=submit]'); btn.disabled = true;
        B.serverLogin(B.$('#login-user', v).value.trim(), B.$('#login-pass', v).value).catch(function (err) { btn.disabled = false; msg(B.authError(err)); });
      };
    }
    var rf = B.$('#reqform', v);
    if (rf) bindRequestPlace(v);
    if (rf) rf.onsubmit = function (e) {
      e.preventDefault();
      var place = requestPlace(v, B.$('#rq-role', v).value);
      if (place.error) return msg(place.error);
      if (B.$('#rq-pass', v).value !== B.$('#rq-pass2', v).value) return msg(B.authError('mismatch'));
      if (!server && !deployed) return msg(L('Mode démonstration : demande non envoyée (aucun serveur).', 'Demonstration mode: request not sent (no server).'));
      var btn = rf.querySelector('button[type=submit]'); btn.disabled = true;
      B.serverSignup({ name: B.$('#rq-name', v).value, contact: B.$('#rq-contact', v).value, role: B.$('#rq-role', v).value, workplace: place.workplace, zone: place.zone, facility: place.facility, username: B.$('#rq-user', v).value.trim().toLowerCase(), password: B.$('#rq-pass', v).value })
        .then(function () { rf.reset(); B.$('#rq-zone', v).onchange(); btn.disabled = false; msg(L('Demande envoyée. L\'administrateur du système va l\'examiner ; vous pourrez vous connecter après approbation.', 'Request sent. The system administrator will review it; you can sign in once it is approved.'), 'ok'); })
        .catch(function (err) { btn.disabled = false; msg(B.authError(err)); });
    };
    var ff = B.$('#fgform', v);
    if (ff) ff.onsubmit = function (e) {
      e.preventDefault();
      if (!server && !deployed) return msg(L('Mode démonstration : demande non envoyée (aucun serveur).', 'Demonstration mode: request not sent (no server).'));
      var btn = ff.querySelector('button[type=submit]'); btn.disabled = true;
      B.serverForgot({ username: B.$('#fg-user', v).value.trim().toLowerCase(), contact: B.$('#fg-contact', v).value })
        .then(function () { ff.reset(); btn.disabled = false; msg(L('Demande reçue. Si ce compte existe, l\'administrateur du système vous contactera avec un mot de passe temporaire.', 'Request received. If this account exists, the system administrator will contact you with a temporary password.'), 'ok'); })
        .catch(function (err) { btn.disabled = false; msg(B.authError(err)); });
    };
  };

  // Change password (forced after a temporary password; also from the Home screen).
  B.VIEWS.changepw = function (v) {
    var forced = !!(B.st.auth && B.st.auth.must_change);
    v.innerHTML = '<div class="signin one"><section class="panel"><p class="eyebrow">' + L('Compte', 'Account') + '</p><h2>' + L('Changer le mot de passe', 'Change password') + '</h2>' +
      (forced ? '<p class="note">' + L('Vous utilisez un mot de passe temporaire. Choisissez votre propre mot de passe pour continuer.', 'You are using a temporary password. Choose your own password to continue.') + '</p>' : '') +
      '<form id="cpform" class="authform"><label>' + L('Mot de passe actuel', 'Current password') + '<input id="cp-cur" type="password" autocomplete="current-password" required></label>' +
      '<label>' + L('Nouveau mot de passe (10 caractères ou plus, lettres et chiffres)', 'New password (10+ characters, letters and digits)') + '<input id="cp-new" type="password" autocomplete="new-password" required minlength="10"></label>' +
      '<label>' + L('Confirmer le nouveau mot de passe', 'Confirm new password') + '<input id="cp-new2" type="password" autocomplete="new-password" required minlength="10"></label>' +
      '<button class="primary" type="submit">' + L('Enregistrer', 'Save') + '</button>' + (forced ? '' : ' <button type="button" class="ghost" id="cp-back">' + L('Annuler', 'Cancel') + '</button>') + '</form><div id="authmsg" aria-live="polite"></div></section></div>';
    B.passwordEyes(v);
    var msg = function (text) { B.$('#authmsg', v).innerHTML = '<p class="flag">' + esc(text) + '</p>'; };
    if (B.$('#cp-back', v)) B.$('#cp-back', v).onclick = function () { B.go('home'); };
    B.$('#cpform', v).onsubmit = function (e) {
      e.preventDefault();
      if (B.$('#cp-new', v).value !== B.$('#cp-new2', v).value) return msg(B.authError('mismatch'));
      var btn = this.querySelector('button[type=submit]'); btn.disabled = true;
      B.serverChangePassword(B.$('#cp-cur', v).value, B.$('#cp-new', v).value)
        .then(function () { B.notify(L('Mot de passe modifié.', 'Password changed.'), 'ok'); })
        .catch(function (err) { btn.disabled = false; msg(B.authError(err)); });
    };
  };

  // Test helper: sign in with the demonstration account of a role.
  window.BDBVApp.signInDemoRole = function (role) {
    if (B.server && B.server.deployed) return false;
    if (role === 'public') { if (B.st.auth) B.signOut(); B.reportAsPublic(); return true; }
    var a = DEMO.filter(function (x) { return x[1] === role; })[0];
    return a ? B.signInDemo(a[0]) : false;
  };
  B.DEMO_ACCOUNTS = DEMO;
})();
