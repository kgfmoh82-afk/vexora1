'use strict';
/* لوحة الأدمين (صاحب VEXORA): المشتركين وغير المشتركين، تفعيل، نحّي، مسح. */
var root = document.getElementById('root');
var SALES = '0784190789';
var data = null;
var ui = { tab: 'all', sub: 'all', q: '' };

function h(tag, props) {
  var el = document.createElement(tag);
  props = props || {};
  Object.keys(props).forEach(function (k) {
    var v = props[k];
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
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
    .then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.error || 'صرات مشكلة'); e.status = r.status; throw e; }
        return j;
      });
    });
}
var toastTimer = null;
function toast(text) {
  var old = document.querySelector('.toast'); if (old) old.remove();
  var t = h('div', { class: 'toast', role: 'status', text: text });
  document.body.appendChild(t);
  clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.remove(); }, 3200);
}
function fmtDate(ts) { return new Date(ts).toLocaleDateString('fr-FR'); }
function daysLeft(ts) { return Math.ceil((ts - Date.now()) / 86400000); }
function stateLabel(s) { return { active: 'مشترك', trial: 'تجربة', expired: 'اشتراكو سالا', suspended: 'موقوف' }[s] || s; }
function waLink(phone, text) { return 'https://wa.me/213' + phone.slice(1) + '?text=' + encodeURIComponent(text); }
function endText(b) {
  var d = daysLeft(b.plan_ends_at);
  if (b.state === 'active' || b.state === 'trial') return 'يسالي بعد ' + d + ' ' + (d === 1 ? 'يوم' : 'أيام') + ' (' + fmtDate(b.plan_ends_at) + ')';
  if (b.state === 'expired') return 'سالا نهار ' + fmtDate(b.plan_ends_at);
  return 'الحساب موقوف';
}

document.getElementById('logout').onclick = function () { api('POST', '/api/logout').then(boot); };

function boot() {
  api('GET', '/api/me').then(function (m) {
    SALES = m.salesPhone || SALES;
    var ok = m.user && m.user.role === 'owner';
    document.getElementById('who').hidden = !m.user;
    root.textContent = '';
    if (!m.user) return loginView();
    if (!ok) return deniedView();
    load();
  }).catch(function () { root.textContent = ''; root.appendChild(h('p', { class: 'msg err', text: 'السيرفر ما جاوبش، عاود جرب.' })); });
}

function deniedView() {
  root.appendChild(h('div', { class: 'auth stack' },
    h('p', { class: 'msg err', text: 'هذا الحساب ماشي حساب الأدمين. اخرج ودخل بحسابك.' })));
}

function loginView() {
  var err = h('p', { class: 'msg', hidden: true });
  var phone = h('input', { id: 'ph', type: 'tel', required: true, inputmode: 'numeric', autocomplete: 'tel', placeholder: '0555123456' });
  var pw = h('input', { id: 'pw', type: 'password', required: true, autocomplete: 'current-password' });
  var btn = h('button', { class: 'btn block', type: 'submit', text: 'دخول' });
  var f = h('form', { class: 'form' }, h('label', { for: 'ph' }, 'رقم الهاتف', phone), h('label', { for: 'pw' }, 'كلمة السر', pw), btn, err);
  f.onsubmit = function (e) {
    e.preventDefault(); btn.disabled = true;
    api('POST', '/api/login', { phone: phone.value, password: pw.value }).then(function (r) {
      if (r.role !== 'owner') return api('POST', '/api/logout').then(function () { throw new Error('هذا الرقم ماشي رقم الأدمين'); });
      boot();
    }).catch(function (x) { btn.disabled = false; err.hidden = false; err.className = 'msg err'; err.textContent = x.message; });
  };
  root.appendChild(h('div', { class: 'auth stack' }, h('h2', { text: 'لوحة الأدمين' }), h('p', { class: 'muted', text: 'خاصة بصاحب VEXORA برك. دخل بحسابك.' }), f));
}

function load() {
  return api('GET', '/api/owner/overview').then(function (d) { data = d; render(); })
    .catch(function (e) { if (e.status === 401 || e.status === 403) boot(); else toast(e.message); });
}

function split() {
  var all = data.businesses;
  return {
    all: all,
    subs: all.filter(function (b) { return b.state === 'active'; }),
    non: all.filter(function (b) { return b.state !== 'active'; }),
  };
}

