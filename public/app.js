'use strict';
var root = document.getElementById('root');
var SALES = '0784190789';
var pollTimer = null;

function h(tag, props) {
  var el = document.createElement(tag);
  props = props || {};
  Object.keys(props).forEach(function (k) {
    var v = props[k];
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  });
  for (var i = 2; i < arguments.length; i++) {
    var c = arguments[i];
    if (c == null || c === false) continue;
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return el;
}
function api(method, url, body) {
  return fetch(url, { method: method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.error || 'صرات مشكلة'); e.status = r.status; throw e; } return j; }); });
}
function fmtDate(ts) { return new Date(ts).toLocaleDateString('fr-FR'); }
function daysLeft(ts) { return Math.max(0, Math.ceil((ts - Date.now()) / 86400000)); }
function stateLabel(s) { return { active: 'مفعّل', trial: 'تجربة', expired: 'سالا', suspended: 'موقوف' }[s] || s; }
function waLink(text) { return 'https://wa.me/213' + SALES.slice(1) + '?text=' + encodeURIComponent(text); }
function clear() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } root.textContent = ''; }
function flash(box, text, ok) { box.hidden = false; box.className = 'msg ' + (ok ? 'ok' : 'err'); box.textContent = text; }

document.getElementById('logout').onclick = function () { api('POST', '/api/logout').then(boot); };

/* ---------- boot ---------- */
function boot() {
  api('GET', '/api/me').then(function (m) {
    SALES = m.salesPhone || SALES;
    var who = document.getElementById('who');
    who.hidden = !m.user;
    if (m.user) document.getElementById('whoName').textContent = m.user.name;
    clear();
    if (!m.user) return authView();
    if (m.user.role === 'owner') { location.replace('/admin'); return; }
    adminView();
  }).catch(function () { clear(); root.appendChild(h('p', { class: 'msg err', text: 'السيرفر ما جاوبش، عاود جرب.' })); });
}

/* ---------- auth ---------- */
function authView() {
  var mode = location.hash === '#signup' ? 'signup' : 'login';
  var box = h('div', { class: 'auth stack' });
  root.appendChild(box);
  function draw() {
    box.textContent = '';
    var err = h('p', { class: 'msg', hidden: true });
    var tabs = h('div', { class: 'tabs', role: 'tablist' },
      h('button', { class: 'tab', role: 'tab', 'aria-selected': String(mode === 'login'), text: 'دخول', onclick: function () { mode = 'login'; draw(); } }),
      h('button', { class: 'tab', role: 'tab', 'aria-selected': String(mode === 'signup'), text: 'تجربة مجانية', onclick: function () { mode = 'signup'; draw(); } }));
    var f = h('form', { class: 'form' });
    var fields = {};
    function field(id, label, type, extra) {
      var inp = h('input', Object.assign({ id: id, type: type, required: true }, extra || {}));
      fields[id] = inp; f.appendChild(h('label', { for: id }, label, inp));
    }
    if (mode === 'signup') { field('name', 'سميتك', 'text', { autocomplete: 'name', maxlength: 60 }); field('shop', 'اسم المحل', 'text', { maxlength: 60 }); field('city', 'المدينة', 'text', { maxlength: 40 }); }
    field('phone', 'رقم الهاتف', 'tel', { autocomplete: 'tel', placeholder: '0555123456', inputmode: 'numeric' });
    field('password', 'كلمة السر', 'password', { autocomplete: mode === 'signup' ? 'new-password' : 'current-password', minlength: mode === 'signup' ? 6 : 1 });
    if (mode === 'signup') f.appendChild(h('p', { class: 'muted small', text: 'تجربة مجانية 7 أيام، بدون بطاقة بنكية.' }));
    var btn = h('button', { class: 'btn block', type: 'submit', text: mode === 'signup' ? 'افتح حسابي' : 'دخول' });
    f.appendChild(btn); f.appendChild(err);
    f.onsubmit = function (e) {
      e.preventDefault(); btn.disabled = true;
      var body = {}; Object.keys(fields).forEach(function (k) { body[k] = fields[k].value; });
      api('POST', mode === 'signup' ? '/api/signup' : '/api/login', body)
        .then(function () { location.hash = ''; boot(); })
        .catch(function (x) { btn.disabled = false; flash(err, x.message, false); });
    };
    box.appendChild(h('h2', { text: mode === 'signup' ? 'افتح حسابك' : 'دخول المحلات' }));
    box.appendChild(tabs); box.appendChild(f);
  }
  draw();
}

