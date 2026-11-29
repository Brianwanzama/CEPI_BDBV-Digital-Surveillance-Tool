/* Going back.
 *
 * Every screen opened is recorded in the browser history, so the phone's Back button (or the
 * browser's) returns to the previous screen instead of leaving the system. Back first closes
 * whatever is open on top (a dialog, a menu, a details panel or a list of records), then goes to
 * the previous screen. A "Back" button at the start of the menu does the same. Text being typed is
 * not lost: drafts are kept (resilience.js) and come back when the screen is opened again.
 */
(function () {
  'use strict';
  var B = window.BDBV;
  if (!window.history || !history.pushState) return;
  var L = function (f, e) { return B.L(f, e); };
  var popping = false, depth = 0;

  function key(s) { return s ? s.tab + '|' + (s.tab === 'result' ? s.lastId || '' : '') : ''; }
  function here() { return { bdbv: 1, tab: B.st.tab, lastId: B.st.lastId, depth: depth }; }

  // Something open on top of the screen: close it and report true.
  function closeTop() {
    if (B.closeAsk && B.closeAsk()) return true;
    var menu = document.getElementById('qpop'); if (menu) { menu.remove(); return true; }
    var drill = document.getElementById('drill'); if (drill) { var dc = drill.querySelector('#drillclose'); if (dc) dc.click(); else drill.remove(); return true; }
    var sheets = Array.prototype.slice.call(document.querySelectorAll('.sheet:not([hidden])'));
    for (var i = sheets.length - 1; i >= 0; i--) { var c = sheets[i].querySelector('.sheetclose'); if (c) { c.click(); return true; } }
    var lab = document.querySelector('#ldetail:not([hidden]) #lclose'); if (lab) { lab.click(); return true; }
    return false;
  }

  var prevAfter = B.afterRender;
  B.afterRender = function () {
    if (prevAfter) prevAfter();
    var st = B.st, cur = history.state && history.state.bdbv ? history.state : null;
    if (popping) { popping = false; }
    else if (!cur) history.replaceState(here(), '');
    else if (key(cur) !== key(here())) {
      // Signing in, a forced password change or the sign-in screen replace the entry instead of
      // adding one, so Back never returns to the sign-in screen of a signed-in person.
      if (st.tab === 'login' || st.tab === 'changepw' || cur.tab === 'login' || cur.tab === 'changepw') history.replaceState(here(), '');
      else { depth = (cur.depth || 0) + 1; history.pushState(here(), ''); }
    }
    depth = (history.state && history.state.depth) || 0;
    backButton();
  };

  function backButton() {
    var nav = document.getElementById('nav'); if (!nav || nav.hidden) return;
    if (nav.querySelector('#navback')) return;
    if (!depth) return;
    var b = document.createElement('button'); b.type = 'button'; b.id = 'navback'; b.className = 'navback';
    b.setAttribute('aria-label', L('Retour à l\'écran précédent', 'Back to the previous screen'));
    b.innerHTML = '<span aria-hidden="true">&#8592;</span> ' + L('Retour', 'Back');
    b.onclick = function (e) { e.stopPropagation(); B.goBack(); };
    nav.insertBefore(b, nav.firstChild);
  }
  // render() rebuilds the menu for live updates too (chromeOnly): put the button back each time.
  var nav = document.getElementById('nav');
  if (nav && window.MutationObserver) new MutationObserver(backButton).observe(nav, { childList: true });

  B.goBack = function () { if (!closeTop()) history.back(); };

  window.addEventListener('popstate', function (e) {
    var s = e.state;
    if ((B.isLocked && B.isLocked()) || closeTop()) { history.pushState(here(), ''); return; } // Back closed something (or the screen is locked): stay
    if (!s || !s.bdbv) return;
    var st = B.st;
    if (!st.auth && s.tab !== 'login' && st.role !== 'public') return;
    depth = s.depth || 0;
    st.editing = null; st.tab = s.tab; st.lastId = s.lastId;
    popping = true; B.render();
  });
})();
