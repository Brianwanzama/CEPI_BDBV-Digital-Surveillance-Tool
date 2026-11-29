/* Deleting an entry.
 *
 * Who may delete (the server applies the same rules, see backend/src/permissions.js canDelete):
 *  - the author of an entry (on the deployed system, the account that created it);
 *  - supervisors within their scope: surveillance and zone officers (alerts to verify, rumours,
 *    community reports, contacts), the facility head (assessments and alerts of the facility),
 *    the laboratory manager (samples).
 * A sample with a result is deleted only by the laboratory manager. A case with a laboratory result
 * or a laboratory classification (confirmed, negative) cannot be deleted.
 *
 * A reason is always required. Entries that only exist because of the deleted one go with it
 * (a case's alert, its line on the verification list and its lab requests; a rumour's or a
 * report's line on the list). On the deployed system the server keeps the previous version and
 * the reason (record_history and the audit log), and every device removes the entry at its next
 * update. An entry never sent to the server is simply removed from the device.
 */
(function () {
  'use strict';
  var B = window.BDBV;
  var L = function (f, e) { return B.L(f, e); };
  var esc = function (s) { return B.esc(s); };
  var VERIFY = ['surveillant', 'zone_officer'];
  var DEL = { assessments: ['facility_head'], alerts: ['facility_head'], samples: ['lab_manager', 'facility_head'], queue: VERIFY, rumours: VERIFY, reports: VERIFY, contacts: VERIFY };
  // Who creates each kind of entry (used in the demonstration, where there are no accounts).
  var CREATE = { assessments: ['soignant', 'clinician'], alerts: ['soignant', 'clinician'], samples: ['soignant', 'clinician', 'lab', 'lab_manager'], queue: ['reco', 'soignant', 'clinician', 'surveillant', 'zone_officer'], rumours: ['reco', 'soignant', 'clinician', 'surveillant', 'zone_officer'], reports: ['reco'], contacts: ['surveillant', 'zone_officer'] };
  var CHILDREN = { assessments: [['alerts', 'assessment_id'], ['queue', 'source_ref'], ['samples', 'case_id']], rumours: [['queue', 'source_ref']], reports: [['queue', 'source_ref']] };
  var NAME = { assessments: ['évaluation de triage', 'triage assessment'], alerts: ['alerte', 'alert'], samples: ['demande / échantillon de laboratoire', 'laboratory request / sample'], queue: ['alerte à vérifier', 'alert to verify'], rumours: ['rumeur', 'rumour'], reports: ['rapport communautaire', 'community report'], contacts: ['contact', 'contact'] };

  function serverMode() { return !!(B.st.auth && B.st.auth.mode === 'server'); }
  function me() { var u = B.server && B.server.user && B.server.user(); return u ? u.username : null; }
  function onServer(rec) { return rec._v != null || !!rec.synced; }
  function hasResult(s) { return s && s.result != null && s.result !== ''; }

  B.canRemove = function (c, rec) {
    if (!rec || !DEL[c] || !B.st.auth) return false;
    var role = B.st.role;
    var own = serverMode() ? (rec._owner ? rec._owner === me() : !onServer(rec)) : (CREATE[c] || []).indexOf(role) >= 0;
    if (!own && DEL[c].indexOf(role) < 0) return false;
    if (c === 'samples' && hasResult(rec) && role !== 'lab_manager') return false;
    if (c === 'assessments') {
      if (rec.classification && ['confirmed', 'lab_negative'].indexOf(rec.classification.status) >= 0) return false;
      if ((B.db().samples || []).some(function (s) { return s.case_id === rec.id && hasResult(s); })) return false;
    }
    return true;
  };
  // A "Delete" button for the screens (handled by the click listener below); empty when not allowed.
  B.delBtn = function (c, rec, small) {
    if (!B.canRemove(c, rec)) return '';
    return ' <button type="button" class="' + (small ? 'sm ' : '') + 'ghost danger" data-del="' + c + ':' + esc(rec.id) + '">' + L('Supprimer', 'Delete') + '</button>';
  };

  function linked(c, id) {
    var d = B.db(), out = [];
    (CHILDREN[c] || []).forEach(function (p) { (d[p[0]] || []).forEach(function (x) { if (x[p[1]] === id) out.push({ c: p[0], rec: x }); }); });
    return out;
  }
  function drop(c, id) { var d = B.db(); d[c] = (d[c] || []).filter(function (x) { return x.id !== id; }); }

  function apply(c, rec, reason) {
    var d = B.db(), kids = linked(c, rec.id);
    drop(c, rec.id); kids.forEach(function (k) { drop(k.c, k.rec.id); });
    // A lab request withdrawn: the case no longer waits for a sample.
    if (c === 'samples') {
      var a = B.byId(d.assessments || [], rec.case_id);
      if (a && a.lab && ['requested', 'collected'].indexOf(a.lab.status) >= 0 && !(d.samples || []).some(function (s) { return s.case_id === a.id; }) && ['soignant', 'clinician', 'lab', 'lab_manager'].indexOf(B.st.role) >= 0) { a.lab = { status: 'none' }; a.synced = false; }
    }
    if (serverMode() && onServer(rec)) {
      (d.outbox = d.outbox || []).push({ c: c, rec: { id: rec.id, removed: { at: B.iso(new Date()), reason: reason } }, prev: rec, kids: kids });
    }
    B.audit('delete', c, rec.id, reason + (kids.length ? ' (+' + kids.length + ' ' + L('lié(s)', 'linked') + ')' : ''));
    B.save();
    if (B.afterSave) B.afterSave();
    B.notify(rec.id + ' : ' + L('supprimé', 'deleted') + (kids.length ? ' (' + L('avec ', 'with ') + kids.length + L(' entrée(s) liée(s)', ' linked entr' + (kids.length > 1 ? 'ies' : 'y')) + ')' : ''), 'ok');
  }

  var QUICK = [['Doublon', 'Duplicate entry'], ['Saisi par erreur', 'Entered by mistake'], ['Entrée de test', 'Test entry'], ['Mauvais patient ou mauvais lieu', 'Wrong patient or wrong place']];
  B.removeEntry = function (c, id, after) {
    var rec = B.byId(B.db()[c] || [], id);
    // A rumour's line on the verification list: delete the rumour itself (the line goes with it).
    if (c === 'queue' && rec && rec.source === 'rumour') { var rum = B.byId(B.db().rumours || [], rec.source_ref); if (rum && B.canRemove('rumours', rum)) { c = 'rumours'; rec = rum; id = rum.id; } }
    if (!rec) return;
    if (!B.canRemove(c, rec)) { B.notify(L('Vous ne pouvez pas supprimer cette entrée.', 'You cannot delete this entry.'), 'err'); return; }
    var kids = linked(c, id), el = document.getElementById('ask'); if (!el) return;
    el.innerHTML = '<div class="askbox delbox" role="dialog" aria-modal="true" aria-labelledby="delt"><h3 id="delt">' + L('Supprimer cette entrée ?', 'Delete this entry?') + '</h3><p class="small"><b>' + esc(L(NAME[c][0], NAME[c][1])) + '</b> <code>' + esc(id) + '</code></p>' +
      '<p class="small">' + (serverMode() ? L('L\'entrée disparaît pour tout le monde. Le serveur garde la version précédente et votre raison dans le journal d\'audit.', 'The entry disappears for everyone. The server keeps the previous version and your reason in the audit log.') : L('L\'entrée est retirée de cet appareil.', 'The entry is removed from this device.')) + '</p>' +
      (kids.length ? '<p class="small"><b>' + L('Supprimé aussi : ', 'Also deleted: ') + '</b>' + kids.map(function (k) { return esc(L(NAME[k.c][0], NAME[k.c][1])) + ' <code>' + esc(k.rec.id) + '</code>'; }).join(', ') + '</p>' : '') +
      '<div class="chips">' + QUICK.map(function (q, i) { return '<button type="button" class="sm ghost" data-delq="' + i + '">' + esc(L(q[0], q[1])) + '</button>'; }).join('') + '</div>' +
      '<label>' + L('Raison (obligatoire)', 'Reason (required)') + '<textarea id="delwhy" rows="2" maxlength="300"></textarea></label><p id="delmsg" class="flag" hidden></p>' +
      '<div class="actions"><button class="primary danger" id="delyes">' + L('Supprimer', 'Delete') + '</button> <button class="ghost" id="delno">' + B.t('cancel') + '</button></div></div>';
    el.hidden = false;
    var why = el.querySelector('#delwhy'); why.focus();
    B.$$('[data-delq]', el).forEach(function (b) { b.onclick = function () { why.value = L(QUICK[+b.getAttribute('data-delq')][0], QUICK[+b.getAttribute('data-delq')][1]); why.focus(); }; });
    el.querySelector('#delno').onclick = function () { el.hidden = true; };
    el.querySelector('#delyes').onclick = function () {
      var r = why.value.trim();
      if (r.length < 5) { var m = el.querySelector('#delmsg'); m.textContent = L('Indiquez la raison (5 caractères au moins).', 'Give the reason (at least 5 characters).'); m.hidden = false; return; }
      el.hidden = true; apply(c, rec, r);
      if (after) after(); else B.render({ keepScroll: true });
    };
  };
  B.closeAsk = function () { var el = document.getElementById('ask'); if (el && !el.hidden) { el.hidden = true; return true; } return false; };

  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('[data-del]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    var p = b.getAttribute('data-del').split(':'), c = p.shift(), id = p.join(':');
    var after = null;
    if (c === 'assessments' && B.st.tab === 'result') after = function () { B.st.lastId = null; B.go(B.ROLES[B.st.role][0]); };
    B.removeEntry(c, id, after);
  }, true);
})();