function render() {
  var g = split(), t = data.totals;
  root.textContent = '';
  root.appendChild(h('div', { class: 'adm-head' },
    h('div', {}, h('h2', { text: 'لوحة الأدمين' }), h('p', { class: 'muted', text: 'شوف المحلات اللي مشتركة واللي ما اشتركتش، وفعّل ولا نحّي.' }))));
  root.appendChild(h('div', { class: 'pole' }));

  root.appendChild(h('div', { class: 'tiles' },
    tile(g.subs.length, 'مشتركين'), tile(g.non.length, 'غير مشتركين'), tile(t.trial, 'في التجربة'), tile(t.customers, 'زبون في كاع المحلات')));

  var tabs = h('div', { class: 'adm-tabs', role: 'tablist' });
  [['all', 'الكل', g.all.length], ['subs', 'المشتركين', g.subs.length], ['non', 'غير المشتركين', g.non.length]].forEach(function (x) {
    tabs.appendChild(h('button', { class: 'tab', role: 'tab', 'aria-selected': String(ui.tab === x[0]), onclick: function () { ui.tab = x[0]; ui.sub = 'all'; render(); } },
      x[1], h('b', { text: x[2] })));
  });
  root.appendChild(tabs);

  if (ui.tab === 'non') {
    var sub = h('div', { class: 'subtabs' });
    [['all', 'كاع'], ['trial', 'في التجربة'], ['expired', 'اشتراكهم سالا'], ['suspended', 'موقوفين']].forEach(function (x) {
      var n = x[0] === 'all' ? g.non.length : g.non.filter(function (b) { return b.state === x[0]; }).length;
      sub.appendChild(h('button', { class: 'tab', 'aria-selected': String(ui.sub === x[0]), onclick: function () { ui.sub = x[0]; render(); } }, x[1] + ' (' + n + ')'));
    });
    root.appendChild(sub);
  }

  var search = h('input', { type: 'search', placeholder: 'قلّب بسمية المحل ولا الرقم', 'aria-label': 'بحث', value: ui.q });
  var list = h('div', { class: 'shops mt' });
  function fill() {
    list.textContent = '';
    var s = ui.q.trim().toLowerCase();
    var rows = (ui.tab === 'subs' ? g.subs : ui.tab === 'non' ? g.non : g.all).filter(function (b) {
      if (ui.tab === 'non' && ui.sub !== 'all' && b.state !== ui.sub) return false;
      return !s || b.name.toLowerCase().indexOf(s) > -1 || b.admin_phone.indexOf(s) > -1 || b.admin_name.toLowerCase().indexOf(s) > -1 || (b.city || '').toLowerCase().indexOf(s) > -1;
    });
    rows.sort(function (a, b) { return a.state === 'active' && b.state === 'active' ? a.plan_ends_at - b.plan_ends_at : b.created_at - a.created_at; });
    if (!rows.length) {
      list.appendChild(h('div', { class: 'empty' }, h('b', { text: data.businesses.length ? 'ما لقينا حتى محل هنا.' : 'ما كاش حتى محل مسجل تاع دروك.' }),
        h('p', { class: 'muted', text: data.businesses.length ? 'بدّل التبويب ولا القلب.' : 'كي يسجل أول محل يطلع هنا.' })));
      return;
    }
    rows.forEach(function (b) { list.appendChild(shop(b)); });
  }
  search.oninput = function () { ui.q = search.value; fill(); };
  fill();
  root.appendChild(search);
  root.appendChild(list);

  root.appendChild(h('div', { class: 'cols mt' },
    h('div', { class: 'box' }, h('h3', { text: 'كيفاش تخدم' }),
      h('p', { text: 'المحل يتواصل معاك على ' + SALES + '. كي يدفع، لقاه هنا، اختار المدة وضغط «فعّل الاشتراك». التمديد يزيد على المدة اللي باقية. «نحّي الاشتراك» يرجّعو غير مشترك في نفس اللحظة.' })),
    passBox()));
}

function tile(n, label) { return h('div', { class: 'tile' }, h('b', { text: n }), h('span', { text: label })); }