/* ---------- admin (محل) ---------- */
function adminView() {
  var wrap = h('div', { class: 'stack' });
  root.appendChild(wrap);
  var state = { biz: null, stats: null, customers: [], q: '' };

  function load() {
    return Promise.all([api('GET', '/api/admin/business'), api('GET', '/api/admin/customers')]).then(function (r) {
      state.biz = r[0].business; state.stats = r[0].stats; state.customers = r[1].customers; render(); loadReqs();
    }).catch(function (e) { if (e.status === 401) boot(); });
  }
  var reqBox = h('div', { class: 'reqs' });
  function loadReqs() {
    api('GET', '/api/admin/requests').then(function (r) {
      reqBox.textContent = '';
      if (!r.requests.length) { reqBox.appendChild(h('p', { class: 'muted', text: 'ما كاش حتى طلب ختم دروك.' })); return; }
      r.requests.forEach(function (q) {
        reqBox.appendChild(h('div', { class: 'req' },
          h('div', {}, h('b', { text: q.name }), h('small', { class: 'ltr', text: q.phone + ' · عندو ' + q.stamps + ' ختم' })),
          h('div', { class: 'acts' },
            h('button', { class: 'btn sm', text: 'وافق ✓', onclick: function () { act(q.id, 'approve'); } }),
            h('button', { class: 'btn bad sm', text: 'رفض', onclick: function () { act(q.id, 'reject'); } }))));
      });
    }).catch(function () {});
  }
  function act(id, a) {
    api('POST', '/api/admin/requests/' + id + '/' + a).then(function (r) {
      if (r.earned) alert('الزبون كمل الأختام وطلعتلو مكافأة');
      load();
    }).catch(function (e) { alert(e.message); });
  }

  function render() {
    var b = state.biz, s = state.stats;
    wrap.textContent = '';
    var live = b.state === 'active' || b.state === 'trial';
    var head = h('div', { class: 'row' }, h('h2', { text: b.name }), h('span', { class: 'pill ' + b.state, text: stateLabel(b.state) }));
    wrap.appendChild(head);
    if (b.state === 'trial') wrap.appendChild(h('div', { class: 'warnbar noprint' }, h('span', { text: 'باقيلك ' + daysLeft(b.plan_ends_at) + ' أيام في التجربة المجانية.' }),
      h('a', { class: 'btn dark sm', href: waLink('سلام، نحب نشري باقة VEXORA لمحل ' + b.name), target: '_blank', rel: 'noopener', text: 'شري باقة' })));
    if (!live) wrap.appendChild(h('div', { class: 'warnbar bad noprint' }, h('span', { text: b.state === 'suspended' ? 'حسابك موقوف. تواصل معانا.' : 'اشتراكك سالا. الزبائن ما يقدروش ياخذو أختام حتى تجدد.' }),
      h('a', { class: 'btn dark sm', href: waLink('سلام، نحب نجدد اشتراك VEXORA لمحل ' + b.name), target: '_blank', rel: 'noopener', text: 'تواصل: ' + SALES })));
    if (b.state === 'active') wrap.appendChild(h('p', { class: 'muted small noprint', text: 'الاشتراك صالح حتى ' + fmtDate(b.plan_ends_at) }));

    wrap.appendChild(h('div', { class: 'tiles noprint' },
      tile(s.customers, 'زبون'), tile(s.visits, 'زيارة'), tile(s.rewards_ready, 'مكافأة جاهزة'), tile(s.pending, 'طلب ينتظر')));

    var left = h('div', { class: 'stack' });
    left.appendChild(h('div', { class: 'box noprint' }, h('h3', { text: 'طلبات الختم' }), h('p', { class: 'muted small', text: 'تتحدث وحدها كل 5 ثواني.' }), reqBox));
    left.appendChild(bookingsBox());
    left.appendChild(statsBox());
    left.appendChild(customersBox());
    var right = h('div', { class: 'stack' });
    right.appendChild(qrBox());
    right.appendChild(settingsBox());
    right.appendChild(passwordBox());
    wrap.appendChild(h('div', { class: 'cols' }, left, right));
  }
  function tile(n, label) { return h('div', { class: 'tile' }, h('b', { text: n }), h('span', { text: label })); }

  function fmtSlot(ts) { return new Date(ts).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function bookingsBox() {
    var list = h('div', { class: 'stack' }), box = h('div', { class: 'box noprint' }, h('h3', { text: 'المواعيد' }), list);
    function load() {
      api('GET', '/api/admin/bookings').then(function (r) {
        list.textContent = '';
        if (!r.bookings.length) list.appendChild(h('p', { class: 'muted small', text: 'ما كاش حتى موعد دروك.' }));
        r.bookings.forEach(function (k) {
          list.appendChild(h('div', { class: 'row' }, h('span', { text: fmtSlot(k.slot_at) + ' • ' + k.name + ' • ' + k.phone + (k.status === 'confirmed' ? ' ✓' : '') }),
            k.status === 'pending' ? h('button', { class: 'btn sm', text: 'أكد', onclick: function () { api('POST', '/api/admin/bookings/' + k.id + '/confirm').then(load); } }) : null,
            h('button', { class: 'btn bad sm', text: 'لغي', onclick: function () { api('POST', '/api/admin/bookings/' + k.id + '/cancel').then(load); } })));
        });
      }).catch(function () {});
    }
    load(); return box;
  }
  function statsBox() {
    var body = h('div'), box = h('div', { class: 'box noprint' }, h('h3', { text: 'إحصائيات الأسبوع' }), body);
    api('GET', '/api/admin/stats').then(function (r) {
      var mx = Math.max.apply(null, r.days.map(function (d) { return d.stamps; }).concat([1])), bars = h('div', { class: 'bars' });
      r.days.forEach(function (d) {
        bars.appendChild(h('div', { class: 'bcol' }, h('small', { text: d.stamps }), h('i', { style: 'height:' + Math.max(4, d.stamps / mx * 80) + 'px' }),
          h('small', { text: new Date(d.day).toLocaleDateString('fr-FR', { weekday: 'narrow' }) })));
      });
      body.appendChild(h('div', { class: 'tiles' }, tile(r.week_stamps, 'ختم هذا الأسبوع'), tile(r.week_customers, 'زبون جديد'), tile(r.return_rate + '%', 'يرجعو'), tile(r.top.length ? r.top[0].total_visits : 0, 'أكثر زيارات')));
      body.appendChild(bars);
      if (r.top.length) body.appendChild(h('p', { class: 'muted small', text: 'أحسن زبائن: ' + r.top.map(function (t) { return t.name + ' (' + t.total_visits + ')'; }).join('، ') }));
    }).catch(function () {});
    return box;
  }
  function customersBox() {
    var box = h('div', { class: 'box noprint' }, h('h3', { text: 'الزبائن' }));
    var search = h('input', { type: 'search', placeholder: 'ابحث بالسمية ولا الرقم', 'aria-label': 'بحث', value: state.q });
    var tb = h('tbody');
    function fill() {
      tb.textContent = '';
      var q = state.q.trim().toLowerCase();
      var list = state.customers.filter(function (c) { return !q || c.name.toLowerCase().indexOf(q) > -1 || c.phone.indexOf(q) > -1; });
      if (!list.length) { tb.appendChild(h('tr', {}, h('td', { colspan: 4, class: 'muted', text: state.customers.length ? 'ما لقينا حد.' : 'مازال ما كاش حتى زبون. اطبع الباركود وحطو في الصالون.' }))); return; }
      list.forEach(function (c) {
        tb.appendChild(h('tr', {},
          h('td', {}, h('b', { text: c.name }), h('div', { class: 'muted small ltr', text: c.phone })),
          h('td', { text: c.stamps + ' / ' + state.biz.stamps_required }),
          h('td', { text: c.total_visits }),
          h('td', {}, h('div', { class: 'acts' },
            h('button', { class: 'btn sm ghost', text: '+ ختم', onclick: function () { api('POST', '/api/admin/customers/' + c.id + '/stamp').then(load).catch(function (e) { alert(e.message); }); } }),
            c.rewards_ready ? h('button', { class: 'btn sm', text: 'سلّم المكافأة (' + c.rewards_ready + ')', onclick: function () { api('POST', '/api/admin/customers/' + c.id + '/redeem').then(load).catch(function (e) { alert(e.message); }); } }) : null))));
      });
    }
    search.oninput = function () { state.q = search.value; fill(); };
    fill();
    box.appendChild(search);
    box.appendChild(h('div', { class: 'tblwrap mt' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'الزبون' }), h('th', { text: 'الأختام' }), h('th', { text: 'الزيارات' }), h('th', { text: '' }))), tb)));
    return box;
  }
  function qrBox() {
    var b = state.biz;
    var img = h('img', { src: '/api/admin/qr.svg?' + b.slug, alt: 'باركود المحل' });
    return h('div', { class: 'box qrbox' }, h('h3', { text: 'باركود محلك' }), h('p', { class: 'muted small', text: 'اطبعو وحطو في المراية ولا عند الكاسة.' }), img,
      h('div', { class: 'copy', text: b.link }),
      h('div', { class: 'row noprint mt' },
        h('button', { class: 'btn sm', text: 'طبع', onclick: function () { window.print(); } }),
        h('button', { class: 'btn sm ghost', text: 'انسخ الرابط', onclick: function (e) { var t = e.target; (navigator.clipboard ? navigator.clipboard.writeText(b.link) : Promise.reject()).then(function () { t.textContent = 'تنسخ ✓'; }).catch(function () { t.textContent = 'انسخو يدوياً'; }); } })));
  }
  function settingsBox() {
    var b = state.biz, msg = h('p', { class: 'msg', hidden: true });
    var f = h('form', { class: 'form' });
    var name = h('input', { id: 's-name', value: b.name, maxlength: 60, required: true });
    var city = h('input', { id: 's-city', value: b.city, maxlength: 40 });
    var sr = h('input', { id: 's-sr', type: 'number', min: 3, max: 20, value: b.stamps_required, required: true });
    var rw = h('input', { id: 's-rw', value: b.reward, maxlength: 60, required: true });
    f.append(h('label', { for: 's-name' }, 'اسم المحل', name), h('label', { for: 's-city' }, 'المدينة', city),
      h('label', { for: 's-sr' }, 'عدد الأختام للمكافأة', sr), h('label', { for: 's-rw' }, 'المكافأة', rw),
      h('button', { class: 'btn', type: 'submit', text: 'حفظ' }), msg);
    f.onsubmit = function (e) {
      e.preventDefault();
      api('PATCH', '/api/admin/business', { name: name.value, city: city.value, stamps_required: sr.value, reward: rw.value })
        .then(function () { load(); }).catch(function (x) { flash(msg, x.message, false); });
    };
    return h('div', { class: 'box noprint' }, h('h3', { text: 'إعدادات البطاقة' }), f);
  }
  function passwordBox() { return passForm('/api/password', 6); }
  load();
  pollTimer = setInterval(loadReqs, 5000);
}
function passForm(url, min) {
  var msg = h('p', { class: 'msg', hidden: true }), f = h('form', { class: 'form' });
  var a = h('input', { id: 'p-cur', type: 'password', required: true, autocomplete: 'current-password' });
  var b = h('input', { id: 'p-new', type: 'password', required: true, minlength: min, autocomplete: 'new-password' });
  f.append(h('label', { for: 'p-cur' }, 'كلمة السر الحالية', a), h('label', { for: 'p-new' }, 'كلمة السر الجديدة', b), h('button', { class: 'btn ghost', type: 'submit', text: 'بدل كلمة السر' }), msg);
  f.onsubmit = function (e) {
    e.preventDefault();
    api('POST', url, { current: a.value, next: b.value }).then(function () { a.value = ''; b.value = ''; flash(msg, 'تبدلت كلمة السر', true); }).catch(function (x) { flash(msg, x.message, false); });
  };
  return h('div', { class: 'box noprint' }, h('h3', { text: 'كلمة السر' }), f);
}

window.addEventListener('hashchange', function () { if (document.getElementById('who').hidden) boot(); });
boot();

if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js');
