'use strict';
var slug = decodeURIComponent(location.pathname.split('/')[2] || '');
var KEY = 'vx_' + slug;
var root = document.getElementById('root');
var timer = null;
function h(tag, props) {
  var el = document.createElement(tag); props = props || {};
  Object.keys(props).forEach(function (k) {
    var v = props[k];
    if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v;
    else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  });
  for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c == null || c === false) continue; el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
  return el;
}
function tok() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
function setTok(t) { try { localStorage.setItem(KEY, t); } catch (e) {} }
function api(method, url, body, token) {
  var hd = {}; if (body) hd['Content-Type'] = 'application/json'; if (token) hd['X-Token'] = token;
  return fetch(url, { method: method, headers: hd, body: body ? JSON.stringify(body) : undefined })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.error || 'صرات مشكلة'); e.status = r.status; throw e; } return j; }); });
}
function stop() { if (timer) { clearInterval(timer); timer = null; } }

function start() {
  api('GET', '/api/b/' + encodeURIComponent(slug)).then(function (biz) {
    document.title = biz.name + ' | بطاقة الولاء';
    if (tok()) cardView(biz); else joinView(biz);
  }).catch(function (e) { root.textContent = ''; root.appendChild(h('p', { class: 'msg err', text: e.message })); });
}

function joinView(biz) {
  stop(); root.textContent = '';
  var err = h('p', { class: 'msg', hidden: true });
  var name = h('input', { id: 'n', required: true, maxlength: 40, autocomplete: 'name' });
  var phone = h('input', { id: 'p', type: 'tel', required: true, inputmode: 'numeric', placeholder: '0555123456', autocomplete: 'tel' });
  var btn = h('button', { class: 'btn block', type: 'submit', text: 'أنشئ بطاقتي' });
  var f = h('form', { class: 'form' }, h('label', { for: 'n' }, 'سميتك', name), h('label', { for: 'p' }, 'رقم هاتفك', phone), btn, err);
  f.onsubmit = function (e) {
    e.preventDefault(); btn.disabled = true;
    api('POST', '/api/b/' + encodeURIComponent(slug) + '/join', { name: name.value, phone: phone.value })
      .then(function (r) { setTok(r.token); cardView(biz); })
      .catch(function (x) { btn.disabled = false; err.hidden = false; err.className = 'msg err'; err.textContent = x.message; });
  };
  root.appendChild(h('h1', { class: 'big2', text: 'مرحبا بيك في ' + biz.name }));
  root.appendChild(h('p', { class: 'muted', text: 'كل ' + biz.stamps_required + ' زيارات تاخذ: ' + biz.reward + '. سجل مرة وحدة وبطاقتك تبقى معاك.' }));
  if (!biz.active) root.appendChild(h('p', { class: 'msg err', text: 'البطاقة موقّفة مؤقتاً في هذا المحل.' }));
  root.appendChild(f);
}

function cardView(biz) {
  stop(); root.textContent = '';
  var holder = h('div', { class: 'cust' });
  root.appendChild(holder);
  var bk = h('div', { class: 'box' }); root.appendChild(bk); bookView(bk);
  function draw(c) {
    holder.textContent = '';
    holder.appendChild(h('p', { class: 'big', text: 'أهلا ' + c.name + '' }));
    var st = h('div', { class: 'stamps' });
    for (var i = 0; i < c.stamps_required; i++) st.appendChild(h('div', { class: 'stamp' + (i < c.stamps ? ' on' : '') + (i === c.stamps_required - 1 ? ' gift' : ''), text: i === c.stamps_required - 1 ? '★' : '✂' }));
    var card = h('div', { class: 'card' }, h('div', { class: 'hd' }, h('b', { text: c.shop }), h('span', { class: 'small', text: c.stamps + ' من ' + c.stamps_required })), st,
      h('div', { class: 'reward' }, h('b', { text: c.reward }), 'باقيلك ' + (c.stamps_required - c.stamps) + ' زيارات للحلاقة المجانية'));
    holder.appendChild(card);
    if (c.rewards_ready > 0) holder.appendChild(h('p', { class: 'msg ok big', text: 'عندك ' + c.rewards_ready + ' مكافأة جاهزة: ' + c.reward + '. وريها للحلاق.' }));
    var msg = h('p', { class: 'msg', hidden: true });
    var btn = h('button', { class: 'btn block', text: 'طلب ختم' });
    if (!c.active) { btn.disabled = true; msg.hidden = false; msg.textContent = 'البطاقة موقّفة مؤقتاً في هذا المحل.'; }
    else if (c.pending) { btn.disabled = true; btn.textContent = 'ننتظر الحلاق يوافق...'; }
    else if (c.wait_minutes > 0) { btn.disabled = true; msg.hidden = false; msg.textContent = 'خذيت ختم قريب. تقدر تطلب من جديد من بعد ' + c.wait_minutes + ' دقيقة.'; }
    btn.onclick = function () {
      btn.disabled = true;
      api('POST', '/api/b/' + encodeURIComponent(slug) + '/request-stamp', null, tok()).then(refresh)
        .catch(function (x) { btn.disabled = false; msg.hidden = false; msg.className = 'msg err'; msg.textContent = x.message; });
    };
    holder.appendChild(btn); holder.appendChild(msg);
    holder.appendChild(h('p', { class: 'muted small', text: 'اضغط «طلب ختم» وانت في المحل، والحلاق يوافق عليه. العدد الكلي للزيارات: ' + c.total_visits }));
  }
  function refresh() {
    return api('GET', '/api/b/' + encodeURIComponent(slug) + '/card', null, tok()).then(draw).catch(function (e) {
      if (e.status === 401) { try { localStorage.removeItem(KEY); } catch (x) {} joinView(biz); }
    });
  }
  refresh();
  timer = setInterval(refresh, 4000);
}
function bookView(bk) {
  var u = '/api/b/' + encodeURIComponent(slug);
  function fs(ts) { return new Date(ts).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function draw(list) {
    bk.textContent = '';
    var inp = h('input', { type: 'datetime-local', required: true }), msg = h('p', { class: 'msg', hidden: true });
    var btn = h('button', { class: 'btn block', text: 'احجز موعد' });
    btn.onclick = function () {
      var at = new Date(inp.value).getTime();
      if (!at) { msg.hidden = false; msg.className = 'msg err'; msg.textContent = 'اختار اليوم والساعة'; return; }
      btn.disabled = true;
      api('POST', u + '/book', { at: at }, tok()).then(load).catch(function (x) { btn.disabled = false; msg.hidden = false; msg.className = 'msg err'; msg.textContent = x.message; });
    };
    bk.appendChild(h('h3', { text: 'احجز موعد' }));
    list.forEach(function (k) {
      bk.appendChild(h('div', { class: 'row' }, h('span', { text: fs(k.slot_at) + (k.status === 'confirmed' ? ' ✓ مؤكد' : ' • ينتظر التأكيد') }),
        h('button', { class: 'btn sm ghost', text: 'لغي', onclick: function () { api('POST', u + '/bookings/' + k.id + '/cancel', null, tok()).then(load); } })));
    });
    bk.appendChild(h('label', {}, 'اليوم والساعة', inp)); bk.appendChild(btn); bk.appendChild(msg);
  }
  function load() { return api('GET', u + '/bookings', null, tok()).then(function (r) { draw(r.bookings); }).catch(function () {}); }
  load();
}
start();

if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js');