function shop(b) {
  var months = h('select', { 'aria-label': 'المدة' },
    h('option', { value: 1, text: 'شهر' }), h('option', { value: 3, text: '3 أشهر' }), h('option', { value: 6, text: '6 أشهر' }), h('option', { value: 12, text: 'عام' }));
  var out = h('p', { class: 'small', hidden: true });
  var acts = h('div', { class: 'shop-act noprint' }, months,
    h('button', { class: 'btn sm', text: b.state === 'active' ? 'مدّد الاشتراك' : 'فعّل الاشتراك', onclick: function () {
      run(api('POST', '/api/owner/businesses/' + b.id + '/activate', { months: Number(months.value) }), 'تفعّل اشتراك ' + b.name + ' ✓');
    } }));
  if (b.state === 'active') acts.appendChild(h('button', { class: 'btn sm ghost', text: 'نحّي الاشتراك', onclick: function () {
    if (!confirm('تحب تنحّي اشتراك «' + b.name + '»؟ يرجع غير مشترك دروك.')) return;
    run(api('POST', '/api/owner/businesses/' + b.id + '/deactivate'), 'تنحّى اشتراك ' + b.name);
  } }));
  acts.appendChild(b.state === 'suspended'
    ? h('button', { class: 'btn sm ghost', text: 'رجّع الحساب', onclick: function () { run(api('POST', '/api/owner/businesses/' + b.id + '/unsuspend'), 'رجع الحساب ✓'); } })
    : h('button', { class: 'btn sm bad', text: 'وقّف الحساب', onclick: function () { run(api('POST', '/api/owner/businesses/' + b.id + '/suspend'), 'تـوقّف الحساب'); } }));
  acts.appendChild(h('button', { class: 'btn sm ghost', text: 'كلمة سر جديدة', onclick: function () {
    if (!confirm('نبدلو كلمة سر «' + b.name + '»؟')) return;
    api('POST', '/api/owner/businesses/' + b.id + '/reset-password').then(function (r) {
      out.hidden = false; out.textContent = 'كلمة السر الجديدة: ' + r.password + ' (عطيها للمحل)';
    }).catch(function (e) { toast(e.message); });
  } }));
  acts.appendChild(h('button', { class: 'btn sm bad', text: 'امسح المحل', onclick: function () {
    var typed = prompt('المسح نهائي، وتتمسح كاع الزبائن والبيانات.\nباش تأكد، اكتب سمية المحل:\n' + b.name);
    if (typed == null) return;
    if (typed.trim() !== b.name) { toast('السمية ما طابقتش، ما تمسحش والو'); return; }
    run(api('DELETE', '/api/owner/businesses/' + b.id), 'تمسح ' + b.name);
  } }));

  return h('article', { class: 'shop' + (b.state === 'active' ? ' sub' : '') },
    h('div', { class: 'shop-top' },
      h('div', {}, h('h3', { text: b.name }), h('div', { class: 'muted small', text: b.city || 'بلا مدينة' })),
      h('span', { class: 'pill ' + b.state, text: stateLabel(b.state) })),
    h('div', { class: 'shop-meta' },
      h('span', {}, 'الصاحب: ', h('b', { text: b.admin_name })),
      h('a', { class: 'ltr', href: waLink(b.admin_phone, 'سلام ' + b.admin_name + '، من VEXORA'), target: '_blank', rel: 'noopener', text: b.admin_phone }),
      h('span', { text: endText(b) }),
      h('span', { text: b.customers + ' زبون · ' + b.visits + ' زيارة' }),
      h('span', { text: 'سجل في ' + fmtDate(b.created_at) })),
    acts, out);
}

function run(p, okText) {
  return p.then(function () { toast(okText); return load(); }).catch(function (e) { toast(e.message); });
}

function passBox() {
  var msg = h('p', { class: 'msg', hidden: true }), f = h('form', { class: 'form' });
  var a = h('input', { id: 'p-cur', type: 'password', required: true, autocomplete: 'current-password' });
  var b = h('input', { id: 'p-new', type: 'password', required: true, minlength: 8, autocomplete: 'new-password' });
  f.append(h('label', { for: 'p-cur' }, 'كلمة السر الحالية', a), h('label', { for: 'p-new' }, 'كلمة السر الجديدة (8 أحرف على الأقل)', b),
    h('button', { class: 'btn ghost', type: 'submit', text: 'بدّل كلمة السر' }), msg);
  f.onsubmit = function (e) {
    e.preventDefault();
    api('POST', '/api/owner/password', { current: a.value, next: b.value }).then(function () {
      a.value = ''; b.value = ''; msg.hidden = false; msg.className = 'msg ok'; msg.textContent = 'تبدلت كلمة السر';
    }).catch(function (x) { msg.hidden = false; msg.className = 'msg err'; msg.textContent = x.message; });
  };
  return h('div', { class: 'box' }, h('h3', { text: 'كلمة سر الأدمين' }), f);
}

boot();
