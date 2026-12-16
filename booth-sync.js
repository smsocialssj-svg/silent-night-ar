/**
 * ============================================================================
 * 🎛️ 사일런트 나이트 — 6대 기기 실시간 중앙 관제 클라이언트 (booth-sync.js)
 *    - GitHub Pages + Google Apps Script 웹앱(.../exec) 무CORS 완전 지원
 *    - 로컬 서버(local-server.js) & Netlify Functions(/api/booth-sync) 자동 호환
 * ============================================================================
 */
(function () {
  const LS_URL_KEY = 'sn_gas_webapp_url_v1';

  function getConfiguredEndpoint() {
    try {
      const q = new URLSearchParams(window.location.search).get('sync');
      if (q && /^https?:\/\//i.test(q.trim())) return q.trim();
    } catch (_) {}
    try {
      const saved = (localStorage.getItem(LS_URL_KEY) || '').trim();
      if (saved && /^https?:\/\//i.test(saved)) return saved;
    } catch (_) {}
    const cfgUrl = (window.GAME_CONFIG && window.GAME_CONFIG.sync && window.GAME_CONFIG.sync.gasWebAppUrl) || '';
    if (cfgUrl && /^https?:\/\//i.test(cfgUrl.trim())) return cfgUrl.trim();
    return '/api/booth-sync';
  }

  function isGasUrl(url) {
    return /^https:\/\/script\.google(usercontent)?\.com\//i.test(url || '');
  }

  function getBackendLabel() {
    const ep = getConfiguredEndpoint();
    if (isGasUrl(ep)) return 'Google 연동';
    if (ep.startsWith('http')) return '외부 서버 연동';
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1' || /^192\.168\./.test(location.hostname)) {
      return '로컬 서버 연동';
    }
    if (/\.github\.io$/i.test(location.hostname)) {
      return '구글 URL 미설정';
    }
    return '실시간 서버 연동';
  }

  function safeSessionGet(k) {
    try { return Number(sessionStorage.getItem(k) || 0); } catch (_) { return 0; }
  }
  function safeSessionSet(k, v) {
    try { sessionStorage.setItem(k, String(v)); } catch (_) {}
  }

  function playHintChime() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const now = ctx.currentTime;
      [659.25, 880.0, 1046.5].forEach((f, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(f, now + i * 0.08);
        g.gain.setValueAtTime(0.08, now + i * 0.08);
        g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.08 + 0.35);
        o.connect(g); g.connect(ctx.destination);
        o.start(now + i * 0.08); o.stop(now + i * 0.08 + 0.38);
      });
      setTimeout(() => { try { ctx.close(); } catch (_) {} }, 900);
    } catch (_) {}
  }

  let toastTimer = null;
  function showRemoteToast(title, text) {
    let box = document.getElementById('sn-remote-hint-toast');
    if (!box) {
      box = document.createElement('div');
      box.id = 'sn-remote-hint-toast';
      box.style.cssText = [
        'position:fixed', 'top:56px', 'left:50%', 'transform:translateX(-50%)',
        'z-index:9999', 'max-width:520px', 'width:92vw',
        'background:rgba(12, 20, 38, 0.96)', 'border:2px solid #38bdf8',
        'border-radius:18px', 'padding:14px 16px', 'color:#f8fafc',
        'box-shadow:0 20px 50px rgba(0,0,0,0.75)', 'backdrop-filter:blur(8px)',
        'font-family:"Noto Sans KR",sans-serif', 'transition:opacity 0.25s'
      ].join(';');
      box.innerHTML = `
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;">
          <div style="min-width:0;flex:1;">
            <div id="sn-rh-title" style="font-size:12px;font-weight:900;color:#7dd3fc;margin-bottom:4px;"></div>
            <div id="sn-rh-text" style="font-size:13px;font-weight:700;line-height:1.5;color:#f8fafc;white-space:pre-line;"></div>
          </div>
          <button id="sn-rh-close" type="button" style="background:rgba(30,41,59,0.9);border:1px solid #38bdf8;color:#e0f2fe;border-radius:8px;padding:3px 9px;font-size:12px;font-weight:900;cursor:pointer;">✕</button>
        </div>
      `;
      document.body.appendChild(box);
      box.querySelector('#sn-rh-close').addEventListener('click', () => {
        box.style.display = 'none';
      });
    }
    box.querySelector('#sn-rh-title').textContent = title || '💡 선생님 원격 힌트';
    box.querySelector('#sn-rh-text').textContent = text || '';
    box.style.display = 'block';
    playHintChime();
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.style.display = 'none'; }, 14000);
  }

  function buildUrl(action) {
    const ep = getConfiguredEndpoint();
    // GitHub Pages에서 구글 웹앱 주소가 비어있으면 /api/booth-sync 404 폭주 방지
    if (ep === '/api/booth-sync' && /\.github\.io$/i.test(location.hostname)) {
      return null;
    }
    const sep = ep.includes('?') ? '&' : '?';
    return `${ep}${sep}action=${encodeURIComponent(action)}&_t=${Date.now()}`;
  }

  async function apiRequest(action, method = 'GET', bodyObj = null) {
    const url = buildUrl(action);
    if (!url) return null;
    const gas = isGasUrl(url);
    const timeoutMs = gas ? 8500 : 3500;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const tid = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const opts = {
        method,
        redirect: 'follow',
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined
      };
      if (method === 'POST' && bodyObj !== null) {
        // Google Apps Script는 OPTIONS 프리플라이트를 거부하므로 text/plain 단순 요청으로 전송!
        opts.headers = { 'Content-Type': gas ? 'text/plain;charset=utf-8' : 'application/json' };
        opts.body = JSON.stringify({ ...bodyObj, _action: action });
      }
      const res = await fetch(url, opts);
      if (!res.ok) return null;
      const txt = await res.text();
      return JSON.parse(txt);
    } catch (_) {
      return null;
    } finally {
      if (tid) clearTimeout(tid);
    }
  }

  function startClient(opts) {
    if (!opts || !opts.deviceId) return { reportNow: () => {}, stop: () => {} };
    if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') {
      return { reportNow: () => {}, stop: () => {} };
    }

    const devId = opts.deviceId;
    const bootAt = Date.now();
    const gas = isGasUrl(getConfiguredEndpoint());
    const pollMs = gas
      ? Math.max(3500, Number((window.GAME_CONFIG && window.GAME_CONFIG.sync && window.GAME_CONFIG.sync.pollIntervalMs) || 4500))
      : 2600;

    let busy = false;
    let firstSyncDone = false;
    let lastBgmNonce = -1;
    let lastHintNonce = safeSessionGet(`sn_hint_${devId}`);
    let lastBroadcastNonce = safeSessionGet('sn_bcast_nonce');
    let lastUnlockNonce = safeSessionGet(`sn_unlock_${devId}`);
    let lastResetNonce = safeSessionGet(`sn_reset_${devId}`);
    let lastCourseMinutes = null;
    let lastSig = '';

    function handleAdmin(admin) {
      if (!admin || typeof admin !== 'object') return;

      if (!firstSyncDone) {
        firstSyncDone = true;
        if (admin.resetNonce && admin.resetNonce > lastResetNonce) {
          lastResetNonce = admin.resetNonce;
          safeSessionSet(`sn_reset_${devId}`, lastResetNonce);
        }
        const h0 = admin.hints && admin.hints[devId];
        if (h0 && h0.nonce > lastHintNonce) {
          lastHintNonce = h0.nonce;
          safeSessionSet(`sn_hint_${devId}`, lastHintNonce);
        }
        if (admin.broadcast && admin.broadcast.nonce > lastBroadcastNonce) {
          lastBroadcastNonce = admin.broadcast.nonce;
          safeSessionSet('sn_bcast_nonce', lastBroadcastNonce);
        }
        const u0 = admin.unlocks && admin.unlocks[devId];
        if (u0 && u0.nonce > lastUnlockNonce) {
          lastUnlockNonce = u0.nonce;
          safeSessionSet(`sn_unlock_${devId}`, lastUnlockNonce);
        }
        if (admin.bgm && typeof opts.onBgm === 'function') {
          lastBgmNonce = admin.bgm.commandNonce || 0;
          try { opts.onBgm(admin.bgm, true); } catch (_) {}
        }
        if (admin.courseMinutes && admin.courseMinutes !== lastCourseMinutes) {
          lastCourseMinutes = admin.courseMinutes;
          if (typeof window.setSilentNightCourseMinutes === 'function') {
            window.setSilentNightCourseMinutes(admin.courseMinutes);
          }
          if (typeof opts.onCourseMinutes === 'function') {
            try { opts.onCourseMinutes(admin.courseMinutes); } catch (_) {}
          }
        }
        return;
      }

      if (admin.resetNonce && admin.resetNonce > lastResetNonce && admin.resetNonce >= bootAt - 5000) {
        if (admin.resetTarget === 'all' || admin.resetTarget === devId) {
          lastResetNonce = admin.resetNonce;
          safeSessionSet(`sn_reset_${devId}`, lastResetNonce);
          if (typeof opts.onReset === 'function') {
            try { opts.onReset(); } catch (_) { window.location.reload(); }
          } else {
            window.location.reload();
          }
          return;
        }
      }

      if (admin.bgm && (admin.bgm.commandNonce || 0) !== lastBgmNonce) {
        lastBgmNonce = admin.bgm.commandNonce || 0;
        if (typeof opts.onBgm === 'function') {
          try { opts.onBgm(admin.bgm, false); } catch (_) {}
        }
      }

      if (admin.courseMinutes && admin.courseMinutes !== lastCourseMinutes) {
        lastCourseMinutes = admin.courseMinutes;
        if (typeof window.setSilentNightCourseMinutes === 'function') {
          window.setSilentNightCourseMinutes(admin.courseMinutes);
        }
        if (typeof opts.onCourseMinutes === 'function') {
          try { opts.onCourseMinutes(admin.courseMinutes); } catch (_) {}
        }
      }

      const h = admin.hints && admin.hints[devId];
      if (h && h.nonce > lastHintNonce) {
        lastHintNonce = h.nonce;
        safeSessionSet(`sn_hint_${devId}`, lastHintNonce);
        if (typeof opts.onHint === 'function') {
          const handled = opts.onHint(h);
          if (handled !== true) showRemoteToast(h.title, h.text);
        } else {
          showRemoteToast(h.title, h.text);
        }
      }

      if (admin.broadcast && admin.broadcast.nonce > lastBroadcastNonce) {
        lastBroadcastNonce = admin.broadcast.nonce;
        safeSessionSet('sn_bcast_nonce', lastBroadcastNonce);
        showRemoteToast(admin.broadcast.title || '📢 선생님 전체 안내', admin.broadcast.text);
      }

      const u = admin.unlocks && admin.unlocks[devId];
      if (u && u.nonce > lastUnlockNonce) {
        lastUnlockNonce = u.nonce;
        safeSessionSet(`sn_unlock_${devId}`, lastUnlockNonce);
        if (typeof opts.onUnlock === 'function') {
          try { opts.onUnlock(u.mode || 'step'); } catch (_) {}
        }
      }
    }

    async function tick() {
      if (busy) return;
      busy = true;
      try {
        const status = typeof opts.getStatus === 'function' ? (opts.getStatus() || {}) : {};
        const sig = `${status.phase || ''}|${status.progress || 0}|${status.cleared ? 1 : 0}|${status.weapon || ''}`;
        const changed = Boolean(lastSig && sig !== lastSig);
        lastSig = sig;
        const payload = { deviceId: devId, ...status, stateChanged: changed };
        const data = await apiRequest('report', 'POST', payload);
        if (data && data.ok && data.admin) {
          handleAdmin(data.admin);
        }
      } finally {
        busy = false;
      }
    }

    tick();
    const timerId = setInterval(tick, pollMs);
    // 주요 상태(미션 시작·클리어 등) 변화는 0.8초마다 가볍게 감지해 즉시 전송!
    const watchId = setInterval(() => {
      if (busy || typeof opts.getStatus !== 'function') return;
      const st = opts.getStatus() || {};
      const sig = `${st.phase || ''}|${st.progress || 0}|${st.cleared ? 1 : 0}|${st.weapon || ''}`;
      if (lastSig && sig !== lastSig) tick();
    }, 850);

    return {
      reportNow: () => { setTimeout(tick, 60); },
      stop: () => { clearInterval(timerId); clearInterval(watchId); },
      showToast: showRemoteToast
    };
  }

  window.BoothSync = {
    startClient,
    showRemoteToast,
    getConfiguredEndpoint,
    getBackendLabel,
    setLocalOverrideUrl(url) {
      try {
        const clean = String(url || '').trim();
        if (clean) localStorage.setItem(LS_URL_KEY, clean);
        else localStorage.removeItem(LS_URL_KEY);
      } catch (_) {}
    },
    async fetchSnapshot() {
      return await apiRequest('snapshot', 'GET');
    },
    async sendCommand(body) {
      return await apiRequest('command', 'POST', body);
    }
  };

  // ============================================================================
  // ⛶ 학생 체험 기기 키오스크 보조 (자동 전체화면 고정 · 화면 꺼짐 방지 · 뒤로가기 가드)
  //    - 적용 대상: phone-lock.html, index.html, pc-terminal.html (학생 조작 6대)
  //    - 안드로이드 [앱 고정(Pin app)]과 함께 쓰면 홈버튼/주소창/화면꺼짐 완벽 차단!
  // ============================================================================
  (function initBoothKioskGuard() {
    const path = (window.location.pathname || '').toLowerCase();
    const isStudentDevice =
      path.endsWith('phone-lock.html') ||
      path.endsWith('index.html') ||
      path.endsWith('pc-terminal.html') ||
      path === '/' ||
      path.endsWith('/');

    // 1) 화면 꺼짐 방지 (Screen Wake Lock — 체험 중 절전 방지)
    let wakeLockSentinel = null;
    async function requestWakeLock() {
      try {
        if ('wakeLock' in navigator && document.visibilityState === 'visible') {
          wakeLockSentinel = await navigator.wakeLock.request('screen');
        }
      } catch (_) {}
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') requestWakeLock();
    });

    if (!isStudentDevice) {
      // 관리자 태블릿 등도 화면 꺼짐 방지만 활성화
      window.addEventListener('pointerdown', requestWakeLock, { once: true, passive: true });
      return;
    }

    // 2) PWA standalone/fullscreen 여부 확인 후 일반 탭이면 첫 터치 및 해제 시 자동 전체화면 진입
    function isStandalone() {
      return window.matchMedia('(display-mode: fullscreen)').matches ||
        window.matchMedia('(display-mode: standalone)').matches ||
        window.navigator.standalone === true;
    }
    function tryEnterFullscreen() {
      requestWakeLock();
      if (isStandalone() || document.fullscreenElement || document.webkitFullscreenElement) return;
      const el = document.documentElement;
      const fn = el.requestFullscreen || el.webkitRequestFullscreen;
      if (typeof fn === 'function') {
        try {
          const p = fn.call(el);
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) {}
      }
    }

    // 학생이 화면을 터치할 때마다 전체화면이 풀려있으면 조용히 복귀 (입력칸 포커스 방해 X)
    window.addEventListener('pointerdown', (e) => {
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        requestWakeLock();
        return;
      }
      tryEnterFullscreen();
    }, { passive: true });

    // 3) 뒤로가기 제스처로 실수 이탈 방지
    try {
      window.history.pushState({ boothLock: true }, '', window.location.href);
      window.addEventListener('popstate', () => {
        window.history.pushState({ boothLock: true }, '', window.location.href);
      });
    } catch (_) {}
  })();
})();
