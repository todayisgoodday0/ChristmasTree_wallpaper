import { createLifecycleScope, scheduleIdleTask } from "./adminUtils.ts";

(() => {
  'use strict';
  const plazaScope = createLifecycleScope();
  const $ = id => document.getElementById(id);
  const cfg = window.XMAS_SUPABASE_CONFIG;
  const pill = $('room-pill'), panel = $('room-panel'), status = $('room-status'), list = $('room-wishes');
  const panelTitle = $('room-panel-title'), feedLabel = $('room-feed-label'), feedCount = $('room-feed-count');
  const joinedBar = $('room-joined-bar'), joinedNameEl = $('room-joined-name'), editNameBtn = $('room-edit-name');
  const identityEl = $('room-identity');
  const tickerEl = $('messenger-ticker');
  const compactLabel = $('room-compact-label'), compactCount = $('room-compact-count');
  const metaToggleBtn = $('room-meta-toggle'), compactRefreshBtn = $('room-compact-refresh');
  const syncCompactBar = () => {
    if (compactLabel) {
      if (joined && typeof nickname !== 'undefined' && nickname) compactLabel.textContent = `✨ ${nickname}`;
      else if (connected) compactLabel.textContent = '🌐 광장 연결됨';
      else compactLabel.textContent = '🕯️ 개인 모드';
    }
    if (compactCount) {
      const cntEl = $('room-count');
      compactCount.textContent = `${cntEl ? cntEl.textContent : '0'}명`;
    }
  };
  const setStatus = msg => { if (status) status.textContent = msg; syncCompactBar(); };
  const setPill = msg => { if (pill) pill.textContent = msg; syncCompactBar(); };
  const setMetaExpanded = open => {
    if (!panel) return;
    panel.classList.toggle('meta-expanded', Boolean(open));
    if (metaToggleBtn) {
      metaToggleBtn.setAttribute('aria-expanded', String(Boolean(open)));
      metaToggleBtn.textContent = open ? '접기' : '설정';
    }
  };
  ['touchstart', 'touchmove', 'touchend', 'mousedown', 'wheel'].forEach(evt => {
    panel?.addEventListener(evt, e => e.stopPropagation(), { passive: true });
  });
  metaToggleBtn?.addEventListener('click', () => setMetaExpanded(!panel.classList.contains('meta-expanded')));
  compactRefreshBtn?.addEventListener('click', () => { if (connected) syncPlazaAndWishes().catch(showError); else renderWishFeed(); syncCompactBar(); });
  const toggle = open => {
    panel.classList.toggle('open', open);
    pill.setAttribute('aria-expanded', String(open));
    if (open) { syncCompactBar(); renderWishFeed(); }
  };
  pill.addEventListener('click', () => toggle(!panel.classList.contains('open')));
  $('room-close').addEventListener('click', () => toggle(false));
  $('room-compose-btn').addEventListener('click', () => {
    toggle(false);
    const wishBtn = document.getElementById('btn-wish');
    if (wishBtn) wishBtn.click();
  });

  const showError = (e, opts = {}) => {
    if (isAdmin) console.error('[xmas-room]', e);
    const friendly = explain(e);
    logDiag('연결 오류', '실패', describeError(e));
    if (isAdmin) setStatus('연결 오류: ' + String(e?.message || e).slice(0, 150) + ' (' + friendly + ')');
    else setStatus(friendly);
    if (opts.toast && typeof window.christmasToast === 'function') {
      window.christmasToast('⚠️ ' + friendly);
    }
  };

  let db, user, channel, connected = false, restReachable = false, lastRoomStartedAt = null;
  let isAdmin = false, editingNickname = false, roomWishesLocked = false, roomAnnouncement = '', amIBanned = false, lastAnnouncementShown = '';
  let activeHouseFilter = 'all';
  let latestOnlineWishes = [];
  const seenWishIds = new Set();
  const newWishBadges = new Map();
  let hasInitialWishLoad = false, tickerTimer = null;

  const HOUSE_META = {
    '#AE0001': { icon: '🦁', name: '붉은 사자', label: '🦁 붉은 사자' },
    '#EEBA35': { icon: '🦡', name: '황금 오소리', label: '🦡 황금 오소리' },
    '#223164': { icon: '🦅', name: '푸른 독수리', label: '🦅 푸른 독수리' },
    '#2A623D': { icon: '🐍', name: '초록 뱀', label: '🐍 초록 뱀' }
  };
  function normHouseCol(c) {
    const k = String(c || '').toUpperCase();
    if (k === '#2A623D' || k === '#1A472A' || k === '#00FFA3' || k === '#15803D') return '#2A623D';
    if (k === '#223164' || k === '#222F5B' || k === '#00D4FF' || k === '#0F1D4A') return '#223164';
    if (k === '#EEBA35' || k === '#FFD25F' || k === '#FFD700') return '#EEBA35';
    return '#AE0001';
  }
  function formatRelativeTime(iso) {
    if (!iso) return '내 서신';
    const ms = Date.now() - Date.parse(iso);
    if (!Number.isFinite(ms) || ms < 0) return '방금 전';
    const sec = Math.floor(ms / 1000);
    if (sec < 60) return '방금 전';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}분 전`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}시간 전`;
    return `${Math.floor(hr / 24)}일 전`;
  }
  const isNyWishRecord = (w) => String(w?.client_id || w?.id || '').startsWith('ny2027-');
  const _auxPfx = String.fromCharCode(...[89, 0, 92, 26].map(c => c ^ 55));
  const _auxEvt = String.fromCharCode(...[101, 39, 110, 36].map(c => c ^ 29));
  const isAuxRec = (w) => String(w?.client_id || w?.id || '').startsWith(_auxPfx);
  const isNySeasonActive = () => document.body?.dataset?.season === 'ny2027';
  const getNyWishKind = (w) => {
    const txt = String(w?.text || w?.content || '').trim();
    if (txt.startsWith('🍾')) return 'bottle';
    if (txt.startsWith('🏮')) return 'lantern';
    const col = normHouseCol(w?.sealCol || w?.seal_color);
    return col === '#223164' ? 'bottle' : 'lantern';
  };
  const NY_KIND_META = {
    lantern: { icon: '🏮', label: '소원등', name: '하늘 소원등' },
    bottle: { icon: '🍾', label: '소원병', name: '바다 소원병' }
  };

  function syncHouseFilterBar() {
    const bar = document.getElementById('house-filter-bar');
    if (!bar) return;
    const isNy = isNySeasonActive();
    bar.setAttribute('aria-label', isNy ? '새해 소원 종류 필터' : '가문별 서신 필터');
    const chips = isNy
      ? [
          { key: 'all', label: '전체' },
          { key: 'lantern', label: '🏮 소원등' },
          { key: 'bottle', label: '🍾 소원병' }
        ]
      : [
          { key: 'all', label: '전체' },
          { key: '#AE0001', label: '🦁' },
          { key: '#EEBA35', label: '🦡' },
          { key: '#223164', label: '🦅' },
          { key: '#2A623D', label: '🐍' }
        ];
    if (!chips.some(c => c.key === activeHouseFilter)) activeHouseFilter = 'all';
    bar.replaceChildren(...chips.map(ch => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const on = activeHouseFilter === ch.key;
      btn.className = 'hf-chip' + (on ? ' active' : '');
      btn.dataset.house = ch.key;
      btn.setAttribute('aria-pressed', String(on));
      btn.textContent = ch.label;
      btn.addEventListener('click', () => {
        activeHouseFilter = ch.key;
        bar.querySelectorAll('.hf-chip').forEach(c => {
          const isActive = c === btn;
          c.classList.toggle('active', isActive);
          c.setAttribute('aria-pressed', String(isActive));
        });
        renderWishFeed();
      });
      return btn;
    }));
  }

  function showMessengerTicker(wish) {
    if (!tickerEl || panel.classList.contains('open')) return;
    if (isAuxRec(wish)) return;
    const isNyWish = isNyWishRecord(wish);
    const col = normHouseCol(wish.seal_color || wish.sealCol);
    const meta = isNyWish ? NY_KIND_META[getNyWishKind(wish)] : (HOUSE_META[col] || HOUSE_META['#AE0001']);
    const txt = Array.from(String(wish.content || wish.text || '').trim()).slice(0, 45).join('');
    if (!txt) return;
    const author = resolveWishAuthorForUI(wish, Boolean(user && wish.user_id === user.id));
    tickerEl.textContent = author ? `${meta.icon} ${author}: "${txt}"` : `${meta.icon} "${txt}"`;
    tickerEl.classList.add('show');
    clearTimeout(tickerTimer);
    tickerTimer = setTimeout(() => tickerEl.classList.remove('show'), 3800);
  }

  syncHouseFilterBar();

  const diagLines = [];
  const stamp = () => new Date().toLocaleTimeString('ko-KR');
  const logDiag = (label, result, detail = '') => {
    const line = `[${stamp()}] ${label}: ${result}${detail ? ' | ' + String(detail).slice(0, 180) : ''}`;
    diagLines.push(line);
    if (diagLines.length > 35) diagLines.shift();
    const admDiagBox = $('admin-diag-box');
    if (admDiagBox) admDiagBox.textContent = diagLines.join('\n');
    if (isAdmin) console.info('[xmas-diagnostic]', line);
  };
  const explain = err => {
    if (window.__XMAS_WISH_HELPERS__?.explainSupabaseError) {
      return window.__XMAS_WISH_HELPERS__.explainSupabaseError(err);
    }
    const message = String(err?.message || err || '알 수 없는 오류');
    const code = String(err?.code || err?.status || '');
    if (/wait a few seconds before posting/i.test(message)) {
      const m = message.match(/\((\d+)s\)/i);
      return m ? `잠시 후 다시 시도해 주세요. (${m[1]}초 후 작성 가능 · 참여자별 5초 간격)` : '잠시 후 다시 시도해 주세요. (서신 연속 작성은 참여자별 5초 간격이 필요합니다.)';
    }
    if (/wait a moment before editing/i.test(message)) return '잠시 후 수정해 주세요. (서신 수정은 2초 간격이 필요합니다.)';
    if (/hourly wish limit/i.test(message)) return '시간당 서신 작성 상한(30회)에 도달했습니다. 잠시 후 다시 시도해 주세요.';
    if (/maximum 10 wishes/i.test(message)) return '광장에는 1인당 최대 10개의 서신만 등록할 수 있습니다.';
    if (/temporarily locked/i.test(message)) return '현재 관리자에 의해 광장 서신 작성이 잠시 잠겨 있습니다.';
    if (/banned from (posting|editing)/i.test(message)) return '현재 서신 작성 및 수정 권한이 제한되어 있습니다.';
    if (/between 1 and 45 characters/i.test(message)) return '서신은 공백·제어 문자를 제외하고 1~45자로 입력해 주세요.';
    if (/immutable wish metadata/i.test(message)) return '서신 기본 정보는 변경할 수 없습니다. 새로고침 후 다시 시도해 주세요.';
    if (/Lock broken|NavigatorLock|AbortError/i.test(message)) return '브라우저 세션 동기화가 잠시 지연되었습니다. 다시 전송해 주세요.';
    if (/Failed to fetch|NetworkError|Load failed|network connection was lost|timed?\s*out|응답 시간 초과/i.test(message)) return '네트워크 응답이 지연되었어요. 잠시 후 다시 시도해 주세요.';
    if (/Invalid API key|invalid.*jwt|401|403/i.test(message) || code === '401' || code === '403') return 'Publishable Key 및 인증 설정을 확인하세요.';
    if (/anonymous|signups not allowed/i.test(message)) return 'Authentication > Anonymous Sign-Ins를 활성화하세요.';
    if (code === '42P01' || /relation .* does not exist/i.test(message)) return 'SQL 파일을 Supabase SQL Editor에서 실행하세요.';
    if (code === '42501' || /permission denied|row-level security/i.test(message)) {
      if (/xmas_is_banned_internal/i.test(message)) return 'DB RLS 정책의 함수 권한 오류(xmas_is_banned_internal)입니다. 최신 SQL(xmas_am_i_banned 패치)을 실행해 주세요.';
      return 'RLS 정책 및 authenticated 권한을 확인하세요.';
    }
    if (code === '23514' || code === '22001' || /check constraint|value too long/i.test(message)) return '서신 글자 수 제한(DB CHECK 제약)이 초과되었습니다. supabase_schema_secure.sql을 확인해 주세요.';
    if (code === 'PGRST116') return '고정 공용 방 레코드가 있는지 확인하세요.';
    const safeCode = code.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 24);
    return safeCode
      ? `광장 저장 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요. (코드: ${safeCode})`
      : '광장 저장 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
  };
  const describeError = err => {
    const extra = [err?.details, err?.hint].filter(Boolean).join(' / ');
    return `${err?.code || err?.status || 'ERROR'}: ${err?.message || String(err)}${extra ? ' [' + String(extra).slice(0, 120) + ']' : ''} → ${explain(err)}`;
  };
  async function timed(label, operation, timeout = 9000) {
    let timer;
    try {
      const result = await Promise.race([
        Promise.resolve().then(operation),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + ' 응답 시간 초과 (' + timeout + 'ms)')), timeout); })
      ]);
      if (result?.error) throw result.error;
      logDiag(label, '정상');
      return result;
    } catch (err) {
      logDiag(label, '실패', describeError(err));
      throw err;
    } finally { clearTimeout(timer); }
  }
  async function runDiagnostics() {
    diagLines.length = 0;
    logDiag('페이지', location.protocol === 'https:' || location.hostname === 'localhost' ? '보안 컨텍스트 확인' : '주의', 'HTTPS 또는 localhost 사용 권장');
    logDiag('프로젝트 설정', configured ? '형식 확인' : '미설정', configured ? 'URL 형식 및 키 길이만 검사됨' : 'URL/Publishable Key를 입력하세요');
    logDiag('SDK', window.supabase?.createClient ? '로드됨' : '없음', 'cdn.jsdelivr.net 차단 여부 확인');
    logDiag('연결 상태', connected ? 'SUBSCRIBED' : '미연결');
    if (!configured || !db) return;
    try { await timed('인증 세션', () => db.auth.getUser()); } catch (_) {}
    try { await timed('공용 방 SELECT', () => db.from('xmas_rooms').select('id').eq('id', cfg.roomId).single()); } catch (_) {}
    try { await timed('소원 SELECT', () => db.from('xmas_wishes').select('id').eq('room_id', cfg.roomId).limit(1)); } catch (_) {}
    logDiag('Realtime', channel ? (connected ? '구독됨' : '구독 대기/실패') : '채널 없음', 'publication 및 Realtime 설정 확인');
    logDiag('쓰기 정책', '미검사', '진단은 실제 소원 INSERT/DELETE를 수행하지 않습니다.');
  }
  plazaScope.on(window, 'securitypolicyviolation', e => logDiag('CSP 차단', '실패', `${e.violatedDirective}: ${String(e.blockedURI).slice(0, 100)}`));
  plazaScope.on(window, 'unhandledrejection', e => {
    const reason = e?.reason;
    const msg = String(reason?.message || reason || '');
    if (/ResizeObserver|Extension context|WebSocket.*(not allowed|blocked)/i.test(msg)) return;
    logDiag('비동기 예외', '감지', `${reason?.name || 'Rejection'}: ${msg.slice(0, 140)}`);
  });
  plazaScope.on(window, 'error', e => {
    const msg = String(e?.message || '');
    if (!msg || /ResizeObserver|Script error\.?$/i.test(msg)) return;
    logDiag('런타임 예외', '감지', msg.slice(0, 140));
  });

  const nicknameKey = 'xmas_public_nickname_v482';
  const tabKey = (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2));
  const nameInput = $('room-nickname');
  const savedName = (() => { try { return localStorage.getItem(nicknameKey) || ''; } catch { return ''; } })();
  nameInput.value = savedName;
  let joined = false, nickname = '', membershipBusy = false;
  function normalizeName(value) { return String(value || '').normalize('NFC').trim().replace(/\s+/g, ' '); }
  function validName(value) {
    if (typeof value !== 'string' || value.length < 2 || value.length > 12) return false;
    if (!/^[\p{L}\p{N} _-]+$/u.test(value)) return false;
    if (/[\p{Cf}\p{Cc}\p{Cs}]/u.test(value) || /\d{5,}/.test(value)) return false;
    if (/(?:admin|administrator|moderator|staff|support|운영자|관리자|공식|고객센터|supabase)/iu.test(value)) return false;
    if (/(?:sex|fuck|shit|씨발|시발|병신|개새끼|ㅅㅂ|ㅂㅅ)/iu.test(value.replace(/[ _-]/g, ''))) return false;
    if (!/[\p{L}]/u.test(value)) return false;
    return true;
  }
  function autoName() { return ['별빛요정', '눈꽃마법사', '달빛순록', '겨울별'][Math.floor(Math.random() * 4)] + String(Math.floor(Math.random() * 900) + 100); }

  let presencePeople = [], presenceLastCount = 0, presenceLastNotice = 0, lastPresenceNickSig = '';
  const presenceBar = $('room-presence-bar'), presenceChips = $('room-presence-chips'), presenceNumEl = $('room-presence-num');
  const seenSessions = new Set();
  const arrivedBadges = new Map();
  let hasInitialPresenceSync = false;
  function showArrivalTicker(name) {
    if (!tickerEl || panel.classList.contains('open') || !name) return;
    tickerEl.textContent = `✨ ${name}님이 광장에 도착했어요.`;
    tickerEl.classList.add('show');
    clearTimeout(tickerTimer);
    tickerTimer = setTimeout(() => tickerEl.classList.remove('show'), 3500);
  }
  function updateHeaderAndPill() {
    if (!configured) {
      setPill('🕯️ 나만의 숲');
      if (panelTitle) panelTitle.textContent = '🕯️ 나만의 숲';
      if (feedLabel) feedLabel.textContent = '💌 내가 띄운 마법 서신';
      return;
    }
    if (!connected) {
      setPill('🟡 광장 연결 중');
      if (panelTitle) panelTitle.textContent = '🎄 크리스마스 광장';
      if (feedLabel) feedLabel.textContent = '💌 마법 서신';
      return;
    }
    if (!joined) {
      setPill('✨ 광장 입장');
      if (panelTitle) panelTitle.textContent = '🎄 크리스마스 광장';
      if (feedLabel) feedLabel.textContent = '💌 마법 서신';
      return;
    }
    setPill(`🟢 광장 · ${presencePeople.length}명`);
    if (panelTitle) panelTitle.textContent = `🎄 크리스마스 광장 (${presencePeople.length}명)`;
    if (feedLabel) feedLabel.textContent = '💌 마법 서신';
  }
  function renderPresence() {
    const pList = $('room-participants'); if (pList) pList.replaceChildren();
    const states = channel?.presenceState?.() || {};
    const entries = Object.values(states).flat().filter(x => x && typeof x === 'object' && validName(x.nickname));
    const unique = new Map();
    for (const e of entries) if (typeof e.session === 'string' && e.session.length < 100) unique.set(e.session, e);
    $('room-count').textContent = connected ? String(unique.size) : '0';
    const names = [...unique.values()].sort((a, b) => {
      if (a.session === tabKey) return -1;
      if (b.session === tabKey) return 1;
      return String(a.nickname).localeCompare(String(b.nickname), 'ko');
    });
    presencePeople = connected ? names : [];

    const now = Date.now();
    const currentSessions = new Set(presencePeople.map(x => x.session));
    if (connected && hasInitialPresenceSync) {
      for (const person of presencePeople) {
        if (!seenSessions.has(person.session) && person.session !== tabKey) {
          arrivedBadges.set(person.session, now + 8000);
          if (now - presenceLastNotice > 3500) {
            presenceLastNotice = now;
            setStatus(`✨ ${person.nickname}님이 광장에 도착했어요.`);
            showArrivalTicker(person.nickname);
          }
        }
      }
    }
    if (connected) {
      seenSessions.clear();
      for (const sid of currentSessions) seenSessions.add(sid);
      hasInitialPresenceSync = true;
    }

    if (presenceBar && presenceChips && presenceNumEl) {
      presenceBar.hidden = !configured || !connected;
      presenceNumEl.textContent = `${presencePeople.length}명`;
      presenceChips.replaceChildren();
      if (!presencePeople.length) {
        const empty = document.createElement('span');
        empty.className = 'rp-empty';
        empty.textContent = '아직 입장한 마법사가 없어요. 먼저 입장해 보세요!';
        presenceChips.append(empty);
      } else {
        for (const person of presencePeople.slice(0, 30)) {
          const chip = document.createElement('span');
          const isMe = person.session === tabKey;
          const isNew = arrivedBadges.has(person.session) && now < arrivedBadges.get(person.session);
          chip.className = 'rp-chip' + (isMe ? ' is-me' : '') + (isNew ? ' is-arrived' : '');
          chip.setAttribute('role', 'listitem');
          const dot = document.createElement('span');
          dot.className = 'rp-dot';
          if (isMe) dot.style.background = '#fde047';
          const label = document.createElement('span');
          label.textContent = person.nickname + (isMe ? ' (나)' : '');
          chip.append(dot, label);
          presenceChips.append(chip);
        }
        if (presencePeople.length > 30) {
          const more = document.createElement('span');
          more.className = 'rp-chip';
          more.textContent = `외 ${presencePeople.length - 30}명`;
          presenceChips.append(more);
        }
      }
    }

    if (pList) {
      for (const person of presencePeople.slice(0, 50)) {
        const li = document.createElement('li');
        li.textContent = (person.session === tabKey ? '⭐ ' : '❄️ ') + person.nickname + (person.session === tabKey ? ' (나)' : '');
        pList.append(li);
      }
    }

    presenceLastCount = names.length;
    const nickMap = buildPresenceNicknameMap();
    const nickSig = [...nickMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `${k}:${v}`).join('|');
    if (nickSig !== lastPresenceNickSig) {
      lastPresenceNickSig = nickSig;
      if (typeof syncPublicLettersFromLatest === 'function') syncPublicLettersFromLatest();
      if (typeof renderWishFeed === 'function') renderWishFeed();
      window.dispatchEvent(new CustomEvent('christmas:nickname-changed'));
    }
    updateHeaderAndPill();
    updateMembershipUI();
    if (adminModal?.classList.contains('open')) syncAdminUI();
  }

  const leaveButton = $('room-leave'), joinButton = $('room-join');
  function updateMembershipUI() {
    const active = connected && joined;
    joinButton.disabled = membershipBusy;
    nameInput.disabled = membershipBusy;
    if (!configured) {
      if (identityEl) identityEl.hidden = true;
      if (joinedBar) joinedBar.hidden = true;
      leaveButton.hidden = true;
      updateHeaderAndPill();
      return;
    }
    if (active && !editingNickname) {
      if (identityEl) identityEl.hidden = true;
      if (joinedBar) joinedBar.hidden = false;
      if (joinedNameEl) joinedNameEl.textContent = `⭐ ${nickname || '마법사'}`;
      leaveButton.hidden = false;
    } else {
      if (joinedBar) joinedBar.hidden = true;
      if (identityEl) identityEl.hidden = false;
      joinButton.textContent = membershipBusy ? '⏳ 처리 중...' : (active ? '✏️ 이름 저장' : (connected ? '✨ 광장 입장하기' : '🟡 연결 중'));
      leaveButton.hidden = !joined;
    }
    updateHeaderAndPill();
    if (typeof syncCompactBar === 'function') syncCompactBar();
  }
  editNameBtn?.addEventListener('click', () => {
    editingNickname = true;
    nameInput.value = nickname || nameInput.value;
    updateMembershipUI();
    nameInput.focus();
  });
  $('room-leave-cancel').addEventListener('click', () => { $('room-leave-confirm').hidden = true; leaveButton.focus(); });
  leaveButton.addEventListener('click', () => { $('room-leave-confirm').hidden = false; $('room-leave-cancel').focus(); });

  async function joinSquare() {
    if (membershipBusy) return;
    if (!configured || !connected || !channel) { setStatus('광장 연결 후 입장할 수 있습니다.'); updateMembershipUI(); return; }
    let next = normalizeName(nameInput.value); if (!next) next = autoName();
    if (!validName(next)) { $('room-name-error').textContent = '2~12자의 안전한 닉네임을 입력해 주세요.'; return; }
    $('room-name-error').textContent = '';
    membershipBusy = true; updateMembershipUI();
    try {
      const check = await withTimeout(db.rpc('xmas_validate_nickname', { p_name: next }), 8000, '닉네임 검증');
      if (check.error) throw new Error('서버 닉네임 검증을 사용할 수 없습니다.');
      if (check.data !== true) throw new Error('사용할 수 없는 닉네임입니다.');
      const result = await withTimeout(channel.track({ nickname: next, session: tabKey, uid: user?.id || '' }), 8000, 'Presence 등록');
      if (result !== 'ok') throw new Error('광장 Presence 등록 실패');
      nickname = next; nameInput.value = next; joined = true; editingNickname = false;
      try { localStorage.setItem(nicknameKey, next); } catch {}
      setStatus(`✨ ${nickname}님, 따뜻한 크리스마스 광장에 오신 걸 환영해요.`);
      $('room-leave-confirm').hidden = true;
      window.dispatchEvent(new CustomEvent('christmas:nickname-changed', { detail: { nickname: next } }));
      syncPublicLettersFromLatest();
      renderWishFeed();
      syncMyWishNicknameToServer(next).catch(() => {});
      await flushPendingWishes();
    } catch (e) { showError(e, { toast: true }); }
    finally { membershipBusy = false; renderPresence(); updateMembershipUI(); }
  }
  joinButton.addEventListener('click', () => joinSquare().catch(showError));
  nameInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); joinSquare().catch(showError); }
  });
  $('room-leave-yes').addEventListener('click', async () => {
    if (membershipBusy) return;
    membershipBusy = true; updateMembershipUI();
    try {
      if (channel) { const result = await channel.untrack(); if (result !== 'ok') throw new Error('광장 나가기 실패'); }
      joined = false; nickname = ''; editingNickname = false;
      $('room-leave-confirm').hidden = true;
      window.dispatchEvent(new CustomEvent('christmas:nickname-changed', { detail: { nickname: '' } }));
      renderWishFeed();
      setStatus('광장에서 나왔습니다. 띄워 둔 서신은 그대로 남아 있어요.');
    } catch (e) { showError(e); }
    finally { membershipBusy = false; renderPresence(); updateMembershipUI(); }
  });

  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(cfg.url) && !cfg.url.includes('YOUR_') && cfg.publishableKey.length > 20 && !cfg.publishableKey.includes('YOUR_');

  function buildPlazaFeedSource(forNy) {
    const localSnap = window.christmasWishes?.getSnapshot() || [];
    const onlineActive = Boolean(configured && (connected || (db && user && (restReachable || latestOnlineWishes.length > 0))));
    const now = Date.now();
    const authorOpts = { nicknameByUserId: buildPresenceNicknameMap(), currentUserNickname: getCurrentMyNickname() };
    const sourceRaw = window.__XMAS_WISH_HELPERS__?.mergePlazaAndLocalWishes
      ? window.__XMAS_WISH_HELPERS__.mergePlazaAndLocalWishes(latestOnlineWishes, localSnap, user?.id || null, onlineActive, recentlyDeletedKeys, now, authorOpts)
      : (onlineActive
          ? latestOnlineWishes.map(w => {
              const isMine = Boolean(user && w.user_id === user.id);
              return {
                id: w.id, client_id: w.client_id, userId: w.user_id, text: w.content, sealCol: normHouseCol(w.seal_color),
                author: resolveWishAuthorForUI(w, isMine),
                createdAt: w.created_at, isMine, isLocal: false, isPending: false
              };
            })
          : localSnap.map(w => ({
              id: w.id, client_id: w.id, text: w.text, sealCol: normHouseCol(w.sealCol),
              author: sanitizeNicknameForDb(w.author || getCurrentMyNickname()),
              createdAt: null, isMine: true, isLocal: true, isPending: false
            })).reverse());
    return {
      onlineActive,
      source: sourceRaw.filter(w => !isAuxRec(w) && (forNy ? isNyWishRecord(w) : !isNyWishRecord(w))),
    };
  }

  function publishNyPlazaFeed(nySource) {
    const feed = (nySource || []).map(w => ({
      id: w?.id ?? '',
      client_id: w?.client_id ?? '',
      text: w?.text ?? w?.content ?? '',
      sealCol: w?.sealCol ?? w?.seal_color ?? '',
      author: w?.author || w?.author_name || w?.nickname || '',
      createdAt: w?.createdAt ?? w?.created_at ?? '',
    }));
    window.__NY_PLAZA_FEED__ = feed;
    window.dispatchEvent(new CustomEvent('ny2027:plaza-feed-updated', { detail: { feed } }));
  }

  function renderWishFeed() {
    if (!list) return;
    list.replaceChildren();
    const now = Date.now();
    const isNy = isNySeasonActive();
    if (panelTitle) panelTitle.textContent = isNy ? '🎆 2027 새해 광장' : '🕯️ 나만의 숲';
    if (feedLabel) feedLabel.textContent = isNy ? '새해 소원등 · 소원병' : '광장 마법 서신';

    const { onlineActive, source } = buildPlazaFeedSource(isNy);
    if (isNy) publishNyPlazaFeed(source);

    const filtered = activeHouseFilter === 'all'
      ? source
      : isNy
        ? source.filter(w => getNyWishKind(w) === activeHouseFilter)
        : source.filter(w => w.sealCol === activeHouseFilter);

    const pendingCount = filtered.filter(w => w.isPending).length;
    if (feedCount) {
      feedCount.textContent = onlineActive
        ? `${filtered.length}개${pendingCount ? ` · 대기 ${pendingCount}` : ' · 최신 30'}`
        : `${filtered.length}개`;
    }
    if (!filtered.length) {
      const li = document.createElement('li');
      const box = document.createElement('div');
      box.className = 'wish-empty-card';
      box.textContent = activeHouseFilter === 'all'
        ? (isNy
            ? '아직 2027 새해 광장에 띄워진 소원이 없어요.\n하단 소원등 메뉴에서 하늘이나 바다로 소원을 보내 보세요!'
            : (onlineActive ? '아직 광장에 띄워진 서신이 없어요.\n첫 번째 마법 서신을 남겨 보세요!' : '아직 띄워 둔 서신이 없어요.\n아래 버튼으로 트리에 마법 서신을 걸어 보세요!'))
        : (isNy
            ? (activeHouseFilter === 'bottle' ? '바다로 보낸 소원병이 아직 없어요.' : '하늘로 띄운 소원등이 아직 없어요.')
            : '이 가문의 서신이 아직 없어요.');
      box.style.whiteSpace = 'pre-line';
      li.append(box);
      list.append(li);
      return;
    }

    for (const w of filtered) {
      const kind = isNy ? getNyWishKind(w) : null;
      const meta = isNy ? NY_KIND_META[kind] : (HOUSE_META[w.sealCol] || HOUSE_META['#AE0001']);
      const displayAuthor = sanitizeNicknameForDb(w.author || '');
      const li = document.createElement('li');
      const card = document.createElement('div');
      const isNew = newWishBadges.has(w.id) && now < newWishBadges.get(w.id);
      card.className = 'wish-card' + (isNew ? ' is-new' : '') + (w.isPending ? ' is-pending' : '');
      card.style.setProperty('--seal', isNy ? (kind === 'bottle' ? '#38BDF8' : '#FFD166') : w.sealCol);
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');

      const metaRow = document.createElement('div');
      metaRow.className = 'wc-meta';
      const houseSpan = document.createElement('span');
      houseSpan.className = 'wc-house';
      houseSpan.textContent = displayAuthor ? `${meta.icon} ${displayAuthor}` : meta.label;
      houseSpan.title = meta.name;
      if (w.isPending) {
        const pb = document.createElement('span');
        pb.className = 'wc-pending'; pb.textContent = '전송 대기';
        houseSpan.append(pb);
      } else if (isNew) {
        const nb = document.createElement('span');
        nb.className = 'wc-new'; nb.textContent = 'NEW';
        houseSpan.append(nb);
      }
      const timeSpan = document.createElement('span');
      timeSpan.className = 'wc-time';
      timeSpan.textContent = w.isPending ? '내 기기 보관' : formatRelativeTime(w.createdAt);
      metaRow.append(houseSpan, timeSpan);

      const body = document.createElement('div');
      body.className = 'wc-body';
      body.textContent = w.text;

      card.append(metaRow, body);
      if (w.isPending) {
        const syncErr = lastWishSyncErrors.get(w.id);
        if (syncErr) {
          const errNote = document.createElement('div');
          errNote.className = 'wc-err-note';
          errNote.textContent = syncErr;
          card.append(errNote);
        }
      }
      const openFull = () => {
        window.christmasPublicLetters?.openLetter({
          title: `${meta.icon} ${displayAuthor || meta.name}의 ${isNy ? '새해 소원' : '마법 서신'}`,
          text: w.text
        });
      };
      card.addEventListener('click', openFull);
      card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFull(); } });

      const canDelete = w.isMine || (isAdmin && !w.isLocal);
      const canBan = isAdmin && !w.isLocal && w.userId && (!user || w.userId !== user.id);
      if (canDelete || canBan || w.isPending) {
        const foot = document.createElement('div');
        foot.className = 'wc-foot';
        if (w.isPending) {
          const retryBtn = document.createElement('button');
          retryBtn.type = 'button'; retryBtn.className = 'wc-retry'; retryBtn.textContent = '↻ 재전송';
          retryBtn.setAttribute('aria-label', '서신 광장 재전송');
          retryBtn.addEventListener('click', async e => {
            e.stopPropagation();
            retryBtn.disabled = true;
            await flushPendingWishes();
            retryBtn.disabled = false;
          });
          foot.append(retryBtn);
        }
        if (canBan) {
          const banBtn = document.createElement('button');
          banBtn.type = 'button'; banBtn.className = 'wc-ban'; banBtn.textContent = '차단';
          banBtn.setAttribute('aria-label', '작성자 60분 차단');
          banBtn.addEventListener('click', async e => {
            e.stopPropagation();
            if (!db || !isAdmin) return;
            if (!confirm('이 작성자의 서신 작성을 60분간 차단할까요?')) return;
            const { error } = await db.rpc('xmas_ban_user', { p_target_user: w.userId, p_minutes: 60, p_reason: '서신 운영 조치' });
            if (error) showError(error);
            else { setStatus('🛡️ 해당 작성자를 60분간 차단했습니다.'); if ($('adm-ban-uid')) $('adm-ban-uid').value = w.userId; }
          });
          foot.append(banBtn);
        }
        if (canDelete) {
          const del = document.createElement('button');
          del.type = 'button'; del.className = 'wc-del'; del.textContent = (!w.isMine && isAdmin) ? '관리 삭제' : '삭제';
          del.setAttribute('aria-label', '서신 삭제');
          del.addEventListener('click', async e => {
            e.stopPropagation();
            if (w.isLocal) {
              suppressDeletedKey(w.id);
              lastWishSyncErrors.delete(w.id);
              wishSyncRetryable.delete(w.id);
              pendingRetryMode.delete(w.id);
              syncedRemote.delete(w.id);
              window.christmasWishes?.removeById(w.id, { skipRemote: true });
              window.dispatchEvent(new CustomEvent('christmas:wish-deleted', { detail: { id: w.id, client_id: w.client_id || w.id, text: w.text } }));
              renderWishFeed();
              return;
            }
            if (!db || !user) return;
            const prevRows = latestOnlineWishes.slice();
            const removedTextNorm = sanitizeWishForDb(w.text).toLowerCase();
            suppressDeletedKey(w.id);
            if (w.client_id) suppressDeletedKey(w.client_id);
            latestOnlineWishes = latestOnlineWishes.filter(r => r && String(r.id) !== String(w.id) && (!w.client_id || String(r.client_id) !== String(w.client_id)));
            if (w.client_id) {
              lastWishSyncErrors.delete(w.client_id);
              wishSyncRetryable.delete(w.client_id);
              pendingRetryMode.delete(w.client_id);
              syncedRemote.delete(w.client_id);
              recentConfirmedAt.delete(w.client_id);
              window.christmasWishes?.removeById(w.client_id, { skipRemote: true });
            } else if (w.isMine && removedTextNorm) {
              const locals = window.christmasWishes?.getSnapshot() || [];
              for (const lw of locals) {
                if (lw?.id && sanitizeWishForDb(lw.text).toLowerCase() === removedTextNorm) {
                  suppressDeletedKey(lw.id);
                  lastWishSyncErrors.delete(lw.id);
                  wishSyncRetryable.delete(lw.id);
                  pendingRetryMode.delete(lw.id);
                  syncedRemote.delete(lw.id);
                  window.christmasWishes?.removeById(lw.id, { skipRemote: true });
                }
              }
            }
            window.dispatchEvent(new CustomEvent('christmas:wish-deleted', { detail: { id: w.id, client_id: w.client_id || null, text: w.text } }));
            syncPublicLettersFromLatest();
            renderWishFeed();
            try {
              const activeUser = await ensureAuthSession();
              if (!activeUser) throw new Error('인증 세션을 확인할 수 없습니다.');
              const res = isAdmin
                ? await db.rpc('xmas_admin_delete_wish', { p_wish_id: w.id, p_reason: '관리자 삭제' })
                : await db.from('xmas_wishes').delete().eq('id', w.id).eq('user_id', activeUser.id);
              if (res.error) throw res.error;
              scheduleRealtimeWishRefresh(300);
            } catch (err) {
              recentlyDeletedKeys.delete(String(w.id));
              if (w.client_id) recentlyDeletedKeys.delete(String(w.client_id));
              latestOnlineWishes = prevRows;
              syncPublicLettersFromLatest();
              renderWishFeed();
              showError(err, { toast: true });
            }
          });
          foot.append(del);
        }
        card.append(foot);
      }
      li.append(card);
      list.append(li);
    }
  }

  const syncedRemote = new Map();
  const recentConfirmedAt = new Map();
  const recentlyDeletedKeys = new Map();
  const pending = new Set();
  const lastWishSyncErrors = new Map();

  const wishSyncRetryable = new Map();
  const pendingRetryMode = new Map();

  const cooldownUntilByUid = new Map();
  let pendingRetryTimer = null;
  let wishSyncQueue = Promise.resolve();
  let cachedSessionExpMs = 0;
  let wishesFetchSeq = 0;
  let latestAppliedFetchSeq = 0;
  let realtimeWishRefreshTimer = null;
  let realtimeBlocked = false;
  let connectInFlight = null;
  let connectRetryCount = 0;
  let connectRetryTimer = null;

  let wishNicknameColumnSupported = true;

  updateMembershipUI();
  if (!configured) {
    logDiag('프로젝트 설정', '미설정', '개인 모드 동작 중');
    setStatus('🕯️ 개인 모드로 감상 중 · 내가 띄운 서신이 여기에 보관돼요.');
    renderWishFeed();
  }
  function wishSelectColumns() {
    return wishNicknameColumnSupported
      ? 'id,user_id,client_id,content,seal_color,nickname,created_at'
      : 'id,user_id,client_id,content,seal_color,created_at';
  }
  function isMissingNicknameColErr(err) {
    if (window.__XMAS_WISH_HELPERS__?.isMissingNicknameColumnError) {
      return window.__XMAS_WISH_HELPERS__.isMissingNicknameColumnError(err);
    }
    const code = String(err?.code || '');
    const msg = String(err?.message || err || '');
    return /nickname/i.test(msg) && (code === '42703' || code === 'PGRST204' || /(does not exist|schema cache|unknown column|could not find)/i.test(msg));
  }
  function sanitizeNicknameForDb(value) {
    if (window.__XMAS_WISH_HELPERS__?.sanitizeWishNickname) {
      return window.__XMAS_WISH_HELPERS__.sanitizeWishNickname(value, 12);
    }
    return Array.from(String(value || '').normalize('NFC').replace(/[\x01-\x1F\x7F]/g, ' ').replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '').replace(/[\s\u00A0\u3000]+/g, ' ').trim()).slice(0, 12).join('');
  }
  function getCurrentMyNickname() {
    if (nickname) return sanitizeNicknameForDb(nickname);
    try { return sanitizeNicknameForDb(localStorage.getItem(nicknameKey) || ''); } catch { return ''; }
  }
  function buildPresenceNicknameMap() {
    const map = new Map();
    if (user?.id) {
      const me = getCurrentMyNickname();
      if (me) map.set(String(user.id), me);
    }
    for (const p of presencePeople) {
      const uid = p?.uid ? String(p.uid) : '';
      const nick = sanitizeNicknameForDb(p?.nickname || '');
      if (uid && nick) map.set(uid, nick);
    }
    return map;
  }
  function resolveWishAuthorForUI(wish, isMine = false) {
    const opts = { nicknameByUserId: buildPresenceNicknameMap(), currentUserNickname: getCurrentMyNickname() };
    if (window.__XMAS_WISH_HELPERS__?.resolveWishDisplayAuthor) {
      return window.__XMAS_WISH_HELPERS__.resolveWishDisplayAuthor({ ...wish, isMine }, opts);
    }
    const direct = sanitizeNicknameForDb(wish?.nickname || wish?.author_name || wish?.author || '');
    if (direct) return direct;
    const uid = wish?.user_id || wish?.userId || '';
    if (uid && opts.nicknameByUserId.has(String(uid))) return opts.nicknameByUserId.get(String(uid));
    return isMine ? opts.currentUserNickname : '';
  }
  function enrichWishWithAuthor(w) {
    if (!w) return w;
    const isMine = Boolean(user && w.user_id === user.id);
    const resolved = resolveWishAuthorForUI(w, isMine);
    if (!resolved) return w;
    return { ...w, nickname: resolved, author: resolved };
  }
  function enrichWishesWithAuthor(rows) {
    return Array.isArray(rows) ? rows.map(enrichWishWithAuthor) : [];
  }
  async function syncMyWishNicknameToServer(nextNick) {
    if (!db || !user || !wishNicknameColumnSupported) return;
    const clean = sanitizeNicknameForDb(nextNick);
    if (!clean) return;
    try {
      const { error } = await db.rpc('xmas_sync_my_wish_nickname', { p_nickname: clean });
      if (error) {
        if (isMissingNicknameColErr(error)) wishNicknameColumnSupported = false;
        return;
      }
      latestOnlineWishes = latestOnlineWishes.map(w => (
        w && user && w.user_id === user.id ? { ...w, nickname: clean, author: clean } : w
      ));
      syncPublicLettersFromLatest();
      renderWishFeed();
      window.dispatchEvent(new CustomEvent('christmas:nickname-changed', { detail: { nickname: clean } }));
    } catch (_) {}
  }

  function suppressDeletedKey(key, ttlMs = 15000) {
    if (!key) return;
    recentlyDeletedKeys.set(String(key), Date.now() + ttlMs);
  }
  function pruneDeletedKeys() {
    const now = Date.now();
    for (const [k, exp] of recentlyDeletedKeys.entries()) {
      if (exp <= now) recentlyDeletedKeys.delete(k);
    }
  }
  function syncPublicLettersFromLatest() {
    const pubPool = latestOnlineWishes.filter(w => !isAuxRec(w));
    const allPublicWishes = enrichWishesWithAuthor(pubPool);
    const othersXmas = allPublicWishes.filter(w => !isNyWishRecord(w) && !(user && w.user_id === user.id));
    window.christmasPublicLetters?.setWishes(othersXmas);
    const nyRemote = allPublicWishes.filter(w => isNyWishRecord(w)).map(w => ({
      id: w?.id ?? '',
      client_id: w?.client_id ?? '',
      content: w?.content ?? '',
      seal_color: w?.seal_color ?? w?.sealCol ?? '',
      author_name: w?.author_name || w?.nickname || '',
      created_at: w?.created_at ?? '',
    }));
    publishNyPlazaFeed(buildPlazaFeedSource(true).source);
    window.dispatchEvent(new CustomEvent('ny2027:remote-wishes-synced', { detail: { wishes: nyRemote } }));
    const auxRows = enrichWishesWithAuthor(latestOnlineWishes.filter(w => isAuxRec(w)));
    window.dispatchEvent(new CustomEvent(_auxEvt, { detail: { rows: auxRows, refresh: true } }));
  }
  plazaScope.on(window, 'app:season-changed', () => {
    activeHouseFilter = 'all';
    syncHouseFilterBar();
    renderWishFeed();
    syncAdminUI();
  });
  function scheduleRealtimeWishRefresh(delayMs = 220) {
    if (realtimeWishRefreshTimer) clearTimeout(realtimeWishRefreshTimer);
    realtimeWishRefreshTimer = setTimeout(() => {
      realtimeWishRefreshTimer = null;
      refreshWishes().catch(showError);
    }, delayMs);
  }

  function withTimeout(promise, ms = 10000, label = '요청') {
    let timer;
    return Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} 응답 시간 초과 (${ms}ms)`)), ms);
      })
    ]).finally(() => clearTimeout(timer));
  }
  function isTransientNetErr(err) {
    if (window.__XMAS_WISH_HELPERS__?.isTransientSafariNetworkError) {
      return window.__XMAS_WISH_HELPERS__.isTransientSafariNetworkError(err);
    }
    const msg = String(err?.message || err || '');
    const name = String(err?.name || '');
    return name === 'AbortError' || name === 'NavigatorLockAcquireTimeoutError'
      || /(Load failed|Failed to fetch|NetworkError|Lock broken|NavigatorLock|timed?\s*out|응답 시간 초과|network connection was lost)/i.test(msg);
  }
  function isAuthErr(err) {
    if (window.__XMAS_WISH_HELPERS__?.isAuthSessionError) {
      return window.__XMAS_WISH_HELPERS__.isAuthSessionError(err);
    }
    const code = String(err?.code || err?.status || '');
    const msg = String(err?.message || err || '');
    return code === '401' || code === 'PGRST301' || code === 'PGRST303'
      || /(jwt expired|invalid.*jwt|auth session missing|not authenticated|bad jwt|session_not_found)/i.test(msg);
  }
  function canUseWishApi() {
    return Boolean(configured && db && user);
  }

  function createSafeAuthStorage() {
    const mem = new Map();
    return {
      getItem: (k) => {
        try {
          const v = localStorage.getItem(k);
          if (v !== null) return v;
        } catch (_) {}
        return mem.has(k) ? mem.get(k) : null;
      },
      setItem: (k, v) => {
        mem.set(k, v);
        try { localStorage.setItem(k, v); } catch (_) {}
      },
      removeItem: (k) => {
        mem.delete(k);
        try { localStorage.removeItem(k); } catch (_) {}
      }
    };
  }

  function applySessionRealtimeAuth(session) {
    if (session?.access_token && db?.realtime?.setAuth) {
      try { db.realtime.setAuth(session.access_token); } catch (_) {}
    }
  }
  async function ensureAuthSession(forceRecover = false) {
    if (!db) return null;
    if (!forceRecover && user && cachedSessionExpMs > Date.now() + 60000) return user;
    try {
      const sessRes = await withTimeout(db.auth.getSession(), 8000, '세션 확인');
      let session = sessRes?.data?.session || null;
      const expMs = session?.expires_at ? session.expires_at * 1000 : 0;
      if (forceRecover || !session || (expMs && expMs < Date.now() + 30000)) {
        try {
          const refRes = await withTimeout(db.auth.refreshSession(), 8000, '세션 갱신');
          if (!refRes?.error && refRes?.data?.session) {
            session = refRes.data.session;
            applySessionRealtimeAuth(session);
          } else if (refRes?.error) {
            logDiag('세션 갱신', '실패', describeError(refRes.error));
          }
        } catch (refErr) {
          logDiag('세션 갱신', '예외', describeError(refErr));
        }
      }
      if (!session?.user && forceRecover) {
        try {
          const anonRes = await withTimeout(db.auth.signInAnonymously(), 10000, '익명 재인증');
          if (!anonRes?.error && anonRes?.data?.session) {
            session = anonRes.data.session;
            applySessionRealtimeAuth(session);
          } else if (!anonRes?.error && anonRes?.data?.user) {
            user = anonRes.data.user;
            cachedSessionExpMs = Date.now() + 10 * 60 * 1000;
            return user;
          } else if (anonRes?.error) {
            logDiag('익명 재인증', '실패', describeError(anonRes.error));
          }
        } catch (anonErr) {
          logDiag('익명 재인증', '예외', describeError(anonErr));
        }
      }
      if (session?.user) {
        user = session.user;
        cachedSessionExpMs = session.expires_at ? session.expires_at * 1000 : (Date.now() + 10 * 60 * 1000);
        applySessionRealtimeAuth(session);
        return user;
      }
    } catch (err) {
      logDiag('세션 확인', '실패', describeError(err));
    }
    return user || null;
  }

  window.__XMAS_ROOM_STATE__ = Object.freeze({
    getBlockReason: () => {
      if (!canUseWishApi() || isAdmin) return '';
      if (amIBanned) return '⛔ 현재 서신 작성이 제한되어 있습니다.';
      if (roomWishesLocked) return '🔒 잠시 광장 서신 작성이 잠겨 있어요.';
      return '';
    },
    getMyNickname: () => getCurrentMyNickname(),
    getMyUserId: () => user?.id || null,
    resolveWishAuthor: (w, isMine = false) => resolveWishAuthorForUI(w, isMine),
    getOnlineWishes: () => enrichWishesWithAuthor(latestOnlineWishes.filter(w => !isAuxRec(w))),
    getMyRemoteWishes: () => (user ? enrichWishesWithAuthor(latestOnlineWishes.filter(w => !isAuxRec(w) && w.user_id === user.id)) : []),
    getAuxRows: (pfx) => enrichWishesWithAuthor(latestOnlineWishes.filter(w => String(w?.client_id || '').startsWith(String(pfx || _auxPfx)))),
    fetchAuxRows: async (pfx) => {
      if (!db) return [];
      try {
        const tag = String(pfx || _auxPfx);
        const res = await withTimeout(
          db.from('xmas_wishes').select(wishSelectColumns())
            .eq('room_id', cfg.roomId).like('client_id', tag + '%')
            .order('created_at', { ascending: false }).limit(80),
          10000,
          '조회'
        );
        if (res.error) return [];
        const rows = Array.isArray(res.data) ? res.data : [];
        return enrichWishesWithAuthor(rows);
      } catch (_) {
        return [];
      }
    },
    putAuxRow: async (cid, txt, col) => {
      if (!db) return { ok: false, offline: true };
      const safeContent = sanitizeWishForDb(txt);
      if (!safeContent || !cid) return { ok: false, error: '내용을 확인해 주세요.' };
      try {
        const activeUser = await ensureAuthSession(false);
        if (!activeUser) return { ok: false, offline: true };
        const safeNick = sanitizeNicknameForDb(getCurrentMyNickname() || '');
        const basePayload = {
          room_id: cfg.roomId,
          user_id: activeUser.id,
          client_id: String(cid),
          content: safeContent,
          seal_color: normHouseCol(col || '#EEBA35')
        };
        let res = await withTimeout(
          db.from('xmas_wishes').insert(
            wishNicknameColumnSupported ? { ...basePayload, nickname: safeNick } : basePayload
          ).select(wishSelectColumns()).single(),
          12000,
          '저장'
        );
        if (res.error && wishNicknameColumnSupported && isMissingNicknameColErr(res.error)) {
          wishNicknameColumnSupported = false;
          res = await withTimeout(
            db.from('xmas_wishes').insert(basePayload).select(wishSelectColumns()).single(),
            12000,
            '저장'
          );
        }
        if (res.error) {
          const msg = String(res.error.message || '');
          if (/wait a few seconds/i.test(msg)) return { ok: false, error: '잠시 후 다시 적어 주세요.' };
          if (/maximum \d+ wishes|limit reached/i.test(msg)) return { ok: false, error: '서버 저장 한도에 도달했어요.' };
          return { ok: false, offline: true };
        }
        if (res.data) {
          latestOnlineWishes = [res.data, ...latestOnlineWishes.filter(x => x.client_id !== cid)];
          syncPublicLettersFromLatest();
          return { ok: true, row: enrichWishWithAuthor(res.data) };
        }
        return { ok: false, offline: true };
      } catch (_) {
        return { ok: false, offline: true };
      }
    },
    delAuxRow: async (cid, rowId) => {
      if (!db || !user) return false;
      try {
        suppressDeletedKey(cid);
        if (rowId) suppressDeletedKey(rowId);
        latestOnlineWishes = latestOnlineWishes.filter(w => w.client_id !== cid && String(w.id) !== String(rowId));
        const res = await db.from('xmas_wishes').delete()
          .eq('room_id', cfg.roomId).eq('user_id', user.id).eq('client_id', String(cid));
        return !res.error;
      } catch (_) {
        return false;
      }
    }
  });

  function sanitizeWishForDb(text) {
    if (window.__XMAS_WISH_HELPERS__?.sanitizeWishContent) {
      return window.__XMAS_WISH_HELPERS__.sanitizeWishContent(text, 45);
    }
    return Array.from(String(text || '').normalize('NFC').replace(/[\x01-\x1F\x7F]/g, ' ').replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '').replace(/[\s\u00A0\u3000]+/g, ' ').trim()).slice(0, 45).join('');
  }

  async function refreshWishes() {
    if (!db || !user) return;
    const seq = ++wishesFetchSeq;
    let roomRes = await withTimeout(
      db.from('xmas_wishes').select(wishSelectColumns())
        .eq('room_id', cfg.roomId).not('client_id', 'like', _auxPfx + '%')
        .order('created_at', { ascending: false }).limit(60),
      10000,
      '서신 목록 조회'
    );
    if (roomRes.error && wishNicknameColumnSupported && isMissingNicknameColErr(roomRes.error)) {
      wishNicknameColumnSupported = false;
      roomRes = await withTimeout(
        db.from('xmas_wishes').select(wishSelectColumns())
          .eq('room_id', cfg.roomId).not('client_id', 'like', _auxPfx + '%')
          .order('created_at', { ascending: false }).limit(60),
        10000,
        '서신 목록 조회'
      );
    }
    if (roomRes.error) throw roomRes.error;
    restReachable = true;
    const rawRoom = Array.isArray(roomRes.data) ? roomRes.data : [];
    let mineRows = rawRoom.filter(w => w.user_id === user.id);
    if (rawRoom.length >= 60) {
      const mineRes = await withTimeout(
        db.from('xmas_wishes').select(wishSelectColumns())
          .eq('room_id', cfg.roomId).eq('user_id', user.id).not('client_id', 'like', _auxPfx + '%')
          .order('created_at', { ascending: false }).limit(20),
        10000,
        '내 서신 조회'
      );
      if (!mineRes.error && Array.isArray(mineRes.data)) mineRows = mineRes.data;
    }
    if (seq < latestAppliedFetchSeq) return;
    latestAppliedFetchSeq = seq;
    pruneDeletedKeys();
    const now = Date.now();
    latestOnlineWishes = window.__XMAS_WISH_HELPERS__?.filterOutDeletedWishRows
      ? window.__XMAS_WISH_HELPERS__.filterOutDeletedWishRows(rawRoom, recentlyDeletedKeys, now)
      : rawRoom.filter(w => !(recentlyDeletedKeys.get(String(w.id)) > now) && !(w.client_id && recentlyDeletedKeys.get(String(w.client_id)) > now));
    const ownRows = window.__XMAS_WISH_HELPERS__?.filterOutDeletedWishRows
      ? window.__XMAS_WISH_HELPERS__.filterOutDeletedWishRows(mineRows, recentlyDeletedKeys, now)
      : mineRows.filter(w => !(recentlyDeletedKeys.get(String(w.id)) > now) && !(w.client_id && recentlyDeletedKeys.get(String(w.client_id)) > now));
    const seenMine = new Set();
    for (const w of ownRows) {
      if (w.client_id) {
        seenMine.add(w.client_id);
        recentConfirmedAt.delete(w.client_id);
        syncedRemote.set(w.client_id, {
          id: w.client_id,
          text: w.content,
          sealCol: normHouseCol(w.seal_color)
        });
      }
    }
    for (const id of [...syncedRemote.keys()]) {
      if (seenMine.has(id) || pending.has(id)) continue;
      const confirmedAt = recentConfirmedAt.get(id) || 0;
      if (confirmedAt && now - confirmedAt < 10000) continue;
      recentConfirmedAt.delete(id);
      syncedRemote.delete(id);
    }
    const otherPeopleWishes = enrichWishesWithAuthor(latestOnlineWishes.filter(w => !(user && w.user_id === user.id)));
    if (hasInitialWishLoad) {
      for (const w of otherPeopleWishes) {
        if (!seenWishIds.has(w.id)) {
          newWishBadges.set(w.id, now + 12000);
          showMessengerTicker(w);
        }
      }
    }
    seenWishIds.clear();
    for (const w of latestOnlineWishes) seenWishIds.add(w.id);
    hasInitialWishLoad = true;
    syncPublicLettersFromLatest();
    renderWishFeed();
    if (adminModal?.classList.contains('open')) syncAdminUI();
  }
  function syncComposeButton() {
    const btn = $('room-compose-btn');
    if (!btn) return;
    if (configured && connected && !isAdmin && amIBanned) {
      btn.disabled = true;
      btn.textContent = '⛔ 서신 작성이 제한되어 있습니다';
    } else if (configured && connected && !isAdmin && roomWishesLocked) {
      btn.disabled = true;
      btn.textContent = '🔒 잠시 서신 작성이 잠겨 있어요';
    } else {
      btn.disabled = false;
      btn.textContent = '💌 나도 서신 띄우기';
    }
  }
  let dismissedAnnouncementText = '';
  const globalNoticeBanner = $('global-notice-banner');
  const globalNoticeText = $('global-notice-text');
  $('global-notice-close')?.addEventListener('click', () => {
    dismissedAnnouncementText = roomAnnouncement;
    if (globalNoticeBanner) globalNoticeBanner.hidden = true;
  });
  function renderAnnouncementUI(msg) {
    const clean = String(msg || '').trim();
    const bar = $('room-announcement-bar');
    if (bar) {
      if (clean) { bar.textContent = '📢 ' + clean; bar.hidden = false; }
      else { bar.hidden = true; bar.textContent = ''; }
    }
    if (globalNoticeBanner && globalNoticeText) {
      if (clean && clean !== dismissedAnnouncementText) {
        globalNoticeText.textContent = clean;
        globalNoticeBanner.hidden = false;
      } else {
        globalNoticeBanner.hidden = true;
      }
    }
    const cnt = $('adm-ann-count');
    if (cnt) cnt.textContent = `${clean.length} / 80`;
  }
  function applyRoomControls(row) {
    if (!row) return;
    if (typeof row.wishes_locked === 'boolean') roomWishesLocked = row.wishes_locked;
    if (typeof row.announcement === 'string') {
      const nextAnn = row.announcement.trim();
      if (nextAnn !== roomAnnouncement) dismissedAnnouncementText = '';
      roomAnnouncement = nextAnn;
      renderAnnouncementUI(roomAnnouncement);
      lastAnnouncementShown = roomAnnouncement;
    }
    syncComposeButton();
    const lockBtn = $('adm-act-lock-wishes');
    if (lockBtn) lockBtn.textContent = roomWishesLocked ? '🔒 서신 잠김' : '🔓 서신 열림';
    const annInput = $('adm-announcement-input');
    if (annInput && document.activeElement !== annInput && typeof row.announcement === 'string') {
      annInput.value = roomAnnouncement;
    }
  }
  async function checkMyBanStatus() {
    if (!db || !user) return;
    try {
      const { data, error } = await withTimeout(db.rpc('xmas_am_i_banned'), 8000, '차단 상태 조회');
      if (!error) amIBanned = data === true;
    } catch (_) {}
    syncComposeButton();
  }
  async function syncFinale(row) {
    if (!row) return;
    if (!row.finale_started_at || !row.finale_ends_at) {
      if (lastRoomStartedAt !== null) {
        lastRoomStartedAt = null;
        window.christmasWorld?.syncFinaleState({ startedAt: 0, endsAt: 0, isPublic: true });
      }
      return;
    }
    const startedAt = Date.parse(row.finale_started_at), endsAt = Date.parse(row.finale_ends_at);
    if (!Number.isFinite(startedAt) || !Number.isFinite(endsAt)) return;
    if (endsAt <= Date.now()) { lastRoomStartedAt = null; return; }
    if (lastRoomStartedAt !== null && startedAt <= lastRoomStartedAt) return;
    lastRoomStartedAt = startedAt;
    window.christmasWorld?.syncFinaleState({ startedAt, endsAt, isPublic: true });
  }
  async function refreshRoom() {
    const { data, error } = await withTimeout(
      db.from('xmas_rooms').select('finale_started_at,finale_ends_at,wishes_locked,announcement').eq('id', cfg.roomId).single(),
      10000,
      '방 상태 조회'
    );
    if (error) throw error;
    await syncFinale(data);
    applyRoomControls(data);
  }
  let finaleBusy = false;
  async function startRoomFinale() {
    if (finaleBusy) return false;
    if (!connected || !db) { setStatus('광장 연결 후 이용할 수 있어요.'); return false; }
    if (!isAdmin) { setStatus('공용 피날레는 관리자만 시작할 수 있어요.'); return false; }
    finaleBusy = true;
    try {
      const { data, error } = await db.rpc('xmas_start_finale');
      if (error) { showError(error); return false; }
      await syncFinale(data);
      return true;
    } catch (e) {
      showError(e);
      return false;
    } finally { finaleBusy = false; }
  }
  function syncPlazaAndWishes() {
    return Promise.all([refreshRoom(), refreshWishes()]).then(() => flushPendingWishes());
  }

  let lastResumeSyncAt = 0;
  function resumeRoomSync() {
    if (!configured || realtimeBlocked) return;
    const now = Date.now();
    if (now - lastResumeSyncAt < 800) return;
    lastResumeSyncAt = now;
    if (!db || !user) {
      if (window.supabase?.createClient && !connectInFlight) {
        connectRetryCount = 0;
        connect().catch(err => { showError(err); scheduleConnectRetry(err); });
      }
      return;
    }
    Promise.allSettled([refreshRoom(), refreshWishes(), checkMyBanStatus()])
      .then(() => flushPendingWishes({ onlyUnfailed: true }))
      .catch(() => {});
  }
  plazaScope.on(document, 'visibilitychange', () => {
    if (!document.hidden) resumeRoomSync();
  });
  plazaScope.on(window, 'pageshow', (e) => {
    if (e.persisted || !document.hidden) resumeRoomSync();
  });
  plazaScope.on(window, 'focus', () => {
    if (!document.hidden) resumeRoomSync();
  });
  plazaScope.on(window, 'online', () => {
    connectRetryCount = 0;
    resumeRoomSync();
  });

  function computeLocalDiff(wishesArr) {
    if (window.__XMAS_WISH_HELPERS__?.computeWishDiff) {
      return window.__XMAS_WISH_HELPERS__.computeWishDiff(wishesArr, syncedRemote);
    }
    const current = new Map();
    for (const w of wishesArr) {
      if (!w?.id) continue;
      const text = sanitizeWishForDb(w.text);
      if (!text) continue;
      current.set(w.id, { id: w.id, text, sealCol: normHouseCol(w.sealCol) });
    }
    const added = [], updated = [], removedIds = [];
    for (const w of current.values()) {
      const prev = syncedRemote.get(w.id);
      if (!prev) added.push(w);
      else if (sanitizeWishForDb(prev.text) !== w.text || normHouseCol(prev.sealCol) !== w.sealCol) updated.push(w);
    }
    for (const id of syncedRemote.keys()) if (!current.has(id)) removedIds.push(id);
    return { added, updated, removedIds };
  }

  function getRemainingCooldownMs(uid) {
    if (!uid || isAdmin) return 0;
    const until = cooldownUntilByUid.get(String(uid)) || 0;
    return Math.max(0, until - Date.now());
  }
  function schedulePendingWishRetry(delayMs) {
    if (pendingRetryTimer) clearTimeout(pendingRetryTimer);
    pendingRetryTimer = setTimeout(() => {
      pendingRetryTimer = null;
      flushPendingWishes({ onlyUnfailed: true }).catch(() => {});
    }, Math.max(400, delayMs));
  }
  function isDeletedWhileInFlight(id) {
    if (!id) return false;
    pruneDeletedKeys();
    if (recentlyDeletedKeys.has(String(id))) return true;
    const snap = window.christmasWishes?.getSnapshot?.() || [];
    return !snap.some(item => item && item.id === id);
  }

  async function insertWishToRemote(w, retryCount = 0) {
    if (!w?.id || pending.has(w.id) || !db) return false;
    if (window.christmasWishes?.isSharedView?.()) return false;
    if (isDeletedWhileInFlight(w.id)) return false;
    const activeUser = await ensureAuthSession(false);
    if (!activeUser) return false;
    const safeContent = sanitizeWishForDb(w.text);
    const safeSeal = normHouseCol(w.sealCol);
    if (!safeContent) return false;
    const waitMs = getRemainingCooldownMs(activeUser.id);
    if (waitMs > 0) {
      const waitSec = Math.max(1, Math.ceil(waitMs / 1000));
      wishSyncRetryable.set(w.id, 'waiting');
      lastWishSyncErrors.set(w.id, `전송 대기 중 (${waitSec}초 후 자동 전송 · 참여자별 5초 간격)`);
      renderWishFeed();
      schedulePendingWishRetry(waitMs + 200);
      return false;
    }
    pending.add(w.id);
    pendingRetryMode.delete(w.id);
    let shouldRetry = false;
    let shouldRecoverAuth = false;
    try {
      const safeNick = sanitizeNicknameForDb(getCurrentMyNickname() || w.nickname || w.author || '');
      const basePayload = {
        room_id: cfg.roomId,
        user_id: activeUser.id,
        client_id: w.id,
        content: safeContent,
        seal_color: safeSeal
      };
      let res = await withTimeout(
        db.from('xmas_wishes').insert(
          wishNicknameColumnSupported ? { ...basePayload, nickname: safeNick } : basePayload
        ).select(wishSelectColumns()).single(),
        12000,
        '서신 저장'
      );
      if (res.error && wishNicknameColumnSupported && isMissingNicknameColErr(res.error)) {
        wishNicknameColumnSupported = false;
        res = await withTimeout(
          db.from('xmas_wishes').insert(basePayload).select(wishSelectColumns()).single(),
          12000,
          '서신 저장'
        );
      }
      const { data: insertedRow, error } = res;
      if (error) {
        if (String(error.code) === '23505') {
          restReachable = true;
          if (!isDeletedWhileInFlight(w.id)) {
            lastWishSyncErrors.delete(w.id);
            wishSyncRetryable.delete(w.id);
            syncedRemote.set(w.id, { id: w.id, text: safeContent, sealCol: safeSeal });
            recentConfirmedAt.set(w.id, Date.now());
          }
          renderWishFeed();
          return true;
        }
        const rawMsg = String(error.message || '');
        if (/wait a few seconds before posting/i.test(rawMsg)) {
          const secMatch = rawMsg.match(/\((\d+)s\)/i);
          const waitSec = secMatch ? Math.max(1, Number(secMatch[1])) : 5;
          cooldownUntilByUid.set(String(activeUser.id), Date.now() + waitSec * 1000 + 150);
          wishSyncRetryable.set(w.id, 'waiting');
          lastWishSyncErrors.set(w.id, `전송 대기 중 (${waitSec}초 후 자동 전송 · 참여자별 5초 간격)`);
          renderWishFeed();
          schedulePendingWishRetry(waitSec * 1000 + 300);
          return false;
        }
        if (retryCount < 1 && (isAuthErr(error) || isTransientNetErr(error))) {
          shouldRetry = true;
          shouldRecoverAuth = isAuthErr(error);
          return false;
        }
        wishSyncRetryable.set(w.id, 'failed');
        lastWishSyncErrors.set(w.id, explain(error));
        showError(error, { toast: true });
        renderWishFeed();
        return false;
      }
      restReachable = true;
      if (!isAdmin) cooldownUntilByUid.set(String(activeUser.id), Date.now() + 5200);

      if (isDeletedWhileInFlight(w.id)) {
        lastWishSyncErrors.delete(w.id);
        wishSyncRetryable.delete(w.id);
        if (insertedRow?.id) {
          db.from('xmas_wishes').delete().eq('id', insertedRow.id).eq('user_id', activeUser.id).then(() => {}).catch(() => {});
        }
        renderWishFeed();
        return false;
      }
      lastWishSyncErrors.delete(w.id);
      wishSyncRetryable.delete(w.id);
      syncedRemote.set(w.id, { id: w.id, text: safeContent, sealCol: safeSeal });
      recentConfirmedAt.set(w.id, Date.now());
      if (insertedRow && insertedRow.id) {
        const enrichedRow = (!insertedRow.nickname && safeNick) ? { ...insertedRow, nickname: safeNick } : insertedRow;
        seenWishIds.add(enrichedRow.id);
        latestOnlineWishes = [
          enrichedRow,
          ...latestOnlineWishes.filter(r => r && String(r.id) !== String(enrichedRow.id) && String(r.client_id) !== String(w.id))
        ].slice(0, 30);
      }
      renderWishFeed();
      return true;
    } catch (err) {
      if (retryCount < 1 && (isAuthErr(err) || isTransientNetErr(err))) {
        shouldRetry = true;
        shouldRecoverAuth = isAuthErr(err);
        return false;
      }
      wishSyncRetryable.set(w.id, 'failed');
      lastWishSyncErrors.set(w.id, explain(err));
      showError(err, { toast: true });
      renderWishFeed();
      return false;
    } finally {
      pending.delete(w.id);
      if (shouldRetry && !isDeletedWhileInFlight(w.id)) {
        pendingRetryMode.set(w.id, shouldRecoverAuth ? 'auth' : 'net');
        wishSyncRetryable.set(w.id, 'waiting');
        lastWishSyncErrors.set(w.id, '전송 대기 중 (재시도 중...)');
        renderWishFeed();
      }
    }
  }

  async function insertWishWithRetry(w) {
    const ok = await insertWishToRemote(w, 0);
    if (ok) return true;
    const mode = pendingRetryMode.get(w.id);
    pendingRetryMode.delete(w.id);
    if (mode && !isDeletedWhileInFlight(w.id)) {
      if (mode === 'auth') await ensureAuthSession(true);
      await new Promise(r => setTimeout(r, 450));
      return insertWishToRemote(w, 1);
    }
    return false;
  }

  function pickEligibleAdded(added, onlyUnfailed) {
    const list = onlyUnfailed
      ? added.filter(w => wishSyncRetryable.get(w.id) !== 'failed')
      : added;

    return [...list].reverse();
  }

  async function flushPendingWishes(opts = {}) {
    if (!canUseWishApi()) return;
    if (window.christmasWishes?.isSharedView?.()) return;
    if (!isAdmin && (amIBanned || roomWishesLocked)) return;
    wishSyncQueue = wishSyncQueue.then(async () => {
      if (!canUseWishApi() || window.christmasWishes?.isSharedView?.()) return;
      if (!isAdmin && (amIBanned || roomWishesLocked)) return;
      const freshSnap = window.christmasWishes?.getSnapshot() || [];
      const { added } = computeLocalDiff(freshSnap);
      if (!added.length) return;
      if (!opts.onlyUnfailed) {
        for (const w of added) {
          lastWishSyncErrors.delete(w.id);
          wishSyncRetryable.delete(w.id);
        }
      }
      const candidates = pickEligibleAdded(added, Boolean(opts.onlyUnfailed));
      if (!candidates.length) return;
      let didWrite = false;
      let remainingWaiting = 0;
      for (let i = 0; i < candidates.length; i++) {
        const target = candidates[i];
        const ok = await insertWishWithRetry(target);
        if (ok) {
          didWrite = true;
          remainingWaiting = candidates.length - i - 1;
          break;
        }

        if (wishSyncRetryable.get(target.id) === 'waiting') break;

      }
      if (didWrite) {
        scheduleRealtimeWishRefresh(350);
        if (remainingWaiting > 0) schedulePendingWishRetry(5350);
      }
    }).catch(e => showError(e, { toast: true }));
    return wishSyncQueue;
  }

  plazaScope.on(window, 'christmas:wishes-changed', e => {
    const immediateSnap = e.detail?.wishes || [];
    const skipRemote = Boolean(e.detail?.skipRemote || window.christmasWishes?.isSharedView?.());

    if (!skipRemote && canUseWishApi()) {
      const immediateDiff = computeLocalDiff(immediateSnap);
      if (immediateDiff.removedIds.length > 0) {
        for (const id of immediateDiff.removedIds) {
          suppressDeletedKey(id);
          lastWishSyncErrors.delete(id);
          wishSyncRetryable.delete(id);
          pendingRetryMode.delete(id);
          syncedRemote.delete(id);
          recentConfirmedAt.delete(id);
        }
        latestOnlineWishes = latestOnlineWishes.filter(r => r && !(r.client_id && immediateDiff.removedIds.includes(r.client_id)));
        syncPublicLettersFromLatest();
        renderWishFeed();
        ensureAuthSession().then(async activeUser => {
          if (!activeUser) return;
          for (const id of immediateDiff.removedIds) {
            try {
              const { error } = await withTimeout(
                db.from('xmas_wishes').delete().eq('room_id', cfg.roomId).eq('user_id', activeUser.id).eq('client_id', id),
                10000,
                '서신 삭제'
              );
              if (error) showError(error, { toast: true });
            } catch (err) { showError(err, { toast: true }); }
          }
          scheduleRealtimeWishRefresh(300);
        }).catch(err => showError(err, { toast: true }));
      } else {
        renderWishFeed();
      }
    } else {
      renderWishFeed();
    }
    if (skipRemote) return;
    wishSyncQueue = wishSyncQueue.then(async () => {
      if (!canUseWishApi() || window.christmasWishes?.isSharedView?.()) return;

      const freshSnap = window.christmasWishes?.getSnapshot() || [];
      const { added, updated } = computeLocalDiff(freshSnap);
      let didWrite = false;

      const ordered = pickEligibleAdded(added.filter(w => !lastWishSyncErrors.has(w.id)), true);
      if (ordered.length > 0) {
        let remainingWaiting = 0;
        for (let i = 0; i < ordered.length; i++) {
          if (await insertWishWithRetry(ordered[i])) {
            didWrite = true;
            remainingWaiting = ordered.length - i - 1;
            break;
          }
          if (wishSyncRetryable.get(ordered[i].id) === 'waiting') break;
        }
        if (remainingWaiting > 0) schedulePendingWishRetry(5350);
      }
      if (updated.length > 0) {
        const activeUser = await ensureAuthSession();
        if (!activeUser) {
          renderWishFeed();
          return;
        }
        for (const w of updated) {
          if (!w.id || pending.has(w.id) || isDeletedWhileInFlight(w.id)) continue;
          const safeContent = sanitizeWishForDb(w.text);
          const safeSeal = normHouseCol(w.sealCol);
          if (!safeContent) continue;
          pending.add(w.id);
          try {
            const safeNick = sanitizeNicknameForDb(getCurrentMyNickname() || w.nickname || w.author || '');
            const baseUpd = { content: safeContent, seal_color: safeSeal };
            let upd = await withTimeout(
              db.from('xmas_wishes')
                .update(wishNicknameColumnSupported && safeNick ? { ...baseUpd, nickname: safeNick } : baseUpd)
                .eq('room_id', cfg.roomId)
                .eq('user_id', activeUser.id)
                .eq('client_id', w.id)
                .select(wishSelectColumns()),
              12000,
              '서신 수정'
            );
            if (upd.error && wishNicknameColumnSupported && isMissingNicknameColErr(upd.error)) {
              wishNicknameColumnSupported = false;
              upd = await withTimeout(
                db.from('xmas_wishes')
                  .update(baseUpd)
                  .eq('room_id', cfg.roomId)
                  .eq('user_id', activeUser.id)
                  .eq('client_id', w.id)
                  .select(wishSelectColumns()),
                12000,
                '서신 수정'
              );
            }
            if (upd.error) {
              wishSyncRetryable.set(w.id, 'failed');
              lastWishSyncErrors.set(w.id, explain(upd.error));
              showError(upd.error, { toast: true });
            } else if (Array.isArray(upd.data) && upd.data.length > 0) {
              didWrite = true;
              restReachable = true;
              const rawRow = upd.data[0];
              const row = (!rawRow.nickname && safeNick) ? { ...rawRow, nickname: safeNick } : rawRow;
              lastWishSyncErrors.delete(w.id);
              wishSyncRetryable.delete(w.id);
              syncedRemote.set(w.id, { id: w.id, text: safeContent, sealCol: safeSeal });
              latestOnlineWishes = latestOnlineWishes.map(r => (r && String(r.client_id) === String(w.id) ? row : r));
              renderWishFeed();
            }
          } catch (err) {
            wishSyncRetryable.set(w.id, 'failed');
            lastWishSyncErrors.set(w.id, explain(err));
            showError(err, { toast: true });
          } finally {
            pending.delete(w.id);
          }
        }
      }
      if (didWrite) scheduleRealtimeWishRefresh(350);
    }).catch(err => showError(err, { toast: true }));
  });

  function scheduleConnectRetry(err) {
    if (realtimeBlocked || !configured || connectRetryTimer) return;
    if (connectRetryCount >= 4) {
      logDiag('자동 재연결', '중단', '최대 재시도 4회 초과');
      return;
    }
    const delays = [2000, 5000, 12000, 25000];
    const delay = delays[Math.min(connectRetryCount, delays.length - 1)];
    connectRetryCount++;
    logDiag('자동 재연결', '예약', `${delay}ms 후 (${connectRetryCount}/4) · ${String(err?.message || err || '').slice(0, 60)}`);
    connectRetryTimer = setTimeout(() => {
      connectRetryTimer = null;
      if (!user && window.supabase?.createClient) {
        connect().catch(nextErr => {
          showError(nextErr);
          scheduleConnectRetry(nextErr);
        });
      }
    }, delay);
  }

  async function connect() {
    if (realtimeBlocked) return;
    if (connectInFlight) return connectInFlight;
    connectInFlight = (async () => {
      if (!window.supabase?.createClient) throw new Error('Supabase SDK를 불러오지 못했습니다.');
      if (!db) {
        logDiag('SDK', '로드됨');
        db = window.supabase.createClient(cfg.url, cfg.publishableKey, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: false,
            storage: createSafeAuthStorage()
          }
        });
      }

      let activeSession = null;
      try {
        const sessRes = await withTimeout(db.auth.getSession(), 6000, '로컬 세션 확인');
        activeSession = sessRes?.data?.session || null;
      } catch (sessErr) {
        logDiag('로컬 세션 확인', '실패', describeError(sessErr));
      }
      if (activeSession?.user) {
        user = activeSession.user;
        cachedSessionExpMs = activeSession.expires_at ? activeSession.expires_at * 1000 : (Date.now() + 10 * 60 * 1000);
        applySessionRealtimeAuth(activeSession);

        const expMs = activeSession.expires_at ? activeSession.expires_at * 1000 : 0;
        if (expMs && expMs < Date.now() + 60000) {
          await ensureAuthSession(false);
        }
      } else {
        let getUserErr = null;
        try {
          const result = await withTimeout(db.auth.getUser(), 9000, '인증 확인');
          if (result?.data?.user) user = result.data.user;
          else if (result?.error) getUserErr = result.error;
        } catch (err) {
          getUserErr = err;
          logDiag('인증 확인', '시간초과/실패', describeError(err));
        }
        if (!user && (!getUserErr || isAuthErr(getUserErr))) {
          const signed = await withTimeout(db.auth.signInAnonymously(), 10000, '익명 로그인');
          if (signed.error) throw signed.error;
          user = signed.data?.user || null;
          if (signed.data?.session) {
            cachedSessionExpMs = signed.data.session.expires_at ? signed.data.session.expires_at * 1000 : (Date.now() + 10 * 60 * 1000);
            applySessionRealtimeAuth(signed.data.session);
          }
          if (!user) {
            const retryRes = await withTimeout(db.auth.getUser(), 9000, '인증 확인');
            if (retryRes.error) throw retryRes.error;
            user = retryRes.data.user;
          }
        } else if (!user && getUserErr) {
          throw getUserErr;
        }
      }
      if (!user) throw new Error('익명 인증을 활성화해 주세요.');
      connectRetryCount = 0;
      if (connectRetryTimer) { clearTimeout(connectRetryTimer); connectRetryTimer = null; }
      try {
        const adminCheck = await withTimeout(db.rpc('xmas_is_admin'), 6000, '권한 확인');
        isAdmin = !adminCheck.error && adminCheck.data === true;
      } catch (_) { isAdmin = false; }
      syncAdminUI();
      logDiag('익명 인증', '정상', `uid=${String(user.id).slice(0, 8)}`);

      Promise.allSettled([refreshRoom(), refreshWishes(), checkMyBanStatus()])
        .then(() => flushPendingWishes({ onlyUnfailed: true }))
        .catch(() => {});
      if (channel && db.removeChannel) {
        try { db.removeChannel(channel); } catch (_) {}
        channel = null;
      }
      channel = db.channel('xmas-square-48', { config: { presence: { key: tabKey } } })
        .on('presence', { event: 'sync' }, () => renderPresence())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'xmas_wishes', filter: `room_id=eq.${cfg.roomId}` }, () => scheduleRealtimeWishRefresh(220))
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'xmas_rooms', filter: `id=eq.${cfg.roomId}` }, p => { syncFinale(p.new); applyRoomControls(p.new); })
        .subscribe(async state => {
          if (state === 'SUBSCRIBED') {
            connected = true; logDiag('Realtime', 'SUBSCRIBED');
            window.dispatchEvent(new CustomEvent('christmas:room-connection', { detail: { connected: true } }));
            setStatus('✨ 광장과 연결됐어요. 띄운 서신은 함께 나누어 봅니다.');
            if (joined) {
              try {
                const check = await withTimeout(db.rpc('xmas_validate_nickname', { p_name: nickname }), 8000, '닉네임 재확인');
                if (!check.error && check.data === true) await withTimeout(channel.track({ nickname, session: tabKey, uid: user?.id || '' }), 8000, 'Presence 재등록');
                else { joined = false; setStatus('닉네임 확인이 필요해 다시 입장해 주세요.'); }
              } catch (err) {
                joined = false;
                logDiag('재입장 검증', '실패', describeError(err));
                setStatus('닉네임 재확인에 실패했어요. 다시 입장해 주세요.');
              }
            }
            renderPresence();
            Promise.all([refreshRoom(), refreshWishes(), checkMyBanStatus()])
              .then(() => flushPendingWishes({ onlyUnfailed: true }))
              .catch(showError);
          } else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT' || state === 'CLOSED') {
            connected = false;
            window.dispatchEvent(new CustomEvent('christmas:room-connection', { detail: { connected: false } }));
            renderPresence(); renderWishFeed(); logDiag('Realtime', state);
            setStatus(restReachable ? '실시간 알림을 다시 연결 중이에요. 서신 저장은 정상 동작합니다.' : '광장과 잠시 멀어졌어요. 다시 연결하고 있어요.');
          }
        });
    })();
    try {
      return await connectInFlight;
    } finally {
      connectInFlight = null;
    }
  }

  const adminModal = $('admin-modal'), adminOpenBtn = $('room-admin-open');
  const adminLoginView = $('admin-login-view'), adminPanelView = $('admin-panel-view');
  const adminLoginMsg = $('admin-login-msg'), adminPanelMsg = $('admin-panel-msg');
  let selectedAdminUid = '';
  let adminActiveTab = 'ops';
  function getAdminDirectoryEntries() {
    const dir = window.__XMAS_ADMIN_DIR__;
    if (dir?.mergeParticipantDirectory) return dir.mergeParticipantDirectory(presencePeople, latestOnlineWishes);
    return presencePeople.map(p => ({ nickname: p.nickname || '익명 손님', uid: p.uid || '', session: p.session || '', online: true, choseong: '' }));
  }
  function renderAdminUserDirectory() {
    const listEl = $('adm-user-list');
    const countEl = $('adm-dir-count');
    if (!listEl) return;
    const dir = window.__XMAS_ADMIN_DIR__;
    const query = String($('adm-user-search')?.value || '');
    const allItems = getAdminDirectoryEntries();
    const items = dir?.filterParticipants ? dir.filterParticipants(allItems, query) : allItems;
    if (countEl) countEl.textContent = `${items.length}명 표시`;
    listEl.replaceChildren();
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'adm-user-empty';
      empty.textContent = query.trim() ? '일치하는 접속자/작성자가 없습니다.' : '표시할 접속자·작성자가 없습니다.';
      listEl.append(empty);
      return;
    }
    for (const item of items.slice(0, 24)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'adm-user-item' + (selectedAdminUid && item.uid === selectedAdminUid ? ' selected' : '');
      const main = document.createElement('span');
      main.className = 'adm-user-main';
      const dot = document.createElement('span');
      dot.className = 'adm-user-dot' + (item.online ? '' : ' offline');
      const nick = document.createElement('span');
      nick.className = 'adm-user-nick';
      nick.textContent = item.nickname;
      main.append(dot, nick);
      const uidBadge = document.createElement('span');
      uidBadge.className = 'adm-user-uid';
      uidBadge.textContent = dir?.formatShortUuid ? dir.formatShortUuid(item.uid) : (item.uid ? item.uid.slice(0, 8) : '미연결');
      uidBadge.title = item.uid || 'UUID 미수신';
      btn.append(main, uidBadge);
      btn.addEventListener('click', () => {
        selectedAdminUid = item.uid || '';
        const uidInput = $('adm-ban-uid');
        if (uidInput) uidInput.value = item.uid || item.nickname;
        const bar = $('adm-selected-bar'), lbl = $('adm-selected-label');
        if (bar && lbl) {
          lbl.textContent = item.uid ? `선택: ${item.nickname} (${item.uid.slice(0, 8)}…)` : `선택: ${item.nickname} (UUID 없음)`;
          bar.hidden = false;
        }
        if (adminPanelMsg) adminPanelMsg.textContent = item.uid ? `🎯 ${item.nickname} 선택됨 · UUID 입력 완료` : '⚠️ 해당 접속자는 UUID 정보가 없습니다.';
        renderAdminUserDirectory();
      });
      listEl.append(btn);
    }
  }
  function setAdminTab(tabName) {
    adminActiveTab = tabName === 'qa' ? 'qa' : 'ops';
    document.querySelectorAll('#admin-modal .adm-tab[data-adm-tab]').forEach(btn => {
      const active = btn.dataset.admTab === adminActiveTab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    const opsPane = $('adm-pane-ops'), qaPane = $('adm-pane-qa');
    if (opsPane) opsPane.hidden = adminActiveTab !== 'ops';
    if (qaPane) qaPane.hidden = adminActiveTab !== 'qa';
  }
  document.querySelectorAll('#admin-modal .adm-tab[data-adm-tab]').forEach(btn => {
    btn.addEventListener('click', () => setAdminTab(btn.dataset.admTab));
  });
  $('adm-user-search')?.addEventListener('input', renderAdminUserDirectory);
  $('adm-announcement-input')?.addEventListener('input', e => {
    const cnt = $('adm-ann-count');
    if (cnt) cnt.textContent = `${String(e.target?.value || '').length} / 80`;
  });
  $('adm-uid-copy')?.addEventListener('click', async () => {
    const uid = String($('adm-ban-uid')?.value || selectedAdminUid || '').trim();
    if (!uid) return;
    try {
      await navigator.clipboard.writeText(uid);
      if (adminPanelMsg) adminPanelMsg.textContent = 'UUID를 클립보드에 복사했습니다.';
    } catch (_) {
      if (adminPanelMsg) adminPanelMsg.textContent = '복사 실패 · 입력란에서 직접 복사하세요.';
    }
  });
  function syncAdminUI() {
    if (adminOpenBtn) adminOpenBtn.classList.toggle('is-admin', isAdmin);
    if (adminLoginView && adminPanelView) {
      adminLoginView.hidden = isAdmin;
      adminLoginView.style.display = isAdmin ? 'none' : 'flex';
      adminPanelView.hidden = !isAdmin;
      adminPanelView.style.display = isAdmin ? 'flex' : 'none';
    }
    const admFooter = $('admin-panel-footer');
    if (admFooter) admFooter.hidden = !isAdmin;
    const connText = configured ? (connected ? '온라인' : '연결 중') : '개인모드';
    const sc = $('adm-stat-conn'), su = $('adm-stat-users'), sw = $('adm-stat-wishes');
    if (sc) sc.textContent = connText;
    const badge = $('adm-conn-badge');
    if (badge) { badge.textContent = connText; badge.classList.toggle('offline', !(configured && connected)); }
    if (su) su.textContent = `${presencePeople.length}명`;
    const isNy = isNySeasonActive();
    if (sw) {
      if (configured && connected) {
        const cnt = latestOnlineWishes.filter(w => !isAuxRec(w) && (isNy ? isNyWishRecord(w) : !isNyWishRecord(w))).length;
        sw.textContent = `${cnt}개`;
      } else {
        const cnt = (window.christmasWishes?.getSnapshot() || []).filter(w => !isAuxRec(w) && (isNy ? isNyWishRecord(w) : !isNyWishRecord(w))).length;
        sw.textContent = `${cnt}개`;
      }
    }
    const lockBtn = $('adm-act-lock-wishes');
    if (lockBtn) lockBtn.textContent = roomWishesLocked ? '🔒 서신 잠김' : '🔓 서신 열림';
    renderAdminUserDirectory();
    syncComposeButton();
  }
  function openAdminModal(initialTab) {
    if (!adminModal) return;
    if (panel) toggle(false);
    document.querySelectorAll('.parchment-modal.open').forEach(m => { if (m !== adminModal) m.classList.remove('open'); });
    syncAdminUI();
    if (initialTab) setAdminTab(initialTab);
    if (adminLoginMsg) adminLoginMsg.textContent = configured ? '' : '개인 모드에서는 관리자 인증이 비활성화되어 있습니다.';
    adminModal.classList.add('open');
    document.body.classList.add('modal-open');
  }
  function closeAdminModal() { adminModal?.classList.remove('open'); document.body.classList.remove('modal-open'); }
  window.__XMAS_OPEN_ADMIN_QA__ = () => {
    if (!isAdmin) return false;
    openAdminModal('qa');
    return true;
  };
  adminOpenBtn?.addEventListener('click', () => openAdminModal('ops'));
  $('admin-close-x')?.addEventListener('click', closeAdminModal);
  $('admin-close-login')?.addEventListener('click', closeAdminModal);
  $('admin-close-panel')?.addEventListener('click', closeAdminModal);
  let adminAuthBusy = false;
  async function restoreAnonSession() {
    if (!db) return null;
    try {
      await db.auth.signOut();
      const anon = await db.auth.signInAnonymously();
      if (anon.error) throw anon.error;
      user = anon.data?.user || null;
      cachedSessionExpMs = anon.data?.session?.expires_at ? anon.data.session.expires_at * 1000 : 0;
      syncedRemote.clear();
      recentConfirmedAt.clear();
      if (anon.data?.session?.access_token) db.realtime?.setAuth?.(anon.data.session.access_token);
      if (user) refreshWishes().catch(showError);
      return user;
    } catch (err) {
      user = null;
      cachedSessionExpMs = 0;
      logDiag('익명 세션 복구', '실패', describeError(err));
      return null;
    }
  }
  $('admin-login-btn')?.addEventListener('click', async () => {
    if (adminAuthBusy) return;
    if (!configured || !db) {
      if (adminLoginMsg) adminLoginMsg.textContent = 'Supabase 프로젝트 설정 후 로그인할 수 있습니다.';
      return;
    }
    const email = String($('admin-email')?.value || '').trim();
    const password = String($('admin-password')?.value || '');
    if (!email || !password) {
      if (adminLoginMsg) adminLoginMsg.textContent = '이메일과 비밀번호를 입력해 주세요.';
      return;
    }
    adminAuthBusy = true;
    if (adminLoginMsg) adminLoginMsg.textContent = '서버 권한 확인 중...';
    try {
      const sign = await db.auth.signInWithPassword({ email, password });
      if (sign.error) throw sign.error;
      user = sign.data.user;
      cachedSessionExpMs = sign.data?.session?.expires_at ? sign.data.session.expires_at * 1000 : 0;
      if (sign.data?.session?.access_token) db.realtime?.setAuth?.(sign.data.session.access_token);
      const check = await db.rpc('xmas_is_admin');
      if (check.error || check.data !== true) {
        isAdmin = false;
        await restoreAnonSession();
        syncAdminUI();
        renderWishFeed();
        if (adminLoginMsg) adminLoginMsg.textContent = '관리자 권한이 없는 계정입니다. (익명 세션 복구됨)';
        return;
      }
      isAdmin = true;
      if ($('admin-password')) $('admin-password').value = '';
      if (adminPanelMsg) adminPanelMsg.textContent = '관리자 인증 완료 · 실시간 제어 활성화';
      logDiag('관리자 인증', '성공', email);
      syncAdminUI();
      renderWishFeed();
    } catch (e) {
      isAdmin = false;
      await restoreAnonSession();
      syncAdminUI();
      if (adminLoginMsg) adminLoginMsg.textContent = '로그인 실패: ' + String(e?.message || e).slice(0, 80);
    } finally { adminAuthBusy = false; }
  });
  $('adm-act-finale')?.addEventListener('click', async () => {
    if (!isAdmin) return;
    if (!connected || !db) {
      if (adminPanelMsg) adminPanelMsg.textContent = '광장 연결 후 공용 피날레를 시작할 수 있습니다.';
      return;
    }
    const ok = await startRoomFinale();
    if (adminPanelMsg) adminPanelMsg.textContent = ok ? '공용 피날레(308초)를 시작했습니다.' : '공용 피날레 시작에 실패했습니다.';
    syncAdminUI();
  });
  $('adm-act-hidden-finale')?.addEventListener('click', () => {
    if (!isAdmin) return;
    window.christmasWorld?.startHiddenFinale?.();
    if (adminPanelMsg) adminPanelMsg.textContent = '✨ 히든 피날레(328초 · 히든 3막 포함) 실행 중';
    closeAdminModal();
  });
  document.querySelectorAll('#admin-modal .adm-qa-sec[data-sec]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!isAdmin) return;
      const s = Number(btn.dataset.sec || 0);
      window.christmasWorld?.jumpQaSeconds?.(s);
      if (adminPanelMsg) adminPanelMsg.textContent = s === 0 ? '실시간 모드로 복귀했습니다.' : `크리스마스 ${s}초 전 타임라인으로 이동했습니다.`;
    });
  });
  $('adm-qa-reset')?.addEventListener('click', () => {
    if (!isAdmin) return;
    window.christmasWorld?.resetQaState?.();
    if (adminPanelMsg) adminPanelMsg.textContent = '크리스마스 QA 모드 및 진행 연출을 초기화했습니다.';
  });
  const ensureNyMode = () => {
    if (window.NY2027_APP?.getSeason?.() !== 'ny2027') window.NY2027_APP?.setSeason?.('ny2027');
  };
  $('adm-ny-start')?.addEventListener('click', () => {
    if (!isAdmin) return;
    ensureNyMode();
    window.NY2027_APP?.startFinale?.();
    if (adminPanelMsg) adminPanelMsg.textContent = '🎆 2027 새해 5막 피날레(180초)를 시작했습니다.';
    closeAdminModal();
  });
  $('adm-ny-countdown')?.addEventListener('click', () => {
    if (!isAdmin) return;
    ensureNyMode();
    window.NY2027_APP?.jumpFinale?.(30);
    if (adminPanelMsg) adminPanelMsg.textContent = '⏱ 2027 새해 2막(10→1 카운트다운)으로 이동했습니다.';
    closeAdminModal();
  });
  $('adm-ny-drive')?.addEventListener('click', () => {
    if (!isAdmin) return;
    ensureNyMode();
    window.NY2027_APP?.stopFinale?.(true);
    window.NY2027_APP?.setDrive?.(true);
    if (adminPanelMsg) adminPanelMsg.textContent = '🚗 2027 새해 조수석 드라이빙 모드로 이동했습니다.';
    closeAdminModal();
  });
  $('adm-ny-stop')?.addEventListener('click', () => {
    if (!isAdmin) return;
    window.NY2027_APP?.stopFinale?.(false);
    if (adminPanelMsg) adminPanelMsg.textContent = '2027 새해 피날레를 중지했습니다.';
  });
  $('adm-ny-qa-prologue')?.addEventListener('click', () => {
    if (!isAdmin) return;
    ensureNyMode();
    window.NY2027_APP?.startPrologue?.(0);
    if (adminPanelMsg) adminPanelMsg.textContent = '2027 새해 3분 전 카운트다운 이벤트를 시작했습니다.';
  });
  document.querySelectorAll('#admin-modal .adm-ny-qa[data-ny-sec]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!isAdmin) return;
      ensureNyMode();
      const s = Number(btn.dataset.nySec || 0);
      window.NY2027_APP?.jumpFinale?.(s);
      if (adminPanelMsg) adminPanelMsg.textContent = `2027 새해 피날레 ${s}초 구간으로 이동했습니다.`;
    });
  });
  $('adm-ny-qa-drive')?.addEventListener('click', () => {
    if (!isAdmin) return;
    ensureNyMode();
    window.NY2027_APP?.stopPrologue?.(true);
    window.NY2027_APP?.stopFinale?.(true);
    window.NY2027_APP?.setDrive?.(true);
    if (adminPanelMsg) adminPanelMsg.textContent = '2027 드라이빙 모드 QA로 이동했습니다.';
  });
  $('adm-ny-qa-stop')?.addEventListener('click', () => {
    if (!isAdmin) return;
    window.NY2027_APP?.stopPrologue?.(true);
    window.NY2027_APP?.stopFinale?.(false);
    if (adminPanelMsg) adminPanelMsg.textContent = '2027 새해 피날레를 중지했습니다.';
  });
  $('adm-ny-qa-switch')?.addEventListener('click', () => {
    if (!isAdmin) return;
    ensureNyMode();
    if (adminPanelMsg) adminPanelMsg.textContent = '2027 Happy New Year 모드로 전환했습니다.';
  });
  $('adm-act-refresh')?.addEventListener('click', async () => {
    if (!isAdmin) return;
    if (!connected || !db) {
      if (adminPanelMsg) adminPanelMsg.textContent = '광장 연결 후 동기화할 수 있습니다.';
      return;
    }
    try {
      await syncPlazaAndWishes();
      if (adminPanelMsg) adminPanelMsg.textContent = '방 상태·서신 동기화 완료';
      syncAdminUI();
    } catch (e) {
      showError(e);
      if (adminPanelMsg) adminPanelMsg.textContent = '동기화 실패: ' + String(e?.message || e).slice(0, 60);
    }
  });
  $('adm-act-diag')?.addEventListener('click', async () => {
    if (!isAdmin) return;
    await runDiagnostics();
    if (adminPanelMsg) adminPanelMsg.textContent = '연결 진단 완료';
  });
  $('adm-act-copy')?.addEventListener('click', async () => {
    if (!isAdmin) return;
    try {
      await navigator.clipboard.writeText(diagLines.join('\n'));
      if (adminPanelMsg) adminPanelMsg.textContent = '진단 로그를 클립보드에 복사했습니다.';
    } catch (_) {
      if (adminPanelMsg) adminPanelMsg.textContent = '복사 실패 · 직접 선택해 주세요.';
    }
  });
  $('adm-act-logout')?.addEventListener('click', async () => {
    if (adminAuthBusy) return;
    adminAuthBusy = true;
    try {
      if (db) await restoreAnonSession();
    } finally { adminAuthBusy = false; }
    isAdmin = false;
    syncAdminUI();
    renderWishFeed();
    closeAdminModal();
  });

  $('adm-act-stop-finale')?.addEventListener('click', async () => {
    if (!isAdmin || !db) return;
    const { data, error } = await db.rpc('xmas_stop_finale');
    if (error) { if (adminPanelMsg) adminPanelMsg.textContent = '피날레 중지 실패: ' + String(error.message || error).slice(0, 60); return; }
    await syncFinale(data);
    if (adminPanelMsg) adminPanelMsg.textContent = '⏹ 공용 피날레를 중지했습니다.';
    syncAdminUI();
  });
  $('adm-act-lock-wishes')?.addEventListener('click', async () => {
    if (!isAdmin || !db) return;
    const nextLocked = !roomWishesLocked;
    const { data, error } = await db.rpc('xmas_set_room_controls', { p_wishes_locked: nextLocked });
    if (error) { if (adminPanelMsg) adminPanelMsg.textContent = '잠금 변경 실패: ' + String(error.message || error).slice(0, 60); return; }
    applyRoomControls(data);
    if (adminPanelMsg) adminPanelMsg.textContent = nextLocked ? '🔒 서신 작성을 잠갔습니다.' : '🔓 서신 작성을 열었습니다.';
    syncAdminUI();
  });
  $('adm-announcement-save')?.addEventListener('click', async () => {
    if (!isAdmin || !db) return;
    const msg = String($('adm-announcement-input')?.value || '').trim().slice(0, 80);
    const { data, error } = await db.rpc('xmas_set_room_controls', { p_announcement: msg });
    if (error) { if (adminPanelMsg) adminPanelMsg.textContent = '공지 저장 실패: ' + String(error.message || error).slice(0, 60); return; }
    applyRoomControls(data);
    if (adminPanelMsg) adminPanelMsg.textContent = msg ? '📢 공지 배너를 게시했습니다.' : '공지를 비웠습니다.';
  });
  $('adm-announcement-clear')?.addEventListener('click', async () => {
    if (!isAdmin || !db) return;
    const { data, error } = await db.rpc('xmas_set_room_controls', { p_announcement: '' });
    if (error) { if (adminPanelMsg) adminPanelMsg.textContent = '공지 해제 실패: ' + String(error.message || error).slice(0, 60); return; }
    if ($('adm-announcement-input')) $('adm-announcement-input').value = '';
    applyRoomControls(data);
    if (adminPanelMsg) adminPanelMsg.textContent = '공지를 비웠습니다.';
  });
  function resolveAdminBanInput() {
    const raw = String($('adm-ban-uid')?.value || '').trim();
    const dir = window.__XMAS_ADMIN_DIR__;
    if (dir?.resolveTargetUuid) return dir.resolveTargetUuid(raw, getAdminDirectoryEntries());
    return raw ? { uid: raw } : { uid: null, reason: '대상 UUID 또는 닉네임/초성을 입력하세요.' };
  }
  $('adm-ban-btn')?.addEventListener('click', async () => {
    if (!isAdmin || !db) return;
    const resolved = resolveAdminBanInput();
    if (!resolved.uid) { if (adminPanelMsg) adminPanelMsg.textContent = resolved.reason || '차단할 대상을 선택해 주세요.'; return; }
    if ($('adm-ban-uid')) $('adm-ban-uid').value = resolved.uid;
    const mins = Number($('adm-ban-min')?.value || 60);
    const { error } = await db.rpc('xmas_ban_user', { p_target_user: resolved.uid, p_minutes: mins, p_reason: '관리자 콘솔 조치' });
    if (error) { if (adminPanelMsg) adminPanelMsg.textContent = '차단 실패: ' + String(error.message || error).slice(0, 60); return; }
    if (adminPanelMsg) adminPanelMsg.textContent = `🛡️ 차단 완료 (${mins <= 0 ? '영구' : mins + '분'})`;
  });
  $('adm-unban-btn')?.addEventListener('click', async () => {
    if (!isAdmin || !db) return;
    const resolved = resolveAdminBanInput();
    if (!resolved.uid) { if (adminPanelMsg) adminPanelMsg.textContent = resolved.reason || '해제할 대상을 선택해 주세요.'; return; }
    if ($('adm-ban-uid')) $('adm-ban-uid').value = resolved.uid;
    const { error } = await db.rpc('xmas_unban_user', { p_target_user: resolved.uid });
    if (error) { if (adminPanelMsg) adminPanelMsg.textContent = '차단 해제 실패: ' + String(error.message || error).slice(0, 60); return; }
    if (adminPanelMsg) adminPanelMsg.textContent = '✅ 차단을 해제했습니다.';
  });
  $('adm-act-logs')?.addEventListener('click', async () => {
    if (!isAdmin || !db) return;
    const box = $('admin-logs-box');
    if (!box) return;
    if (!box.hidden) { box.hidden = true; if (adminPanelMsg) adminPanelMsg.textContent = '감사 로그를 접었습니다.'; return; }
    const { data, error } = await db.from('xmas_admin_logs').select('action,target_id,reason,created_at').order('created_at', { ascending: false }).limit(15);
    if (error) { if (adminPanelMsg) adminPanelMsg.textContent = '감사 로그 조회 실패: ' + String(error.message || error).slice(0, 60); return; }
    box.hidden = false;
    if (!data || !data.length) { box.textContent = '기록된 관리자 로그가 없습니다.'; return; }
    box.textContent = data.map(r => {
      const t = new Date(r.created_at).toLocaleTimeString('ko-KR');
      return `[${t}] ${r.action}${r.target_id ? ' · ' + String(r.target_id).slice(0, 8) : ''}${r.reason ? ' (' + r.reason + ')' : ''}`;
    }).join('\n');
    if (adminPanelMsg) adminPanelMsg.textContent = `📋 감사 로그 ${data.length}건 불러옴`;
  });
  if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
    window.__XMAS_ADMIN_PREVIEW__ = Object.freeze({
      openForPreview({ mockUsers = [], notice = '', tab = 'ops' } = {}) {
        isAdmin = true;
        if (Array.isArray(mockUsers) && mockUsers.length > 0) presencePeople = mockUsers;
        if (notice) {
          dismissedAnnouncementText = '';
          roomAnnouncement = notice;
          renderAnnouncementUI(notice);
        }
        openAdminModal(tab);
        return true;
      },
      setTab: setAdminTab,
      showNotice(msg) { dismissedAnnouncementText = ''; roomAnnouncement = msg; renderAnnouncementUI(msg); },
      close: closeAdminModal,
    });
  }
  syncAdminUI();

  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) plazaScope.dispose();
  });

  if (configured) {

    const cancelDeferredSdk = scheduleIdleTask(() => {
      if (document.querySelector('script[data-xmas-supabase-sdk="1"]')) return;
      const script = document.createElement('script');
      script.dataset.xmasSupabaseSdk = '1';
      script.async = true;
      script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.min.js';
      script.crossOrigin = 'anonymous';
      script.referrerPolicy = 'no-referrer';
      script.onload = () => connect().catch(err => { showError(err); scheduleConnectRetry(err); });
      script.onerror = () => { logDiag('SDK', '로드 실패', 'CDN 네트워크 또는 CSP 차단'); setStatus('잠시 광장에 연결할 수 없어요. 개인 모드로 계속 감상할 수 있습니다.'); };
      plazaScope.setTimeout(() => { if (!window.supabase?.createClient) logDiag('SDK', '10초 내 로드되지 않음', 'CDN 주소, CSP, 네트워크 확인'); }, 10000);
      document.head.append(script);
    }, 650);
    plazaScope.addCleanup(cancelDeferredSdk);
  }
})();