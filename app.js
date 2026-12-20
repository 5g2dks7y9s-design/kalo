(function () {
  'use strict';
  var COLORS = ['#7c3aed', '#ec4899', '#f59e0b', '#10b981', '#3b82f6', '#ef4444', '#14b8a6', '#a855f7'];
  function $(id) { return document.getElementById(id); }
  function show(id, on) { var e = $(id); if (on) e.classList.remove('hide'); else e.classList.add('hide'); }
  function api(method, url, body, cb) {
    var x = new XMLHttpRequest();
    x.open(method, url, true);
    x.setRequestHeader('Content-Type', 'application/json');
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      var data = {};
      try { data = JSON.parse(x.responseText); } catch (e) {}
      cb(x.status >= 200 && x.status < 300 ? null : (data.error || 'Ошибка сети'), data, x.status);
    };
    x.send(body ? JSON.stringify(body) : null);
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function el(tag, text, cls) { var e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; }

  var me = null, roulettes = [], cur = null, rot = 0, spinning = false, mode = 'login';

  // ---------- вход ----------
  function setMode(m) {
    mode = m;
    $('tl').className = m === 'login' ? 'on' : '';
    $('tr').className = m === 'reg' ? 'on' : '';
    $('go').textContent = m === 'login' ? 'Войти' : 'Зарегистрироваться';
    $('aerr').textContent = '';
  }
  $('tl').onclick = function () { setMode('login'); };
  $('tr').onclick = function () { setMode('reg'); };
  $('go').onclick = function () {
    $('aerr').textContent = '';
    api('POST', mode === 'login' ? '/api/login' : '/api/register', { username: $('u').value, password: $('p').value }, function (err) {
      if (err) { $('aerr').textContent = err; return; }
      $('p').value = '';
      start();
    });
  };
  $('out').onclick = function () { api('POST', '/api/logout', {}, function () { location.reload(); }); };

  // ---------- вкладки ----------
  $('t1').onclick = function () { show('v1', true); show('v2', false); $('t1').className = 'on'; $('t2').className = ''; };
  $('t2').onclick = function () { show('v2', true); show('v1', false); $('t2').className = 'on'; $('t1').className = ''; loadAdmin(); };

  // ---------- данные ----------
  function showMe() { $('me').textContent = me.username + ' · ID: ' + me.id + ' · Баланс: ' + me.balance; show('me', true); }
  function start() {
    api('GET', '/api/me', null, function (err, data) {
      if (err) { show('auth', true); show('app', false); show('me', false); return; }
      me = data; showMe();
      show('auth', false); show('app', true); show('t2', me.is_admin);
      loadRoulettes(); loadHistory();
    });
  }
  function loadRoulettes() {
    api('GET', '/api/roulettes', null, function (err, data) {
      if (err) return;
      roulettes = data;
      var found = false, i;
      for (i = 0; i < roulettes.length; i++) if (cur && roulettes[i].id === cur.id) { cur = roulettes[i]; found = true; }
      if (!found) cur = roulettes.length ? roulettes[0] : null;
      renderRoulettes();
      if (cur) selectGame();
    });
  }
  function renderRoulettes() {
    var box = $('rl'); clear(box);
    show('empty', roulettes.length === 0);
    show('game', !!cur);
    roulettes.forEach(function (r) {
      var b = el('button', r.name, cur && cur.id === r.id ? 'on' : '');
      b.onclick = function () { if (spinning) return; cur = r; renderRoulettes(); selectGame(); };
      box.appendChild(b);
    });
  }
  function drawWheel(r) {
    var c = $('wheel'), x = c.getContext('2d'), n = r.wishes.length, a = 2 * Math.PI / n, i;
    x.clearRect(0, 0, 600, 600);
    for (i = 0; i < n; i++) {
      x.beginPath(); x.moveTo(300, 300);
      x.arc(300, 300, 300, i * a - Math.PI / 2, (i + 1) * a - Math.PI / 2);
      x.fillStyle = COLORS[i % COLORS.length]; x.fill();
      x.save(); x.translate(300, 300); x.rotate((i + 0.5) * a - Math.PI / 2);
      x.fillStyle = '#fff'; x.font = 'bold 24px Helvetica, Arial, sans-serif'; x.textAlign = 'right';
      var t = r.wishes[i]; if (t.length > 16) t = t.slice(0, 15) + '…';
      x.fillText(t, 280, 8); x.restore();
    }
  }
  function setRot(deg, anim) {
    var c = $('wheel'), v = 'rotate(' + deg + 'deg)';
    c.style.webkitTransition = c.style.transition = anim ? '' : 'none';
    c.style.webkitTransform = c.style.transform = v;
  }
  function selectGame() {
    $('rinfo').textContent = 'Цена вращения: ' + cur.cost + ' · желаний: ' + cur.wishes.length;
    $('res').textContent = ''; rot = 0; setRot(0, false); drawWheel(cur);
  }
  $('spin').onclick = function () {
    if (spinning || !cur) return;
    spinning = true; $('spin').disabled = true; $('res').textContent = '';
    api('POST', '/api/spin', { roulette_id: cur.id }, function (err, d) {
      if (err) { $('res').textContent = err; spinning = false; $('spin').disabled = false; return; }
      var n = cur.wishes.length, a = 360 / n;
      var target = 360 - (d.index + 0.5) * a;
      rot += 360 * 5 + (((target - (rot % 360)) % 360) + 360) % 360;
      // небольшой таймаут, чтобы браузер применил transition
      setTimeout(function () { setRot(rot, true); }, 30);
      setTimeout(function () {
        $('res').textContent = '✨ ' + d.wish;
        me.balance = d.balance; showMe(); loadHistory();
        spinning = false; $('spin').disabled = false;
      }, 4200);
    });
  };
  function loadHistory() {
    api('GET', '/api/history', null, function (err, rows) {
      if (err) return;
      var h = $('hist'); clear(h);
      if (!rows.length) { h.textContent = 'Пока пусто'; return; }
      rows.forEach(function (r) {
        var d = el('div', null, 'item');
        d.appendChild(el('b', r.wish));
        d.appendChild(el('span', ' — ' + r.roulette_name, 'mu'));
        h.appendChild(d);
      });
    });
  }

  // ---------- админка ----------
  function loadAdmin() {
    api('GET', '/api/roulettes', null, function (err, data) {
      if (err) return;
      var l = $('alist'); clear(l);
      if (!data.length) l.textContent = 'Пока нет рулеток';
      data.forEach(function (r) {
        var d = el('div', null, 'item');
        d.appendChild(el('span', r.name + ' · цена ' + r.cost + ' · желаний ' + r.wishes.length + ' '));
        var b = el('button', 'Удалить');
        b.onclick = function () {
          if (!confirm('Удалить рулетку «' + r.name + '»?')) return;
          api('DELETE', '/api/admin/roulettes/' + r.id, null, function () { loadAdmin(); loadRoulettes(); });
        };
        d.appendChild(b); l.appendChild(d);
      });
    });
    api('GET', '/api/admin/users', null, function (err, users) {
      if (err) return;
      var l = $('ulist'); clear(l);
      users.forEach(function (u) {
        l.appendChild(el('div', 'ID ' + u.id + ' — ' + u.username + ' — баланс ' + u.balance + (u.is_admin ? ' (админ)' : ''), 'item'));
      });
    });
  }
  $('atop').onclick = function () {
    $('amsg').textContent = '';
    api('POST', '/api/admin/topup', { user_id: $('aid').value, amount: $('asum').value }, function (err, d) {
      if (err) { $('amsg').textContent = err; return; }
      $('amsg').textContent = 'Готово: ' + d.username + ', новый баланс ' + d.balance;
      $('asum').value = '';
      if (parseInt($('aid').value, 10) === me.id) { me.balance = d.balance; showMe(); }
      loadAdmin();
    });
  };
  $('radd').onclick = function () {
    $('rmsg').textContent = '';
    var wishes = $('rw').value.split('\n');
    api('POST', '/api/admin/roulettes', { name: $('rn').value, cost: $('rc').value, wishes: wishes }, function (err) {
      if (err) { $('rmsg').textContent = err; return; }
      $('rmsg').textContent = 'Рулетка добавлена';
      $('rn').value = ''; $('rw').value = '';
      loadAdmin(); loadRoulettes();
    });
  };

  setMode('login');
  start();
})();
