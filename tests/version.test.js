// The offline cache name (sw.js) and the build name the app checks against the server
// (register-sw.js) must be the same, or phones would reload in a loop or never update.
const fs = require('fs'), path = require('path'), assert = require('assert');
const dir = path.join(__dirname, '..', 'prototype');
const sw = /var CACHE = '([^']+)'/.exec(fs.readFileSync(path.join(dir, 'sw.js'), 'utf8'))[1];
const reg = /var BUILD = '([^']+)'/.exec(fs.readFileSync(path.join(dir, 'register-sw.js'), 'utf8'))[1];
assert.strictEqual(reg, sw, 'register-sw.js BUILD must equal sw.js CACHE');
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
assert.ok(html.indexOf('config.js') < html.indexOf('register-sw.js'), 'config.js loads before register-sw.js');
console.log('ok - build name ' + sw + ' is the same in sw.js and register-sw.js');
