// Offline cache and updates. BUILD must match CACHE in sw.js (tests/version.test.js checks it).
// When a new version is deployed: the page reloads once when the new offline cache takes over, and
// if this phone is still running an older build than the server's (window.BDBV_CONFIG.build, sent
// fresh by the server with every load), its caches are cleared and the page reloads once.
var BUILD = 'bdbv-proto-v14';
window.BDBV_BUILD = BUILD;
if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
  var hadController = !!navigator.serviceWorker.controller, reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (hadController && !reloaded) { reloaded = true; location.reload(); }
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) { reg.update(); }).catch(function () {});
}
(function () {
  var srv = (window.BDBV_CONFIG || {}).build;
  if (!srv || srv === BUILD || location.protocol.indexOf('http') !== 0) return;
  var key = 'bdbv_reload_for_build';
  try { if (sessionStorage.getItem(key) === srv) return; sessionStorage.setItem(key, srv); } catch (e) { return; } // once per new build
  var clear = window.caches && caches.keys ? caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); }) : Promise.resolve();
  var upd = navigator.serviceWorker && navigator.serviceWorker.getRegistration ? navigator.serviceWorker.getRegistration().then(function (r) { return r && r.update(); }) : Promise.resolve();
  Promise.all([clear, upd]).catch(function () {}).then(function () { location.reload(); });
})();
