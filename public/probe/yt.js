// YouTube embed test (user 2026-12-18: clips stop at 59 s in JorGu, youtube.com itself plays on in AsCar).
// Plays one clip four ways and shows how far each gets: which embed setting, if any, gets past 1 minute.
// Official embeds only (IFrame API / plain embed iframe). Not part of the app.
// 2026-12-18: it plays on in AsCar on the phone screen but stops on the car screen, so the page also shows its size,
// zoom and visibility, and logs when it is hidden or its timers stop (phone locked).
(function () {
  var params = new URLSearchParams(location.search);
  var VIDEO = /^[\w-]{11}$/.test(params.get('v') || '') ? params.get('v') : 'aqz-KE-bpKQ';
  var apiVars = { playsinline: 1, rel: 0, enablejsapi: 1, origin: location.origin };
  var VARIANTS = {
    A: { label: 'A · แบบ JorGu (youtube.com + API)', host: 'https://www.youtube.com', vars: apiVars },
    B: { label: 'B · youtube-nocookie + API', host: 'https://www.youtube-nocookie.com', vars: apiVars },
    C: { label: 'C · youtube.com + API แบบน้อยสุด', host: 'https://www.youtube.com', vars: { playsinline: 1 } },
    D: { label: 'D · iframe ธรรมดา (ไม่มี API)', src: 'https://www.youtube.com/embed/' + VIDEO + '?playsinline=1' },
    E: { label: 'E · แบบ A แต่จอใหญ่ 640×360', host: 'https://www.youtube.com', vars: apiVars, w: 640, h: 360 },
  };
  var NAMES = { '-1': 'unstarted', 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering', 5: 'cued' };
  var results = {};
  var current = null;
  var player = null;
  var ticker = 0;
  var opened = 0;
  var maxTime = 0;
  var lastAdvance = 0;
  var lastErr = null;

  function $(id) { return document.getElementById(id); }
  function clock() { return new Date().toTimeString().slice(0, 8); }
  function log(line) {
    var el = $('log');
    el.textContent += clock() + ' ' + line + '\n';
    el.scrollTop = el.scrollHeight;
  }
  function time() { try { return player && player.getCurrentTime ? player.getCurrentTime() || 0 : 0; } catch (e) { return 0; } }
  function state() { try { return player && player.getPlayerState ? player.getPlayerState() : null; } catch (e) { return null; } }
  function view() {
    var zoom = window.visualViewport ? window.visualViewport.scale.toFixed(2) : '?';
    return 'จอ ' + innerWidth + 'x' + innerHeight + ' dpr ' + devicePixelRatio + ' zoom ' + zoom + ' · ' + document.visibilityState + (document.hasFocus() ? '' : ' no-focus');
  }
  function show() {
    $('results').textContent =
      'วิดีโอ ' + VIDEO + '\n' +
      Object.keys(VARIANTS).map(function (k) { return VARIANTS[k].label + '\n   ' + (results[k] || 'ยังไม่ได้ลอง'); }).join('\n') +
      '\n' + view() + '\n' + navigator.userAgent;
  }
  function judge(text) {
    if ((results[current] || '').charAt(0) === '✓') return;
    results[current] = text;
    show();
  }
  function stop() {
    clearInterval(ticker);
    if (player && player.destroy) { try { player.destroy(); } catch (e) { /* gone */ } }
    player = null;
    $('box').innerHTML = '';
  }

  var api = null;
  function loadApi(done) {
    if (window.YT && window.YT.Player) return done(window.YT);
    if (api) return api.push(done);
    api = [done];
    window.onYouTubeIframeAPIReady = function () { api.forEach(function (f) { f(window.YT); }); };
    var s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = function () { log('โหลด YouTube API ไม่ได้'); };
    document.head.appendChild(s);
  }

  function start(key) {
    stop();
    current = key;
    maxTime = 0;
    lastErr = null;
    opened = lastAdvance = Date.now();
    var v = VARIANTS[key];
    document.querySelectorAll('#buttons button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.key === key)); });
    log('— ' + v.label + ' · ' + view());
    if (v.src) {
      var f = document.createElement('iframe');
      f.src = v.src;
      f.width = '356';
      f.height = '200';
      f.title = 'YouTube';
      f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      f.referrerPolicy = 'strict-origin-when-cross-origin';
      f.setAttribute('allowfullscreen', '');
      f.style.border = '0';
      $('box').appendChild(f);
      judge('ดูเวลาบนวิดีโอเองว่าเกิน 1:00 ไหม (แบบนี้อ่านเวลาไม่ได้)');
      ticker = setInterval(function () { $('now').textContent = 'D · เปิดมาแล้ว ' + Math.round((Date.now() - opened) / 1000) + ' วิ · ดูเวลาในวิดีโอเอง'; }, 1000);
      return;
    }
    var target = document.createElement('div');
    $('box').appendChild(target);
    loadApi(function (YT) {
      if (current !== key) return;
      player = new YT.Player(target, {
        width: v.w || 356,
        height: v.h || 200,
        videoId: VIDEO,
        host: v.host,
        playerVars: v.vars,
        events: {
          onReady: function (e) { log('ready'); try { e.target.playVideo(); } catch (x) { /* needs a tap */ } },
          onStateChange: function (e) { log((NAMES[e.data] || 'state ' + e.data) + ' ' + time().toFixed(1) + 's'); },
          onError: function (e) {
            lastErr = e.data;
            log('error ' + e.data + ' ' + time().toFixed(1) + 's · ' + view());
            judge('✗ หยุดที่ ' + maxTime.toFixed(1) + ' วิ (error ' + e.data + ')');
          },
          onAutoplayBlocked: function () { log('เล่นเองไม่ได้ · แตะที่วิดีโอ'); },
        },
      });
      ticker = setInterval(function () {
        var t = time();
        var s = state();
        if (t > maxTime + 0.2) { maxTime = t; lastAdvance = Date.now(); }
        $('now').textContent = key + ' · เวลาในคลิป ' + t.toFixed(1) + ' วิ · ' + (NAMES[s] || s);
        if (maxTime >= 65) judge('✓ เล่นเกิน 1 นาที (' + Math.floor(maxTime) + ' วิ)');
        // Stuck without an error: no progress for 20 s after it had started, and not paused by the user.
        else if (maxTime > 1 && s !== 2 && Date.now() - lastAdvance > 20000 && lastErr === null) judge('✗ ค้างที่ ' + maxTime.toFixed(1) + ' วิ (' + (NAMES[s] || s) + ')');
      }, 1000);
    });
  }

  Object.keys(VARIANTS).forEach(function (k) {
    var b = document.createElement('button');
    b.type = 'button';
    b.dataset.key = k;
    b.textContent = VARIANTS[k].label;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', function () { start(k); });
    $('buttons').appendChild(b);
  });
  // Hidden page or stopped timers (phone locked, app in the background) are what we're looking for on the car screen.
  document.addEventListener('visibilitychange', function () { log('หน้าเว็บ ' + document.visibilityState); show(); });
  var lastTick = Date.now();
  setInterval(function () {
    var now = Date.now();
    if (now - lastTick > 3000) log('หน้าเว็บหยุดทำงาน ' + Math.round((now - lastTick) / 1000) + ' วิ');
    lastTick = now;
  }, 1000);
  show();
})();
