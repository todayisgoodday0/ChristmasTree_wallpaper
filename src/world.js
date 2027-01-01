import {
  verifyRtpSecret,
  encodeWishesCompact as encodeWishesCompactRaw,
  decodeWishesCompact as decodeWishesCompactRaw,
  hexToRgba,
  mixHexRgb,
  resolveCurrentActNumber,
  resolveFinalePhaseInfo,
} from './coreUtils.ts';
import { createLifecycleScope, debounce } from './adminUtils.ts';
import { fitWishTextLayout, normalizePreservingWhitespace } from './wishUtils.ts';
import { FestivalPyrotechnics } from './pyrotechnics.ts';
import { getR9Id, getR9Title, getR9ModeShort, getR9ModeFull, isR9Open, feedR9, drawR9Room, mountR9Panel } from './r9Room.ts';

(() => {
  'use strict';
  const worldScope = createLifecycleScope();
  if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function(x, y, w, h, r) {
      let rad = Array.isArray(r) ? (r[0] || 0) : (r || 0);
      rad = Math.min(rad, Math.abs(w) * 0.5, Math.abs(h) * 0.5);
      this.moveTo(x + rad, y);
      this.arcTo(x + w, y, x + w, y + h, rad);
      this.arcTo(x + w, y + h, x, y + h, rad);
      this.arcTo(x, y + h, x, y, rad);
      this.arcTo(x, y, x + w, y, rad);
      this.closePath();
    };
  }
  const $ = id => document.getElementById(id);
  const setBtnVal = (id, val) => {
    const el = $(id)?.querySelector('.m-val');
    if (el) el.textContent = val;
  };
  const todayEl = $('today-str'), clockEl = $('clock-str'), ddayEl = $('dday-pill'), merryEl = $('merry');
  const crystalTimerEl = $('crystal-timer'), ctValEl = $('ct-val'), bigSecEl = $('big-sec-cd'), countdownHmsEl = $('countdown-hms');
  const finaleHudEl = $('finale-hud'), fhTimeEl = $('fh-time'), fhStopEl = $('fh-stop'), fhProgFillEl = $('fh-prog-fill');
  const fhPhaseLabelEl = $('fh-phase-label'), fhSoundEl = $('fh-sound'), fhSaveEl = $('fh-save'), finaleBannerEl = $('finale-banner');
  const fhChips = Array.from(document.querySelectorAll('.fh-chip[data-jump]'));
  let lastHudSec = -1, lastHudPhase = '', lastLogoPct = -1, finaleHudFoldTimer = null, finaleBannerTimer = null;
  function showFinaleBanner(text, ms = 1650) {
    if (!finaleBannerEl || !text) return;
    finaleBannerEl.textContent = text;
    finaleBannerEl.classList.add('show');
    if (finaleBannerTimer) clearTimeout(finaleBannerTimer);
    finaleBannerTimer = setTimeout(() => {
      if (finaleBannerEl) finaleBannerEl.classList.remove('show');
      finaleBannerTimer = null;
    }, ms);
  }
  function clearFinaleBanner() {
    if (finaleBannerTimer) { clearTimeout(finaleBannerTimer); finaleBannerTimer = null; }
    if (finaleBannerEl) finaleBannerEl.classList.remove('show');
  }
  function setFinaleHudOpen(open) {
    if (!finaleHudEl) return;
    finaleHudEl.classList.toggle('open', Boolean(open));
    document.body.classList.toggle('finale-hud-open', Boolean(open));
  }
  function syncSoundHudButton() {
    if (!fhSoundEl || typeof sfxEnabled === 'undefined') return;
    fhSoundEl.classList.toggle('is-muted', !sfxEnabled);
    fhSoundEl.textContent = sfxEnabled ? '🔊 소리' : '🔇 음소거';
  }
  if (fhSaveEl) {
    fhSaveEl.addEventListener('click', e => {
      e.stopPropagation();
      const cta = $('postcard-cta-btn');
      if (cta) cta.classList.remove('show');
      if (typeof openPostcardStudio === 'function') openPostcardStudio('create', 'none');
    });
  }
  if (fhSoundEl) {
    fhSoundEl.addEventListener('click', e => {
      e.stopPropagation();
      if (typeof ensureAudio === 'function') ensureAudio();
      sfxEnabled = !sfxEnabled;
      syncSoundHudButton();
      const _sfxBtn = $('btn-sfx-toggle');
      if (_sfxBtn) {
        _sfxBtn.classList.toggle('active', sfxEnabled);
        _sfxBtn.textContent = `🔔 효과음 & 상호작용: ${sfxEnabled ? 'ON' : 'OFF'}`;
      }
      if (sfxEnabled && typeof playChime === 'function') playChime(880, 0.25, 0.055);
      wakeFinaleHud();
    });
  }
  function wakeFinaleHud() {
    if (!finaleHudEl || finaleTimer <= 0) return;
    setFinaleHudOpen(true);
    if (finaleHudFoldTimer) clearTimeout(finaleHudFoldTimer);
    finaleHudFoldTimer = setTimeout(() => {
      if (finaleTimer > 0) setFinaleHudOpen(false);
    }, 4500);
  }
  if (merryEl) {
    merryEl.addEventListener('click', e => {
      if (finaleTimer <= 0) return;
      e.stopPropagation();
      if (finaleHudEl.classList.contains('open')) {
        if (finaleHudFoldTimer) clearTimeout(finaleHudFoldTimer);
        setFinaleHudOpen(false);
      } else {
        wakeFinaleHud();
      }
    });
  }
  const uiWrapEl = $('ui-wrap');
  if (uiWrapEl) {
    uiWrapEl.addEventListener('click', e => {
      if (finaleTimer <= 0 || !finaleHudEl || finaleHudEl.classList.contains('open')) return;
      if (e.target === merryEl || merryEl?.contains(e.target)) return;
      e.stopPropagation();
      wakeFinaleHud();
    });
  }
  if (finaleHudEl) {
    finaleHudEl.addEventListener('pointerdown', e => { e.stopPropagation(); wakeFinaleHud(); });
    finaleHudEl.addEventListener('pointerenter', () => { if (finaleTimer > 0 && finaleHudEl.classList.contains('open')) wakeFinaleHud(); });
  }
  const menuToggle = $('menu-toggle'), topBar = $('top-bar'), toastEl = $('toast-msg');

  let isWhiteMode = false, autoDayNight = true, isSnowGlobe = false;
  let finaleTimer = 0, finaleStartEpoch = 0, finaleEndsEpoch = 0, lastTriggeredMidnightYear = -1, virtualOffsetMs = 0, lastCdSec = -1, qaModeRun = false;
  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const FINALE_DURATION = 308.0;
  const HIDDEN_ACT3_EXTRA = 20.0;
  let isPublicFinaleActive = false;
  let userShookSnowInPreShow = false;
  function isHiddenFinaleActive() {
    return Boolean(typeof rtpUnlocked !== 'undefined' && rtpUnlocked && !isPublicFinaleActive);
  }
  function getHiddenShift() { return isHiddenFinaleActive() ? HIDDEN_ACT3_EXTRA : 0.0; }
  function getFinaleDuration() { return FINALE_DURATION + getHiddenShift(); }
  let finaleWishQueue = [];
  function buildFinaleWishQueue() {
    const seen = new Set();
    const pool = [];
    const sanitize = window.__XMAS_WISH_HELPERS__?.sanitizeWishContent || (s => String(s ?? '').trim());
    const pushItem = (raw, isPub) => {
      if (!raw) return;
      const text = sanitize(raw.text || raw.wish || raw.content || '', 45);
      if (!text) return;
      const key = text.replace(/\s+/g, ' ').toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const rawNick = resolvePublicLetterAuthor(raw, !isPub);
      pool.push({
        text,
        sealCol: raw.sealCol || raw.seal_color || (isPub ? '#fde68a' : '#AE0001'),
        author: rawNick || (isPub ? '광장의 마법사' : '나의 서신'),
        isPublic: isPub
      });
    };
    const isNyId = (raw) => String(raw?.client_id || raw?.id || '').startsWith('ny2027-');
    if (Array.isArray(wishList)) wishList.forEach(w => { if (!isNyId(w)) pushItem(w, false); });
    if (Array.isArray(publicLetters)) publicLetters.forEach(p => { if (!isNyId(p)) pushItem(p, true); });
    const remoteAll = window.__XMAS_ROOM_STATE__?.getOnlineWishes?.();
    if (Array.isArray(remoteAll)) remoteAll.forEach(r => { if (!isNyId(r)) pushItem(r, true); });
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
    }
    finaleWishQueue = pool.slice(0, 20);
    return finaleWishQueue;
  }
  let toastTimer = null;
  function clearToast() {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    if (toastEl) toastEl.classList.remove('show');
  }
  function showToast(msg) {
    toastEl.textContent = msg; toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
  }
  window.christmasToast = showToast;
  function closeAllModals() {
    document.querySelectorAll('.parchment-modal').forEach(m => m.classList.remove('open', 'fly-seal', 'dust-out'));
    document.body.classList.remove('modal-open');
    try { window.scrollTo(0, 0); } catch (_) {}
  }

  let audioCtx = null, musicTimer = null, crackleTimer = null, chugTimer = null, noteStep = 0;
  let musicVol = 0, fireVol = 0, windVol = 0, trainVol = 0, bgmTrack = 0, sfxEnabled = true;
  let fireGain = null, windGain = null, sharedNoiseBuf = null, audioUnlocked = false;

  const bgmTracks = Object.freeze([
    {
      tempo: 420,
      melody: [523.25,659.25,783.99,659.25, 587.33,698.46,880.00,698.46, 466.16,587.33,783.99,587.33, 523.25,659.25,783.99,0,
               698.46,880.00,1046.50,880.00, 659.25,783.99,987.77,783.99, 587.33,698.46,880.00,659.25, 523.25,0,0,0],
      bass:   [174.61,0,0,0, 146.83,0,0,0, 116.54,0,0,0, 130.81,0,0,0,
               174.61,0,0,0, 130.81,0,0,0, 146.83,0,0,0, 130.81,0,0,0]
    },
    {
      tempo: 360,
      melody: [261.63,349.23,349.23,392,349.23,329.63,293.66,293.66,293.66,392,392,440,392,349.23,329.63,261.63,261.63,440,440,466.16,440,392,349.23,293.66,261.63,261.63,293.66,392,329.63,349.23,0,0],
      bass:   [174.61,0,0,0, 130.81,0,0,0, 146.83,0,0,0, 196.00,0,0,0, 174.61,0,0,0, 116.54,0,0,0, 130.81,0,0,0, 174.61,0,0,0]
    },
    {
      tempo: 520,
      melody: [392,440,392,329.63,0, 392,440,392,329.63,0, 587.33,587.33,493.88,0, 523.25,523.25,392,0,
               440,440,523.25,493.88,440, 392,440,392,329.63,0, 587.33,587.33,698.46,587.33,493.88,523.25,0,0],
      bass:   [130.81,0,0,0,0, 130.81,0,0,0,0, 196.00,0,0,0, 130.81,0,0,0,
               174.61,0,0,0,0, 130.81,0,0,0,0, 196.00,0,0,0,0, 130.81,0,0]
    }
  ]);

  function ensureAudio() {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const bufSize = audioCtx.sampleRate * 2;
      const noiseBuf = audioCtx.createBuffer(1, bufSize, audioCtx.sampleRate);
      sharedNoiseBuf = noiseBuf;
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;

      const fireSrc = audioCtx.createBufferSource();
      fireSrc.buffer = noiseBuf; fireSrc.loop = true;
      const fireFilter = audioCtx.createBiquadFilter();
      fireFilter.type = 'bandpass'; fireFilter.frequency.value = 720; fireFilter.Q.value = 1.4;
      fireGain = audioCtx.createGain(); fireGain.gain.value = 0;
      fireSrc.connect(fireFilter); fireFilter.connect(fireGain); fireGain.connect(audioCtx.destination);
      fireSrc.start();

      const windSrc = audioCtx.createBufferSource();
      windSrc.buffer = noiseBuf; windSrc.loop = true;
      const windFilter = audioCtx.createBiquadFilter();
      windFilter.type = 'lowpass'; windFilter.frequency.value = 340;
      const windLfo = audioCtx.createOscillator();
      windLfo.type = 'sine'; windLfo.frequency.value = 0.09;
      const windLfoGain = audioCtx.createGain();
      windLfoGain.gain.value = 165;
      windLfo.connect(windLfoGain); windLfoGain.connect(windFilter.frequency);
      windLfo.start();
      windGain = audioCtx.createGain(); windGain.gain.value = 0;
      windSrc.connect(windFilter); windFilter.connect(windGain); windGain.connect(audioCtx.destination);
      windSrc.start();
    }
    if (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted') audioCtx.resume();
    audioUnlocked = true;
  }

  function playMusicBoxNote(freq, dur = 0.85, vol = 0.07, isBass = false) {
    if (!freq || freq <= 0 || !audioCtx) return;
    try {
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
      osc.type = isBass ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(vol, now + (isBass ? 0.06 : 0.012));
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g); g.connect(audioCtx.destination);
      osc.start(now); osc.stop(now + dur);
      osc.onended = () => { osc.disconnect(); g.disconnect(); };
      if (!isBass) {
        const over = audioCtx.createOscillator(), og = audioCtx.createGain();
        over.type = 'sine'; over.frequency.setValueAtTime(freq * 2.0, now);
        og.gain.setValueAtTime(0.0001, now);
        og.gain.linearRampToValueAtTime(vol * 0.22, now + 0.008);
        og.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.45);
        over.connect(og); og.connect(audioCtx.destination);
        over.start(now); over.stop(now + dur * 0.45);
        over.onended = () => { over.disconnect(); og.disconnect(); };
      }
    } catch (_) {}
  }

  function playFireCrackle() {
    if (!audioCtx || !sharedNoiseBuf || fireVol <= 0) return;
    try {
      const now = audioCtx.currentTime;
      const srcN = audioCtx.createBufferSource();
      srcN.buffer = sharedNoiseBuf;
      const flt = audioCtx.createBiquadFilter();
      flt.type = 'bandpass'; flt.frequency.value = 1800 + Math.random() * 2400; flt.Q.value = 3.2;
      const g = audioCtx.createGain();
      const peak = fireVol * (0.04 + Math.random() * 0.08);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.035 + Math.random() * 0.045);
      srcN.connect(flt); flt.connect(g); g.connect(audioCtx.destination);
      srcN.start(now, Math.random() * 1.4, 0.09);
      srcN.onended = () => { srcN.disconnect(); flt.disconnect(); g.disconnect(); };
    } catch (_) {}
  }

  function playTrainChug() {
    if (!audioCtx || !sharedNoiseBuf || trainVol <= 0 || shapeIdx === 3) return;
    try {
      const now = audioCtx.currentTime;
      const povBoost = (cam3DActive && camViewIdx === 3) ? 1.45 : 0.78;
      const srcN = audioCtx.createBufferSource();
      srcN.buffer = sharedNoiseBuf;
      const flt = audioCtx.createBiquadFilter();
      flt.type = 'bandpass'; flt.frequency.value = 520 + Math.random() * 160; flt.Q.value = 1.6;
      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(trainVol * 0.048 * povBoost, now + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      srcN.connect(flt); flt.connect(g); g.connect(audioCtx.destination);
      srcN.start(now, Math.random() * 1.2, 0.16);
      srcN.onended = () => { srcN.disconnect(); flt.disconnect(); g.disconnect(); };
      if (Math.random() < 0.14) playMusicBoxNote(2093 + Math.random() * 520, 0.28, trainVol * 0.012, false);
    } catch (_) {}
  }

  function playSnowWhoosh() {
    if (!sfxEnabled || !audioUnlocked || !audioCtx || !sharedNoiseBuf) return;
    try {
      const now = audioCtx.currentTime;
      const srcN = audioCtx.createBufferSource();
      srcN.buffer = sharedNoiseBuf;
      const flt = audioCtx.createBiquadFilter();
      flt.type = 'highpass'; flt.frequency.setValueAtTime(1200, now);
      flt.frequency.exponentialRampToValueAtTime(2800, now + 0.26);
      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.028, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.30);
      srcN.connect(flt); flt.connect(g); g.connect(audioCtx.destination);
      srcN.start(now, Math.random() * 1.0, 0.32);
      srcN.onended = () => { srcN.disconnect(); flt.disconnect(); g.disconnect(); };
    } catch (_) {}
  }

  function playChime(freq, dur = 0.45, vol = 0.08, type = 'sine') {
    if (!sfxEnabled || !freq || freq <= 0) return;
    try {
      ensureAudio();
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
      osc.type = type; osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(vol, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now); osc.stop(now + dur);
      osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    } catch (_) {}
  }
  const pentaNotes = Object.freeze([523.25, 587.33, 659.25, 783.99, 880.00, 1046.50]);
  let pentaIdx = 0;
  function playPentaChime(vol = 0.042) {
    playChime(pentaNotes[pentaIdx++ % pentaNotes.length], 0.42, vol, 'sine');
  }
  function playFireworkSound(kind = 'burst') {
    if (!sfxEnabled || !audioUnlocked || !audioCtx || !sharedNoiseBuf) return;
    try {
      const now = audioCtx.currentTime;
      if (kind === 'launch') {
        const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(320, now);
        osc.frequency.exponentialRampToValueAtTime(980, now + 0.42);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.022, now + 0.08);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);
        osc.connect(g); g.connect(audioCtx.destination);
        osc.start(now); osc.stop(now + 0.46);
        osc.onended = () => { osc.disconnect(); g.disconnect(); };
      } else {
        const srcN = audioCtx.createBufferSource();
        srcN.buffer = sharedNoiseBuf;
        const flt = audioCtx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.setValueAtTime(kind === 'big' ? 210 : 340, now);
        flt.frequency.exponentialRampToValueAtTime(65, now + (kind === 'big' ? 0.65 : 0.4));
        const g = audioCtx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(kind === 'big' ? 0.11 : 0.065, now + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, now + (kind === 'big' ? 0.72 : 0.45));
        srcN.connect(flt); flt.connect(g); g.connect(audioCtx.destination);
        srcN.start(now); srcN.stop(now + 0.75);
        srcN.onended = () => { srcN.disconnect(); flt.disconnect(); g.disconnect(); };
      }
    } catch (_) {}
  }
  function playFantasyBell(notes, stepDelay = 0.11, dur = 1.15, vol = 0.075) {
    if (!sfxEnabled) return;
    try {
      ensureAudio();
      const now = audioCtx.currentTime;
      notes.forEach((freq, idx) => {
        if (!freq || freq <= 0) return;
        const start = now + idx * stepDelay;
        const osc1 = audioCtx.createOscillator(), g1 = audioCtx.createGain();
        osc1.type = 'sine'; osc1.frequency.setValueAtTime(freq, start);
        g1.gain.setValueAtTime(0.0001, start);
        g1.gain.linearRampToValueAtTime(vol, start + 0.015);
        g1.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        osc1.connect(g1); g1.connect(audioCtx.destination);
        osc1.start(start); osc1.stop(start + dur);
        osc1.onended = () => { osc1.disconnect(); g1.disconnect(); };

        const osc2 = audioCtx.createOscillator(), g2 = audioCtx.createGain();
        osc2.type = 'triangle'; osc2.frequency.setValueAtTime(freq * 2, start);
        g2.gain.setValueAtTime(0.0001, start);
        g2.gain.linearRampToValueAtTime(vol * 0.25, start + 0.01);
        g2.gain.exponentialRampToValueAtTime(0.0001, start + dur * 0.55);
        osc2.connect(g2); g2.connect(audioCtx.destination);
        osc2.start(start); osc2.stop(start + dur * 0.55);
        osc2.onended = () => { osc2.disconnect(); g2.disconnect(); };
      });
    } catch (_) {}
  }
  function playTrainWhistle() {
    if (!sfxEnabled) return;
    try {
      ensureAudio();
      const now = audioCtx.currentTime;
      [311.13, 392.00, 466.16].forEach(f => {
        const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
        osc.type = 'triangle'; osc.frequency.setValueAtTime(f, now);
        osc.frequency.linearRampToValueAtTime(f * 0.97, now + 0.85);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.055, now + 0.08);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
        osc.onended = () => { try { osc.disconnect(); gain.disconnect(); } catch (_) {} };
        osc.connect(gain); gain.connect(audioCtx.destination);
        osc.start(now); osc.stop(now + 0.95);
      });
    } catch (_) {}
  }

  function restartBgmTimer() {
    if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
    if (musicVol <= 0) return;
    const tr = bgmTracks[bgmTrack] || bgmTracks[0];
    musicTimer = setInterval(() => {
      const i = noteStep % tr.melody.length;
      playMusicBoxNote(tr.melody[i], 0.92, musicVol * 0.11, false);
      if (tr.bass[i] > 0) playMusicBoxNote(tr.bass[i], 1.55, musicVol * 0.055, true);
      noteStep++;
    }, tr.tempo);
  }

  function updateAsmrVolumes() {
    if (musicVol > 0 || fireVol > 0 || windVol > 0 || trainVol > 0) ensureAudio();
    restartBgmTimer();
    if (fireVol > 0 && !crackleTimer) {
      crackleTimer = setInterval(() => { if (Math.random() < 0.72) playFireCrackle(); }, 280);
    } else if (fireVol <= 0 && crackleTimer) {
      clearInterval(crackleTimer); crackleTimer = null;
    }
    if (trainVol > 0 && !chugTimer) {
      chugTimer = setInterval(() => { playTrainChug(); }, 340);
    } else if (trainVol <= 0 && chugTimer) {
      clearInterval(chugTimer); chugTimer = null;
    }
    if (audioCtx) {
      fireGain.gain.setTargetAtTime(fireVol * 0.08, audioCtx.currentTime, 0.1);
      windGain.gain.setTargetAtTime(windVol * 0.13, audioCtx.currentTime, 0.1);
    }
    const anyOn = musicVol > 0 || fireVol > 0 || windVol > 0 || trainVol > 0;
    $('btn-music').classList.toggle('active', anyOn);
    setBtnVal('btn-music', anyOn ? 'ON' : '설정 ›');
  }
  const wishList = [];

  const publicLetters = [];
  const publicLetterHits = [];
  const publicLetterModal = $('public-letter-overlay');
  const publicLetterClose = $('public-letter-close');
  let publicLetterReturnFocus = null;
  function closePublicLetter() {
    publicLetterModal.style.display = 'none';
    if (publicLetterReturnFocus?.focus) publicLetterReturnFocus.focus();
  }
  publicLetterClose.addEventListener('click', closePublicLetter);
  publicLetterModal.addEventListener('click', e => { if (e.target === publicLetterModal) closePublicLetter(); });
  const SEAL_ICON_MAP = Object.freeze({
    '#AE0001': '🦁',
    '#2A623D': '🐍',
    '#223164': '🦅',
    '#EEBA35': '🦡'
  });
  function resolvePublicLetterAuthor(letter, isMine = false) {
    if (!letter) return '';
    const direct = String(letter.author || letter.author_name || letter.nickname || '').trim();
    if (direct && direct !== '광장의 마법사' && direct !== '나의 서신') return direct;
    const roomState = window.__XMAS_ROOM_STATE__;
    if (roomState) {
      try {
        const resolved = String(roomState.resolveWishAuthor?.(letter, isMine) || '').trim();
        if (resolved) return resolved;
      } catch (_) {}
      if (letter.id) {
        try {
          const online = roomState.getOnlineWishes?.();
          if (Array.isArray(online)) {
            const match = online.find(r => r && String(r.id || '') === String(letter.id));
            if (match) {
              const matchedNick = String(match.author || match.author_name || match.nickname || roomState.resolveWishAuthor?.(match, isMine) || '').trim();
              if (matchedNick) return matchedNick;
            }
          }
        } catch (_) {}
      }
    }
    return '';
  }
  function openPublicLetter(letter) {
    if (!letter) return;
    publicLetterReturnFocus = document.activeElement;
    $('public-letter-text').textContent = letter.text || '';
    const titleEl = $('public-letter-title');
    if (titleEl) {
      const explicitTitle = String(letter.title || '').trim();
      if (explicitTitle && explicitTitle !== '💌 광장의 마법 서신') {
        titleEl.textContent = explicitTitle;
      } else {
        const author = resolvePublicLetterAuthor(letter, false);
        const icon = SEAL_ICON_MAP[normSealCol(letter.sealCol || letter.seal_color)] || '💌';
        titleEl.textContent = author ? `${icon} ${author}의 마법 서신` : `${icon} 광장의 마법 서신`;
      }
    }
    publicLetterModal.style.display = 'flex';
    publicLetterClose.focus();
  }
  const MAX_WISH_LEN = 45;
  function clampWishText(str) {
    return Array.from(String(str ?? '').trim()).slice(0, MAX_WISH_LEN).join('');
  }
  function clampWishLive(str) {
    return Array.from(String(str ?? '')).slice(0, MAX_WISH_LEN).join('');
  }
  function setPublicLetters(rows) {
    if (!Array.isArray(rows)) return;
    const prior = new Map(publicLetters.map(l => [l.id, l]));
    const unique = new Set();
    const next = [];
    for (const row of rows.slice(0, 30)) {
      const id = String(row?.id || '');
      if (!id || unique.has(id)) continue;
      const text = clampWishText(row.content || row.text || '');
      if (!text) continue;
      unique.add(id);
      const old = prior.get(id);
      const sealCol = normSealCol(row.seal_color || row.sealCol);
      const userId = String(row.user_id || row.userId || old?.user_id || '').trim();
      const author = String(resolvePublicLetterAuthor({ ...row, id, user_id: userId }, false) || old?.author || '').trim().slice(0, 16);
      next.push({ id, user_id: userId, text, sealCol, author, nickname: author,
        enteredAt: old?.enteredAt ?? performance.now(),
        seed: [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) });
    }
    publicLetters.splice(0, publicLetters.length, ...next);
    publicLetterHits.length = 0;
    window.dispatchEvent(new CustomEvent('christmas:public-letters-changed'));
  }
  window.christmasPublicLetters = Object.freeze({
    setWishes: setPublicLetters,
    getCount: () => publicLetters.length,
    openLetter: openPublicLetter
  });
  function findPublicLetterHit(x, y) {
    for (let i = publicLetterHits.length - 1; i >= 0; i--) {
      const h = publicLetterHits[i];
      if (x >= h.x - h.w / 2 - 8 && x <= h.x + h.w / 2 + 8 &&
          y >= h.y - h.h / 2 - 8 && y <= h.y + h.h / 2 + 8) return h.letter;
    }
    return null;
  }
  function drawPublicLetters(cosR, sinR, time) {
    publicLetterHits.length = 0;
    if (!publicLetters.length || finaleTimer > 0 || cam3DActive || isSnowGlobe || shapeIdx === CAROUSEL_SHAPE_IDX) return;
    const quality = getQuality();
    const maxVisible = W < 600 ? 4 : 6;
    const cap = quality === 'low' ? Math.min(maxVisible, 3) : maxVisible;
    const n = Math.min(cap, publicLetters.length);
    const page = Math.floor((Date.now() / 12000)) % Math.ceil(publicLetters.length / cap);
    const start = page * cap;
    const visible = publicLetters.slice(start, start + cap);
    const isClassicGiftStage = shapeIdx < 3 || shapeIdx === 4;
    const sp = getStageSpread();
    ctx.save();
    if (isClassicGiftStage) {

      const baseY = treeH / 2 + (shapeIdx === 4 ? 54 : 42);
      const safeGifts = (typeof gifts !== 'undefined' && Array.isArray(gifts) && gifts.length > 0) ? gifts : [];
      for (let i = 0; i < visible.length; i++) {
        const l = visible[i];
        const gAnchor = safeGifts.length ? safeGifts[i % safeGifts.length] : null;
        const baseAng = gAnchor ? gAnchor.angle + 0.34 : ((i / Math.max(1, n)) * Math.PI * 2 + 0.35);
        const dist = (gAnchor ? gAnchor.dist + 22 : 108) * sp * (shapeIdx === 4 ? 1.12 : 1.0);
        const p = projRaw(Math.cos(baseAng) * dist, baseY - 2, Math.sin(baseAng) * dist, cosR, sinR);
        if (p.sc <= 0 || p.z > treeCenterZ + 32) continue;
        const enter = Math.min(1, (performance.now() - l.enteredAt) / 700);
        const scale = Math.max(0.62, Math.min(1.08, p.sc)) * (0.72 + enter * 0.28);
        const cw = 26 * scale, ch = 19 * scale;
        const bob = reduceMotion ? 0 : Math.sin(time * 1.9 + i * 1.3) * 1.2;
        const px = p.x, py = p.y - ch * 0.42 + bob;
        if (px < -cw || px > W + cw || py < -ch || py > H + ch) continue;

        ctx.save();
        ctx.globalAlpha = 0.45 + enter * 0.55;

        ctx.fillStyle = 'rgba(0,0,0,0.34)';
        ctx.beginPath();
        ctx.ellipse(px, p.y + 1.5 * scale, cw * 0.58, 3.2 * scale, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.translate(px, py);
        ctx.rotate(((i % 2 === 0 ? -1 : 1) * 0.08) + (reduceMotion ? 0 : Math.sin(time * 1.2 + i) * 0.02));

        const cardG = ctx.createLinearGradient(0, -ch / 2, 0, ch / 2);
        cardG.addColorStop(0, '#fffdf6');
        cardG.addColorStop(1, '#ecd6a7');
        ctx.fillStyle = cardG;
        ctx.strokeStyle = 'rgba(180, 130, 56, 0.72)';
        ctx.lineWidth = Math.max(0.9, scale * 0.9);
        ctx.beginPath();
        ctx.roundRect(-cw / 2, -ch / 2, cw, ch, Math.max(2.5, 3 * scale));
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = 'rgba(120, 53, 15, 0.36)';
        ctx.lineWidth = Math.max(0.7, scale * 0.75);
        ctx.beginPath();
        ctx.moveTo(-cw / 2 + 1.5, -ch / 2 + 1.5);
        ctx.lineTo(0, ch * 0.05);
        ctx.lineTo(cw / 2 - 1.5, -ch / 2 + 1.5);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(253, 224, 71, 0.55)';
        ctx.beginPath();
        ctx.moveTo(-cw * 0.25, -ch / 2);
        ctx.lineTo(-cw * 0.45, -ch / 2 - 4 * scale);
        ctx.stroke();

        const sr = Math.max(3.2, 4.1 * scale);
        ctx.fillStyle = l.sealCol;
        ctx.beginPath();
        ctx.arc(0, ch * 0.08, sr, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 248, 220, 0.85)';
        ctx.lineWidth = 0.9;
        ctx.stroke();
        ctx.restore();
        publicLetterHits.push({ x: px, y: py, w: Math.max(38, cw + 12), h: Math.max(36, ch + 14), letter: l });
      }
    } else {

      const isNarrow = W < 560;
      const cw = isNarrow ? 24 : 28, ch = isNarrow ? 18 : 21;
      const gap = isNarrow ? 12 : 16;
      const totalRowW = visible.length * cw + Math.max(0, visible.length - 1) * gap;
      const startX = W * 0.5 - totalRowW * 0.5 + cw * 0.5;
      const dockY = Math.min(H - (isMenuHidden ? 38 : 96), H * (H > W ? 0.78 : 0.80));
      for (let i = 0; i < visible.length; i++) {
        const l = visible[i];
        const enter = Math.min(1, (performance.now() - l.enteredAt) / 650);
        const px = startX + i * (cw + gap);
        const py = dockY + (1 - enter) * 10 + (reduceMotion ? 0 : Math.sin(time * 1.5 + i * 0.9) * 1.1);
        ctx.save();
        ctx.globalAlpha = 0.42 + enter * 0.54;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
        ctx.beginPath();
        ctx.roundRect(px - cw * 0.5, py - ch * 0.5 + 3, cw, ch, 4);
        ctx.fill();

        const cg = ctx.createLinearGradient(0, py - ch * 0.5, 0, py + ch * 0.5);
        cg.addColorStop(0, '#fffdf6');
        cg.addColorStop(1, '#e8cfa0');
        ctx.fillStyle = cg;
        ctx.strokeStyle = 'rgba(212, 175, 55, 0.65)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(px - cw * 0.5, py - ch * 0.5, cw, ch, 3.5);
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = 'rgba(120, 53, 15, 0.34)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(px - cw * 0.5 + 2, py - ch * 0.5 + 2);
        ctx.lineTo(px, py + 1.5);
        ctx.lineTo(px + cw * 0.5 - 2, py - ch * 0.5 + 2);
        ctx.stroke();

        ctx.fillStyle = l.sealCol;
        ctx.beginPath();
        ctx.arc(px, py + 2, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 248, 220, 0.82)';
        ctx.lineWidth = 0.9;
        ctx.stroke();
        ctx.restore();
        publicLetterHits.push({ x: px, y: py, w: Math.max(36, cw + 10), h: Math.max(36, ch + 12), letter: l });
      }
    }
    ctx.restore();
  }

  const MAX_WISHES = 5;

const HOUSE_COLS = Object.freeze(['#AE0001', '#2A623D', '#223164', '#EEBA35']);
  const STORAGE_KEY = 'xmas_fantasy_wishes_v2';

  function newWishId() {
    if (globalThis.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return 'local-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }
  function getWishSnapshot() {
    return wishList.map(w => ({ id: w.id, text: w.text, sealCol: w.sealCol,
      author: w.author || '', yOffset: w.yOffset, phase: w.phase }));
  }
  window.christmasWishes = Object.freeze({
    getSnapshot: getWishSnapshot,
    updateById: (id, patch = {}, opts = {}) => {
      if (isSharedWishView) return false;
      const target = wishList.find(w => w.id === id);
      if (!target) return false;
      const nextText = typeof patch.text === 'string' ? clampWishText(patch.text) : target.text;
      if (!nextText) return false;
      const nextSeal = patch.sealCol ? normSealCol(patch.sealCol) : target.sealCol;
      target.text = nextText;
      target.sealCol = nextSeal;
      commitWishChange(opts);
      return true;
    },
    removeById: (id, opts = {}) => {
      const idx = wishList.findIndex(w => w.id === id);
      if (idx === -1) return false;
      wishList.splice(idx, 1);
      commitWishChange(opts);
      return true;
    },
    addWish: (rawText, opts = {}) => {
      if (isSharedWishView) return null;
      const text = clampWishText(rawText);
      if (!text) return null;
      const safeSeal = normSealCol(opts.sealCol || '#EEBA35');
      let author = typeof opts.author === 'string' ? opts.author.trim() : '';
      if (!author) {
        try { author = String(window.__XMAS_ROOM_STATE__?.getMyNickname?.() || localStorage.getItem('xmas_public_nickname_v482') || '').trim(); } catch (_) {}
      }
      if (wishList.length >= MAX_WISHES) {
        const oldestNyIdx = wishList.findIndex(w => String(w.id || '').startsWith('ny2027-'));
        if (oldestNyIdx !== -1) wishList.splice(oldestNyIdx, 1);
        else wishList.shift();
      }
      const idx = wishList.length;
      const id = (opts.idPrefix ? String(opts.idPrefix) : 'ny2027-') + newWishId();
      const wishObj = {
        id,
        text,
        sealCol: safeSeal,
        author,
        yOffset: -115 + ((idx * 38) % 230),
        phase: idx * 1.4,
        hitBox: null,
        currentAng: 0,
        delivering: true,
      };
      wishList.push(wishObj);
      commitWishChange(opts);
      return { id, text, author, sealCol: safeSeal };
    },
    isSharedView: () => isSharedWishView
  });

  function commitWishChange(opts = {}) {
    saveWishesLocal();
    updateWishBtnBadge();
    window.dispatchEvent(new CustomEvent('christmas:wishes-changed', {
      detail: { wishes: getWishSnapshot(), skipRemote: Boolean(opts.skipRemote || isSharedWishView) }
    }));
  }
  function saveWishesLocal() {
    try {
      if (window.location.hash.startsWith('#w=')) return;
      const data = wishList.map(w => { if (!w.id) w.id = newWishId(); return [w.text, w.sealCol, Math.round(w.yOffset), Number(w.phase.toFixed(2)), w.id, String(w.author || '').trim()]; });
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (_) {}
  }

  function getWishCodecOpts() {
    return { houseCols: HOUSE_COLS, normSealCol, clampWishText, maxWishes: MAX_WISHES };
  }
  function encodeWishesCompact(list) {
    return encodeWishesCompactRaw(list, getWishCodecOpts());
  }
  function decodeWishesCompact(rawStr) {
    return decodeWishesCompactRaw(rawStr, getWishCodecOpts());
  }

  function setThemeMode(white) {
    isWhiteMode = white;
    document.body.classList.toggle('white-mode', isWhiteMode);
    setBtnVal('btn-bg', isWhiteMode ? '화이트' : '겨울밤');
  }

  let finaleQueue = [];
  let finaleNextBurstAt = 3.2;
  let finaleWishEchoDone = false;
  const HANABI_TIMERS = [];
  function clearHanabiTimers() {
    while (HANABI_TIMERS.length > 0) {
      const tid = HANABI_TIMERS.pop();
      clearTimeout(tid);
    }
  }
  let finaleOpeningDone = false;
  let finaleHanabiLaunched = false;
  let isUserInteractingOpening = false;
  let finaleHiddenEndingDone = false;
  let finaleAct6ToastDone = false;
  let curtainCtaShownThisRun = false;
  let curtainCtaHideTimer = null;
  const preShowFired = new Set();
  const finaleCueFired = new Set();
  let finaleCueTasks = [];
  let finaleBreathPause = false;
  function scheduleFinaleTask(elapsedNow, delayMs, fn) {
    if (delayMs <= 0) { fn(); return; }
    finaleCueTasks.push({ at: elapsedNow + delayMs * 0.001, fn });
  }
  function interleaveSymmetricFallback(items) {
    if (!Array.isArray(items) || items.length <= 2) return Array.isArray(items) ? items.slice() : [];
    const len = items.length;
    const out = new Array(len);
    const half = Math.ceil(len / 2);
    let w = 0;
    for (let i = 0; i < half; i++) {
      out[w++] = items[i];
      if (i + half < len) out[w++] = items[i + half];
    }
    return out;
  }
  function ensureFwHeadroom(needed, maxCap) {
    const helper = window.__XMAS_FINALE_CHOREO__?.computePriorityEvictCount;
    let evict = helper
      ? helper(fws.length, needed, maxCap)
      : Math.max(0, Math.min(fws.length, fws.length + needed - maxCap));
    if (evict <= 0) return;

    for (let i = fws.length - 1; i >= 0 && evict > 0; i--) {
      const f = fws[i];
      if (!f.ribbon && f.al < 0.55) {
        fws[i] = fws[fws.length - 1]; fws.pop(); evict--;
      }
    }

    for (let i = fws.length - 1; i >= 0 && evict > 0; i--) {
      if (fws[i].al < 0.42) {
        fws[i] = fws[fws.length - 1]; fws.pop(); evict--;
      }
    }

    while (evict > 0 && fws.length > 0) {
      let minIdx = 0, minAl = fws[0].al;
      for (let i = 1; i < fws.length; i++) {
        if (fws[i].al < minAl) { minAl = fws[i].al; minIdx = i; }
      }
      fws[minIdx] = fws[fws.length - 1]; fws.pop();
      evict--;
    }
  }
  let preShowStage = 0;
  let preShowBreath = 0;
  let preShowLayerLit = 0;
  let constellSeqStart = 160.0;
  let lastConstellChimeIdx = -1;
  let finaleAudioResetDone = false;
  let lastShapeGuardWarnAt = 0;
  const CONSTELLATION_NAMES_KO = {
    dawn: '새벽', dew: '이슬', mist: '안개', lake: '호수',
    wave: '파도', wind: '바람', tree: '나무', hill: '언덕',
    cloud: '구름', sky: '하늘', sunset: '노을', comet: '혜성'
  };
  const CONSTELLATION_LABEL_ACCENT = {
    dawn: '#fde68a', dew: '#34d399', mist: '#cbd5e1', lake: '#38bdf8',
    wave: '#60a5fa', wind: '#6ee7b7', tree: '#4ade80', hill: '#bef264',
    cloud: '#bae6fd', sky: '#7dd3fc', sunset: '#fb7185', comet: '#c084fc'
  };

  const CONSTELLATION_CREATURE_MAP = {
    dawn: '#AE0001', sunset: '#AE0001', comet: '#AE0001',
    dew: '#EEBA35', tree: '#EEBA35', hill: '#EEBA35',
    mist: '#2A623D', lake: '#2A623D', wave: '#2A623D',
    wind: '#223164', cloud: '#223164', sky: '#223164'
  };
  function triggerHaptic(ms = 28) {
    try { if (!reduceMotion && navigator && typeof navigator.vibrate === 'function') navigator.vibrate(ms); } catch (_) {}
  }

  function silDrawWaveLine(sctx, y, x1, x2) {
    const mid = (x1 + x2) / 2;
    sctx.lineWidth = 14; sctx.lineCap = 'round';
    sctx.beginPath();
    sctx.moveTo(x1, y);
    sctx.quadraticCurveTo((x1 + mid) / 2, y - 14, mid, y);
    sctx.quadraticCurveTo((mid + x2) / 2, y + 14, x2, y);
    sctx.stroke();
  }
  function silDrawFourPointStar(sctx, sx, sy, r) {
    sctx.beginPath();
    sctx.moveTo(sx, sy - r); sctx.lineTo(sx + r * 0.3, sy - r * 0.3);
    sctx.lineTo(sx + r, sy); sctx.lineTo(sx + r * 0.3, sy + r * 0.3);
    sctx.lineTo(sx, sy + r); sctx.lineTo(sx - r * 0.3, sy + r * 0.3);
    sctx.lineTo(sx - r, sy); sctx.lineTo(sx - r * 0.3, sy - r * 0.3);
    sctx.closePath(); sctx.fill();
  }
  function silDrawFivePointStar(sctx, sx, sy, r) {
    sctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rad = (i * 36 - 90) * Math.PI / 180;
      const dist = i % 2 === 0 ? r : r * 0.42;
      if (i === 0) sctx.moveTo(sx + Math.cos(rad) * dist, sy + Math.sin(rad) * dist);
      else sctx.lineTo(sx + Math.cos(rad) * dist, sy + Math.sin(rad) * dist);
    }
    sctx.closePath(); sctx.fill();
  }
  const SILHOUETTE_CONFIGS = [
    {
      id: 'dawn', name: '새벽',
      parts: [
        { color: '#f59e0b', draw: (c) => { c.beginPath(); c.arc(128, 178, 46, Math.PI, 0); c.closePath(); c.fill(); } },
        { color: '#fef3c7', draw: (c) => {
            [-68, -34, 0, 34, 68].forEach((deg) => {
              const rad = (deg - 90) * Math.PI / 180;
              c.lineWidth = 10; c.lineCap = 'round';
              c.beginPath();
              c.moveTo(128 + Math.cos(rad) * 64, 178 + Math.sin(rad) * 64);
              c.lineTo(128 + Math.cos(rad) * 106, 178 + Math.sin(rad) * 106);
              c.stroke();
            });
          }
        }
      ]
    },
    {
      id: 'dew', name: '이슬',
      parts: [
        { color: '#10b981', draw: (c) => {
            c.beginPath(); c.moveTo(52, 76);
            c.quadraticCurveTo(125, 34, 198, 84);
            c.quadraticCurveTo(130, 110, 52, 76); c.fill();
          }
        },
        { color: '#22d3ee', draw: (c) => {
            c.beginPath(); c.moveTo(148, 114);
            c.bezierCurveTo(184, 162, 184, 210, 148, 210);
            c.bezierCurveTo(112, 210, 112, 162, 148, 114); c.fill();
          }
        }
      ]
    },
    {
      id: 'mist', name: '안개',
      parts: [
        { color: '#f8fafc', draw: (c) => { silDrawWaveLine(c, 76, 66, 180); } },
        { color: '#e2e8f0', draw: (c) => { silDrawWaveLine(c, 128, 40, 216); } },
        { color: '#c4b5fd', draw: (c) => { silDrawWaveLine(c, 180, 76, 200); } }
      ]
    },
    {
      id: 'lake', name: '호수',
      parts: [
        { color: '#38bdf8', draw: (c) => { c.lineWidth = 12; c.beginPath(); c.ellipse(128, 132, 94, 38, 0, 0, Math.PI * 2); c.stroke(); } },
        { color: '#fde68a', draw: (c) => { c.lineWidth = 8; c.beginPath(); c.ellipse(128, 132, 46, 16, 0, 0, Math.PI * 2); c.stroke(); } }
      ]
    },
    {
      id: 'wave', name: '파도',
      parts: [
        { color: '#2563eb', draw: (c) => {
            c.beginPath(); c.moveTo(40, 186);
            c.quadraticCurveTo(68, 70, 165, 74);
            c.arc(162, 108, 34, -Math.PI / 2, Math.PI * 0.85, false);
            c.quadraticCurveTo(124, 116, 138, 144);
            c.quadraticCurveTo(166, 176, 216, 186); c.closePath(); c.fill();
          }
        },
        { color: '#a5f3fc', draw: (c) => {
            c.beginPath(); c.arc(146, 98, 10, 0, Math.PI * 2); c.fill();
            c.beginPath(); c.arc(124, 82, 7, 0, Math.PI * 2); c.fill();
          }
        }
      ]
    },
    {
      id: 'wind', name: '바람',
      parts: [
        { color: '#34d399', draw: (c) => {
            c.lineWidth = 11; c.lineCap = 'round';
            c.beginPath(); c.moveTo(44, 106);
            c.quadraticCurveTo(116, 84, 178, 104);
            c.arc(178, 85, 19, Math.PI / 2, -Math.PI * 0.8, true); c.stroke();
          }
        },
        { color: '#fde68a', draw: (c) => {
            c.lineWidth = 11; c.lineCap = 'round';
            c.beginPath(); c.moveTo(62, 156);
            c.quadraticCurveTo(136, 138, 196, 156);
            c.arc(196, 173, 17, -Math.PI / 2, Math.PI * 0.8, false); c.stroke();
          }
        }
      ]
    },
    {
      id: 'tree', name: '나무',
      parts: [
        { color: '#2A623D', draw: (c) => {
            c.beginPath(); c.moveTo(128, 36);
            c.lineTo(172, 92); c.lineTo(148, 92);
            c.lineTo(188, 142); c.lineTo(158, 142);
            c.lineTo(204, 192); c.lineTo(142, 192);
            c.lineTo(142, 220); c.lineTo(114, 220);
            c.lineTo(114, 192); c.lineTo(52, 192);
            c.lineTo(98, 142); c.lineTo(68, 142);
            c.lineTo(108, 92); c.lineTo(84, 92); c.closePath(); c.fill();
          }
        },
        { color: '#EEBA35', draw: (c) => { c.beginPath(); c.arc(128, 34, 9, 0, Math.PI * 2); c.fill(); } }
      ]
    },
    {
      id: 'hill', name: '언덕',
      parts: [
        { color: '#a3e635', draw: (c) => { c.beginPath(); c.moveTo(34, 186); c.quadraticCurveTo(104, 76, 178, 186); c.closePath(); c.fill(); } },
        { color: '#fbbf24', draw: (c) => { c.beginPath(); c.moveTo(94, 186); c.quadraticCurveTo(162, 106, 224, 186); c.closePath(); c.fill(); } }
      ]
    },
    {
      id: 'cloud', name: '구름',
      parts: [
        { color: '#ffffff', draw: (c) => {
            c.beginPath();
            c.arc(86, 142, 34, Math.PI * 0.5, Math.PI * 1.45);
            c.arc(128, 112, 45, Math.PI * 1.05, Math.PI * 1.95);
            c.arc(172, 140, 36, Math.PI * 1.55, Math.PI * 0.5);
            c.closePath(); c.fill();
          }
        },
        { color: '#7dd3fc', draw: (c) => {
            c.lineWidth = 10; c.lineCap = 'round';
            c.beginPath(); c.moveTo(84, 176); c.lineTo(174, 176); c.stroke();
          }
        }
      ]
    },
    {
      id: 'sky', name: '하늘',
      parts: [
        { color: '#fde68a', draw: (c) => {
            c.beginPath(); c.arc(104, 128, 56, 0.35 * Math.PI, 1.65 * Math.PI, false);
            c.arc(132, 112, 46, 1.52 * Math.PI, 0.48 * Math.PI, true); c.closePath(); c.fill();
          }
        },
        { color: '#60a5fa', draw: (c) => {
            [[178, 76, 16], [198, 134, 12], [162, 178, 14]].forEach(([sx, sy, r]) => {
              silDrawFourPointStar(c, sx, sy, r);
            });
          }
        }
      ]
    },
    {
      id: 'sunset', name: '노을',
      parts: [
        { color: '#f43f5e', draw: (c) => { c.beginPath(); c.arc(128, 126, 48, Math.PI, 0); c.closePath(); c.fill(); } },
        { color: '#fb923c', draw: (c) => {
            c.lineWidth = 10; c.lineCap = 'round';
            [[146, 152], [168, 108], [190, 64]].forEach(([y, w]) => {
              c.beginPath(); c.moveTo(128 - w / 2, y); c.lineTo(128 + w / 2, y); c.stroke();
            });
          }
        }
      ]
    },
    {
      id: 'comet', name: '혜성',
      parts: [
        { color: '#fde68a', draw: (c) => { silDrawFivePointStar(c, 78, 84, 26); } },
        { color: '#fb7185', draw: (c) => {
            c.lineWidth = 10; c.lineCap = 'round';
            [[112, 92, 206, 136], [106, 108, 198, 174], [92, 118, 166, 204]].forEach(([x1, y1, x2, y2]) => {
              c.beginPath(); c.moveTo(x1, y1); c.quadraticCurveTo((x1 + x2) / 2 + 12, (y1 + y2) / 2 - 8, x2, y2); c.stroke();
            });
          }
        }
      ]
    }
  ];
  const PURE_CONSTELLATIONS = SILHOUETTE_CONFIGS;

  let SILHOUETTE_CACHE = null;
  function extractContourChain(imageData, w, h) {
    const data = imageData.data;
    const raw = [];
    for (let y = 1; y < h - 1; y++) {
      const rowOff = y * w;
      for (let x = 1; x < w - 1; x++) {
        const a = data[(rowOff + x) * 4 + 3];
        if (a <= 128) continue;
        if (
          data[((rowOff - w) + x) * 4 + 3] <= 128 ||
          data[((rowOff + w) + x) * 4 + 3] <= 128 ||
          data[(rowOff + x - 1) * 4 + 3] <= 128 ||
          data[(rowOff + x + 1) * 4 + 3] <= 128
        ) {
          raw.push([x, y]);
        }
      }
    }
    if (raw.length === 0) return [];

    const step = raw.length > 900 ? Math.ceil(raw.length / 900) : 1;
    const pts = step > 1 ? raw.filter((_, idx) => idx % step === 0) : raw;
    const n = pts.length;
    const used = new Uint8Array(n);
    const ordered = [];
    let cur = 0;
    used[0] = 1;
    ordered.push(pts[0]);
    for (let k = 1; k < n; k++) {
      let best = -1;
      let bestD2 = Infinity;
      const cx = ordered[ordered.length - 1][0];
      const cy = ordered[ordered.length - 1][1];
      for (let j = 0; j < n; j++) {
        if (used[j]) continue;
        const dx = pts[j][0] - cx;
        const dy = pts[j][1] - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) { bestD2 = d2; best = j; }
      }
      if (best < 0) break;
      used[best] = 1;
      ordered.push(pts[best]);
    }
    return ordered;
  }

  function sampleArcWithAngles(chain, targetCount) {
    const n = chain.length;
    if (n === 0) return [];
    if (n <= targetCount) {
      return chain.map((p) => ({ x: p[0], y: p[1], turnDeg: 0 }));
    }

    const segLen = new Float32Array(n);
    let total = 0;
    for (let i = 1; i < n; i++) {
      const dx = chain[i][0] - chain[i - 1][0];
      const dy = chain[i][1] - chain[i - 1][1];
      const d = Math.hypot(dx, dy);
      const eff = d > 18 ? 4 : d;
      segLen[i] = eff;
      total += eff;
    }
    const sampled = [];
    const stepLen = total / targetCount;
    let acc = 0;
    let nextTarget = 0;
    for (let i = 0; i < n && sampled.length < targetCount; i++) {
      if (i > 0) acc += segLen[i];
      if (acc >= nextTarget) {
        sampled.push({ x: chain[i][0], y: chain[i][1], turnDeg: 0 });
        nextTarget += stepLen;
      }
    }
    while (sampled.length < targetCount) {
      const p = chain[Math.min(n - 1, Math.floor((sampled.length / targetCount) * n))];
      sampled.push({ x: p[0], y: p[1], turnDeg: 0 });
    }

    for (let i = 0; i < sampled.length; i++) {
      const prev = sampled[(i - 1 + sampled.length) % sampled.length];
      const curr = sampled[i];
      const next = sampled[(i + 1) % sampled.length];
      const v1x = curr.x - prev.x, v1y = curr.y - prev.y;
      const v2x = next.x - curr.x, v2y = next.y - curr.y;
      const m1 = Math.hypot(v1x, v1y), m2 = Math.hypot(v2x, v2y);
      if (m1 < 0.001 || m2 < 0.001 || m1 > 46 || m2 > 46) {
        curr.turnDeg = 0;
        continue;
      }
      const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
      curr.turnDeg = Math.acos(dot) * (180 / Math.PI);
    }
    return sampled;
  }

  function buildSilhouetteFallback(cfg) {

    const pts = [];
    const total = 34;
    const pCount = cfg.parts.length;
    for (let i = 0; i < total; i++) {
      const ang = (i / total) * Math.PI * 2;
      const part = cfg.parts[i % pCount];
      pts.push({
        nx: Math.cos(ang) * 0.72,
        ny: Math.sin(ang) * 0.56,
        color: part.color,
        isPrimary: i % 6 === 0,
        partIdx: i % pCount,
        order: i
      });
    }
    return { id: cfg.id, name: cfg.name, points: pts, primaryCount: pts.filter(p => p.isPrimary).length };
  }

  function getSilhouetteCache() {
    if (SILHOUETTE_CACHE) return SILHOUETTE_CACHE;
    const SZ = 256;
    const cache = [];
    let off = null;
    let sctx = null;
    try {
      off = document.createElement('canvas');
      off.width = SZ; off.height = SZ;
      sctx = off.getContext('2d', { willReadFrequently: true });
    } catch (_) {}

    SILHOUETTE_CONFIGS.forEach((cfg) => {
      if (!sctx || typeof sctx.getImageData !== 'function') {
        cache.push(buildSilhouetteFallback(cfg));
        return;
      }
      const partChains = [];
      let totalPerimeter = 0;
      cfg.parts.forEach((part, partIdx) => {
        sctx.clearRect(0, 0, SZ, SZ);
        sctx.save();
        sctx.fillStyle = '#ffffff';
        sctx.strokeStyle = '#ffffff';
        try { part.draw(sctx); } catch (_) {}
        sctx.restore();
        let img = null;
        try { img = sctx.getImageData(0, 0, SZ, SZ); } catch (_) {}
        const chain = img ? extractContourChain(img, SZ, SZ) : [];
        if (chain.length > 0) {
          partChains.push({ chain, color: part.color, partIdx });
          totalPerimeter += chain.length;
        }
      });

      if (partChains.length === 0 || totalPerimeter === 0) {
        cache.push(buildSilhouetteFallback(cfg));
        return;
      }

      const targetTotal = 36;
      const alloc = partChains.map((pc) => Math.max(4, Math.round((pc.chain.length / totalPerimeter) * targetTotal)));
      let sumAlloc = alloc.reduce((a, b) => a + b, 0);
      while (sumAlloc > 40) {
        let maxI = 0;
        for (let i = 1; i < alloc.length; i++) if (alloc[i] > alloc[maxI]) maxI = i;
        if (alloc[maxI] <= 4) break;
        alloc[maxI]--; sumAlloc--;
      }
      while (sumAlloc < 32) {
        let maxI = 0;
        for (let i = 1; i < alloc.length; i++) if (partChains[i].chain.length > partChains[maxI].chain.length) maxI = i;
        alloc[maxI]++; sumAlloc++;
      }

      const combined = [];
      let minX = SZ, maxX = 0, minY = SZ, maxY = 0;
      partChains.forEach((pc, i) => {
        const sampled = sampleArcWithAngles(pc.chain, alloc[i]);
        sampled.forEach((pt) => {
          if (pt.x < minX) minX = pt.x;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.y < minY) minY = pt.y;
          if (pt.y > maxY) maxY = pt.y;
          combined.push({
            x: pt.x, y: pt.y,
            turnDeg: pt.turnDeg,
            color: pc.color,
            partIdx: pc.partIdx,
            isPrimary: false,
            order: combined.length
          });
        });
      });

      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const halfSpan = Math.max(1, (maxX - minX) * 0.5, (maxY - minY) * 0.5);
      combined.forEach((p) => {
        p.nx = (p.x - cx) / halfSpan;
        p.ny = (p.y - cy) / halfSpan;
      });

      const candidates = combined
        .map((p, idx) => ({ idx, deg: p.turnDeg }))
        .filter((c) => c.deg >= 35)
        .sort((a, b) => b.deg - a.deg);
      const chosen = [];
      for (let k = 0; k < candidates.length && chosen.length < 6; k++) {
        const candIdx = candidates[k].idx;
        const cp = combined[candIdx];
        const tooClose = chosen.some((ci) => Math.hypot(combined[ci].nx - cp.nx, combined[ci].ny - cp.ny) < 0.24);
        if (!tooClose) chosen.push(candIdx);
      }
      if (chosen.length < 4) {
        for (let k = 0; k < combined.length && chosen.length < 4; k++) {
          const idxPick = Math.floor((k / 4) * combined.length);
          if (!chosen.includes(idxPick)) chosen.push(idxPick);
        }
      }
      chosen.forEach((ci) => { combined[ci].isPrimary = true; });

      if (cfg.id === 'tree') {
        chosen.forEach((ci, k) => {
          combined[ci].color = (k % 2 === 0) ? '#EEBA35' : '#f43f5e';
        });
      }

      cache.push({
        id: cfg.id,
        name: cfg.name,
        points: combined,
        primaryCount: chosen.length
      });
    });

    SILHOUETTE_CACHE = cache;
    return SILHOUETTE_CACHE;
  }

  function drawDualLayerStarDot(targetCtx, x, y, color, coreR, alpha, isPrimary, flareScale) {
    if (alpha <= 0.01) return;
    const scale = isPrimary ? 2.2 : 1.0;
    const rCore = Math.max(1.2, coreR * scale);
    const rAura = rCore * 2.5 * (flareScale || 1.0);

    const auraGrad = targetCtx.createRadialGradient(x, y, 0, x, y, rAura);
    auraGrad.addColorStop(0, hexToRgba(color, 0.72 * alpha));
    auraGrad.addColorStop(0.42, hexToRgba(color, 0.42 * alpha));
    auraGrad.addColorStop(1, hexToRgba(color, 0));
    targetCtx.fillStyle = auraGrad;
    targetCtx.beginPath();
    targetCtx.arc(x, y, rAura, 0, Math.PI * 2);
    targetCtx.fill();

    if (isPrimary) {
      const fLen = rCore * 4.4 * (flareScale || 1.0);
      targetCtx.save();
      targetCtx.globalAlpha = Math.min(1, alpha * 0.92);
      targetCtx.strokeStyle = '#fffbeb';
      targetCtx.lineWidth = Math.max(1.1, rCore * 0.32);
      targetCtx.lineCap = 'round';
      targetCtx.beginPath();
      targetCtx.moveTo(x - fLen, y); targetCtx.lineTo(x + fLen, y);
      targetCtx.moveTo(x, y - fLen); targetCtx.lineTo(x, y + fLen);
      targetCtx.stroke();
      targetCtx.restore();
    }

    targetCtx.fillStyle = `rgba(255, 251, 235, ${Math.min(1, 0.95 * alpha)})`;
    targetCtx.beginPath();
    targetCtx.arc(x, y, rCore * 0.78, 0, Math.PI * 2);
    targetCtx.fill();
  }

  function drawSilhouetteFirework(targetCtx, entry, cx, cy, halfSize, localT, globalT, idx, opts) {
    const isStatic = !!(opts && opts.staticPreview);
    const coreBase = (opts && opts.coreRadius) ? opts.coreRadius : Math.max(2.1, halfSize * 0.036);
    const fadeOut = isStatic ? 1.0 : (localT > 3.6 ? Math.max(0, (4.5 - localT) / 0.9) : 1.0);
    const scatterT = isStatic ? 0 : (localT > 3.6 ? (localT - 3.6) : 0);
    const bloomBoost = isStatic ? 1.08 : (localT >= 0.8 && localT < 1.6
      ? 1.0 + Math.sin(((localT - 0.8) / 0.8) * Math.PI) * 0.38
      : (localT >= 1.6 ? 1.04 : 0.85));
    const emberActive = !isStatic && localT >= 1.6 && localT < 3.6;

    const pts = entry.points;
    let pSeq = 0;
    const totalP = Math.max(1, entry.primaryCount || 4);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      let appearAt = 0;
      if (p.isPrimary) {
        appearAt = Math.min(0.55, pSeq * 0.1);
        pSeq++;
      } else {
        appearAt = 0.25 + (i / Math.max(1, pts.length)) * 0.55;
      }
      if (!isStatic && localT < appearAt) continue;
      const nodeIn = isStatic ? 1.0 : Math.min(1, (localT - appearAt) / 0.22);
      const twinkle = isStatic
        ? (0.9 + Math.sin(i * 1.7 + idx) * 0.1)
        : (0.78 + Math.sin(globalT * 6.8 + i * 1.85 + idx * 0.9) * 0.22);

      const windX = scatterT > 0 ? Math.sin(i * 2.13 + idx) * scatterT * 34 + scatterT * scatterT * 18 * (p.nx >= 0 ? 1 : -0.6) : 0;
      const gravY = scatterT > 0 ? scatterT * scatterT * (48 + (i % 4) * 14) : 0;
      const px = cx + p.nx * halfSize + windX;
      const py = cy + p.ny * halfSize + gravY;
      const alpha = fadeOut * nodeIn * twinkle;

      if (emberActive && (p.isPrimary || i % 3 === 0)) {
        const dropPhase = ((localT - 1.6) * 0.9 + i * 0.37) % 1.0;
        const eLen = 10 + (i % 3) * 6;
        const ex = px + Math.sin(globalT * 3.0 + i) * 2.2;
        const ey = py + dropPhase * 28;
        const eAlpha = (1.0 - dropPhase) * 0.52 * fadeOut;
        if (eAlpha > 0.03) {
          targetCtx.strokeStyle = hexToRgba(p.isPrimary ? '#fde68a' : p.color, eAlpha);
          targetCtx.lineWidth = p.isPrimary ? 1.4 : 1.0;
          targetCtx.beginPath();
          targetCtx.moveTo(ex, ey);
          targetCtx.lineTo(ex - Math.sin(globalT * 2.0 + i) * 1.5, ey + eLen);
          targetCtx.stroke();
        }
      }

      drawDualLayerStarDot(targetCtx, px, py, p.color, coreBase, alpha, p.isPrimary, bloomBoost);
    }
  }

  const ROYAL_HOUSE_PALETTE = {
    ruby:      0xae0001,
    emerald:   0x2a623d,
    sapphire:  0x223164,
    gold:      0xeeba35,
    champagne: 0xfef3c7,
    ivory:     0xfffbeb
  };

  function hexIntToCss(hexInt) {
    return '#' + (Number(hexInt) >>> 0).toString(16).padStart(6, '0');
  }

  function emitFestivalPyro(particles, originX, originY, scalePx = 38, dcBase = 0.42, gravScale = 1.0, strobeRate = 0.18) {
    if (!Array.isArray(particles) || particles.length === 0) return 0;
    const prof = getFwProfile();
    const maxCap = prof.fwMax + (prof.isMobile ? 220 : 520);
    const isMob = prof.isMobile;
    const isLow = getQuality() === 'low';
    const stride = (isMob && particles.length > 180) || (isLow && particles.length > 360) || particles.length > 720 ? 2 : 1;
    let added = 0;
    const refZ = particles[0].z || 0;
    const refY = particles[0].y || 0;
    const refX = particles[0].x || 0;
    const choreo = window.__XMAS_FINALE_CHOREO__;
    const isWide = choreo?.shouldCenterFestivalBatch
      ? choreo.shouldCenterFestivalBatch(particles)
      : (particles.length > 360 || particles.some(p => p && p.centered));
    const sampled = stride === 1 ? particles : particles.filter((_, idx) => idx % stride === 0);
    const ordered = choreo?.interleaveSymmetricParticles
      ? choreo.interleaveSymmetricParticles(sampled)
      : interleaveSymmetricFallback(sampled);
    const expectedCount = ordered.length;
    ensureFwHeadroom(Math.min(expectedCount, maxCap), maxCap);
    const baseX = isWide ? W * 0.5 : originX;
    const baseY = isWide ? originY : originY;
    for (let i = 0; i < ordered.length && fws.length < maxCap; i++) {
      const p = ordered[i];
      if (!Number.isFinite(p.vx) || !Number.isFinite(p.vy)) continue;
      const persp = Math.max(0.68, Math.min(1.25, 18 / Math.max(6, 18 - (p.z - refZ))));
      const px = baseX + (p.x - (isWide ? 0 : refX)) * scalePx * 0.72 * persp;
      const py = baseY - (p.y - refY) * scalePx * 0.52 * persp;
      const vx = p.vx * scalePx * 1.12 * persp;
      const vy = -p.vy * scalePx * 1.02 * persp;
      if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(vx) || !Number.isFinite(vy)) continue;
      fws.push({
        x: px, y: py, px, py, vx, vy,
        al: 1.0,
        dc: dcBase * (0.85 + Math.random() * 0.35),
        col: hexIntToCss(p.color),
        shiftCol: p.shiftColor ? hexIntToCss(p.shiftColor) : null,
        sz: Math.max(1.8, (2.2 + (p.trailLength || 1.0) * 0.65) * Math.min(1.15, prof.shellScale + 0.08)),
        grav: Math.abs(p.gravity || 0.016) * 6200 * gravScale,
        drag: p.drag || 0.96,
        delay: p.delay || 0,
        trail: true,
        strobe: typeof p.strobe === 'boolean' ? p.strobe : (Math.random() < strobeRate),
        crackle: Boolean(p.crackle)
      });
      added++;
    }
    if (added > 0) {
      const mainHex = hexIntToCss(particles[0].color);
      finaleRimAlpha = Math.max(finaleRimAlpha, 0.58);
      finaleRimCol = mainHex;
      if (burstFlashes.length < (prof.isMobile ? 6 : 12)) {
        burstFlashes.push({ x: baseX, y: baseY, r: (isWide ? 110 : 72) * prof.shellScale, al: 0.42, col: mainHex });
      }
      HANABI_TIMERS.push(setTimeout(() => {
        if (finaleTimer > 0) playFireworkSound(particles.length > 260 ? 'big' : 'burst');
      }, 75));
    }
    return added;
  }

  const niagaraCurtains = [];
  let lastNiagaraSpan = null;

  function pushRibbonSpecs(specs) {
    if (!Array.isArray(specs) || specs.length === 0) return 0;
    const prof = getFwProfile();
    const maxCap = prof.fwMax + (prof.isMobile ? 280 : 720);
    ensureFwHeadroom(Math.min(specs.length, maxCap), maxCap);
    let added = 0;
    for (let i = 0; i < specs.length && fws.length < maxCap; i++) {
      const s = specs[i];
      fws.push({
        x: s.x, y: s.y, px: s.x, py: s.y,
        ox: s.x, oy: s.y, vx0: s.vx, vy0: s.vy, age: 0,
        vx: s.vx, vy: s.vy,
        al: s.al, dc: s.dc,
        col: s.col, shiftCol: s.shiftCol || null,
        sz: s.sz, grav: s.grav, drag: s.drag, delay: s.delay || 0,
        trail: s.trail !== false, strobe: Boolean(s.strobe), crackle: Boolean(s.crackle),
        ribbon: Boolean(s.ribbon), ribbonWidth: s.ribbonWidth || 1.5, ribbonColor: s.ribbonColor || s.col,
        arcKind: s.arcKind || 'kamuro', tailSec: s.tailSec || 1.2, bloomAlpha: s.bloomAlpha || 0.45
      });
      added++;
    }
    return added;
  }

  function spawnWideNiagaraCurtain(duration = 7.2) {
    const choreo = window.__XMAS_FINALE_CHOREO__;
    const isPort = W < H;
    const isMob = getFwProfile().isMobile;
    niagaraCurtains.length = 0;
    if (choreo?.createNiagaraCurtainState) {
      const st = choreo.createNiagaraCurtainState(W, H, isPort, isMob, duration);
      niagaraCurtains.push(st);
      lastNiagaraSpan = { leftX: Math.round(st.layout.leftX), rightX: Math.round(st.layout.rightX), widthPx: Math.round(st.layout.widthPx), topY: Math.round(st.layout.topY), bottomY: Math.round(st.layout.bottomY) };
      finaleRimAlpha = Math.max(finaleRimAlpha, 0.72);
      finaleRimCol = '#fde68a';
      return st;
    }
    const leftX = W * (isPort ? 0.04 : 0.14);
    const rightX = W * (isPort ? 0.96 : 0.86);
    const topY = H * (isPort ? 0.545 : 0.515);
    const bottomY = H * 0.665;
    const colCnt = isMob ? 64 : 132;
    const columns = [];
    for (let i = 0; i < colCnt; i++) {
      const normX = i / (colCnt - 1);
      columns.push({
        x: leftX + normX * (rightX - leftX) + ((i * 17 % 7) - 3) * 0.6, normX,
        igniteAt: normX * 0.72, speedScale: 0.85 + (i % 5) * 0.08,
        alphaScale: 0.6 + (i % 4) * 0.1, phase: i * 1.37, widthPx: isMob ? 1.2 : 1.5,
        heightScale: 0.9 + (i % 3) * 0.08, offsetJitter: 0
      });
    }
    const st = {
      age: 0, duration, holdEnd: duration - 1.6,
      layout: { leftX, rightX, widthPx: rightX - leftX, topY, bottomY, heightPx: bottomY - topY, columns: colCnt, fuseDuration: 0.72 },
      columns, smokeAlpha: 1
    };
    niagaraCurtains.push(st);
    lastNiagaraSpan = { leftX: Math.round(leftX), rightX: Math.round(rightX), widthPx: Math.round(rightX - leftX), topY: Math.round(topY), bottomY: Math.round(bottomY) };
    return st;
  }

  function triggerPhotoFinaleShow(mode = 'act5', staggerFn = null, curtainDurationOverride = null) {
    const choreo = window.__XMAS_FINALE_CHOREO__;
    const prof = getFwProfile();
    const isPort = W < H;
    const isMob = prof.isMobile;
    const isClimax = mode === 'act5';
    const sched = staggerFn || ((ms, fn) => {
      if (ms <= 0) { fn(); return; }
      if (finaleTimer > 0) {
        scheduleFinaleTask(getFinaleDuration() - finaleTimer, ms, fn);
      } else {
        HANABI_TIMERS.push(setTimeout(() => { fn(); }, ms));
      }
    });

    const defaultCurtainDur = isClimax ? 8.2 : 6.4;
    const curtainDur = (typeof curtainDurationOverride === 'number' && Number.isFinite(curtainDurationOverride))
      ? Math.max(2.6, Math.min(defaultCurtainDur, curtainDurationOverride))
      : defaultCurtainDur;
    spawnWideNiagaraCurtain(curtainDur);

    if (!choreo?.computePhotoFinaleLayout) {
      addFirework(W * 0.38, H * 0.21, 'willow', '#fde68a', true);
      addFirework(W * 0.62, H * 0.21, 'willow', '#fffbeb', true);
      return false;
    }

    const layout = choreo.computePhotoFinaleLayout(W, H, isPort, isMob);

    sched(isClimax ? 180 : 280, () => {
      pushRibbonSpecs(choreo.buildBargeVFanParticles(layout, isMob));
      if (burstFlashes.length < (isMob ? 8 : 14)) {
        burstFlashes.push({ x: layout.leftFan.x, y: layout.leftFan.y - 24, r: 95 * prof.shellScale, al: 0.42, col: '#fde68a' });
        burstFlashes.push({ x: layout.rightFan.x, y: layout.rightFan.y - 24, r: 95 * prof.shellScale, al: 0.42, col: '#fde68a' });
      }
      playFireworkSound('burst');
    });

    sched(isClimax ? 380 : 520, () => {
      pushRibbonSpecs(choreo.buildMultiColorChrysParticles(layout.leftChrys.x, layout.leftChrys.y, layout.leftChrys.scale, { isMobile: isMob }));
      pushRibbonSpecs(choreo.buildMultiColorChrysParticles(layout.rightChrys.x, layout.rightChrys.y, layout.rightChrys.scale, { isMobile: isMob }));
      if (!isMob || isClimax) {
        pushRibbonSpecs(choreo.buildMultiColorChrysParticles(layout.leftLowerChrys.x, layout.leftLowerChrys.y, layout.leftLowerChrys.scale, { isMobile: true }));
        pushRibbonSpecs(choreo.buildMultiColorChrysParticles(layout.rightLowerChrys.x, layout.rightLowerChrys.y, layout.rightLowerChrys.scale, { isMobile: true }));
      }
      if (smokePuffs.length < (isMob ? 10 : 22)) {
        smokePuffs.push({ x: layout.leftChrys.x, y: layout.leftChrys.y, r: 28, maxR: 120, al: 0.14, col: '#fde68a' });
        smokePuffs.push({ x: layout.rightChrys.x, y: layout.rightChrys.y, r: 28, maxR: 120, al: 0.14, col: '#fde68a' });
      }
      playFireworkSound('burst');
    });

    sched(isClimax ? 560 : 760, () => {
      pushRibbonSpecs(choreo.buildGiantKamuroParticles(layout.leftKamuro.x, layout.leftKamuro.y, layout.leftKamuro.scale, { isMobile: isMob, isClimax }));
      pushRibbonSpecs(choreo.buildGiantKamuroParticles(layout.rightKamuro.x, layout.rightKamuro.y, layout.rightKamuro.scale, { isMobile: isMob, isClimax }));
      if (isClimax) {
        pushRibbonSpecs(choreo.buildGiantKamuroParticles(layout.centerKamuro.x, layout.centerKamuro.y, layout.centerKamuro.scale, { isMobile: isMob, isClimax: true }));
      }
      finaleRimAlpha = Math.max(finaleRimAlpha, 0.88);
      finaleRimCol = '#fde68a';
      if (smokePuffs.length < (isMob ? 12 : 26)) {
        smokePuffs.push({ x: W * 0.5, y: layout.leftKamuro.y + 42, r: 36, maxR: 150, al: 0.18, col: '#fde68a' });
      }
      if (burstFlashes.length < (isMob ? 8 : 16)) {
        burstFlashes.push({ x: layout.leftKamuro.x, y: layout.leftKamuro.y, r: 120 * prof.shellScale, al: 0.45, col: '#fffbeb' });
        burstFlashes.push({ x: layout.rightKamuro.x, y: layout.rightKamuro.y, r: 120 * prof.shellScale, al: 0.45, col: '#fffbeb' });
      }
      playFireworkSound('big');
    });

    return true;
  }

  function stepNiagaraFallback(c, dt, isLow) {
    if (!c.sparks) c.sparks = [];
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    c.age += safeDt;
    const { layout, columns } = c;
    const gravity = Math.max(95, layout.heightPx * 1.48);
    const floorY = layout.bottomY + Math.max(12, layout.heightPx * 0.18);
    const emitFade = c.age > c.holdEnd ? Math.max(0, 1 - (c.age - c.holdEnd) / 0.55) : 1;
    const maxS = c.maxSparks || (isLow ? 420 : 880);
    const colStep = isLow ? 3 : 2;
    const baseRate = isLow ? 6.2 : 9.4;
    if (c.age <= c.holdEnd || emitFade > 0.05) {
      for (let i = 0; i < columns.length; i += colStep) {
        const col = columns[i];
        if (c.age < col.igniteAt) continue;
        const ramp = Math.min(1, (c.age - col.igniteAt) / 0.12);
        col.emitAccum = (col.emitAccum || 0) + safeDt * baseRate * ramp * emitFade * col.speedScale;
        while (col.emitAccum >= 1 && c.sparks.length < maxS) {
          col.emitAccum -= 1;
          const r1 = Math.random(), r2 = Math.random(), r3 = Math.random();
          c.sparks.push({
            x: col.x + (r1 - 0.5) * 3.8, y: layout.topY + r2 * 4.5,
            vx: (r3 - 0.5) * 20, vy: 14 + r1 * 34 * col.speedScale,
            age: 0, life: (0.72 + r2 * 0.56) * (col.heightScale || 1),
            heat: 1, size: (isLow ? 1.45 : 1.75) + r3 * 1.15, seed: r1 * 6.283
          });
        }
      }
    }
    const dampX = Math.pow(0.45, safeDt), dampY = Math.pow(0.84, safeDt);
    for (let i = c.sparks.length - 1; i >= 0; i--) {
      const sp = c.sparks[i];
      sp.age += safeDt;
      if (sp.age >= sp.life || sp.y > floorY) { c.sparks[i] = c.sparks[c.sparks.length - 1]; c.sparks.pop(); continue; }
      sp.vx = (sp.vx + Math.sin(c.age * 4.2 + sp.seed * 19 + sp.y * 0.045) * 14 * safeDt) * dampX;
      sp.vy = (sp.vy + gravity * safeDt) * dampY;
      sp.x += sp.vx * safeDt; sp.y += sp.vy * safeDt;
      const p = sp.age / sp.life;
      sp.heat = Math.max(0, 1 - p * p * 0.92 - p * 0.08);
    }
  }

  function drawNiagaraCurtains(dt, timeNow) {
    if (niagaraCurtains.length === 0) return;
    const isLow = getQuality() === 'low';
    const stepFn = window.__XMAS_FINALE_CHOREO__?.stepNiagaraCurtainPhysics;
    for (let ci = niagaraCurtains.length - 1; ci >= 0; ci--) {
      const c = niagaraCurtains[ci];
      if (stepFn) stepFn(c, dt, isLow);
      else stepNiagaraFallback(c, dt, isLow);
      if (c.age >= c.duration && (!c.sparks || c.sparks.length === 0)) { niagaraCurtains.splice(ci, 1); continue; }
      const { layout, columns } = c;
      const sparks = c.sparks || [];
      const masterFade = c.age > c.holdEnd
        ? Math.max(0, 1 - (c.age - c.holdEnd) / Math.max(0.15, c.duration - c.holdEnd))
        : Math.min(1, c.age / 0.2);
      const igniteFrac = Math.min(1, c.age / Math.max(0.1, layout.fuseDuration));
      const railW = Math.max(0, igniteFrac * layout.widthPx);
      const igniteFrontX = layout.leftX + railW;
      const centerX = layout.leftX + Math.max(10, railW) * 0.5;
      const halfLitW = Math.max(32, railW * 0.56);

      ctx.save();
      if (!isWhiteMode) ctx.globalCompositeOperation = 'lighter';

      const puffCount = isLow ? 4 : 7;
      for (let pi = 0; pi < puffCount; pi++) {
        const pf = puffCount > 1 ? pi / (puffCount - 1) : 0.5;
        const px = layout.leftX + pf * layout.widthPx + Math.sin(timeNow * 0.42 + pi * 1.9) * 20;
        if (px > igniteFrontX + 24) continue;
        const py = layout.topY + layout.heightPx * (0.36 + 0.28 * Math.sin(timeNow * 0.34 + pi));
        const pr = Math.max(48, layout.heightPx * (0.72 + 0.16 * (pi % 2)));
        const pg = ctx.createRadialGradient(px, py, 2, px, py, pr);
        pg.addColorStop(0, `rgba(255, 224, 152, ${(0.085 * masterFade).toFixed(3)})`);
        pg.addColorStop(0.55, `rgba(218, 178, 112, ${(0.036 * masterFade).toFixed(3)})`);
        pg.addColorStop(1, 'rgba(218, 178, 112, 0)');
        ctx.fillStyle = pg;
        ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill();
      }

      if (railW > 24 && sparks.length > 0) {
        ctx.save();
        ctx.translate(centerX, layout.bottomY + 2);
        ctx.scale(1, Math.max(0.05, 16 / halfLitW));
        const poolG = ctx.createRadialGradient(0, 0, halfLitW * 0.08, 0, 0, halfLitW * 1.02);
        poolG.addColorStop(0, `rgba(255, 214, 128, ${(0.20 * masterFade).toFixed(3)})`);
        poolG.addColorStop(0.65, `rgba(240, 164, 48, ${(0.09 * masterFade).toFixed(3)})`);
        poolG.addColorStop(1, 'rgba(240, 164, 48, 0)');
        ctx.fillStyle = poolG;
        ctx.beginPath(); ctx.arc(0, 0, halfLitW * 1.02, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }

      ctx.lineCap = 'round';

      ctx.beginPath();
      for (let i = 0; i < sparks.length; i++) {
        const sp = sparks[i];
        if (sp.heat >= 0.48) continue;
        ctx.moveTo(sp.x - sp.vx * 0.082, sp.y - sp.vy * 0.082);
        ctx.lineTo(sp.x, sp.y);
      }
      ctx.strokeStyle = isWhiteMode ? 'rgba(202, 114, 18, 0.56)' : 'rgba(245, 152, 42, 0.58)';
      ctx.lineWidth = isLow ? 1.55 : 1.85;
      ctx.stroke();

      ctx.beginPath();
      for (let i = 0; i < sparks.length; i++) {
        const sp = sparks[i];
        if (sp.heat < 0.48 || sp.heat >= 0.78) continue;
        ctx.moveTo(sp.x - sp.vx * 0.070, sp.y - sp.vy * 0.070);
        ctx.lineTo(sp.x, sp.y);
      }
      ctx.strokeStyle = isWhiteMode ? 'rgba(218, 152, 24, 0.78)' : 'rgba(255, 224, 134, 0.86)';
      ctx.lineWidth = isLow ? 1.45 : 1.7;
      ctx.stroke();

      ctx.beginPath();
      for (let i = 0; i < sparks.length; i++) {
        const sp = sparks[i];
        if (sp.heat < 0.78) continue;
        ctx.moveTo(sp.x - sp.vx * 0.058, sp.y - sp.vy * 0.058);
        ctx.lineTo(sp.x, sp.y);
      }
      ctx.strokeStyle = isWhiteMode ? 'rgba(245, 196, 72, 0.92)' : 'rgba(255, 252, 232, 0.96)';
      ctx.lineWidth = isLow ? 1.3 : 1.55;
      ctx.stroke();

      for (let i = 0; i < sparks.length; i++) {
        const sp = sparks[i];
        const a = Math.min(1, sp.heat * 1.2);
        if (a <= 0.1) continue;
        ctx.fillStyle = sp.heat > 0.72
          ? `rgba(255, 253, 236, ${(a * 0.95).toFixed(2)})`
          : (sp.heat > 0.38
            ? `rgba(254, 218, 118, ${(a * 0.85).toFixed(2)})`
            : `rgba(245, 158, 38, ${(a * 0.65).toFixed(2)})`);
        const s = sp.size * (0.7 + 0.55 * sp.heat);
        ctx.fillRect(sp.x - s * 0.5, sp.y - s * 0.5, s, s * 1.35);
      }

      const nozzleStep = isLow ? 3 : 2;
      const emitFade = c.age > c.holdEnd ? Math.max(0, 1 - (c.age - c.holdEnd) / 0.55) : masterFade;
      if (emitFade > 0.02) {
        for (let i = 0; i < columns.length; i += nozzleStep) {
          const col = columns[i];
          if (c.age < col.igniteAt) continue;
          const flick = 0.42 + 0.58 * Math.sin(timeNow * 21 + col.phase * 3.7);
          const nAl = emitFade * col.alphaScale * flick;
          ctx.fillStyle = `rgba(255, 250, 224, ${(nAl * 0.92).toFixed(2)})`;
          ctx.beginPath(); ctx.arc(col.x, layout.topY + Math.sin(col.phase * 7) * 1.4, 1.1 + flick * 1.1, 0, Math.PI * 2); ctx.fill();
        }
      }

      ctx.restore();
    }
  }

  const CONSTELLATION_SEQUENCE_ORDER = ['dawn', 'dew', 'mist', 'lake', 'wave', 'wind', 'tree', 'hill', 'cloud', 'sky', 'sunset', 'comet'];

  const CONSTELLATION_PALETTES = {
    dawn:   [0xfffbeb, 0xfde68a],
    dew:    [0x10b981, 0x22d3ee],
    mist:   [0xf8fafc, 0xddd6fe],
    lake:   [0x38bdf8, 0xfde68a],
    wave:   [0x2563eb, 0xa5f3fc],
    wind:   [0x34d399, 0xfde68a],
    tree:   [0x2a623d, 0xeeba35],
    hill:   [0xa3e635, 0xfbbf24],
    cloud:  [0xffffff, 0x7dd3fc],
    sky:    [0x38bdf8, 0xfffbeb],
    sunset: [0xf43f5e, 0xfb923c],
    comet:  [0xfffbeb, 0xa855f7]
  };

  const CONSTELLATION_VERT = `
    precision mediump float;
    attribute vec3 aStartPos;
    attribute float aBrightness;
    attribute float aSweepDelay;
    uniform float uTime;
    uniform float uLocalElapsed;
    uniform float uPixelRatio;
    uniform float uBaseSize;
    varying float vBrightness;
    varying float vAlpha;
    varying float vYNorm;
    vec3 pseudoCurl(vec3 p) {
      return vec3(
        sin(p.y * 2.3 + uTime * 1.8) + cos(p.z * 1.9),
        cos(p.x * 2.1 + uTime * 1.5) - 0.65,
        sin(p.x * 1.7 + p.y * 2.2 + uTime * 1.6)
      );
    }
    void main() {
      vBrightness = aBrightness;
      vYNorm = clamp((position.y + 0.8) / 1.6, 0.0, 1.0);
      float igniteTime = aSweepDelay * 0.95;
      float morphT = clamp((uLocalElapsed - igniteTime) / 0.75, 0.0, 1.0);
      float easeMorph = morphT * morphT * (3.0 - 2.0 * morphT);
      vec3 pos = mix(aStartPos, position, easeMorph);
      if (uLocalElapsed > 1.8) {
        float dtFall = uLocalElapsed - 1.8;
        pos.y -= pow(dtFall, 1.6) * 0.03 * (1.1 - aBrightness * 0.5);
      }
      float fadeAlpha = 1.0;
      if (uLocalElapsed > 3.6) {
        float scatterT = clamp((uLocalElapsed - 3.6) / 0.9, 0.0, 1.0);
        pos += pseudoCurl(pos * 1.8) * (scatterT * 0.45);
        fadeAlpha = 1.0 - scatterT;
      }
      float appearAlpha = smoothstep(0.0, 0.28, uLocalElapsed - igniteTime);
      vAlpha = appearAlpha * fadeAlpha;
      vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      float sizeFactor = mix(0.75, 1.45, aBrightness);
      gl_PointSize = (uBaseSize * sizeFactor * uPixelRatio) / max(-mvPosition.z, 0.1);
    }
  `;

  const CONSTELLATION_FRAG = `
    precision mediump float;
    uniform vec3 uColorA;
    uniform vec3 uColorB;
    varying float vBrightness;
    varying float vAlpha;
    varying float vYNorm;
    void main() {
      vec2 uv = gl_PointCoord - vec2(0.5);
      float d = length(uv);
      if (d > 0.5) discard;
      float core = smoothstep(0.16, 0.0, d);
      float aura = smoothstep(0.5, 0.08, d) * 0.85;
      vec3 themeColor = mix(uColorA, uColorB, vYNorm);
      vec3 finalColor = mix(themeColor, vec3(1.0, 0.985, 0.94), core * 0.35);
      float alpha = max(core, aura) * vAlpha * (0.62 + vBrightness * 0.38);
      gl_FragColor = vec4(finalColor, alpha);
    }
  `;

  const CONSTELLATIONS_3D_DATA = {"dawn":{"name":"새벽","colors":["#fffbeb","#fde68a"],"desc":"둥근 지평선 위 7갈래 여명 빛줄기와 샛별","count":215,"points":[[-0.939,-0.749,0.093,0.557],[-0.887,-0.723,0.056,0.475],[-0.827,-0.723,0.007,0.365],[-0.758,-0.671,0.033,0.424],[-0.749,-0.264,-0.066,0.204],[-0.732,-0.429,-0.015,0.318],[-0.697,-0.654,0.116,0.608],[-0.697,-0.29,-0.032,0.278],[-0.671,-0.446,-0.011,0.325],[-0.671,-0.091,-0.02,0.306],[-0.636,-0.636,0.118,0.612],[-0.636,-0.316,-0.055,0.227],[-0.619,-0.134,0.01,0.373],[-0.602,-0.463,0.045,0.451],[-0.584,-0.671,0.1,0.573],[-0.584,-0.342,-0.009,0.329],[-0.584,0.056,-0.05,0.239],[-0.558,-0.619,0.151,0.686],[-0.541,-0.481,0.067,0.498],[-0.541,0.004,-0.025,0.294],[-0.532,-0.368,0.044,0.447],[-0.532,-0.203,0.053,0.467],[-0.498,-0.61,0.227,0.855],[-0.498,-0.048,0.001,0.353],[-0.481,-0.498,0.067,0.498],[-0.481,-0.247,0.072,0.51],[-0.472,-0.394,0.014,0.38],[-0.455,-0.1,0.031,0.42],[-0.437,-0.593,0.113,0.6],[-0.437,0.186,-0.046,0.247],[-0.429,-0.29,0.104,0.58],[-0.429,-0.654,0.051,0.463],[-0.42,-0.515,0.088,0.545],[-0.411,-0.229,0.165,0.718],[-0.403,-0.429,0.084,0.537],[-0.403,-0.16,0.019,0.392],[-0.403,0.117,0.005,0.361],[-0.377,-0.584,0.181,0.753],[-0.377,-0.333,0.111,0.596],[-0.368,0.048,-0.002,0.345],[-0.359,-0.524,0.132,0.643],[-0.351,-0.221,0.056,0.475],[-0.342,-0.645,0.061,0.486],[-0.333,-0.463,0.13,0.639],[-0.333,-0.022,0.024,0.404],[-0.316,-0.576,0.195,0.784],[-0.316,-0.385,0.086,0.541],[-0.299,-0.281,0.068,0.502],[-0.299,-0.091,0.021,0.396],[-0.29,0.281,-0.067,0.2],[-0.281,-0.489,0.157,0.698],[-0.273,0.221,-0.006,0.337],[-0.264,-0.429,0.116,0.608],[-0.264,-0.16,0.024,0.404],[-0.255,-0.333,0.088,0.545],[-0.247,-0.602,0.238,0.878],[-0.247,0.143,-0.073,0.188],[-0.238,-0.03,0.111,0.596],[-0.229,-0.221,0.134,0.647],[-0.229,0.082,-0.013,0.322],[-0.229,-0.108,0.181,0.753],[-0.212,-0.506,0.141,0.663],[-0.212,0.022,0.054,0.471],[-0.203,-0.169,0.204,0.804],[-0.195,-0.403,0.081,0.529],[-0.195,-0.29,0.125,0.627],[-0.195,-0.567,0.266,0.941],[-0.186,-0.056,0.035,0.427],[-0.186,-0.636,0.061,0.486],[-0.169,-0.342,0.105,0.584],[-0.169,-0.117,0.072,0.51],[-0.152,-0.515,0.254,0.914],[-0.143,-0.437,0.125,0.627],[-0.143,-0.203,0.075,0.518],[-0.117,-0.281,0.083,0.533],[-0.117,-0.593,0.273,0.957],[-0.1,-0.342,0.153,0.69],[-0.1,0.342,-0.045,0.251],[-0.091,0.229,-0.037,0.267],[-0.091,-0.463,0.277,0.965],[-0.091,-0.541,0.259,0.925],[-0.082,0.143,0.028,0.412],[-0.074,0.022,0.033,0.424],[-0.074,0.082,0.1,0.573],[-0.065,-0.056,0.065,0.494],[-0.056,-0.403,0.139,0.659],[-0.056,-0.152,0.081,0.529],[-0.056,-0.593,0.254,0.914],[-0.048,-0.255,0.086,0.541],[-0.039,-0.342,0.158,0.702],[-0.022,-0.455,0.275,0.961],[-0.022,-0.1,0.199,0.792],[-0.013,-0.541,0.268,0.945],[-0.013,-0.03,0.157,0.698],[0.013,-0.593,0.24,0.882],[0.013,0.022,0.123,0.624],[0.022,-0.299,0.135,0.651],[0.03,-0.403,0.155,0.694],[0.03,-0.212,0.107,0.588],[0.039,-0.134,0.049,0.459],[0.048,-0.03,0.061,0.486],[0.048,-0.541,0.252,0.91],[0.056,0.074,0.045,0.451],[0.056,-0.472,0.257,0.922],[0.065,0.143,-0.027,0.29],[0.074,-0.351,0.135,0.651],[0.074,-0.593,0.25,0.906],[0.074,0.255,-0.016,0.314],[0.082,0.351,-0.039,0.263],[0.091,-0.29,0.047,0.455],[0.117,-0.437,0.21,0.816],[0.117,-0.221,0.146,0.675],[0.134,-0.368,0.058,0.478],[0.134,-0.16,0.086,0.541],[0.134,-0.593,0.268,0.945],[0.143,-0.515,0.231,0.863],[0.16,-0.316,0.09,0.549],[0.16,-0.074,0.04,0.439],[0.177,-0.013,-0.029,0.286],[0.186,-0.472,0.188,0.769],[0.186,-0.636,0.09,0.549],[0.186,-0.558,0.224,0.847],[0.186,-0.134,0.187,0.765],[0.195,-0.247,0.109,0.592],[0.203,-0.368,0.113,0.6],[0.203,0.065,0.024,0.404],[0.212,0.455,-0.067,0.2],[0.221,-0.195,0.123,0.624],[0.221,0.126,-0.022,0.302],[0.221,-0.056,0.144,0.671],[0.238,-0.498,0.141,0.663],[0.247,-0.567,0.107,0.588],[0.247,-0.143,0.105,0.584],[0.247,-0.636,0.13,0.639],[0.247,0.203,-0.039,0.263],[0.255,-0.307,0.097,0.565],[0.264,-0.411,0.116,0.608],[0.273,0.455,0.113,0.6],[0.273,-0.091,0.09,0.549],[0.29,-0.472,0.116,0.608],[0.299,-0.039,0.067,0.498],[0.307,-0.576,0.155,0.694],[0.307,-0.247,0.068,0.502],[0.316,-0.368,0.12,0.616],[0.316,-0.307,0.217,0.831],[0.325,-0.645,0.074,0.514],[0.333,0.022,-0.029,0.286],[0.342,0.463,0.148,0.678],[0.351,-0.195,0.037,0.431],[0.359,-0.524,0.125,0.627],[0.368,-0.584,0.13,0.639],[0.368,-0.437,0.141,0.663],[0.368,0.091,-0.034,0.275],[0.368,-0.255,0.18,0.749],[0.377,-0.316,0.095,0.561],[0.377,0.558,-0.045,0.251],[0.385,0.42,-0.041,0.259],[0.394,0.359,0.141,0.663],[0.403,-0.134,0.01,0.373],[0.403,0.16,-0.064,0.208],[0.411,0.472,0.236,0.875],[0.411,-0.654,0.045,0.451],[0.411,-0.212,0.144,0.671],[0.42,-0.506,0.113,0.6],[0.429,0.532,0.151,0.686],[0.429,-0.593,0.042,0.443],[0.429,-0.273,0.058,0.478],[0.437,-0.403,0.035,0.427],[0.446,0.385,0.18,0.749],[0.446,-0.082,-0.006,0.337],[0.472,0.489,0.293,1.0],[0.481,0.619,0.109,0.592],[0.481,0.273,0.074,0.514],[0.481,-0.662,0.024,0.404],[0.481,-0.229,0.065,0.494],[0.489,0.688,0.095,0.561],[0.489,0.212,0.079,0.525],[0.489,-0.489,0.06,0.482],[0.489,-0.377,-0.007,0.333],[0.489,-0.03,-0.018,0.31],[0.489,0.429,0.291,0.996],[0.489,0.749,-0.078,0.176],[0.506,-0.61,0.113,0.6],[0.515,0.325,0.121,0.62],[0.524,0.524,0.194,0.78],[0.532,-0.186,0.056,0.475],[0.541,-0.671,0.017,0.388],[0.55,-0.351,0.038,0.435],[0.55,0.429,0.25,0.906],[0.55,0.039,-0.034,0.275],[0.558,-0.472,0.015,0.384],[0.567,0.368,0.141,0.663],[0.584,0.55,0.081,0.529],[0.584,-0.628,0.109,0.592],[0.584,-0.143,0.038,0.435],[0.593,0.472,0.173,0.733],[0.602,-0.325,-0.016,0.314],[0.619,0.333,0.031,0.42],[0.619,-0.455,0.012,0.376],[0.636,0.584,0.014,0.38],[0.636,-0.1,0.017,0.388],[0.645,-0.645,0.134,0.647],[0.654,0.463,0.118,0.612],[0.662,-0.299,0.019,0.392],[0.68,-0.437,0.024,0.404],[0.688,-0.056,-0.023,0.298],[0.706,-0.662,0.109,0.592],[0.714,-0.273,-0.037,0.267],[0.723,0.455,0.091,0.553],[0.749,-0.42,-0.013,0.322],[0.766,-0.68,0.023,0.4],[0.784,0.455,-0.073,0.188],[0.81,-0.723,0.033,0.424],[0.87,-0.723,0.063,0.49],[0.922,-0.749,0.008,0.369]]},"dew":{"name":"이슬","colors":["#10b981","#22d3ee"],"desc":"잎맥이 살아있는 나뭇잎 끝과 매달린 물방울","count":340,"points":[[-0.888,-0.819,0.042,0.443],[-0.867,-0.755,0.063,0.49],[-0.856,-0.894,0.04,0.439],[-0.846,-0.691,-0.066,0.204],[-0.824,-0.809,0.187,0.765],[-0.814,-0.638,0.107,0.588],[-0.803,-0.734,0.247,0.898],[-0.793,-0.947,0.049,0.459],[-0.782,-0.574,0.086,0.541],[-0.761,-0.872,-0.018,0.31],[-0.75,-0.521,0.123,0.624],[-0.75,-0.085,0.044,0.447],[-0.75,-0.809,0.079,0.525],[-0.75,-0.149,0.063,0.49],[-0.75,-0.213,0.003,0.357],[-0.75,-0.628,0.134,0.647],[-0.739,-0.0,0.065,0.494],[-0.739,-0.298,0.03,0.416],[-0.729,-0.745,-0.006,0.337],[-0.718,0.085,0.114,0.604],[-0.718,-0.468,0.075,0.518],[-0.718,-0.383,0.079,0.525],[-0.707,-0.681,0.024,0.404],[-0.697,0.149,0.09,0.549],[-0.697,-0.117,0.213,0.824],[-0.697,-0.255,0.171,0.729],[-0.697,-0.181,0.197,0.788],[-0.686,-0.617,0.109,0.592],[-0.686,0.032,0.278,0.969],[-0.686,-0.043,0.241,0.886],[-0.686,-0.33,0.157,0.698],[-0.665,0.223,0.047,0.455],[-0.665,-0.415,0.158,0.702],[-0.654,-0.553,0.063,0.49],[-0.654,0.085,0.25,0.906],[-0.633,0.277,0.127,0.631],[-0.633,-0.0,0.192,0.776],[-0.622,0.149,0.245,0.894],[-0.612,-0.34,0.169,0.725],[-0.612,-0.277,0.111,0.596],[-0.601,0.33,0.04,0.439],[-0.601,-0.511,0.024,0.404],[-0.59,0.213,0.263,0.933],[-0.58,-0.415,0.195,0.784],[-0.569,0.106,0.197,0.788],[-0.559,0.266,0.27,0.949],[-0.548,0.394,0.132,0.643],[-0.548,-0.255,0.146,0.675],[-0.548,-0.362,0.181,0.753],[-0.548,0.043,0.213,0.824],[-0.548,-0.16,0.169,0.725],[-0.548,-0.021,0.188,0.769],[-0.537,-0.096,0.169,0.725],[-0.516,0.319,0.284,0.98],[-0.505,-0.309,0.248,0.902],[-0.505,-0.202,0.111,0.596],[-0.495,0.447,0.146,0.675],[-0.495,0.138,0.238,0.878],[-0.495,0.074,0.266,0.941],[-0.495,0.011,0.222,0.843],[-0.495,-0.053,0.12,0.616],[-0.484,0.202,0.238,0.878],[-0.484,-0.532,0.058,0.478],[-0.473,-0.128,0.132,0.643],[-0.463,0.266,0.264,0.937],[-0.452,0.383,0.25,0.906],[-0.441,-0.277,0.22,0.839],[-0.431,0.5,0.127,0.631],[-0.431,0.319,0.245,0.894],[-0.431,0.128,0.204,0.804],[-0.42,0.213,0.231,0.863],[-0.41,-0.181,0.245,0.894],[-0.41,-0.543,0.07,0.506],[-0.41,-0.064,0.127,0.631],[-0.399,-0.319,0.15,0.682],[-0.378,0.447,0.271,0.953],[-0.378,0.383,0.236,0.875],[-0.356,0.553,0.104,0.58],[-0.356,-0.277,0.16,0.706],[-0.346,-0.16,0.254,0.914],[-0.346,0.298,0.236,0.875],[-0.346,0.202,0.203,0.8],[-0.335,-0.096,0.151,0.686],[-0.335,-0.0,0.146,0.675],[-0.335,-0.553,0.003,0.357],[-0.324,0.479,0.285,0.984],[-0.293,-0.287,0.192,0.776],[-0.293,0.426,0.247,0.898],[-0.293,0.351,0.238,0.878],[-0.282,-0.053,0.28,0.973],[-0.282,0.053,0.187,0.765],[-0.282,-0.128,0.227,0.855],[-0.282,0.213,0.176,0.741],[-0.271,0.596,0.173,0.733],[-0.271,-0.553,0.038,0.435],[-0.271,-0.213,0.16,0.706],[-0.261,0.117,0.128,0.635],[-0.261,0.298,0.21,0.816],[-0.25,0.511,0.275,0.961],[-0.229,-0.298,0.187,0.765],[-0.229,-0.085,0.243,0.89],[-0.218,-0.011,0.213,0.824],[-0.218,0.17,0.116,0.608],[-0.218,0.383,0.18,0.749],[-0.218,0.457,0.25,0.906],[-0.218,-0.149,0.197,0.788],[-0.207,0.255,0.231,0.863],[-0.207,0.585,0.284,0.98],[-0.197,0.319,0.25,0.906],[-0.197,0.106,0.134,0.647],[-0.176,0.638,0.141,0.663],[-0.176,-0.255,0.13,0.639],[-0.165,0.426,0.243,0.89],[-0.165,-0.543,0.075,0.518],[-0.165,-0.053,0.248,0.902],[-0.154,0.032,0.264,0.937],[-0.154,0.553,0.263,0.933],[-0.154,0.362,0.227,0.855],[-0.154,-0.17,0.18,0.749],[-0.144,-0.309,0.174,0.737],[-0.144,-0.479,0.125,0.627],[-0.133,0.489,0.243,0.89],[-0.133,0.298,0.188,0.769],[-0.122,0.085,0.208,0.812],[-0.112,0.66,0.148,0.678],[-0.112,-0.128,0.195,0.784],[-0.101,-0.532,0.074,0.514],[-0.101,-0.021,0.225,0.851],[-0.101,0.17,0.134,0.647],[-0.101,0.426,0.254,0.914],[-0.09,0.596,0.277,0.965],[-0.09,0.532,0.263,0.933],[-0.069,-0.479,0.178,0.745],[-0.069,0.372,0.218,0.835],[-0.059,-0.309,0.148,0.678],[-0.059,0.128,0.229,0.859],[-0.059,0.064,0.254,0.914],[-0.059,0.468,0.248,0.902],[-0.037,0.681,0.146,0.675],[-0.037,-0.032,0.238,0.878],[-0.027,0.606,0.266,0.941],[-0.016,-0.511,0.07,0.506],[-0.016,0.223,0.123,0.624],[-0.016,0.521,0.254,0.914],[-0.005,0.16,0.264,0.937],[-0.005,0.096,0.234,0.871],[-0.005,0.362,0.187,0.765],[0.005,0.011,0.229,0.859],[0.005,0.426,0.233,0.867],[0.005,-0.106,0.173,0.733],[0.016,-0.457,0.176,0.741],[0.016,0.649,0.293,1.0],[0.027,-0.298,0.121,0.62],[0.027,0.564,0.255,0.918],[0.037,0.266,0.185,0.761],[0.037,0.489,0.238,0.878],[0.048,0.702,0.107,0.588],[0.048,-0.043,0.203,0.8],[0.048,0.191,0.27,0.949],[0.048,0.128,0.238,0.878],[0.059,-0.415,0.188,0.769],[0.069,0.617,0.261,0.929],[0.069,0.436,0.213,0.824],[0.069,0.043,0.217,0.831],[0.08,0.372,0.173,0.733],[0.09,-0.085,0.158,0.702],[0.09,0.553,0.243,0.89],[0.101,-0.468,0.081,0.529],[0.101,0.223,0.229,0.859],[0.101,-0.011,0.164,0.714],[0.101,0.16,0.25,0.906],[0.101,0.489,0.22,0.839],[0.112,0.681,0.264,0.937],[0.122,0.309,0.215,0.827],[0.133,0.415,0.169,0.725],[0.133,-0.404,0.19,0.773],[0.144,-0.053,0.255,0.918],[0.154,0.617,0.241,0.886],[0.154,0.074,0.222,0.843],[0.165,0.723,0.105,0.584],[0.165,0.234,0.224,0.847],[0.165,0.5,0.197,0.788],[0.165,0.17,0.24,0.882],[0.186,0.34,0.13,0.639],[0.186,-0.011,0.157,0.698],[0.197,0.564,0.213,0.824],[0.197,0.67,0.266,0.941],[0.197,0.436,0.165,0.718],[0.207,-0.415,0.044,0.447],[0.207,-0.351,0.22,0.839],[0.218,0.266,0.245,0.894],[0.218,0.138,0.227,0.855],[0.229,0.734,0.09,0.549],[0.229,0.489,0.21,0.816],[0.239,-0.043,0.194,0.78],[0.239,0.617,0.257,0.922],[0.239,0.394,0.148,0.678],[0.239,0.032,0.171,0.729],[0.25,0.33,0.195,0.784],[0.25,0.202,0.27,0.949],[0.25,-0.298,0.19,0.773],[0.261,0.096,0.208,0.812],[0.261,0.553,0.211,0.82],[0.271,-0.372,0.088,0.545],[0.282,0.681,0.247,0.898],[0.293,0.745,0.088,0.545],[0.293,0.479,0.151,0.686],[0.303,0.362,0.252,0.91],[0.303,0.298,0.257,0.922],[0.303,0.617,0.22,0.839],[0.314,0.223,0.241,0.886],[0.324,-0.33,0.12,0.616],[0.324,-0.021,0.178,0.745],[0.324,0.426,0.123,0.624],[0.324,0.128,0.204,0.804],[0.335,-0.255,0.201,0.796],[0.346,0.66,0.225,0.851],[0.346,0.511,0.16,0.706],[0.346,-0.191,0.1,0.573],[0.356,0.723,0.263,0.933],[0.356,0.266,0.233,0.867],[0.356,0.574,0.203,0.8],[0.367,0.191,0.218,0.835],[0.378,0.33,0.257,0.922],[0.388,0.426,0.224,0.847],[0.388,-0.011,0.132,0.643],[0.399,0.766,0.07,0.506],[0.41,-0.255,0.053,0.467],[0.41,0.489,0.165,0.718],[0.41,-0.181,0.208,0.812],[0.41,0.67,0.227,0.855],[0.41,0.138,0.183,0.757],[0.42,0.234,0.22,0.839],[0.42,0.574,0.173,0.733],[0.431,-0.755,0.061,0.486],[0.431,-0.681,0.141,0.663],[0.441,-0.617,0.091,0.553],[0.441,0.372,0.254,0.914],[0.441,0.298,0.208,0.812],[0.452,0.723,0.259,0.925],[0.452,0.436,0.259,0.925],[0.463,-0.83,0.098,0.569],[0.463,-0.117,0.197,0.788],[0.463,0.191,0.188,0.769],[0.473,0.5,0.21,0.816],[0.473,-0.181,0.121,0.62],[0.473,-0.543,0.044,0.447],[0.473,-0.053,0.127,0.631],[0.484,0.787,0.083,0.533],[0.495,-0.66,0.238,0.878],[0.495,0.255,0.208,0.812],[0.495,0.628,0.174,0.737],[0.505,-0.489,0.054,0.471],[0.505,-0.596,0.167,0.722],[0.505,0.404,0.236,0.875],[0.516,-0.894,0.077,0.522],[0.516,-0.011,0.174,0.737],[0.516,0.34,0.206,0.808],[0.527,-0.117,0.03,0.416],[0.527,-0.713,0.266,0.941],[0.527,0.745,0.243,0.89],[0.537,-0.436,0.051,0.463],[0.537,-0.543,0.268,0.945],[0.548,0.574,0.222,0.843],[0.548,0.809,0.077,0.522],[0.559,0.266,0.167,0.722],[0.559,0.691,0.176,0.741],[0.569,-0.053,0.042,0.443],[0.569,0.074,0.171,0.729],[0.569,-0.596,0.224,0.847],[0.569,0.489,0.25,0.906],[0.569,-0.766,0.148,0.678],[0.58,-0.362,0.045,0.451],[0.58,-0.67,0.233,0.867],[0.58,0.372,0.197,0.788],[0.59,-0.936,0.053,0.467],[0.59,0.617,0.263,0.933],[0.59,0.766,0.211,0.82],[0.601,-0.457,0.234,0.871],[0.601,0.138,0.15,0.682],[0.601,0.436,0.217,0.831],[0.612,0.021,0.058,0.478],[0.612,-0.298,0.074,0.514],[0.612,0.83,0.178,0.745],[0.612,-0.723,0.22,0.839],[0.612,-0.543,0.215,0.827],[0.633,0.67,0.255,0.918],[0.633,0.202,0.174,0.737],[0.633,0.33,0.134,0.647],[0.644,0.085,0.04,0.439],[0.644,0.564,0.236,0.875],[0.644,0.5,0.208,0.812],[0.644,-0.84,0.134,0.647],[0.654,0.266,0.16,0.706],[0.665,0.862,0.102,0.576],[0.665,0.798,0.208,0.812],[0.665,-0.606,0.229,0.859],[0.676,-0.223,0.056,0.475],[0.676,0.149,-0.043,0.255],[0.676,0.734,0.195,0.784],[0.676,-0.745,0.19,0.773],[0.676,-0.543,0.194,0.78],[0.686,0.362,0.157,0.698],[0.686,-0.67,0.222,0.843],[0.697,0.213,0.079,0.525],[0.697,-0.872,0.225,0.851],[0.697,-0.809,0.181,0.753],[0.697,0.532,0.148,0.678],[0.707,-0.936,0.16,0.706],[0.707,-0.309,0.128,0.635],[0.707,0.436,0.157,0.698],[0.707,0.681,0.215,0.827],[0.718,0.617,0.164,0.714],[0.729,0.298,0.015,0.384],[0.729,0.851,0.218,0.835],[0.729,-0.628,0.181,0.753],[0.729,-0.713,0.181,0.753],[0.739,0.777,0.218,0.835],[0.739,-0.553,0.144,0.671],[0.75,0.915,0.135,0.651],[0.75,-0.383,0.07,0.506],[0.75,0.383,0.077,0.522],[0.761,-0.851,0.227,0.855],[0.761,-0.787,0.257,0.922],[0.771,-0.915,0.068,0.502],[0.771,0.468,0.026,0.408],[0.782,0.532,0.042,0.443],[0.793,-0.457,0.113,0.6],[0.793,0.606,0.065,0.494],[0.803,0.702,0.081,0.529],[0.803,0.766,0.162,0.71],[0.814,0.862,-0.0,0.349],[0.814,0.926,-0.05,0.239],[0.824,-0.872,0.091,0.553],[0.824,-0.766,0.21,0.816],[0.824,-0.702,0.188,0.769],[0.835,-0.532,0.104,0.58],[0.856,-0.819,0.165,0.718],[0.878,-0.638,0.104,0.58],[0.888,-0.702,0.035,0.427]]},"mist":{"name":"안개","colors":["#f8fafc","#ddd6fe"],"desc":"완만한 언덕 허리를 감싸는 수평 3단 연무 층","count":123,"points":[[-0.803,-0.342,0.005,0.361],[-0.795,0.026,-0.041,0.259],[-0.786,-0.128,-0.018,0.31],[-0.761,-0.564,-0.103,0.122],[-0.744,-0.333,0.023,0.4],[-0.735,0.026,0.001,0.353],[-0.726,-0.128,0.021,0.396],[-0.701,-0.564,-0.085,0.161],[-0.684,-0.333,0.06,0.482],[-0.675,0.026,0.026,0.408],[-0.667,-0.137,-0.002,0.345],[-0.641,-0.564,-0.075,0.184],[-0.624,-0.333,0.079,0.525],[-0.607,-0.145,0.04,0.439],[-0.598,0.017,0.051,0.463],[-0.581,-0.564,-0.057,0.224],[-0.564,-0.333,0.044,0.447],[-0.538,-0.162,0.017,0.388],[-0.538,0.009,0.044,0.447],[-0.53,-0.393,0.135,0.651],[-0.521,-0.564,-0.053,0.231],[-0.479,-0.342,0.093,0.557],[-0.479,-0.017,0.075,0.518],[-0.479,-0.171,0.035,0.427],[-0.462,-0.564,-0.046,0.247],[-0.453,-0.453,0.141,0.663],[-0.419,-0.35,0.104,0.58],[-0.402,-0.043,0.04,0.439],[-0.393,-0.453,0.148,0.678],[-0.385,-0.564,-0.043,0.255],[-0.376,-0.393,0.15,0.682],[-0.342,-0.06,0.04,0.439],[-0.325,-0.462,0.143,0.667],[-0.316,-0.368,0.118,0.612],[-0.308,-0.564,-0.037,0.267],[-0.282,-0.419,0.176,0.741],[-0.274,-0.068,0.015,0.384],[-0.265,-0.479,0.125,0.627],[-0.248,-0.564,-0.041,0.259],[-0.231,-0.385,0.165,0.718],[-0.214,-0.444,0.164,0.714],[-0.205,-0.077,0.037,0.431],[-0.171,0.128,-0.036,0.271],[-0.171,-0.487,0.116,0.608],[-0.162,-0.564,-0.034,0.275],[-0.145,-0.402,0.155,0.694],[-0.145,-0.077,0.045,0.451],[-0.137,0.077,-0.013,0.322],[-0.111,-0.462,0.146,0.675],[-0.111,0.333,-0.055,0.227],[-0.094,0.12,0.008,0.369],[-0.077,-0.359,0.075,0.518],[-0.068,-0.419,0.167,0.722],[-0.06,-0.564,-0.027,0.29],[-0.06,0.068,-0.029,0.286],[-0.051,0.333,-0.062,0.212],[-0.043,-0.068,0.003,0.357],[-0.043,-0.479,0.135,0.651],[-0.017,-0.342,0.012,0.376],[-0.009,-0.427,0.113,0.6],[0.0,0.068,-0.016,0.314],[0.009,-0.564,-0.027,0.29],[0.009,0.333,-0.052,0.235],[0.017,0.128,-0.004,0.341],[0.017,-0.068,-0.009,0.329],[0.017,-0.487,0.128,0.635],[0.043,-0.333,0.09,0.549],[0.051,-0.436,0.079,0.525],[0.06,0.068,-0.011,0.325],[0.068,-0.564,-0.027,0.29],[0.077,0.128,0.033,0.424],[0.077,-0.496,0.121,0.62],[0.094,-0.068,-0.032,0.278],[0.111,-0.316,0.038,0.435],[0.12,-0.453,0.137,0.655],[0.12,0.077,0.028,0.412],[0.128,-0.564,-0.027,0.29],[0.145,-0.368,0.091,0.553],[0.154,-0.068,-0.066,0.204],[0.171,-0.308,0.146,0.675],[0.179,-0.462,0.105,0.584],[0.179,0.085,0.019,0.392],[0.205,-0.359,0.111,0.596],[0.214,-0.564,-0.02,0.306],[0.214,-0.077,-0.053,0.231],[0.231,0.179,0.033,0.424],[0.239,-0.47,0.097,0.565],[0.248,-0.291,0.143,0.667],[0.274,-0.564,-0.018,0.31],[0.282,0.128,0.058,0.478],[0.291,0.197,0.051,0.463],[0.299,-0.479,0.095,0.561],[0.299,-0.342,0.127,0.631],[0.325,-0.274,0.107,0.588],[0.333,-0.564,-0.022,0.302],[0.342,0.103,-0.0,0.349],[0.342,0.162,0.097,0.565],[0.35,0.222,0.017,0.388],[0.359,-0.487,0.084,0.537],[0.385,-0.265,0.143,0.667],[0.393,-0.564,-0.022,0.302],[0.402,-0.333,0.134,0.647],[0.402,0.137,0.053,0.467],[0.444,-0.256,0.128,0.635],[0.453,0.248,0.001,0.353],[0.462,-0.564,-0.036,0.271],[0.462,-0.333,0.128,0.635],[0.462,0.162,0.084,0.537],[0.521,-0.564,-0.046,0.247],[0.521,-0.333,0.118,0.612],[0.538,-0.248,0.12,0.616],[0.564,0.239,0.065,0.494],[0.581,-0.564,-0.052,0.235],[0.581,-0.333,0.1,0.573],[0.598,-0.248,0.121,0.62],[0.641,-0.564,-0.076,0.18],[0.641,0.231,0.003,0.357],[0.658,-0.248,0.095,0.561],[0.701,-0.564,-0.092,0.145],[0.701,0.214,0.014,0.38],[0.718,-0.248,0.042,0.443],[0.761,0.205,-0.052,0.235],[0.778,-0.248,-0.022,0.302]]},"lake":{"name":"호수","colors":["#38bdf8","#fde68a"],"desc":"고요한 타원 수면 위 전나무 2그루와 상하 대칭 물그림자","count":259,"points":[[-0.956,-0.246,0.086,0.541],[-0.956,-0.158,0.116,0.608],[-0.904,-0.096,0.105,0.584],[-0.904,-0.298,0.09,0.549],[-0.895,-0.167,0.049,0.459],[-0.895,-0.237,0.139,0.659],[-0.851,-0.061,0.107,0.588],[-0.851,-0.123,0.107,0.588],[-0.833,-0.333,0.075,0.518],[-0.825,-0.175,0.146,0.675],[-0.781,-0.079,0.178,0.745],[-0.763,-0.465,0.024,0.404],[-0.754,-0.36,0.081,0.529],[-0.754,-0.018,0.137,0.655],[-0.728,-0.158,0.132,0.643],[-0.719,-0.07,0.165,0.718],[-0.711,-0.237,0.15,0.682],[-0.693,-0.377,-0.0,0.349],[-0.684,0.009,0.109,0.592],[-0.675,0.149,0.045,0.451],[-0.675,-0.456,0.113,0.6],[-0.675,-0.184,0.173,0.733],[-0.675,-0.307,0.144,0.671],[-0.667,-0.123,0.075,0.518],[-0.649,0.281,0.045,0.451],[-0.649,-0.246,0.187,0.765],[-0.632,-0.386,0.144,0.671],[-0.632,0.193,0.107,0.588],[-0.632,-0.061,0.178,0.745],[-0.623,0.026,0.102,0.576],[-0.614,-0.509,0.077,0.522],[-0.614,-0.184,0.158,0.702],[-0.614,-0.298,0.155,0.694],[-0.605,0.412,0.091,0.553],[-0.596,-0.447,0.079,0.525],[-0.596,0.114,0.053,0.467],[-0.596,-0.114,0.049,0.459],[-0.588,0.281,0.18,0.749],[-0.579,0.36,0.107,0.588],[-0.57,-0.061,0.148,0.678],[-0.561,0.544,0.125,0.627],[-0.561,0.474,0.058,0.478],[-0.561,0.167,0.155,0.694],[-0.561,0.228,0.238,0.878],[-0.553,-0.404,0.024,0.404],[-0.544,0.044,0.088,0.545],[-0.535,-0.518,0.042,0.443],[-0.535,0.316,0.206,0.808],[-0.526,-0.167,0.146,0.675],[-0.526,0.395,0.25,0.906],[-0.518,0.123,0.158,0.702],[-0.509,0.64,0.141,0.663],[-0.509,0.57,0.277,0.965],[-0.509,0.509,0.241,0.886],[-0.509,-0.105,0.005,0.361],[-0.509,0.263,0.167,0.722],[-0.5,-0.009,0.113,0.6],[-0.5,0.447,0.19,0.773],[-0.474,0.333,0.188,0.769],[-0.465,-0.061,0.084,0.537],[-0.456,0.596,0.014,0.38],[-0.456,-0.14,0.195,0.784],[-0.456,0.175,0.139,0.659],[-0.447,0.053,0.165,0.718],[-0.447,0.395,0.135,0.651],[-0.439,-0.009,0.218,0.835],[-0.43,-0.614,0.118,0.612],[-0.43,0.474,0.09,0.549],[-0.43,0.123,0.068,0.502],[-0.421,0.535,0.035,0.427],[-0.421,-0.526,0.104,0.58],[-0.421,-0.193,0.169,0.725],[-0.412,0.289,0.167,0.722],[-0.412,0.228,0.157,0.698],[-0.404,0.351,0.021,0.396],[-0.386,0.061,0.148,0.678],[-0.386,0.412,0.148,0.678],[-0.386,-0.053,0.183,0.757],[-0.386,-0.404,0.143,0.667],[-0.386,-0.474,0.12,0.616],[-0.377,-0.57,-0.029,0.286],[-0.368,-0.632,0.111,0.596],[-0.36,0.193,0.067,0.498],[-0.36,0.114,0.123,0.624],[-0.36,-0.184,0.206,0.808],[-0.36,-0.272,0.194,0.78],[-0.351,0.289,0.042,0.443],[-0.351,-0.105,0.035,0.427],[-0.333,-0.325,0.19,0.773],[-0.325,-0.053,0.171,0.729],[-0.325,-0.482,0.072,0.51],[-0.316,0.018,0.247,0.898],[-0.289,0.07,0.06,0.482],[-0.289,-0.219,0.225,0.851],[-0.289,-0.386,0.158,0.702],[-0.281,0.158,0.123,0.624],[-0.281,-0.649,0.072,0.51],[-0.272,0.237,0.104,0.58],[-0.272,-0.14,0.215,0.827],[-0.272,-0.289,0.21,0.816],[-0.263,-0.482,0.093,0.557],[-0.254,0.009,0.22,0.839],[-0.246,0.325,0.118,0.612],[-0.246,-0.342,0.16,0.706],[-0.228,0.061,0.218,0.835],[-0.228,-0.053,0.146,0.675],[-0.228,0.184,0.13,0.639],[-0.219,0.263,0.195,0.784],[-0.219,-0.412,0.144,0.671],[-0.211,0.43,0.153,0.69],[-0.202,-0.658,0.074,0.514],[-0.202,-0.482,0.107,0.588],[-0.193,0.009,0.213,0.824],[-0.193,0.114,0.116,0.608],[-0.184,-0.105,0.169,0.725],[-0.184,-0.544,0.086,0.541],[-0.158,0.395,0.045,0.451],[-0.158,-0.044,0.203,0.8],[-0.158,-0.43,0.128,0.635],[-0.149,0.061,0.218,0.835],[-0.149,0.175,0.093,0.557],[-0.14,0.316,0.102,0.576],[-0.14,-0.368,0.143,0.667],[-0.132,-0.667,-0.0,0.349],[-0.132,-0.518,0.13,0.639],[-0.123,0.237,0.047,0.455],[-0.123,-0.307,0.178,0.745],[-0.123,0.009,0.208,0.812],[-0.114,-0.14,0.211,0.82],[-0.105,-0.219,0.206,0.808],[-0.096,0.14,0.067,0.498],[-0.096,-0.044,0.165,0.718],[-0.088,0.061,0.227,0.855],[-0.079,-0.456,0.155,0.694],[-0.07,-0.096,0.153,0.69],[-0.07,-0.667,0.072,0.51],[-0.07,-0.518,0.164,0.714],[-0.07,-0.351,0.167,0.722],[-0.061,-0.272,0.217,0.831],[-0.061,0.009,0.229,0.859],[-0.053,-0.193,0.238,0.878],[-0.026,0.061,0.215,0.827],[-0.018,-0.474,0.213,0.824],[-0.018,-0.035,0.173,0.733],[-0.018,-0.123,0.224,0.847],[-0.018,-0.316,0.187,0.765],[-0.009,-0.535,0.222,0.843],[0.0,-0.667,0.083,0.533],[0.0,-0.596,0.153,0.69],[0.0,-0.219,0.227,0.855],[0.026,-0.272,0.213,0.824],[0.035,0.061,0.188,0.769],[0.035,-0.009,0.174,0.737],[0.035,-0.079,0.15,0.682],[0.035,-0.342,0.171,0.729],[0.044,-0.482,0.162,0.71],[0.044,-0.14,0.229,0.859],[0.061,-0.579,0.116,0.608],[0.061,-0.421,0.146,0.675],[0.07,-0.202,0.231,0.863],[0.079,-0.667,0.067,0.498],[0.096,0.061,0.083,0.533],[0.096,-0.114,0.224,0.847],[0.096,-0.289,0.201,0.796],[0.096,-0.368,0.162,0.71],[0.105,-0.018,0.084,0.537],[0.105,-0.482,0.185,0.761],[0.123,-0.579,0.167,0.722],[0.123,-0.421,0.194,0.78],[0.123,-0.237,0.225,0.851],[0.14,-0.667,0.003,0.357],[0.149,0.026,0.204,0.804],[0.149,-0.184,0.238,0.878],[0.158,-0.105,0.224,0.847],[0.167,-0.491,0.165,0.718],[0.167,-0.351,0.18,0.749],[0.193,-0.404,0.218,0.835],[0.193,-0.579,0.181,0.753],[0.193,-0.298,0.199,0.792],[0.193,-0.228,0.229,0.859],[0.202,0.053,0.203,0.8],[0.202,-0.018,0.105,0.584],[0.219,-0.465,0.132,0.643],[0.219,-0.114,0.236,0.875],[0.219,-0.175,0.236,0.875],[0.228,-0.658,0.067,0.498],[0.246,-0.351,0.192,0.776],[0.254,-0.579,0.158,0.702],[0.263,0.053,0.026,0.408],[0.272,-0.018,0.072,0.51],[0.272,-0.404,0.222,0.843],[0.272,-0.298,0.201,0.796],[0.281,-0.465,0.148,0.678],[0.281,-0.175,0.222,0.843],[0.281,-0.096,0.218,0.835],[0.289,-0.237,0.224,0.847],[0.307,-0.351,0.188,0.769],[0.316,-0.649,0.058,0.478],[0.316,-0.579,0.114,0.604],[0.325,0.044,0.183,0.757],[0.333,-0.404,0.19,0.773],[0.342,-0.096,0.234,0.871],[0.342,-0.193,0.206,0.808],[0.342,-0.465,0.19,0.773],[0.36,-0.026,0.132,0.643],[0.36,-0.263,0.201,0.796],[0.377,-0.64,0.058,0.478],[0.377,-0.579,0.091,0.553],[0.377,-0.36,0.165,0.718],[0.404,-0.096,0.248,0.902],[0.404,-0.421,0.15,0.682],[0.404,-0.193,0.199,0.792],[0.412,-0.482,0.188,0.769],[0.421,0.035,0.135,0.651],[0.421,-0.254,0.183,0.757],[0.421,-0.316,0.144,0.671],[0.439,-0.632,0.007,0.365],[0.456,-0.035,0.139,0.659],[0.465,-0.175,0.153,0.69],[0.465,-0.404,0.109,0.592],[0.474,-0.474,0.141,0.663],[0.482,0.026,0.158,0.702],[0.482,-0.088,0.222,0.843],[0.482,-0.246,0.15,0.682],[0.518,-0.605,0.093,0.557],[0.518,-0.518,0.051,0.463],[0.535,-0.114,0.174,0.737],[0.544,0.018,0.141,0.663],[0.544,-0.044,0.1,0.573],[0.553,-0.246,0.151,0.686],[0.553,-0.175,0.148,0.678],[0.561,-0.439,0.019,0.392],[0.596,-0.509,0.044,0.447],[0.596,-0.114,0.155,0.694],[0.605,-0.395,0.09,0.549],[0.605,-0.053,0.102,0.576],[0.614,-0.246,0.157,0.698],[0.632,-0.0,0.183,0.757],[0.632,-0.447,0.007,0.365],[0.667,-0.5,0.095,0.561],[0.667,-0.061,0.031,0.42],[0.675,-0.246,0.146,0.675],[0.684,-0.377,0.098,0.569],[0.711,-0.018,0.157,0.698],[0.711,-0.456,0.047,0.455],[0.728,-0.079,0.113,0.6],[0.737,-0.246,0.128,0.635],[0.746,-0.36,0.13,0.639],[0.763,-0.482,0.065,0.494],[0.789,-0.044,0.134,0.647],[0.807,-0.342,0.074,0.514],[0.807,-0.105,0.139,0.659],[0.842,-0.289,0.104,0.58],[0.851,-0.149,0.141,0.663],[0.86,-0.079,0.143,0.667],[0.904,-0.289,0.135,0.651],[0.912,-0.114,0.007,0.365],[0.947,-0.246,0.054,0.471],[0.956,-0.184,0.033,0.424]]},"wave":{"name":"파도","colors":["#2563eb","#a5f3fc"],"desc":"역동적으로 말아 올라가는 물마루와 물방울","count":340,"points":[[-0.964,0.054,0.077,0.522],[-0.964,-0.438,0.03,0.416],[-0.964,-0.009,0.01,0.373],[-0.964,-0.5,-0.002,0.345],[-0.964,-0.071,-0.007,0.333],[-0.964,-0.571,0.005,0.361],[-0.964,-0.634,-0.006,0.337],[-0.964,-0.714,-0.0,0.349],[-0.964,-0.375,-0.0,0.349],[-0.964,-0.286,-0.007,0.333],[-0.964,-0.777,-0.009,0.329],[-0.964,-0.205,-0.034,0.275],[-0.964,-0.134,-0.045,0.251],[-0.911,0.098,0.058,0.478],[-0.902,-0.089,0.084,0.537],[-0.902,-0.571,0.157,0.698],[-0.884,-0.196,0.118,0.612],[-0.866,-0.455,0.236,0.875],[-0.866,-0.259,0.15,0.682],[-0.866,0.054,0.245,0.894],[-0.857,-0.786,0.06,0.482],[-0.848,0.125,0.135,0.651],[-0.848,-0.607,0.07,0.506],[-0.839,-0.321,0.15,0.682],[-0.821,-0.062,0.083,0.533],[-0.821,-0.5,0.195,0.784],[-0.804,-0.375,0.114,0.604],[-0.804,0.08,0.24,0.882],[-0.795,0.161,0.072,0.51],[-0.795,-0.786,0.06,0.482],[-0.786,-0.598,0.167,0.722],[-0.768,-0.464,0.188,0.769],[-0.768,-0.027,0.143,0.667],[-0.75,0.116,0.261,0.929],[-0.75,-0.152,0.123,0.624],[-0.741,0.205,0.019,0.392],[-0.732,-0.786,0.061,0.486],[-0.732,-0.214,0.187,0.765],[-0.723,-0.58,0.141,0.663],[-0.714,0.045,0.162,0.71],[-0.705,-0.464,0.233,0.867],[-0.688,0.259,0.111,0.596],[-0.688,-0.295,0.18,0.749],[-0.688,0.134,0.236,0.875],[-0.679,-0.527,0.18,0.749],[-0.679,0.196,0.293,1.0],[-0.67,-0.786,0.063,0.49],[-0.643,-0.455,0.217,0.831],[-0.643,-0.143,0.188,0.769],[-0.643,0.036,0.167,0.722],[-0.634,-0.357,0.13,0.639],[-0.625,0.33,0.144,0.671],[-0.625,-0.554,0.077,0.522],[-0.625,0.223,0.271,0.953],[-0.616,-0.036,0.123,0.624],[-0.607,-0.214,0.19,0.773],[-0.589,0.08,0.068,0.502],[-0.58,0.018,0.215,0.827],[-0.58,-0.786,0.058,0.478],[-0.58,0.286,0.273,0.957],[-0.571,-0.438,0.236,0.875],[-0.571,0.402,-0.002,0.345],[-0.571,-0.527,0.206,0.808],[-0.562,0.134,0.176,0.741],[-0.562,0.196,0.224,0.847],[-0.554,-0.286,0.22,0.839],[-0.554,-0.036,0.132,0.643],[-0.545,-0.58,0.187,0.765],[-0.536,0.339,0.28,0.973],[-0.527,0.455,0.105,0.584],[-0.518,-0.786,0.058,0.478],[-0.518,-0.098,0.19,0.773],[-0.5,-0.411,0.22,0.839],[-0.5,0.205,0.188,0.769],[-0.491,-0.161,0.194,0.78],[-0.491,0.393,0.271,0.953],[-0.482,-0.634,0.197,0.788],[-0.473,0.268,0.243,0.89],[-0.464,0.527,0.051,0.463],[-0.464,-0.562,0.151,0.686],[-0.455,-0.214,0.194,0.78],[-0.446,-0.5,0.199,0.792],[-0.446,0.018,0.195,0.784],[-0.446,0.464,0.293,1.0],[-0.446,0.08,0.116,0.608],[-0.438,0.196,0.151,0.686],[-0.438,-0.786,0.056,0.475],[-0.429,-0.366,0.185,0.761],[-0.429,0.321,0.236,0.875],[-0.42,0.571,0.031,0.42],[-0.42,-0.071,0.229,0.859],[-0.411,-0.268,0.151,0.686],[-0.411,0.143,0.063,0.49],[-0.402,0.375,0.231,0.863],[-0.402,0.268,0.257,0.922],[-0.402,0.509,0.28,0.973],[-0.384,-0.482,0.181,0.753],[-0.375,-0.152,0.208,0.812],[-0.366,0.616,0.114,0.604],[-0.366,-0.321,0.19,0.773],[-0.366,-0.643,0.104,0.58],[-0.357,0.33,0.252,0.91],[-0.357,0.188,0.234,0.871],[-0.357,0.116,0.125,0.627],[-0.348,0.411,0.132,0.643],[-0.339,0.25,0.128,0.635],[-0.33,-0.205,0.144,0.671],[-0.33,-0.786,0.053,0.467],[-0.321,-0.705,0.16,0.706],[-0.321,0.054,0.151,0.686],[-0.321,-0.554,0.086,0.541],[-0.321,0.562,0.277,0.965],[-0.312,-0.009,0.169,0.725],[-0.304,0.455,0.072,0.51],[-0.304,0.634,0.243,0.89],[-0.304,-0.438,0.225,0.851],[-0.295,0.321,0.222,0.843],[-0.295,-0.295,0.21,0.816],[-0.295,-0.5,0.123,0.624],[-0.286,-0.616,0.054,0.471],[-0.277,-0.759,0.215,0.827],[-0.277,-0.098,0.151,0.686],[-0.268,0.688,0.097,0.565],[-0.259,-0.562,0.217,0.831],[-0.25,0.161,0.121,0.62],[-0.25,0.607,0.275,0.961],[-0.241,0.286,0.181,0.753],[-0.241,0.5,0.107,0.588],[-0.241,-0.429,0.217,0.831],[-0.241,0.375,0.12,0.616],[-0.232,-0.25,0.229,0.859],[-0.223,0.214,0.185,0.761],[-0.223,-0.312,0.245,0.894],[-0.214,0.062,0.188,0.769],[-0.214,-0.643,0.091,0.553],[-0.205,-0.0,0.197,0.788],[-0.205,-0.786,0.058,0.478],[-0.205,-0.491,0.056,0.475],[-0.205,0.429,0.141,0.663],[-0.188,0.732,0.104,0.58],[-0.188,0.116,0.176,0.741],[-0.188,0.598,0.254,0.914],[-0.179,0.527,0.16,0.706],[-0.179,-0.071,0.153,0.69],[-0.179,-0.696,0.192,0.776],[-0.179,-0.375,0.241,0.886],[-0.17,-0.17,0.187,0.765],[-0.17,0.268,0.143,0.667],[-0.17,-0.232,0.236,0.875],[-0.161,0.652,0.277,0.965],[-0.152,-0.464,0.197,0.788],[-0.152,0.357,0.18,0.749],[-0.134,0.571,0.234,0.871],[-0.125,-0.732,0.162,0.71],[-0.125,-0.67,0.107,0.588],[-0.116,0.759,0.155,0.694],[-0.116,-0.384,0.201,0.796],[-0.116,0.089,0.19,0.773],[-0.107,0.161,0.139,0.659],[-0.107,0.411,0.123,0.624],[-0.107,0.625,0.248,0.902],[-0.098,-0.018,0.199,0.792],[-0.098,-0.786,0.07,0.506],[-0.089,-0.143,0.252,0.91],[-0.089,0.223,0.183,0.757],[-0.089,-0.554,0.157,0.698],[-0.08,-0.08,0.187,0.765],[-0.08,0.688,0.282,0.976],[-0.08,-0.214,0.241,0.886],[-0.071,-0.339,0.203,0.8],[-0.071,0.036,0.194,0.78],[-0.062,0.562,0.188,0.769],[-0.062,0.277,0.114,0.604],[-0.054,-0.616,0.139,0.659],[-0.054,0.741,0.284,0.98],[-0.036,-0.17,0.243,0.89],[-0.036,-0.786,0.068,0.502],[-0.036,-0.723,0.15,0.682],[-0.027,-0.446,0.19,0.773],[-0.027,0.33,0.116,0.608],[-0.027,0.661,0.247,0.898],[-0.027,0.473,0.047,0.455],[-0.009,0.786,0.144,0.671],[-0.009,-0.223,0.241,0.886],[0.0,0.089,0.024,0.404],[0.0,0.536,0.22,0.839],[0.0,0.714,0.291,0.996],[0.009,0.152,0.049,0.459],[0.009,-0.009,0.014,0.38],[0.018,-0.554,0.195,0.784],[0.018,-0.679,0.188,0.769],[0.018,0.429,0.12,0.616],[0.027,-0.071,0.037,0.431],[0.027,0.286,0.137,0.655],[0.036,0.223,0.1,0.573],[0.045,-0.188,0.22,0.839],[0.045,-0.438,0.167,0.722],[0.054,-0.125,0.017,0.388],[0.054,-0.786,0.047,0.455],[0.054,-0.25,0.234,0.871],[0.062,-0.5,0.116,0.608],[0.062,0.705,0.243,0.89],[0.062,0.589,0.263,0.933],[0.071,0.795,0.086,0.541],[0.071,0.455,0.266,0.941],[0.071,0.518,0.233,0.867],[0.089,0.295,0.107,0.588],[0.089,-0.321,0.245,0.894],[0.107,-0.205,0.035,0.427],[0.107,-0.723,0.183,0.757],[0.116,-0.268,0.12,0.616],[0.116,-0.786,0.051,0.463],[0.116,-0.473,0.197,0.788],[0.125,-0.402,0.204,0.804],[0.125,0.696,0.25,0.906],[0.125,0.759,0.289,0.992],[0.143,0.518,0.111,0.596],[0.143,-0.527,0.15,0.682],[0.152,-0.33,0.247,0.898],[0.161,0.339,0.042,0.443],[0.17,-0.696,0.128,0.635],[0.179,0.786,0.157,0.698],[0.179,-0.277,0.067,0.498],[0.179,-0.759,0.188,0.769],[0.179,0.643,0.27,0.949],[0.179,0.58,0.201,0.796],[0.188,0.714,0.275,0.961],[0.196,-0.491,0.194,0.78],[0.205,0.473,0.135,0.651],[0.205,-0.402,0.217,0.831],[0.214,0.402,0.162,0.71],[0.214,-0.562,0.199,0.792],[0.232,0.616,0.278,0.969],[0.232,0.554,0.248,0.902],[0.241,-0.723,0.16,0.706],[0.25,-0.321,0.123,0.624],[0.25,0.259,0.024,0.404],[0.259,-0.786,0.045,0.451],[0.259,-0.438,0.195,0.784],[0.277,0.759,0.144,0.671],[0.277,-0.554,0.171,0.729],[0.277,0.402,0.173,0.733],[0.277,-0.375,0.206,0.808],[0.286,0.679,0.233,0.867],[0.286,-0.616,0.088,0.545],[0.286,0.527,0.24,0.882],[0.295,0.33,0.174,0.737],[0.304,-0.741,0.176,0.741],[0.312,0.241,-0.048,0.243],[0.321,0.455,0.183,0.757],[0.321,0.58,0.208,0.812],[0.33,0.732,0.098,0.569],[0.339,-0.384,0.203,0.8],[0.339,-0.589,0.174,0.737],[0.348,0.509,0.243,0.89],[0.348,-0.473,0.19,0.773],[0.357,0.286,0.128,0.635],[0.357,-0.786,0.063,0.49],[0.357,0.348,0.105,0.584],[0.384,0.679,0.097,0.565],[0.384,0.455,0.241,0.886],[0.393,-0.411,0.171,0.729],[0.393,-0.348,0.038,0.435],[0.402,-0.616,0.201,0.796],[0.402,0.036,0.109,0.592],[0.402,0.125,0.005,0.361],[0.411,0.58,0.121,0.62],[0.411,0.321,0.07,0.506],[0.411,-0.473,0.146,0.675],[0.411,-0.536,0.143,0.667],[0.429,0.25,0.03,0.416],[0.429,-0.786,0.067,0.498],[0.438,0.429,0.211,0.82],[0.446,0.08,0.088,0.545],[0.455,-0.429,0.086,0.541],[0.455,0.196,0.06,0.482],[0.455,0.536,0.243,0.89],[0.464,-0.348,0.093,0.557],[0.473,-0.634,0.173,0.733],[0.473,0.295,0.234,0.871],[0.491,0.455,0.028,0.412],[0.491,-0.786,0.067,0.498],[0.5,0.384,0.037,0.431],[0.509,0.562,0.118,0.612],[0.509,0.223,0.065,0.494],[0.518,-0.446,0.134,0.647],[0.518,-0.509,0.158,0.702],[0.527,0.33,0.083,0.533],[0.536,-0.643,0.171,0.729],[0.536,-0.339,0.09,0.549],[0.554,-0.786,0.06,0.482],[0.562,0.527,0.012,0.376],[0.58,0.411,0.1,0.573],[0.589,0.473,0.113,0.6],[0.589,-0.536,0.153,0.69],[0.598,0.205,0.098,0.569],[0.598,-0.464,0.227,0.855],[0.607,-0.321,0.098,0.569],[0.625,-0.643,0.171,0.729],[0.652,0.357,-0.011,0.325],[0.652,-0.527,0.098,0.569],[0.661,0.179,0.201,0.796],[0.661,-0.464,0.155,0.694],[0.661,0.098,0.098,0.569],[0.661,-0.786,0.053,0.467],[0.661,-0.348,0.19,0.773],[0.688,-0.634,0.116,0.608],[0.688,-0.295,0.132,0.643],[0.714,0.348,0.187,0.765],[0.723,-0.464,0.194,0.78],[0.723,-0.786,0.049,0.459],[0.723,-0.348,0.141,0.663],[0.732,0.286,0.093,0.557],[0.741,-0.268,0.104,0.58],[0.75,-0.625,0.211,0.82],[0.786,-0.402,0.125,0.627],[0.786,-0.518,0.116,0.608],[0.795,-0.786,0.044,0.447],[0.795,-0.295,0.195,0.784],[0.804,-0.232,0.084,0.537],[0.812,-0.455,0.203,0.8],[0.812,-0.607,0.183,0.757],[0.839,-0.366,0.174,0.737],[0.857,-0.196,0.123,0.624],[0.857,-0.786,0.045,0.451],[0.857,-0.259,0.187,0.765],[0.857,-0.518,0.125,0.627],[0.884,-0.58,0.162,0.71],[0.893,-0.438,0.173,0.733],[0.893,-0.339,0.194,0.78],[0.938,-0.134,0.187,0.765],[0.938,-0.786,0.061,0.486],[0.955,-0.598,-0.016,0.314],[0.955,-0.214,0.001,0.353],[0.955,-0.661,-0.023,0.298],[0.955,-0.455,-0.002,0.345],[0.955,-0.277,0.001,0.353],[0.955,-0.723,-0.023,0.298],[0.955,-0.518,-0.027,0.29],[0.955,-0.357,-0.052,0.235]]},"wind":{"name":"바람","colors":["#34d399","#fde68a"],"desc":"우상향으로 솟구치는 소용돌이 바람결과 흩날리는 잎","count":229,"points":[[-0.943,-0.668,0.104,0.58],[-0.886,-0.63,0.091,0.553],[-0.877,-0.573,0.084,0.537],[-0.81,-0.299,0.035,0.427],[-0.81,-0.555,0.09,0.549],[-0.801,-0.488,0.081,0.529],[-0.763,-0.251,0.107,0.588],[-0.744,-0.507,-0.02,0.306],[-0.716,-0.412,0.127,0.631],[-0.706,-0.204,0.143,0.667],[-0.697,-0.469,0.079,0.525],[-0.678,-0.63,0.04,0.439],[-0.64,-0.156,0.21,0.816],[-0.64,-0.355,0.097,0.565],[-0.63,-0.592,0.12,0.616],[-0.621,-0.422,0.038,0.435],[-0.583,-0.118,0.12,0.616],[-0.583,-0.555,0.084,0.537],[-0.564,-0.393,-0.016,0.314],[-0.545,-0.299,0.143,0.667],[-0.536,-0.156,0.023,0.4],[-0.526,-0.09,0.139,0.659],[-0.526,-0.517,0.128,0.635],[-0.507,-0.365,0.031,0.42],[-0.488,-0.27,0.151,0.686],[-0.46,-0.479,0.141,0.663],[-0.45,-0.062,0.194,0.78],[-0.45,-0.128,0.008,0.369],[-0.441,-0.336,0.042,0.443],[-0.422,-0.242,0.195,0.784],[-0.403,-0.45,0.157,0.698],[-0.393,-0.043,0.195,0.784],[-0.393,-0.109,0.035,0.427],[-0.384,-0.318,0.028,0.412],[-0.355,-0.213,0.114,0.604],[-0.346,-0.479,0.038,0.435],[-0.336,-0.062,0.12,0.616],[-0.327,-0.299,0.058,0.478],[-0.318,-0.412,0.135,0.651],[-0.299,-0.194,0.098,0.569],[-0.299,-0.014,0.155,0.694],[-0.28,-0.46,0.031,0.42],[-0.261,-0.28,0.063,0.49],[-0.232,-0.384,0.158,0.702],[-0.232,-0.175,0.114,0.604],[-0.232,-0.071,0.01,0.373],[-0.223,0.005,0.167,0.722],[-0.204,-0.441,0.063,0.49],[-0.194,0.28,0.125,0.627],[-0.185,0.355,0.183,0.757],[-0.175,-0.156,0.003,0.357],[-0.175,-0.261,0.042,0.443],[-0.156,0.024,0.173,0.733],[-0.156,-0.365,0.157,0.698],[-0.147,0.412,0.09,0.549],[-0.147,-0.052,0.047,0.455],[-0.137,-0.431,0.031,0.42],[-0.137,-0.204,0.068,0.502],[-0.128,0.232,0.005,0.361],[-0.118,-0.147,0.181,0.753],[-0.109,0.365,0.111,0.596],[-0.09,0.441,0.195,0.784],[-0.081,0.052,0.13,0.639],[-0.081,0.194,0.105,0.584],[-0.081,-0.384,0.229,0.859],[-0.081,-0.033,0.044,0.447],[-0.081,-0.242,0.03,0.416],[-0.071,-0.185,0.1,0.573],[-0.052,0.384,0.128,0.635],[-0.043,-0.128,0.176,0.741],[-0.033,-0.346,0.158,0.702],[-0.033,-0.422,0.058,0.478],[-0.024,0.081,0.185,0.761],[-0.024,0.45,0.072,0.51],[0.005,-0.166,0.157,0.698],[0.014,0.014,0.083,0.533],[0.024,-0.223,0.065,0.494],[0.033,-0.346,0.236,0.875],[0.033,-0.659,-0.0,0.349],[0.033,-0.422,0.044,0.447],[0.043,-0.109,0.164,0.714],[0.043,0.431,0.15,0.682],[0.043,0.081,0.093,0.557],[0.052,0.156,0.153,0.69],[0.052,-0.602,0.098,0.569],[0.052,-0.725,0.06,0.482],[0.052,0.336,0.074,0.514],[0.081,0.242,0.171,0.729],[0.081,-0.213,0.056,0.475],[0.1,-0.346,0.165,0.718],[0.1,-0.564,0.086,0.541],[0.1,0.393,0.072,0.51],[0.1,0.09,0.134,0.647],[0.1,-0.422,0.104,0.58],[0.109,-0.782,-0.0,0.349],[0.128,-0.137,0.22,0.839],[0.137,0.147,0.09,0.549],[0.147,-0.735,0.072,0.51],[0.147,0.318,0.079,0.525],[0.156,-0.081,0.12,0.616],[0.156,0.223,0.098,0.569],[0.156,-0.441,0.001,0.353],[0.166,-0.355,0.09,0.549],[0.166,-0.564,-0.094,0.141],[0.194,-0.194,0.042,0.443],[0.204,-0.801,0.051,0.463],[0.213,-0.735,0.105,0.584],[0.223,-0.374,0.127,0.631],[0.223,-0.118,0.213,0.824],[0.223,-0.469,0.072,0.51],[0.242,-0.062,0.15,0.682],[0.242,0.564,0.098,0.569],[0.242,0.498,0.139,0.659],[0.261,0.621,0.185,0.761],[0.261,0.412,0.091,0.553],[0.261,-0.791,0.06,0.482],[0.27,-0.706,0.22,0.839],[0.27,-0.175,0.081,0.529],[0.28,-0.403,0.051,0.463],[0.289,-0.1,0.217,0.831],[0.299,0.687,0.146,0.675],[0.299,-0.555,0.075,0.518],[0.299,0.355,0.091,0.553],[0.308,-0.043,0.169,0.725],[0.308,-0.63,0.125,0.627],[0.318,-0.763,-0.037,0.267],[0.318,0.431,0.107,0.588],[0.336,0.498,0.065,0.494],[0.346,0.735,0.167,0.722],[0.346,-0.469,0.079,0.525],[0.346,0.555,0.035,0.427],[0.346,-0.156,0.058,0.478],[0.355,-0.716,0.06,0.482],[0.355,0.336,0.068,0.502],[0.374,0.393,0.042,0.443],[0.384,-0.564,0.104,0.58],[0.384,-0.64,0.114,0.604],[0.384,0.621,0.06,0.482],[0.384,-0.071,0.241,0.886],[0.393,0.289,0.065,0.494],[0.403,0.706,0.199,0.792],[0.412,-0.005,0.173,0.733],[0.422,0.355,0.116,0.608],[0.431,-0.128,0.1,0.573],[0.441,0.791,0.158,0.702],[0.46,0.678,0.075,0.518],[0.469,0.024,0.095,0.561],[0.469,-0.043,0.213,0.824],[0.488,0.346,0.097,0.565],[0.488,-0.109,0.06,0.482],[0.488,0.28,0.047,0.455],[0.498,0.744,0.208,0.812],[0.526,-0.014,0.233,0.867],[0.536,-0.412,0.162,0.71],[0.536,0.536,0.005,0.361],[0.545,0.365,0.167,0.722],[0.545,0.062,0.157,0.698],[0.545,0.299,0.056,0.475],[0.555,0.81,0.157,0.698],[0.555,-0.081,0.04,0.439],[0.555,0.697,0.107,0.588],[0.573,0.754,0.227,0.855],[0.583,0.412,0.109,0.592],[0.592,0.517,0.067,0.498],[0.592,0.024,0.229,0.859],[0.602,0.1,0.143,0.667],[0.602,-0.393,0.158,0.702],[0.602,-0.308,0.107,0.588],[0.602,0.346,0.024,0.404],[0.621,-0.251,0.155,0.694],[0.621,0.46,0.105,0.584],[0.63,0.678,0.04,0.439],[0.64,0.801,0.148,0.678],[0.64,-0.033,0.053,0.467],[0.649,0.137,0.225,0.851],[0.649,0.735,0.199,0.792],[0.668,-0.194,0.151,0.686],[0.668,-0.365,0.165,0.718],[0.668,0.081,0.266,0.941],[0.687,-0.431,0.031,0.42],[0.687,-0.251,0.178,0.745],[0.697,0.782,0.139,0.659],[0.706,0.204,0.128,0.635],[0.706,0.706,0.194,0.78],[0.716,0.024,0.114,0.604],[0.716,0.118,0.192,0.776],[0.716,0.621,0.067,0.498],[0.725,-0.166,0.206,0.808],[0.735,-0.327,0.102,0.576],[0.754,-0.431,0.033,0.424],[0.763,0.299,0.116,0.608],[0.763,0.744,0.134,0.647],[0.763,0.175,0.22,0.839],[0.763,0.062,0.008,0.369],[0.763,0.555,0.091,0.553],[0.763,-0.213,0.181,0.753],[0.763,0.678,0.158,0.702],[0.782,0.355,0.116,0.608],[0.782,-0.289,0.162,0.71],[0.782,-0.147,0.15,0.682],[0.782,0.498,0.09,0.549],[0.782,0.621,0.148,0.678],[0.791,0.412,0.173,0.733],[0.801,0.109,0.116,0.608],[0.801,0.232,0.199,0.792],[0.801,-0.346,0.051,0.463],[0.82,0.697,0.056,0.475],[0.82,-0.403,0.065,0.494],[0.829,-0.242,0.233,0.867],[0.829,0.583,0.187,0.765],[0.839,0.327,0.203,0.8],[0.848,0.175,0.053,0.467],[0.848,0.393,0.227,0.855],[0.848,-0.185,0.204,0.804],[0.858,0.45,0.162,0.71],[0.858,0.517,0.135,0.651],[0.867,0.63,0.097,0.565],[0.867,-0.365,0.054,0.471],[0.877,0.232,0.07,0.506],[0.886,-0.109,0.19,0.773],[0.896,0.573,0.079,0.525],[0.896,0.289,0.132,0.643],[0.905,-0.308,0.051,0.463],[0.915,0.498,0.083,0.533],[0.915,0.346,0.049,0.459],[0.924,0.422,-0.009,0.329],[0.924,-0.251,0.143,0.667],[0.943,-0.081,0.102,0.576],[0.943,-0.185,0.058,0.478]]},"tree":{"name":"나무","colors":["#2A623D","#EEBA35"],"desc":"좌우 대칭 3단 전나무 실루엣과 꼭대기 별","count":294,"points":[[-0.744,-0.556,0.157,0.698],[-0.696,-0.507,0.068,0.502],[-0.676,-0.594,0.067,0.498],[-0.638,-0.546,0.188,0.769],[-0.628,-0.449,0.097,0.565],[-0.618,-0.604,0.061,0.486],[-0.589,-0.092,0.132,0.643],[-0.589,-0.507,0.266,0.941],[-0.57,-0.44,0.233,0.867],[-0.56,-0.382,0.072,0.51],[-0.551,-0.604,0.077,0.522],[-0.541,-0.043,0.113,0.6],[-0.531,-0.536,0.15,0.682],[-0.512,-0.13,0.061,0.486],[-0.502,-0.43,0.263,0.933],[-0.493,-0.005,0.187,0.765],[-0.493,-0.362,0.257,0.922],[-0.483,-0.295,0.086,0.541],[-0.473,-0.527,0.135,0.651],[-0.454,-0.072,0.213,0.824],[-0.444,0.043,0.157,0.698],[-0.444,-0.246,0.1,0.573],[-0.444,-0.585,0.031,0.42],[-0.444,-0.401,0.22,0.839],[-0.435,-0.343,0.277,0.965],[-0.435,-0.459,0.206,0.808],[-0.425,-0.13,0.081,0.529],[-0.406,0.362,0.079,0.525],[-0.406,-0.633,0.063,0.49],[-0.406,-0.188,0.019,0.392],[-0.396,-0.063,0.18,0.749],[-0.396,-0.691,0.021,0.396],[-0.396,-0.005,0.27,0.949],[-0.386,0.111,0.114,0.604],[-0.386,-0.507,0.125,0.627],[-0.386,-0.266,0.257,0.922],[-0.377,-0.372,0.22,0.839],[-0.367,-0.585,0.139,0.659],[-0.367,-0.14,0.07,0.506],[-0.357,0.304,0.044,0.447],[-0.348,0.159,0.15,0.682],[-0.348,-0.643,0.192,0.776],[-0.348,-0.208,0.132,0.643],[-0.348,0.372,0.236,0.875],[-0.348,0.043,0.277,0.965],[-0.329,0.44,0.097,0.565],[-0.329,-0.304,0.22,0.839],[-0.329,-0.469,0.217,0.831],[-0.319,-0.527,0.21,0.816],[-0.319,-0.043,0.187,0.765],[-0.319,-0.401,0.213,0.824],[-0.309,0.217,0.04,0.439],[-0.309,-0.594,0.25,0.906],[-0.309,0.092,0.278,0.969],[-0.3,-0.159,0.187,0.765],[-0.29,0.488,0.075,0.518],[-0.29,-0.237,0.1,0.573],[-0.29,0.024,0.25,0.906],[-0.28,0.362,0.176,0.741],[-0.28,0.15,0.273,0.957],[-0.271,-0.101,0.222,0.843],[-0.271,0.275,0.053,0.467],[-0.271,-0.681,0.021,0.396],[-0.271,0.43,0.275,0.961],[-0.271,-0.488,0.224,0.847],[-0.271,-0.353,0.217,0.831],[-0.261,-0.546,0.19,0.773],[-0.251,0.536,0.097,0.565],[-0.251,-0.043,0.153,0.69],[-0.251,-0.285,0.195,0.784],[-0.242,0.217,0.192,0.776],[-0.242,-0.159,0.18,0.749],[-0.232,0.082,0.264,0.937],[-0.232,0.014,0.257,0.922],[-0.232,-0.401,0.217,0.831],[-0.222,-0.227,0.077,0.522],[-0.222,-0.604,0.114,0.604],[-0.213,0.594,0.037,0.431],[-0.213,-0.333,0.215,0.827],[-0.213,-0.488,0.197,0.788],[-0.203,0.275,0.13,0.639],[-0.203,-0.082,0.231,0.863],[-0.193,0.391,0.201,0.796],[-0.193,-0.662,0.021,0.396],[-0.193,0.488,0.291,0.996],[-0.184,-0.14,0.185,0.761],[-0.184,0.169,0.218,0.835],[-0.174,0.652,0.063,0.49],[-0.174,0.333,0.167,0.722],[-0.174,-0.266,0.208,0.812],[-0.164,-0.208,0.109,0.592],[-0.164,0.111,0.264,0.937],[-0.164,0.014,0.252,0.91],[-0.164,-0.585,0.105,0.584],[-0.164,-0.449,0.197,0.788],[-0.164,-0.372,0.21,0.816],[-0.164,-0.527,0.171,0.729],[-0.155,0.44,0.273,0.957],[-0.145,-0.932,0.033,0.424],[-0.145,0.217,0.109,0.592],[-0.145,0.275,0.098,0.569],[-0.145,0.585,0.293,1.0],[-0.145,0.527,0.277,0.965],[-0.145,-0.092,0.22,0.839],[-0.135,-0.865,0.047,0.455],[-0.126,-0.15,0.15,0.682],[-0.126,0.372,0.277,0.965],[-0.126,0.063,0.245,0.894],[-0.126,-0.034,0.229,0.859],[-0.116,0.749,0.144,0.671],[-0.116,-0.797,0.107,0.588],[-0.116,0.681,0.284,0.98],[-0.116,-0.285,0.21,0.816],[-0.116,-0.411,0.187,0.765],[-0.116,-0.488,0.165,0.718],[-0.106,-0.729,0.074,0.514],[-0.106,-0.604,0.158,0.702],[-0.106,-0.227,0.187,0.765],[-0.106,0.478,0.266,0.941],[-0.097,-0.662,0.111,0.596],[-0.097,-0.546,0.104,0.58],[-0.087,0.807,0.137,0.655],[-0.087,-0.903,0.206,0.808],[-0.087,0.314,0.203,0.8],[-0.087,0.198,0.222,0.843],[-0.087,0.604,0.293,1.0],[-0.087,0.546,0.273,0.957],[-0.087,0.42,0.264,0.937],[-0.087,0.13,0.24,0.882],[-0.087,0.014,0.224,0.847],[-0.087,-0.343,0.194,0.78],[-0.068,0.256,0.143,0.667],[-0.068,-0.111,0.088,0.545],[-0.068,-0.836,0.254,0.914],[-0.058,-0.053,0.19,0.773],[-0.058,-0.778,0.247,0.898],[-0.058,0.681,0.284,0.98],[-0.058,0.072,0.224,0.847],[-0.058,-0.411,0.171,0.729],[-0.048,0.894,0.13,0.639],[-0.048,-0.952,-0.048,0.243],[-0.048,-0.237,0.19,0.773],[-0.039,0.353,0.176,0.741],[-0.039,0.749,0.285,0.984],[-0.039,-0.507,0.127,0.631],[-0.039,-0.671,0.144,0.671],[-0.039,0.478,0.257,0.922],[-0.039,-0.565,0.033,0.424],[-0.039,-0.295,0.181,0.753],[-0.029,0.536,0.259,0.925],[-0.029,0.42,0.241,0.886],[-0.029,-0.894,0.125,0.627],[-0.029,0.014,0.21,0.816],[-0.029,-0.353,0.169,0.725],[-0.019,0.295,0.127,0.631],[-0.019,-0.729,0.167,0.722],[-0.019,-0.15,0.153,0.69],[-0.01,0.952,0.204,0.804],[-0.01,0.643,0.259,0.925],[-0.01,0.237,0.217,0.831],[-0.01,0.169,0.224,0.847],[-0.01,-0.816,0.134,0.647],[0.0,0.845,0.257,0.922],[0.0,0.092,0.211,0.82],[0.01,0.585,0.241,0.886],[0.019,0.362,0.181,0.753],[0.019,0.787,0.227,0.855],[0.019,-0.043,0.12,0.616],[0.019,0.72,0.231,0.863],[0.019,0.498,0.234,0.871],[0.019,-0.237,0.164,0.714],[0.019,-0.459,0.157,0.698],[0.029,0.44,0.227,0.855],[0.029,-0.343,0.157,0.698],[0.039,0.894,0.081,0.529],[0.039,-0.952,-0.052,0.235],[0.039,-0.517,0.12,0.616],[0.039,-0.179,0.127,0.631],[0.039,0.014,0.194,0.78],[0.048,0.662,0.208,0.812],[0.048,0.208,0.173,0.733],[0.048,-0.768,0.13,0.639],[0.058,-0.111,0.107,0.588],[0.058,-0.836,0.167,0.722],[0.068,-0.594,0.06,0.482],[0.068,0.604,0.206,0.808],[0.068,0.536,0.215,0.827],[0.068,0.15,0.188,0.769],[0.068,0.072,0.188,0.769],[0.068,-0.285,0.157,0.698],[0.077,0.807,0.091,0.553],[0.077,0.275,0.111,0.596],[0.077,-0.894,0.231,0.863],[0.077,0.391,0.217,0.831],[0.087,-0.652,0.045,0.451],[0.087,0.333,0.208,0.812],[0.097,-0.72,0.005,0.361],[0.097,0.478,0.201,0.796],[0.097,0.005,0.181,0.753],[0.106,-0.778,-0.02,0.306],[0.106,-0.15,0.121,0.62],[0.106,0.671,0.183,0.757],[0.106,-0.237,0.123,0.624],[0.106,-0.063,0.18,0.749],[0.106,-0.546,0.144,0.671],[0.116,0.729,0.114,0.604],[0.116,-0.836,0.067,0.498],[0.116,0.217,0.079,0.525],[0.135,-0.903,0.068,0.502],[0.145,0.159,0.151,0.686],[0.145,0.517,0.158,0.702],[0.145,0.082,0.171,0.729],[0.155,0.353,0.165,0.718],[0.155,-0.652,0.021,0.396],[0.155,0.594,0.195,0.784],[0.155,-0.585,0.114,0.604],[0.164,0.652,0.026,0.408],[0.164,-0.179,0.107,0.588],[0.164,0.411,0.171,0.729],[0.164,-0.101,0.169,0.725],[0.164,0.005,0.169,0.725],[0.174,-0.266,0.105,0.584],[0.184,0.285,0.139,0.659],[0.203,0.15,0.128,0.635],[0.213,0.575,0.111,0.596],[0.213,0.507,0.197,0.788],[0.213,-0.14,0.153,0.69],[0.222,-0.671,0.054,0.471],[0.222,0.237,0.084,0.537],[0.222,-0.198,0.081,0.529],[0.222,0.043,0.155,0.694],[0.232,0.449,0.194,0.78],[0.232,-0.014,0.153,0.69],[0.232,-0.285,0.107,0.588],[0.242,-0.072,0.215,0.827],[0.242,0.372,0.116,0.608],[0.242,-0.614,0.09,0.549],[0.261,0.314,0.042,0.443],[0.271,0.498,0.065,0.494],[0.271,-0.13,0.15,0.682],[0.271,0.159,0.167,0.722],[0.28,-0.246,0.068,0.502],[0.29,0.217,0.093,0.557],[0.29,-0.691,-0.018,0.31],[0.29,-0.188,0.13,0.639],[0.29,-0.498,0.1,0.573],[0.3,0.362,0.197,0.788],[0.309,0.449,0.067,0.498],[0.309,-0.043,0.134,0.647],[0.309,0.092,0.18,0.749],[0.319,-0.556,0.165,0.718],[0.319,-0.633,0.109,0.592],[0.329,0.169,0.083,0.533],[0.329,0.024,0.153,0.69],[0.338,0.304,0.015,0.384],[0.338,-0.227,0.097,0.565],[0.357,0.391,0.16,0.706],[0.357,-0.691,0.061,0.486],[0.357,-0.15,0.054,0.471],[0.357,-0.498,0.1,0.573],[0.367,0.121,0.077,0.522],[0.367,-0.594,0.067,0.498],[0.367,-0.063,0.116,0.608],[0.386,0.043,0.174,0.737],[0.396,-0.198,0.056,0.475],[0.396,-0.256,0.206,0.808],[0.406,0.353,0.005,0.361],[0.406,-0.014,0.197,0.788],[0.415,-0.671,0.146,0.675],[0.415,-0.13,0.081,0.529],[0.415,-0.546,0.074,0.514],[0.425,-0.072,0.155,0.694],[0.435,-0.333,0.195,0.784],[0.444,0.034,0.074,0.514],[0.454,-0.275,0.068,0.502],[0.464,-0.594,0.024,0.404],[0.483,-0.13,0.095,0.561],[0.493,-0.324,0.067,0.498],[0.493,-0.014,0.13,0.639],[0.493,-0.449,0.148,0.678],[0.502,-0.391,0.197,0.788],[0.502,-0.536,0.095,0.561],[0.531,-0.604,0.068,0.502],[0.541,-0.053,0.095,0.561],[0.541,-0.121,0.067,0.498],[0.551,-0.459,0.218,0.835],[0.56,-0.401,0.128,0.635],[0.56,-0.546,0.088,0.545],[0.609,-0.449,0.13,0.639],[0.609,-0.604,0.074,0.514],[0.628,-0.546,0.143,0.667],[0.667,-0.498,0.061,0.486],[0.667,-0.594,0.037,0.431],[0.734,-0.556,0.068,0.502]]},"hill":{"name":"언덕","colors":["#a3e635","#fbbf24"],"desc":"유려하게 겹쳐 흐르는 3중 구릉 능선","count":305,"points":[[-0.964,-0.076,0.026,0.408],[-0.964,-0.138,0.028,0.412],[-0.964,-0.201,0.03,0.416],[-0.964,-0.469,0.024,0.404],[-0.964,-0.263,0.033,0.424],[-0.964,0.219,0.01,0.373],[-0.964,0.076,0.038,0.435],[-0.964,0.138,0.024,0.404],[-0.964,0.281,-0.006,0.337],[-0.964,-0.326,0.026,0.408],[-0.964,-0.388,0.017,0.388],[-0.955,0.344,0.07,0.506],[-0.929,-0.013,0.148,0.678],[-0.911,-0.228,0.176,0.741],[-0.902,-0.531,-0.09,0.149],[-0.902,-0.094,0.203,0.8],[-0.902,-0.156,0.195,0.784],[-0.902,0.272,0.18,0.749],[-0.902,0.21,0.162,0.71],[-0.893,0.371,0.1,0.573],[-0.884,0.04,0.113,0.6],[-0.875,-0.04,0.236,0.875],[-0.866,-0.272,0.155,0.694],[-0.848,0.317,0.194,0.78],[-0.848,0.246,0.171,0.729],[-0.848,0.183,0.151,0.686],[-0.839,-0.531,-0.073,0.188],[-0.83,0.004,0.153,0.69],[-0.821,0.397,0.093,0.557],[-0.821,-0.094,0.208,0.812],[-0.821,-0.201,0.18,0.749],[-0.795,0.344,0.227,0.855],[-0.795,-0.147,0.194,0.78],[-0.786,0.058,0.107,0.588],[-0.786,0.272,0.18,0.749],[-0.786,0.201,0.157,0.698],[-0.777,-0.531,-0.075,0.184],[-0.777,-0.049,0.236,0.875],[-0.777,-0.254,0.148,0.678],[-0.759,0.415,0.169,0.725],[-0.741,0.013,0.158,0.702],[-0.732,0.299,0.197,0.788],[-0.732,-0.147,0.206,0.808],[-0.732,-0.21,0.169,0.725],[-0.723,0.362,0.243,0.89],[-0.723,0.228,0.171,0.729],[-0.714,-0.531,-0.067,0.2],[-0.714,-0.085,0.225,0.851],[-0.705,-0.263,0.134,0.647],[-0.688,0.433,0.148,0.678],[-0.679,0.013,0.206,0.808],[-0.679,-0.183,0.201,0.796],[-0.661,-0.049,0.252,0.91],[-0.652,0.246,0.183,0.757],[-0.652,-0.237,0.151,0.686],[-0.643,0.317,0.224,0.847],[-0.643,-0.112,0.231,0.863],[-0.634,0.388,0.271,0.953],[-0.625,0.192,0.144,0.671],[-0.616,-0.183,0.211,0.82],[-0.607,0.013,0.167,0.722],[-0.607,0.442,0.155,0.694],[-0.598,-0.531,-0.071,0.192],[-0.598,-0.067,0.255,0.918],[-0.598,0.272,0.203,0.8],[-0.589,0.344,0.243,0.89],[-0.571,-0.138,0.241,0.886],[-0.571,0.219,0.157,0.698],[-0.554,-0.022,0.287,0.988],[-0.554,0.397,0.28,0.973],[-0.545,0.049,0.021,0.396],[-0.545,-0.201,0.203,0.8],[-0.536,-0.531,-0.069,0.196],[-0.536,0.272,0.21,0.816],[-0.527,0.344,0.255,0.918],[-0.509,0.442,0.118,0.612],[-0.509,-0.147,0.248,0.902],[-0.509,0.219,0.158,0.702],[-0.5,0.004,0.1,0.573],[-0.5,-0.058,0.273,0.957],[-0.482,-0.219,0.183,0.757],[-0.482,0.299,0.231,0.863],[-0.464,0.379,0.287,0.988],[-0.446,-0.031,0.284,0.98],[-0.438,0.433,0.132,0.643],[-0.438,-0.531,-0.069,0.196],[-0.438,-0.138,0.255,0.918],[-0.438,0.254,0.199,0.792],[-0.429,0.031,0.067,0.498],[-0.429,0.326,0.259,0.925],[-0.42,-0.219,0.203,0.8],[-0.411,-0.085,0.263,0.933],[-0.384,-0.022,0.157,0.698],[-0.384,0.281,0.229,0.859],[-0.384,0.201,0.151,0.686],[-0.375,-0.531,-0.066,0.204],[-0.375,-0.174,0.248,0.902],[-0.366,0.415,0.146,0.675],[-0.357,-0.237,0.197,0.788],[-0.348,-0.094,0.263,0.933],[-0.339,0.022,0.09,0.549],[-0.339,0.362,0.282,0.976],[-0.33,0.228,0.171,0.729],[-0.321,-0.04,0.174,0.737],[-0.321,0.29,0.245,0.894],[-0.312,-0.531,-0.069,0.196],[-0.304,0.174,0.137,0.655],[-0.295,-0.254,0.185,0.761],[-0.295,-0.138,0.25,0.906],[-0.277,0.022,0.021,0.396],[-0.268,0.379,0.141,0.663],[-0.268,0.246,0.204,0.804],[-0.259,-0.085,0.268,0.945],[-0.25,-0.531,-0.071,0.192],[-0.241,0.326,0.261,0.929],[-0.232,-0.272,0.195,0.784],[-0.223,-0.022,0.134,0.647],[-0.223,-0.21,0.241,0.886],[-0.223,0.192,0.144,0.671],[-0.214,0.04,0.121,0.62],[-0.205,0.254,0.224,0.847],[-0.196,-0.085,0.158,0.702],[-0.188,-0.531,-0.066,0.204],[-0.188,-0.147,0.241,0.886],[-0.179,0.344,0.072,0.51],[-0.17,-0.299,0.171,0.729],[-0.161,0.004,0.143,0.667],[-0.152,-0.237,0.231,0.863],[-0.152,0.228,0.194,0.78],[-0.134,-0.174,0.234,0.871],[-0.125,-0.112,0.114,0.604],[-0.125,0.379,0.164,0.714],[-0.125,0.076,0.061,0.486],[-0.116,0.317,0.072,0.51],[-0.098,0.022,0.135,0.651],[-0.098,-0.272,0.213,0.824],[-0.098,0.201,0.146,0.675],[-0.089,-0.531,-0.069,0.196],[-0.089,-0.058,0.123,0.624],[-0.071,0.263,0.217,0.831],[-0.071,-0.326,0.176,0.741],[-0.062,-0.138,0.134,0.647],[-0.054,-0.201,0.222,0.843],[-0.045,0.326,0.047,0.455],[-0.045,0.103,0.098,0.569],[-0.036,0.04,0.204,0.804],[-0.027,0.201,0.144,0.671],[-0.027,-0.504,0.084,0.537],[-0.027,-0.049,0.128,0.635],[-0.018,0.424,0.1,0.573],[-0.018,-0.29,0.197,0.788],[-0.009,0.272,0.127,0.631],[0.0,-0.165,0.135,0.651],[0.0,-0.353,0.158,0.702],[0.009,-0.103,0.13,0.639],[0.009,-0.237,0.192,0.776],[0.018,0.004,0.174,0.737],[0.027,0.067,0.105,0.584],[0.027,-0.531,-0.066,0.204],[0.027,0.129,0.1,0.573],[0.036,0.388,0.231,0.863],[0.045,0.451,0.105,0.584],[0.054,-0.379,0.144,0.671],[0.062,0.246,0.176,0.741],[0.062,-0.192,0.134,0.647],[0.062,-0.281,0.178,0.745],[0.062,-0.129,0.127,0.631],[0.08,0.031,0.222,0.843],[0.08,0.183,0.116,0.608],[0.08,-0.031,0.155,0.694],[0.098,0.094,0.16,0.706],[0.098,-0.531,-0.066,0.204],[0.098,0.388,0.195,0.784],[0.098,-0.335,0.167,0.722],[0.107,0.478,0.095,0.561],[0.107,-0.237,0.234,0.871],[0.116,-0.165,0.068,0.502],[0.116,-0.397,0.132,0.643],[0.125,0.228,0.113,0.6],[0.125,-0.076,0.125,0.627],[0.134,0.156,0.079,0.525],[0.134,0.004,0.188,0.769],[0.143,-0.29,0.171,0.729],[0.161,-0.522,0.1,0.573],[0.161,0.094,0.27,0.949],[0.161,0.442,0.266,0.941],[0.17,-0.237,0.118,0.612],[0.17,-0.362,0.153,0.69],[0.179,0.504,0.097,0.565],[0.188,0.21,0.167,0.722],[0.188,0.04,0.22,0.839],[0.188,-0.174,0.109,0.592],[0.188,-0.031,0.178,0.745],[0.188,-0.424,0.111,0.596],[0.196,0.379,0.201,0.796],[0.205,0.138,0.181,0.753],[0.205,-0.29,0.18,0.749],[0.223,-0.522,0.098,0.569],[0.223,0.46,0.259,0.925],[0.241,0.522,0.12,0.616],[0.241,-0.219,-0.004,0.341],[0.241,-0.004,0.201,0.796],[0.25,0.237,0.028,0.412],[0.259,0.103,0.25,0.906],[0.259,-0.067,0.148,0.678],[0.268,-0.272,0.105,0.584],[0.268,0.371,0.185,0.761],[0.286,0.174,0.155,0.694],[0.286,0.469,0.264,0.937],[0.286,0.049,0.222,0.843],[0.295,-0.326,0.135,0.651],[0.304,0.531,0.197,0.788],[0.304,-0.022,0.194,0.78],[0.312,-0.531,-0.075,0.184],[0.321,-0.246,0.007,0.365],[0.33,0.129,0.261,0.929],[0.33,0.424,0.231,0.863],[0.348,0.201,0.118,0.612],[0.348,-0.299,0.148,0.678],[0.348,0.487,0.259,0.925],[0.357,0.058,0.234,0.871],[0.357,-0.067,0.127,0.631],[0.366,-0.004,0.206,0.808],[0.366,0.362,0.178,0.745],[0.375,0.54,0.037,0.431],[0.375,0.254,0.024,0.404],[0.375,-0.531,-0.073,0.188],[0.393,-0.344,0.194,0.78],[0.393,0.424,0.218,0.835],[0.411,-0.272,0.003,0.357],[0.411,0.487,0.24,0.882],[0.411,0.085,0.245,0.894],[0.42,0.165,0.28,0.973],[0.42,-0.031,0.151,0.686],[0.429,0.228,0.206,0.808],[0.438,-0.531,-0.067,0.2],[0.438,0.379,0.187,0.765],[0.446,0.031,0.222,0.843],[0.455,-0.326,0.111,0.596],[0.455,0.281,0.042,0.443],[0.464,0.531,0.162,0.71],[0.464,0.442,0.215,0.827],[0.482,0.192,0.28,0.973],[0.491,-0.379,0.12,0.616],[0.5,-0.522,0.114,0.604],[0.509,-0.29,0.067,0.498],[0.509,0.397,0.183,0.757],[0.509,0.085,0.243,0.89],[0.509,0.022,0.176,0.741],[0.518,0.254,0.18,0.749],[0.527,0.522,0.093,0.557],[0.545,-0.344,0.13,0.639],[0.545,0.308,0.102,0.576],[0.554,0.469,0.215,0.827],[0.562,0.138,0.248,0.902],[0.571,0.219,0.264,0.937],[0.571,0.067,0.203,0.8],[0.571,0.406,0.155,0.694],[0.571,0.004,0.13,0.639],[0.58,-0.522,0.109,0.592],[0.598,0.272,0.162,0.71],[0.607,-0.353,0.139,0.659],[0.616,0.496,0.105,0.584],[0.625,0.433,0.164,0.714],[0.625,0.326,0.102,0.576],[0.625,0.04,0.139,0.659],[0.634,0.219,0.254,0.914],[0.634,0.103,0.204,0.804],[0.652,-0.397,0.102,0.576],[0.661,-0.317,0.008,0.369],[0.67,0.281,0.167,0.722],[0.679,-0.522,0.105,0.584],[0.688,0.469,0.079,0.525],[0.705,-0.362,0.19,0.773],[0.705,0.156,0.213,0.824],[0.714,0.326,0.097,0.565],[0.723,0.254,0.254,0.914],[0.732,0.103,0.143,0.667],[0.741,-0.522,0.104,0.58],[0.768,-0.362,0.167,0.722],[0.777,0.281,0.16,0.706],[0.777,0.433,0.065,0.494],[0.777,0.219,0.201,0.796],[0.777,0.156,0.164,0.714],[0.812,-0.522,0.097,0.565],[0.821,0.326,0.114,0.604],[0.83,-0.362,0.222,0.843],[0.839,0.21,0.16,0.706],[0.866,0.272,0.12,0.616],[0.866,-0.308,0.118,0.612],[0.875,0.397,0.06,0.482],[0.875,-0.522,0.095,0.561],[0.911,-0.353,0.146,0.675],[0.929,0.263,0.044,0.447],[0.929,-0.156,0.135,0.651],[0.946,0.371,0.121,0.62],[0.955,-0.424,-0.009,0.329],[0.955,-0.031,-0.039,0.263],[0.955,-0.21,-0.016,0.314],[0.955,-0.103,-0.032,0.278],[0.955,0.031,-0.041,0.259],[0.955,-0.487,-0.016,0.314],[0.955,-0.272,-0.013,0.322],[0.955,0.103,-0.052,0.235],[0.955,0.174,-0.055,0.227]]},"cloud":{"name":"구름","colors":["#ffffff","#7dd3fc"],"desc":"3단 둥근 봉우리의 입체 뭉게구름","count":301,"points":[[-0.964,-0.237,0.077,0.522],[-0.964,-0.299,0.019,0.392],[-0.946,-0.174,0.125,0.627],[-0.946,-0.362,0.098,0.569],[-0.92,-0.415,0.088,0.545],[-0.902,-0.103,0.128,0.635],[-0.884,-0.183,0.255,0.918],[-0.875,-0.246,0.238,0.878],[-0.875,-0.317,0.148,0.678],[-0.857,-0.424,0.171,0.729],[-0.848,-0.058,0.15,0.682],[-0.848,-0.487,0.037,0.431],[-0.821,-0.29,0.195,0.784],[-0.804,-0.129,0.291,0.996],[-0.795,-0.201,0.257,0.922],[-0.786,-0.513,0.07,0.506],[-0.786,-0.451,0.125,0.627],[-0.768,-0.022,0.12,0.616],[-0.768,-0.254,0.225,0.851],[-0.768,-0.317,0.16,0.706],[-0.75,-0.156,0.259,0.925],[-0.741,0.031,-0.011,0.325],[-0.723,0.112,0.114,0.604],[-0.723,-0.21,0.234,0.871],[-0.714,-0.049,0.259,0.925],[-0.714,-0.281,0.183,0.757],[-0.705,-0.531,-0.037,0.267],[-0.705,-0.112,0.275,0.961],[-0.688,0.183,0.118,0.612],[-0.688,0.058,0.204,0.804],[-0.679,-0.165,0.247,0.898],[-0.652,-0.058,0.245,0.894],[-0.652,0.129,0.248,0.902],[-0.652,0.004,0.211,0.82],[-0.652,-0.237,0.21,0.816],[-0.652,-0.326,0.153,0.69],[-0.643,0.237,0.003,0.357],[-0.634,-0.531,-0.032,0.278],[-0.607,-0.103,0.238,0.878],[-0.598,-0.165,0.229,0.859],[-0.598,-0.272,0.199,0.792],[-0.589,0.156,0.291,0.996],[-0.589,0.094,0.254,0.914],[-0.58,0.272,0.109,0.592],[-0.571,0.004,0.218,0.835],[-0.571,-0.326,0.165,0.718],[-0.562,-0.531,-0.025,0.294],[-0.562,-0.058,0.203,0.8],[-0.554,-0.21,0.247,0.898],[-0.545,-0.129,0.197,0.788],[-0.536,-0.272,0.231,0.863],[-0.527,0.129,0.263,0.933],[-0.527,-0.379,0.123,0.624],[-0.518,0.29,0.16,0.706],[-0.509,0.192,0.287,0.988],[-0.509,0.013,0.22,0.839],[-0.5,-0.531,-0.023,0.298],[-0.5,-0.174,0.245,0.894],[-0.5,0.076,0.234,0.871],[-0.5,-0.058,0.201,0.796],[-0.482,-0.326,0.16,0.706],[-0.473,-0.228,0.241,0.886],[-0.473,-0.112,0.188,0.769],[-0.464,0.263,0.245,0.894],[-0.464,0.129,0.252,0.91],[-0.446,0.013,0.22,0.839],[-0.438,-0.531,-0.023,0.298],[-0.438,-0.174,0.252,0.91],[-0.438,-0.281,0.185,0.761],[-0.438,-0.469,0.1,0.573],[-0.429,-0.067,0.236,0.875],[-0.429,0.183,0.268,0.945],[-0.411,-0.228,0.218,0.835],[-0.411,-0.344,0.143,0.667],[-0.402,0.29,0.09,0.549],[-0.402,0.067,0.233,0.867],[-0.393,0.129,0.241,0.886],[-0.384,-0.138,0.225,0.851],[-0.375,-0.531,-0.032,0.278],[-0.375,0.004,0.273,0.957],[-0.375,-0.469,0.111,0.596],[-0.366,-0.299,0.16,0.706],[-0.357,0.237,0.241,0.886],[-0.357,-0.085,0.259,0.925],[-0.348,-0.228,0.176,0.741],[-0.33,0.156,0.266,0.941],[-0.33,-0.165,0.199,0.792],[-0.321,0.335,0.137,0.655],[-0.321,0.049,0.27,0.949],[-0.312,-0.04,0.278,0.969],[-0.312,-0.487,0.116,0.608],[-0.304,0.272,0.199,0.792],[-0.304,0.21,0.278,0.969],[-0.304,-0.112,0.217,0.831],[-0.304,-0.299,0.148,0.678],[-0.295,0.103,0.241,0.886],[-0.286,0.388,0.158,0.702],[-0.286,-0.237,0.164,0.714],[-0.268,-0.531,-0.03,0.282],[-0.268,0.156,0.243,0.89],[-0.268,-0.174,0.185,0.761],[-0.259,-0.004,0.284,0.98],[-0.259,-0.067,0.234,0.871],[-0.241,0.317,0.266,0.941],[-0.241,-0.469,0.132,0.643],[-0.232,0.085,0.268,0.945],[-0.232,-0.121,0.199,0.792],[-0.223,0.397,0.268,0.945],[-0.223,0.228,0.259,0.925],[-0.223,-0.237,0.16,0.706],[-0.214,0.46,0.155,0.694],[-0.205,-0.531,-0.034,0.275],[-0.205,-0.174,0.178,0.745],[-0.196,0.013,0.287,0.988],[-0.196,-0.058,0.229,0.859],[-0.179,0.317,0.266,0.941],[-0.179,-0.469,0.137,0.655],[-0.17,0.201,0.24,0.882],[-0.161,0.496,0.114,0.604],[-0.161,0.379,0.289,0.992],[-0.152,0.263,0.25,0.906],[-0.152,0.129,0.22,0.839],[-0.152,-0.129,0.192,0.776],[-0.143,-0.531,-0.034,0.275],[-0.143,0.058,0.278,0.969],[-0.143,-0.201,0.167,0.722],[-0.134,-0.004,0.25,0.906],[-0.134,-0.067,0.211,0.82],[-0.116,-0.469,0.146,0.675],[-0.107,0.344,0.264,0.937],[-0.098,0.522,0.137,0.655],[-0.098,0.46,0.289,0.992],[-0.098,0.156,0.213,0.824],[-0.08,-0.531,-0.039,0.263],[-0.08,0.04,0.245,0.894],[-0.08,0.228,0.234,0.871],[-0.08,-0.094,0.192,0.776],[-0.08,-0.156,0.173,0.733],[-0.071,0.406,0.278,0.969],[-0.071,0.29,0.247,0.898],[-0.071,-0.299,0.143,0.667],[-0.071,-0.237,0.157,0.698],[-0.062,-0.022,0.217,0.831],[-0.054,-0.469,0.153,0.69],[-0.054,0.112,0.194,0.78],[-0.045,0.487,0.277,0.965],[-0.045,0.344,0.255,0.918],[-0.036,0.174,0.208,0.812],[-0.027,-0.121,0.164,0.714],[-0.018,-0.21,0.164,0.714],[-0.009,0.54,0.118,0.612],[-0.009,0.031,0.181,0.753],[-0.009,0.433,0.277,0.965],[-0.009,0.29,0.236,0.875],[-0.009,0.228,0.222,0.843],[0.0,-0.531,-0.032,0.278],[0.0,-0.058,0.162,0.71],[0.0,-0.272,0.162,0.71],[0.009,0.371,0.259,0.925],[0.018,0.147,0.19,0.773],[0.027,-0.469,0.165,0.718],[0.036,0.487,0.289,0.992],[0.036,-0.174,0.183,0.757],[0.045,0.263,0.22,0.839],[0.045,0.201,0.203,0.8],[0.054,-0.031,0.155,0.694],[0.054,0.067,0.174,0.737],[0.062,0.54,0.114,0.604],[0.062,-0.531,-0.032,0.278],[0.062,0.415,0.263,0.933],[0.062,0.326,0.236,0.875],[0.062,-0.228,0.181,0.753],[0.08,-0.129,0.243,0.89],[0.089,-0.469,0.173,0.733],[0.089,0.156,0.183,0.757],[0.089,-0.299,0.151,0.686],[0.098,0.487,0.27,0.949],[0.098,0.228,0.201,0.796],[0.107,-0.076,0.218,0.835],[0.107,-0.183,0.213,0.824],[0.107,0.371,0.243,0.89],[0.107,0.004,0.181,0.753],[0.116,0.299,0.217,0.831],[0.125,-0.531,-0.03,0.282],[0.125,0.433,0.259,0.925],[0.134,-0.237,0.181,0.753],[0.134,0.076,0.178,0.745],[0.143,-0.129,0.25,0.906],[0.152,0.522,0.091,0.553],[0.161,-0.049,0.248,0.902],[0.161,0.192,0.18,0.749],[0.161,-0.299,0.148,0.678],[0.17,-0.487,0.162,0.71],[0.17,0.335,0.213,0.824],[0.17,-0.183,0.203,0.8],[0.17,0.272,0.195,0.784],[0.179,0.46,0.19,0.773],[0.179,0.397,0.224,0.847],[0.188,0.129,0.165,0.718],[0.205,-0.103,0.271,0.953],[0.205,-0.237,0.169,0.725],[0.223,-0.531,-0.027,0.29],[0.223,-0.04,0.241,0.886],[0.223,-0.46,0.137,0.655],[0.223,0.022,0.176,0.741],[0.232,-0.156,0.203,0.8],[0.232,0.326,0.178,0.745],[0.232,0.263,0.167,0.722],[0.241,0.478,0.077,0.522],[0.241,0.397,0.155,0.694],[0.241,0.201,0.15,0.682],[0.259,-0.21,0.164,0.714],[0.277,-0.085,0.241,0.886],[0.277,0.058,0.195,0.784],[0.286,-0.531,-0.02,0.306],[0.286,-0.469,0.178,0.745],[0.286,0.353,0.176,0.741],[0.295,0.433,0.093,0.557],[0.295,-0.147,0.188,0.769],[0.295,-0.272,0.143,0.667],[0.304,0.112,0.183,0.757],[0.321,0.013,0.199,0.792],[0.339,0.379,0.125,0.627],[0.339,0.308,0.197,0.788],[0.339,0.246,0.178,0.745],[0.339,-0.442,0.095,0.561],[0.348,-0.531,-0.02,0.306],[0.348,-0.085,0.167,0.722],[0.357,0.156,0.224,0.847],[0.357,0.085,0.247,0.898],[0.357,-0.201,0.146,0.675],[0.384,0.013,0.21,0.816],[0.393,0.281,0.079,0.525],[0.393,-0.487,0.162,0.71],[0.402,0.201,0.248,0.902],[0.402,-0.129,0.16,0.706],[0.42,0.138,0.278,0.969],[0.42,0.076,0.225,0.851],[0.42,-0.04,0.18,0.749],[0.438,-0.531,-0.018,0.31],[0.446,-0.201,0.169,0.725],[0.446,-0.263,0.16,0.706],[0.446,0.013,0.195,0.784],[0.455,0.246,0.061,0.486],[0.455,-0.469,0.15,0.682],[0.473,-0.067,0.157,0.698],[0.482,-0.138,0.174,0.737],[0.491,0.103,0.22,0.839],[0.5,-0.531,-0.03,0.282],[0.5,0.174,0.277,0.965],[0.5,-0.013,0.165,0.718],[0.509,-0.272,0.183,0.757],[0.518,0.246,0.09,0.549],[0.518,-0.469,0.135,0.651],[0.518,0.049,0.181,0.753],[0.545,-0.147,0.204,0.804],[0.545,-0.21,0.206,0.808],[0.562,-0.531,-0.032,0.278],[0.562,0.103,0.181,0.753],[0.562,-0.299,0.151,0.686],[0.571,0.165,0.208,0.812],[0.58,0.228,0.134,0.647],[0.589,-0.103,0.218,0.835],[0.589,0.049,0.137,0.655],[0.598,-0.174,0.217,0.831],[0.598,-0.237,0.19,0.773],[0.607,-0.487,0.097,0.565],[0.634,0.129,0.139,0.659],[0.634,-0.299,0.141,0.663],[0.643,0.192,0.04,0.439],[0.643,-0.058,0.203,0.8],[0.643,-0.129,0.241,0.886],[0.652,-0.531,-0.041,0.259],[0.661,-0.228,0.18,0.749],[0.67,0.04,0.192,0.776],[0.688,-0.174,0.195,0.784],[0.696,0.129,0.06,0.482],[0.696,-0.478,0.125,0.627],[0.714,-0.058,0.248,0.902],[0.714,-0.121,0.241,0.886],[0.723,0.067,0.026,0.408],[0.723,0.004,0.13,0.639],[0.741,-0.522,0.045,0.451],[0.741,-0.201,0.155,0.694],[0.75,-0.451,0.19,0.773],[0.768,-0.147,0.171,0.729],[0.777,-0.031,0.09,0.549],[0.795,-0.094,0.19,0.773],[0.804,-0.504,0.051,0.463],[0.821,-0.442,0.155,0.694],[0.83,-0.201,0.139,0.659],[0.848,-0.388,0.181,0.753],[0.848,-0.138,0.167,0.722],[0.857,-0.076,0.091,0.553],[0.893,-0.433,0.1,0.573],[0.893,-0.201,0.167,0.722],[0.893,-0.29,0.151,0.686],[0.911,-0.138,0.109,0.592],[0.929,-0.379,0.037,0.431],[0.946,-0.237,0.107,0.588],[0.946,-0.317,0.097,0.565]]},"sky":{"name":"하늘","colors":["#38bdf8","#fffbeb"],"desc":"탁 트인 세룰리안 블루 창공 아치와 날아오르는 제비 2마리","count":167,"points":[[-0.955,-0.161,0.081,0.529],[-0.946,-0.09,0.095,0.561],[-0.946,-0.224,0.054,0.471],[-0.928,-0.0,0.097,0.565],[-0.91,0.063,0.1,0.573],[-0.892,0.126,0.03,0.416],[-0.865,0.179,0.141,0.663],[-0.821,0.269,0.139,0.659],[-0.794,0.197,0.04,0.439],[-0.794,-0.359,0.033,0.424],[-0.785,0.332,0.031,0.42],[-0.785,-0.278,-0.076,0.18],[-0.758,0.251,0.067,0.498],[-0.74,0.386,0.155,0.694],[-0.731,-0.242,0.061,0.486],[-0.731,-0.359,0.105,0.584],[-0.713,0.305,-0.015,0.318],[-0.686,0.448,0.111,0.596],[-0.668,-0.224,0.079,0.525],[-0.659,0.368,0.134,0.647],[-0.659,-0.332,-0.045,0.251],[-0.641,0.493,0.1,0.573],[-0.623,-0.269,-0.099,0.129],[-0.605,0.413,0.075,0.518],[-0.596,-0.341,0.109,0.592],[-0.596,-0.215,0.143,0.667],[-0.578,0.484,0.259,0.925],[-0.543,0.574,0.127,0.631],[-0.543,-0.278,0.03,0.416],[-0.525,-0.359,0.111,0.596],[-0.516,0.233,0.081,0.529],[-0.516,-0.215,0.157,0.698],[-0.507,0.296,0.171,0.729],[-0.498,0.493,0.1,0.573],[-0.48,-0.045,0.102,0.576],[-0.471,0.619,0.164,0.714],[-0.471,0.152,0.095,0.561],[-0.462,-0.386,0.137,0.655],[-0.453,0.251,0.165,0.718],[-0.453,-0.224,0.178,0.745],[-0.435,0.529,0.067,0.498],[-0.435,-0.314,0.063,0.49],[-0.426,-0.018,0.075,0.518],[-0.417,0.099,0.049,0.459],[-0.417,-0.09,0.012,0.376],[-0.408,0.655,0.079,0.525],[-0.408,-0.413,0.173,0.733],[-0.39,0.215,0.155,0.694],[-0.39,0.152,0.135,0.651],[-0.381,0.556,0.114,0.604],[-0.372,-0.251,0.16,0.706],[-0.372,0.009,0.095,0.561],[-0.363,0.072,0.181,0.753],[-0.354,0.61,0.201,0.796],[-0.354,-0.35,0.017,0.388],[-0.345,-0.439,0.121,0.62],[-0.318,0.691,0.158,0.702],[-0.318,-0.027,0.111,0.596],[-0.309,0.179,0.16,0.706],[-0.309,-0.278,0.132,0.643],[-0.291,0.592,0.118,0.612],[-0.291,0.027,0.183,0.757],[-0.274,0.126,0.19,0.773],[-0.265,-0.466,0.093,0.557],[-0.265,0.224,0.148,0.678],[-0.256,0.709,0.22,0.839],[-0.256,-0.386,0.09,0.549],[-0.256,-0.027,0.045,0.451],[-0.238,-0.314,0.153,0.69],[-0.229,0.61,0.068,0.502],[-0.229,0.09,0.176,0.741],[-0.22,0.323,0.188,0.769],[-0.22,0.152,0.165,0.718],[-0.202,0.664,0.282,0.976],[-0.193,0.726,0.183,0.757],[-0.193,-0.404,0.077,0.522],[-0.193,-0.0,0.051,0.463],[-0.184,0.251,0.121,0.62],[-0.175,-0.341,0.146,0.675],[-0.166,0.117,0.144,0.671],[-0.166,0.188,0.178,0.745],[-0.148,0.628,0.105,0.584],[-0.148,0.045,0.088,0.545],[-0.13,0.735,0.236,0.875],[-0.121,-0.422,-0.043,0.255],[-0.112,-0.359,0.017,0.388],[-0.103,0.099,0.139,0.659],[-0.076,0.637,0.098,0.569],[-0.067,0.744,0.18,0.749],[-0.031,-0.377,0.139,0.659],[-0.031,0.682,0.225,0.851],[-0.004,0.744,0.222,0.843],[-0.004,-0.152,-0.034,0.275],[0.031,-0.377,0.04,0.439],[0.04,0.314,-0.097,0.133],[0.049,0.682,0.233,0.867],[0.058,-0.152,-0.004,0.341],[0.076,0.744,0.137,0.655],[0.094,0.637,0.1,0.573],[0.103,0.323,0.146,0.675],[0.103,-0.386,0.012,0.376],[0.121,-0.143,0.031,0.42],[0.148,0.673,0.247,0.898],[0.157,-0.359,-0.007,0.333],[0.166,0.251,0.128,0.635],[0.166,-0.188,-0.087,0.157],[0.175,0.619,-0.045,0.251],[0.184,-0.126,0.114,0.604],[0.193,0.726,0.16,0.706],[0.211,-0.233,-0.037,0.267],[0.229,0.655,0.201,0.796],[0.238,0.269,0.135,0.651],[0.238,-0.099,0.049,0.459],[0.238,0.206,0.049,0.459],[0.256,0.601,-0.018,0.31],[0.265,0.709,0.114,0.604],[0.274,-0.152,0.063,0.49],[0.274,-0.224,0.03,0.416],[0.283,0.332,0.137,0.655],[0.291,-0.072,0.061,0.486],[0.3,0.269,0.019,0.392],[0.309,0.628,0.158,0.702],[0.336,0.359,0.132,0.643],[0.336,0.215,0.031,0.42],[0.336,-0.206,0.058,0.478],[0.345,-0.045,0.173,0.733],[0.354,-0.117,0.072,0.51],[0.363,0.673,0.088,0.545],[0.381,0.601,0.164,0.714],[0.39,-0.179,0.056,0.475],[0.399,-0.018,0.187,0.765],[0.408,0.377,0.109,0.592],[0.408,-0.09,0.051,0.463],[0.435,0.529,0.008,0.369],[0.453,0.628,0.086,0.541],[0.462,-0.063,0.01,0.373],[0.462,-0.188,0.056,0.475],[0.48,0.009,0.19,0.773],[0.489,-0.126,0.118,0.612],[0.516,0.484,0.084,0.537],[0.525,0.583,0.134,0.647],[0.543,0.018,0.125,0.627],[0.561,-0.099,0.114,0.604],[0.578,0.547,0.056,0.475],[0.578,0.439,0.054,0.471],[0.605,0.018,0.03,0.416],[0.623,-0.09,0.155,0.694],[0.632,0.502,0.031,0.42],[0.668,0.359,0.072,0.51],[0.677,0.457,0.088,0.545],[0.677,-0.0,0.054,0.471],[0.695,-0.09,0.109,0.592],[0.731,0.287,0.033,0.424],[0.749,0.377,0.051,0.463],[0.758,-0.099,-0.073,0.188],[0.794,0.314,0.042,0.443],[0.794,0.197,-0.015,0.318],[0.83,0.26,-0.043,0.255],[0.857,0.206,0.012,0.376],[0.857,0.09,0.079,0.525],[0.883,0.143,0.044,0.447],[0.883,0.009,-0.096,0.137],[0.91,0.063,0.088,0.545],[0.937,-0.17,0.054,0.471],[0.937,-0.036,0.019,0.392],[0.946,-0.108,0.093,0.557],[0.955,-0.233,0.061,0.486]]},"sunset":{"name":"노을","colors":["#f43f5e","#fb923c"],"desc":"저녁놀 구름 사이로 저무는 붉은 석양과 수면 반사","count":267,"points":[[-0.889,-0.115,-0.018,0.31],[-0.829,-0.132,0.088,0.545],[-0.812,0.218,0.001,0.353],[-0.812,0.406,-0.034,0.275],[-0.752,0.218,-0.027,0.29],[-0.744,-0.141,0.047,0.455],[-0.744,0.432,0.044,0.447],[-0.692,0.218,0.093,0.557],[-0.692,0.38,0.167,0.722],[-0.684,-0.115,0.113,0.6],[-0.675,0.44,0.045,0.451],[-0.658,-0.278,0.081,0.529],[-0.632,0.372,0.203,0.8],[-0.624,-0.115,0.125,0.627],[-0.615,0.432,0.049,0.459],[-0.615,0.209,0.061,0.486],[-0.615,0.269,0.141,0.663],[-0.573,-0.269,0.049,0.459],[-0.573,0.346,0.218,0.835],[-0.564,-0.115,0.134,0.647],[-0.556,0.406,0.044,0.447],[-0.556,0.209,0.038,0.435],[-0.556,0.269,0.167,0.722],[-0.547,-0.397,0.09,0.549],[-0.513,0.363,0.185,0.761],[-0.504,-0.115,0.176,0.741],[-0.504,0.303,0.234,0.871],[-0.496,-0.303,0.06,0.482],[-0.496,0.235,0.104,0.58],[-0.487,-0.389,0.047,0.455],[-0.47,0.132,0.023,0.4],[-0.462,0.064,0.068,0.502],[-0.453,0.338,0.218,0.835],[-0.453,0.192,0.098,0.569],[-0.444,-0.115,0.213,0.824],[-0.444,-0.261,0.051,0.463],[-0.444,-0.004,0.051,0.463],[-0.436,0.278,0.194,0.78],[-0.427,-0.184,0.111,0.596],[-0.41,0.098,0.12,0.616],[-0.402,0.406,-0.006,0.337],[-0.402,-0.303,0.15,0.682],[-0.402,-0.423,-0.011,0.325],[-0.402,0.038,0.148,0.678],[-0.393,0.346,0.051,0.463],[-0.393,-0.047,0.139,0.659],[-0.385,-0.115,0.241,0.886],[-0.368,0.192,0.13,0.639],[-0.359,0.457,0.153,0.69],[-0.35,-0.201,0.123,0.624],[-0.35,0.278,0.178,0.745],[-0.342,0.397,0.248,0.902],[-0.333,0.338,0.22,0.839],[-0.333,-0.312,-0.045,0.251],[-0.325,-0.115,0.25,0.906],[-0.325,-0.38,0.058,0.478],[-0.316,0.5,0.169,0.725],[-0.316,-0.526,0.04,0.439],[-0.308,0.192,0.04,0.439],[-0.291,-0.209,-0.043,0.255],[-0.291,0.432,0.255,0.918],[-0.291,0.252,0.1,0.573],[-0.274,-0.312,-0.036,0.271],[-0.274,0.363,0.227,0.855],[-0.265,0.543,0.093,0.557],[-0.265,-0.107,-0.029,0.286],[-0.256,0.303,0.213,0.824],[-0.256,-0.397,0.19,0.773],[-0.248,-0.5,0.113,0.6],[-0.248,0.192,-0.011,0.325],[-0.248,0.483,0.293,1.0],[-0.231,-0.209,0.067,0.498],[-0.222,-0.346,0.081,0.529],[-0.222,0.252,0.116,0.608],[-0.214,-0.073,0.045,0.451],[-0.214,-0.141,0.143,0.667],[-0.214,-0.269,0.15,0.682],[-0.205,0.577,0.176,0.741],[-0.205,0.432,0.245,0.894],[-0.205,0.363,0.225,0.851],[-0.197,-0.534,0.148,0.678],[-0.188,-0.406,0.151,0.686],[-0.188,0.5,0.28,0.973],[-0.179,0.192,0.033,0.424],[-0.171,-0.209,0.12,0.616],[-0.171,-0.312,0.114,0.604],[-0.162,0.278,0.204,0.804],[-0.162,-0.107,-0.03,0.282],[-0.162,-0.483,0.068,0.502],[-0.145,0.603,0.13,0.639],[-0.145,0.543,0.289,0.992],[-0.137,-0.603,0.015,0.384],[-0.137,0.415,0.229,0.859],[-0.128,-0.38,0.201,0.796],[-0.128,0.483,0.261,0.929],[-0.12,0.192,0.102,0.576],[-0.12,0.338,0.21,0.816],[-0.111,-0.543,-0.043,0.255],[-0.103,-0.115,0.257,0.922],[-0.103,-0.295,0.206,0.808],[-0.103,-0.235,0.181,0.753],[-0.085,0.269,0.206,0.808],[-0.077,0.62,0.19,0.773],[-0.068,-0.611,0.053,0.467],[-0.068,-0.38,0.16,0.706],[-0.068,-0.167,0.263,0.933],[-0.06,0.192,0.162,0.71],[-0.06,0.551,0.291,0.996],[-0.051,-0.543,-0.041,0.259],[-0.051,0.483,0.254,0.914],[-0.051,0.415,0.222,0.843],[-0.043,-0.286,0.227,0.855],[-0.043,-0.226,0.218,0.835],[-0.034,-0.115,0.259,0.925],[-0.034,0.338,0.208,0.812],[-0.026,0.261,0.081,0.529],[-0.026,0.107,0.134,0.647],[-0.009,-0.175,0.259,0.925],[0.0,0.628,0.139,0.659],[0.0,-0.329,0.213,0.824],[0.0,0.03,0.118,0.612],[0.0,0.551,0.293,1.0],[0.009,-0.577,0.088,0.545],[0.009,-0.517,0.107,0.588],[0.009,0.474,0.243,0.89],[0.017,-0.252,0.225,0.851],[0.026,-0.115,0.263,0.933],[0.026,0.226,0.072,0.51],[0.026,-0.432,0.169,0.725],[0.026,0.415,0.222,0.843],[0.043,0.073,0.026,0.408],[0.051,0.517,0.268,0.945],[0.051,0.303,0.19,0.773],[0.06,0.013,0.065,0.494],[0.06,-0.483,0.035,0.427],[0.06,-0.175,0.247,0.898],[0.068,-0.577,0.014,0.38],[0.068,-0.312,0.243,0.89],[0.068,0.457,0.24,0.882],[0.077,-0.252,0.188,0.769],[0.085,0.62,0.213,0.824],[0.085,-0.115,0.261,0.929],[0.085,0.355,0.215,0.827],[0.085,0.244,0.158,0.702],[0.094,0.56,0.289,0.992],[0.103,0.081,0.178,0.745],[0.111,0.415,0.16,0.706],[0.111,-0.449,0.201,0.796],[0.12,-0.184,0.231,0.863],[0.128,0.474,0.187,0.765],[0.128,-0.312,0.224,0.847],[0.137,-0.244,0.236,0.875],[0.137,0.278,0.173,0.733],[0.145,-0.115,0.238,0.878],[0.145,0.004,0.097,0.565],[0.145,0.338,0.194,0.78],[0.154,0.603,0.167,0.722],[0.154,0.543,0.275,0.961],[0.162,-0.415,0.079,0.525],[0.171,0.09,0.143,0.667],[0.171,-0.585,0.007,0.365],[0.171,-0.355,0.137,0.655],[0.179,0.389,0.183,0.757],[0.179,-0.175,0.238,0.878],[0.188,0.491,0.167,0.722],[0.188,-0.474,0.06,0.482],[0.197,-0.269,0.113,0.6],[0.205,-0.115,0.222,0.843],[0.205,0.004,0.06,0.482],[0.205,0.261,0.165,0.718],[0.214,0.321,0.187,0.765],[0.222,0.577,0.054,0.471],[0.222,-0.423,0.084,0.537],[0.222,0.201,0.153,0.69],[0.231,0.098,0.148,0.678],[0.231,-0.526,0.068,0.502],[0.231,-0.321,0.229,0.859],[0.239,0.389,0.003,0.357],[0.239,-0.175,0.13,0.639],[0.248,0.466,0.167,0.722],[0.256,-0.261,0.141,0.663],[0.256,-0.073,0.053,0.467],[0.265,0.158,0.128,0.635],[0.265,-0.372,-0.036,0.271],[0.265,-0.474,-0.004,0.341],[0.265,0.286,0.169,0.725],[0.274,0.543,0.16,0.706],[0.291,0.03,-0.036,0.271],[0.291,0.098,0.257,0.922],[0.291,0.346,0.19,0.773],[0.291,-0.209,0.123,0.624],[0.299,-0.303,0.061,0.486],[0.308,-0.115,0.222,0.843],[0.308,-0.432,0.084,0.537],[0.325,0.15,0.204,0.804],[0.325,0.483,0.116,0.608],[0.325,0.278,0.167,0.722],[0.333,0.389,0.054,0.471],[0.333,-0.526,0.102,0.576],[0.35,-0.209,0.111,0.596],[0.35,0.038,0.153,0.69],[0.35,-0.363,0.1,0.573],[0.35,-0.064,0.123,0.624],[0.359,0.329,0.192,0.776],[0.385,-0.115,0.233,0.867],[0.385,0.158,0.234,0.871],[0.385,0.5,0.213,0.824],[0.385,0.226,0.153,0.69],[0.393,0.389,0.045,0.451],[0.393,0.081,0.118,0.612],[0.402,0.004,0.139,0.659],[0.402,-0.175,0.09,0.549],[0.402,0.286,0.171,0.729],[0.41,-0.457,0.09,0.549],[0.41,-0.252,0.024,0.404],[0.41,-0.363,0.054,0.471],[0.436,0.192,0.118,0.612],[0.436,0.346,0.123,0.624],[0.436,-0.047,0.024,0.404],[0.436,0.124,0.195,0.784],[0.444,-0.115,0.201,0.796],[0.444,0.474,0.225,0.851],[0.453,0.038,0.09,0.549],[0.462,0.278,0.105,0.584],[0.47,0.415,0.056,0.475],[0.47,-0.363,-0.025,0.294],[0.479,-0.226,0.118,0.612],[0.487,0.158,0.144,0.671],[0.487,0.526,0.084,0.537],[0.504,-0.115,0.174,0.737],[0.504,0.081,0.109,0.592],[0.513,-0.321,0.093,0.557],[0.53,0.406,0.056,0.475],[0.538,0.03,0.051,0.463],[0.547,0.132,0.252,0.91],[0.547,0.5,0.213,0.824],[0.556,0.201,0.093,0.557],[0.556,0.56,0.065,0.494],[0.564,-0.115,0.16,0.706],[0.564,-0.355,0.061,0.486],[0.59,0.406,0.141,0.663],[0.607,0.021,0.09,0.549],[0.607,0.509,0.167,0.722],[0.607,0.124,0.162,0.71],[0.615,0.184,0.211,0.82],[0.624,-0.115,0.151,0.686],[0.641,0.244,0.09,0.549],[0.641,0.56,0.118,0.612],[0.641,-0.346,0.056,0.475],[0.667,0.406,0.07,0.506],[0.667,0.141,0.137,0.655],[0.684,-0.115,0.121,0.62],[0.701,0.543,0.021,0.396],[0.701,0.192,0.158,0.702],[0.709,0.252,0.065,0.494],[0.718,0.021,0.077,0.522],[0.726,0.415,0.015,0.384],[0.752,-0.141,0.056,0.475],[0.761,0.509,-0.007,0.333],[0.769,0.244,0.019,0.392],[0.778,0.021,-0.029,0.286],[0.786,0.415,0.001,0.353],[0.821,-0.115,0.068,0.502],[0.821,0.517,-0.069,0.196],[0.829,0.218,-0.036,0.271],[0.838,0.021,-0.085,0.161],[0.88,-0.115,0.007,0.365]]},"comet":{"name":"혜성","colors":["#fffbeb","#a855f7"],"desc":"빛나는 5각 별 머리와 우상향 3갈래 유선 꼬리","count":198,"points":[[-0.955,-0.3,-0.078,0.176],[-0.901,-0.345,0.01,0.373],[-0.892,-0.283,0.116,0.608],[-0.812,-0.426,0.077,0.522],[-0.794,-0.345,0.194,0.78],[-0.785,-0.274,0.192,0.776],[-0.785,-0.803,0.105,0.584],[-0.767,-0.713,0.049,0.459],[-0.767,-0.471,0.014,0.38],[-0.749,-0.641,0.079,0.525],[-0.731,-0.363,0.25,0.906],[-0.731,-0.57,0.097,0.565],[-0.722,-0.794,0.001,0.353],[-0.713,-0.265,0.088,0.545],[-0.713,-0.426,0.114,0.604],[-0.704,-0.722,0.031,0.42],[-0.686,-0.507,0.206,0.808],[-0.677,-0.668,0.18,0.749],[-0.668,-0.309,0.27,0.949],[-0.65,-0.39,0.278,0.969],[-0.65,-0.749,0.053,0.467],[-0.641,-0.256,0.061,0.486],[-0.632,-0.605,0.181,0.753],[-0.614,-0.202,0.137,0.655],[-0.614,-0.48,0.218,0.835],[-0.596,-0.552,0.234,0.871],[-0.596,-0.713,0.079,0.525],[-0.596,-0.318,0.266,0.941],[-0.587,-0.139,0.141,0.663],[-0.578,-0.417,0.224,0.847],[-0.57,-0.247,0.25,0.906],[-0.552,-0.049,0.061,0.486],[-0.543,-0.48,0.187,0.765],[-0.543,-0.677,0.102,0.576],[-0.525,0.004,0.158,0.702],[-0.516,-0.381,0.284,0.98],[-0.516,-0.623,0.114,0.604],[-0.507,-0.318,0.204,0.804],[-0.507,-0.238,0.203,0.8],[-0.507,-0.157,0.199,0.792],[-0.48,-0.677,0.038,0.435],[-0.471,-0.049,0.067,0.498],[-0.462,-0.417,0.225,0.851],[-0.453,-0.516,0.192,0.776],[-0.444,0.022,0.053,0.467],[-0.444,-0.112,0.053,0.467],[-0.444,-0.247,0.144,0.671],[-0.435,0.094,0.104,0.58],[-0.435,-0.336,0.204,0.804],[-0.426,-0.65,0.128,0.635],[-0.417,-0.193,0.125,0.627],[-0.408,-0.722,0.06,0.482],[-0.399,-0.067,0.123,0.624],[-0.399,-0.399,0.192,0.776],[-0.399,-0.587,0.222,0.843],[-0.399,-0.48,0.141,0.663],[-0.381,-0.139,0.137,0.655],[-0.381,0.166,0.164,0.714],[-0.381,-0.283,0.195,0.784],[-0.372,-0.345,0.231,0.863],[-0.363,0.049,0.023,0.4],[-0.363,-0.641,0.162,0.71],[-0.354,-0.013,0.118,0.612],[-0.354,-0.202,0.164,0.714],[-0.354,0.112,0.068,0.502],[-0.336,-0.767,0.03,0.416],[-0.336,-0.076,0.24,0.882],[-0.327,0.238,0.1,0.573],[-0.327,-0.507,0.12,0.616],[-0.318,0.175,0.252,0.91],[-0.318,-0.704,0.153,0.69],[-0.309,-0.148,0.192,0.776],[-0.3,-0.363,0.241,0.886],[-0.3,-0.426,0.114,0.604],[-0.291,-0.265,0.084,0.537],[-0.291,-0.552,0.093,0.557],[-0.291,-0.013,0.234,0.871],[-0.283,0.067,0.088,0.545],[-0.274,0.3,0.113,0.6],[-0.274,-0.094,0.247,0.898],[-0.274,-0.623,0.049,0.459],[-0.256,-0.471,0.038,0.435],[-0.247,-0.22,0.093,0.557],[-0.247,0.193,0.091,0.553],[-0.247,-0.74,0.065,0.494],[-0.229,0.345,0.194,0.78],[-0.229,-0.812,0.038,0.435],[-0.229,0.256,0.086,0.541],[-0.22,-0.022,0.247,0.898],[-0.22,0.076,0.208,0.812],[-0.211,0.139,0.227,0.855],[-0.211,-0.336,0.176,0.741],[-0.211,-0.426,0.095,0.561],[-0.202,-0.274,0.121,0.62],[-0.193,-0.193,0.111,0.596],[-0.184,-0.085,0.132,0.643],[-0.175,0.031,0.206,0.808],[-0.175,0.291,0.091,0.553],[-0.166,0.417,0.061,0.486],[-0.157,-0.139,0.07,0.506],[-0.148,-0.031,0.15,0.682],[-0.139,0.345,0.153,0.69],[-0.139,0.157,0.234,0.871],[-0.13,0.22,0.201,0.796],[-0.13,-0.193,0.158,0.702],[-0.13,0.085,0.224,0.847],[-0.13,-0.354,0.07,0.506],[-0.121,-0.085,0.045,0.451],[-0.121,-0.283,0.137,0.655],[-0.103,0.471,0.174,0.737],[-0.103,0.031,0.174,0.737],[-0.094,0.39,0.024,0.404],[-0.085,0.265,0.125,0.627],[-0.085,-0.031,0.084,0.537],[-0.076,0.148,0.27,0.949],[-0.076,-0.238,-0.066,0.204],[-0.058,0.516,0.127,0.631],[-0.058,-0.175,0.215,0.827],[-0.049,-0.112,0.174,0.737],[-0.049,0.444,0.074,0.514],[-0.031,0.04,0.06,0.482],[-0.031,0.193,0.173,0.733],[-0.031,0.103,0.211,0.82],[-0.022,0.318,0.121,0.62],[-0.013,-0.22,0.077,0.522],[-0.004,0.561,0.13,0.639],[-0.004,0.489,0.012,0.376],[0.004,-0.067,0.13,0.639],[0.013,0.238,0.18,0.749],[0.031,0.121,0.086,0.541],[0.049,-0.157,0.125,0.627],[0.058,0.561,0.157,0.698],[0.067,0.39,0.146,0.675],[0.067,0.291,0.245,0.894],[0.076,-0.013,0.146,0.675],[0.076,0.623,0.095,0.561],[0.094,0.193,0.098,0.569],[0.112,-0.103,0.077,0.522],[0.112,0.336,0.285,0.984],[0.139,0.444,0.134,0.647],[0.139,0.632,0.091,0.553],[0.139,0.238,-0.052,0.235],[0.139,-0.004,0.222,0.843],[0.166,0.686,0.123,0.624],[0.166,-0.058,0.053,0.467],[0.166,0.381,0.255,0.918],[0.166,0.175,-0.025,0.294],[0.175,0.049,0.079,0.525],[0.184,0.291,0.125,0.627],[0.211,0.22,0.095,0.561],[0.22,0.722,0.081,0.529],[0.22,-0.013,0.128,0.635],[0.229,0.507,0.12,0.616],[0.229,0.435,0.25,0.906],[0.238,0.085,0.123,0.624],[0.247,0.345,-0.041,0.259],[0.274,0.274,0.204,0.804],[0.274,0.022,0.056,0.475],[0.274,0.758,-0.016,0.314],[0.3,0.399,0.072,0.51],[0.3,0.489,0.248,0.902],[0.327,0.318,0.157,0.698],[0.327,0.13,0.158,0.702],[0.327,0.57,0.135,0.651],[0.327,0.058,0.065,0.494],[0.327,0.785,0.015,0.384],[0.381,0.354,0.128,0.635],[0.381,0.157,0.063,0.49],[0.381,0.094,0.097,0.565],[0.39,0.48,0.109,0.592],[0.39,0.552,0.199,0.792],[0.408,0.614,0.155,0.694],[0.435,0.121,-0.052,0.235],[0.444,0.39,0.098,0.569],[0.453,0.184,0.121,0.62],[0.471,0.65,0.113,0.6],[0.471,0.543,0.079,0.525],[0.498,0.417,0.143,0.667],[0.516,0.166,-0.004,0.341],[0.525,0.677,0.107,0.588],[0.543,0.596,0.09,0.549],[0.552,0.22,0.084,0.537],[0.552,0.444,0.079,0.525],[0.578,0.704,0.104,0.58],[0.596,0.632,0.044,0.447],[0.614,0.444,0.049,0.459],[0.65,0.247,0.127,0.631],[0.65,0.668,0.1,0.573],[0.659,0.74,0.074,0.514],[0.668,0.489,0.061,0.486],[0.713,0.247,0.031,0.42],[0.713,0.704,0.033,0.424],[0.731,0.767,0.063,0.49],[0.731,0.498,-0.052,0.235],[0.767,0.274,0.01,0.373],[0.794,0.749,-0.057,0.224],[0.839,0.803,0.09,0.549],[0.91,0.812,0.007,0.365]]}};

  function parseCssHexInt(hex) {
    if (typeof hex === 'number') return hex;
    return parseInt(String(hex || '#fde68a').replace('#', ''), 16) || 0xfde68a;
  }

  function createGPUConstellationPoints(key, scale = 5.5) {
    if (typeof THREE === 'undefined' || !THREE.BufferGeometry || !THREE.ShaderMaterial) return null;
    const entry = CONSTELLATIONS_3D_DATA[key];
    const raw = Array.isArray(entry) ? entry : (entry && entry.points ? entry.points : []);
    if (!raw.length) return null;
    const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || window.innerWidth < 768;
    const count = raw.length;
    const positions = new Float32Array(count * 3);
    const startPositions = new Float32Array(count * 3);
    const brightness = new Float32Array(count);
    const sweepDelay = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const [nx, ny, nz, nb] = raw[i];
      positions[i * 3] = nx * scale;
      positions[i * 3 + 1] = ny * scale;
      positions[i * 3 + 2] = nz * (scale * 0.55);
      startPositions[i * 3] = 0;
      startPositions[i * 3 + 1] = 0;
      startPositions[i * 3 + 2] = 0;
      brightness[i] = nb;
      sweepDelay[i] = Math.max(0, Math.min(1, (nx + 1.0) * 0.5));
    }
    const cols = (!Array.isArray(entry) && entry.colors) ? entry.colors.map(parseCssHexInt) : (CONSTELLATION_PALETTES[key] || [0xfde68a, 0xffffff]);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uLocalElapsed: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        uBaseSize: { value: isMobile ? 42.0 : 52.0 },
        uColorA: { value: new THREE.Color(cols[0]) },
        uColorB: { value: new THREE.Color(cols[1]) }
      },
      vertexShader: CONSTELLATION_VERT,
      fragmentShader: CONSTELLATION_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aStartPos', new THREE.BufferAttribute(startPositions, 3));
    geo.setAttribute('aBrightness', new THREE.BufferAttribute(brightness, 1));
    geo.setAttribute('aSweepDelay', new THREE.BufferAttribute(sweepDelay, 1));
    return new THREE.Points(geo, mat);
  }

  function drawConstellation3DCanvas(targetCtx, key, cx, cy, halfSize, localElapsed, t, opts) {
    if (window.__XMAS_V68_ENGINE__ && typeof window.__XMAS_V68_ENGINE__.drawConstellation3DCanvas === 'function') {
      const ds = window.__XMAS_V68_ENGINE__.constellations || CONSTELLATIONS_3D_DATA;
      window.__XMAS_V68_ENGINE__.drawConstellation3DCanvas(targetCtx, ds, key, cx, cy, halfSize, localElapsed, t, opts);
      return;
    }
    const entry = CONSTELLATIONS_3D_DATA[key];
    const raw = Array.isArray(entry) ? entry : (entry && entry.points ? entry.points : null);
    if (!raw || raw.length === 0) return;
    const staticPreview = Boolean(opts && opts.staticPreview);
    const isMob = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || '') || (typeof W === 'number' && W < 768);
    const cols = (!Array.isArray(entry) && entry.colors) ? entry.colors.map(parseCssHexInt) : (CONSTELLATION_PALETTES[key] || [0xfde68a, 0xffffff]);
    const hexA = cols[0], hexB = cols[1];

    const rotY = staticPreview ? 0.0 : Math.sin(localElapsed * 1.4) * 0.14;
    const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
    const coreScale = (opts && opts.coreRadius) ? opts.coreRadius : (isMob ? 2.1 : 2.6);

    let masterAlpha = 1.0;
    if (!staticPreview) {
      if (localElapsed < 0.4) masterAlpha = Math.max(0, localElapsed / 0.4);
      else if (localElapsed > 3.6) masterAlpha = Math.max(0, 1.0 - (localElapsed - 3.6) / 0.9);
    }
    if (masterAlpha <= 0.01) return;

    const prevComp = targetCtx.globalCompositeOperation;
    targetCtx.globalCompositeOperation = 'source-over';

    const proj = [];
    for (let i = 0; i < raw.length; i++) {
      const pt = raw[i];
      const nx = pt[0], ny = pt[1], nz = pt[2], nb = pt[3];
      let px = nx, py = ny, pz = nz * 0.55;
      let ptAlpha = masterAlpha;

      if (!staticPreview) {
        const delay = Math.max(0, Math.min(1, (nx + 1.0) * 0.5)) * 0.95;
        const lt = Math.max(0, localElapsed - delay);
        const u = Math.max(0, Math.min(1, lt / 0.75));
        const expand = u * u * (3.0 - 2.0 * u);
        px *= expand;
        py *= expand;
        pz *= expand;
        if (localElapsed > 1.8) {
          py -= Math.pow(localElapsed - 1.8, 1.6) * 0.032 * (1.1 - nb * 0.5);
        }
        if (localElapsed > 3.6) {
          px += (localElapsed - 3.6) * 0.09 * Math.sin(i * 12.9898);
        }
        if (lt <= 0.01) continue;
        ptAlpha *= Math.min(1, lt / 0.25);
      }

      const rx = px * cosY - pz * sinY;
      const rz = px * sinY + pz * cosY;
      const persp = 3.2 / Math.max(1.5, 3.2 - rz * 0.55);
      const sx = cx + rx * halfSize * persp;
      const sy = cy - py * halfSize * persp;

      const mixRatio = Math.max(0, Math.min(1, (ny + 0.8) / 1.6));
      const [cr, cg, cb] = mixHexRgb(hexA, hexB, mixRatio);
      proj.push({ sx, sy, cr, cg, cb, nb, persp, ptAlpha });
    }

    for (let i = 0; i < proj.length; i++) {
      const p = proj[i];
      const rOuter = Math.max(1.8, coreScale * (2.3 + p.nb * 1.1) * p.persp);
      targetCtx.fillStyle = `rgba(${p.cr},${p.cg},${p.cb},${(p.ptAlpha * (0.20 + p.nb * 0.16)).toFixed(3)})`;
      targetCtx.beginPath();
      targetCtx.arc(p.sx, p.sy, rOuter, 0, Math.PI * 2);
      targetCtx.fill();
    }

    for (let i = 0; i < proj.length; i++) {
      const p = proj[i];
      const rMid = Math.max(1.1, coreScale * (1.05 + p.nb * 0.55) * p.persp);
      targetCtx.fillStyle = `rgba(${p.cr},${p.cg},${p.cb},${Math.min(1, p.ptAlpha * (0.68 + p.nb * 0.28)).toFixed(3)})`;
      targetCtx.beginPath();
      targetCtx.arc(p.sx, p.sy, rMid, 0, Math.PI * 2);
      targetCtx.fill();
    }

    for (let i = 0; i < proj.length; i++) {
      const p = proj[i];
      const rCore = Math.max(0.6, coreScale * (0.38 + p.nb * 0.26) * p.persp);
      const fr = Math.round(p.cr + (255 - p.cr) * 0.28);
      const fg = Math.round(p.cg + (255 - p.cg) * 0.28);
      const fb = Math.round(p.cb + (255 - p.cb) * 0.28);
      targetCtx.fillStyle = `rgba(${fr},${fg},${fb},${Math.min(1, p.ptAlpha * (0.78 + p.nb * 0.22)).toFixed(3)})`;
      targetCtx.beginPath();
      targetCtx.arc(p.sx, p.sy, rCore, 0, Math.PI * 2);
      targetCtx.fill();
    }

    targetCtx.globalCompositeOperation = prevComp;
  }

  function drawConstellationLabel(labelCtx, text, x, y, accent, alpha, fontSize, showOrder, softGlow = false) {
    if (alpha <= 0.02) return;
    labelCtx.save();
    labelCtx.globalAlpha = Math.min(1, alpha);
    labelCtx.font = `600 ${fontSize}px Georgia, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
    labelCtx.textAlign = 'center';
    labelCtx.textBaseline = 'top';
    if (softGlow) {

      labelCtx.shadowColor = accent || '#fde68a';
      labelCtx.shadowBlur = Math.max(6, fontSize * 0.65);
      labelCtx.fillStyle = '#fffdf5';
      labelCtx.fillText(text, x, y);
      labelCtx.shadowBlur = 0;
      labelCtx.fillStyle = 'rgba(255, 251, 235, 0.90)';
      labelCtx.fillText(text, x, y);
      const lineW = Math.max(16, Math.min(54, fontSize * 1.9));
      labelCtx.strokeStyle = accent || '#fde68a';
      labelCtx.lineWidth = 0.85;
      labelCtx.globalAlpha = Math.min(1, alpha * 0.45);
      labelCtx.beginPath();
      labelCtx.moveTo(x - lineW * 0.5, y + fontSize + 3);
      labelCtx.lineTo(x + lineW * 0.5, y + fontSize + 3);
      labelCtx.stroke();
    } else {
      labelCtx.lineJoin = 'round';
      labelCtx.lineWidth = Math.max(2.5, fontSize * 0.22);
      labelCtx.strokeStyle = 'rgba(4, 7, 18, 0.88)';
      labelCtx.strokeText(text, x, y);
      labelCtx.fillStyle = '#fffbeb';
      labelCtx.fillText(text, x, y);
      const lineW = Math.max(showOrder ? 38 : 22, Math.min(92, fontSize * (showOrder ? 3.2 : 2.1)));
      labelCtx.strokeStyle = accent || '#fde68a';
      labelCtx.lineWidth = showOrder ? 1.8 : 1.3;
      labelCtx.globalAlpha = Math.min(1, alpha * 0.8);
      labelCtx.beginPath();
      labelCtx.moveTo(x - lineW * 0.5, y + fontSize + 3.5);
      labelCtx.lineTo(x + lineW * 0.5, y + fontSize + 3.5);
      labelCtx.stroke();
    }
    labelCtx.restore();
  }
  function drawPureConstellations(elapsed, t) {
    if (!isHiddenFinaleActive() || finaleTimer <= 0) return;
    const seqLen = CONSTELLATION_SEQUENCE_ORDER.length;
    const seqDur = 4.5 * seqLen;
    const dtSeq = elapsed - constellSeqStart;

    if (dtSeq >= 0 && dtSeq < seqDur) {
      const idx = Math.floor(dtSeq / 4.5);
      const localT = dtSeq - idx * 4.5;
      const key = CONSTELLATION_SEQUENCE_ORDER[idx];
      if (!key || !(window.__XMAS_V68_ENGINE__?.constellations?.[key] || CONSTELLATIONS_3D_DATA[key])) return;
      if (localT >= 0.8 && lastConstellChimeIdx !== idx) {
        lastConstellChimeIdx = idx;
        const baseNote = [392.0, 440.0, 493.88, 523.25, 587.33, 659.25][idx % 6];
        playFantasyBell([baseNote, baseNote * 1.498, baseNote * 2.0], 0.14, 1.05, 0.048);
      }
      const maxHalfW = W * 0.375;
      const maxHalfH = H * 0.145;
      const halfSize = Math.max(48, Math.min(maxHalfW, maxHalfH, W < H ? 124 : 146));
      const cx = Math.max(halfSize + W * 0.125, Math.min(W * 0.875 - halfSize, W * 0.5));
      const cy = Math.max(H * 0.09 + halfSize, Math.min(H * 0.25, H * 0.215));
      ctx.save();
      drawConstellation3DCanvas(ctx, key, cx, cy, halfSize, localT, t, { staticPreview: false });
      ctx.restore();
      const ko = CONSTELLATION_NAMES_KO[key] || key;
      const accent = CONSTELLATION_LABEL_ACCENT[key] || '#fde68a';
      const fadeIn = Math.min(1, localT / 0.65);
      const fadeOut = localT > 3.6 ? Math.max(0, 1 - (localT - 3.6) / 0.85) : 1;
      const labelAlpha = fadeIn * fadeOut * 0.96;
      const fs = Math.round(Math.max(13, Math.min(20, W * 0.036)));
      drawConstellationLabel(ctx, `${String(idx + 1).padStart(2, '0')} · ${ko}`, cx, cy + halfSize * 0.94 + 4, accent, labelAlpha, fs, true);

      if (localT > 3.6 && cursorDust.length < 180 && Math.random() < 0.45) {
        cursorDust.push({
          x: cx + (Math.random() - 0.5) * halfSize * 1.1,
          y: cy + (Math.random() - 0.5) * halfSize * 0.7,
          vx: 50 + Math.random() * 55,
          vy: -14 + Math.random() * 24,
          al: 0.78, sz: 2.8 + Math.random() * 1.6,
          col: Math.random() < 0.65 ? '#fde68a' : accent
        });
      }

      if (typeof drawMagicalCreature === 'function') {
        const prog = localT / 4.5;
        const dir = idx % 2 === 0 ? 1 : -1;
        const creatureCol = CONSTELLATION_CREATURE_MAP[key] || '#AE0001';
        const isEagle = creatureCol === '#223164';
        const isSnake = creatureCol === '#2A623D';
        const mx = dir > 0 ? W * (0.14 + prog * 0.72) : W * (0.86 - prog * 0.72);
        const baseStageY = isEagle ? H * (W < H ? 0.64 : 0.67) : H * (W < H ? 0.73 : 0.77);
        const bob = isEagle ? Math.sin(t * 2.2 + idx) * 8 : (isSnake ? Math.sin(t * 3.1 + idx) * 2.5 : -Math.abs(Math.sin(t * 4.2 + idx)) * 6);
        const my = baseStageY + bob;
        ctx.save();
        ctx.globalAlpha = labelAlpha * 0.88;
        drawMagicalCreature(mx, my, W < H ? 0.48 : 0.62, dir, t + idx, creatureCol, {
          perched: false,
          flaring: isEagle && (key === 'sky' || key === 'cloud'),
          crawling: isSnake
        });
        ctx.restore();
      }
      return;
    }

    const _shC = getHiddenShift();
    const _curStart = 292.0 + _shC;
    const _curDesc = 298.6 + _shC;
    const _curEnd = 300.25 + _shC;
    if (elapsed >= _curStart && elapsed <= _curEnd) {
      const enter = Math.min(1, (elapsed - _curStart) / 1.35);
      const descendRaw = elapsed > _curDesc ? Math.min(1, Math.max(0, (elapsed - _curDesc) / 1.55)) : 0;
      const descendEase = descendRaw * descendRaw;
      const leave = 1 - Math.pow(descendRaw, 1.25);
      const masterAl = enter * leave;
      if (masterAl <= 0.015) return;
      const isPortrait = H > W;
      const cols = isPortrait ? 3 : 6;
      const rows = isPortrait ? 4 : 2;
      const padX = isPortrait ? Math.max(14, W * 0.05) : Math.max(28, W * 0.055);
      const topY = isPortrait ? Math.max(66, H * 0.105) : Math.max(62, H * 0.11);
      const bandH = isPortrait ? Math.min(H * 0.44, 410) : Math.min(H * 0.40, 290);
      const slotW = (W - padX * 2) / cols;
      const slotH = bandH / rows;
      const half = Math.max(20, Math.min(slotW * 0.34, slotH * 0.33, isPortrait ? 38 : 48));
      const labelFs = Math.round(Math.max(10.5, Math.min(14, slotW * 0.14)));
      const dprCache = Math.min(2, window.devicePixelRatio || 1);
      const extReady = Boolean(window.__XMAS_V68_ENGINE__ && window.__XMAS_V68_ENGINE__.constellations);
      const cacheKey = `${Math.round(half)}_${dprCache}_${isPortrait ? 'p' : 'l'}_${extReady ? 'ext' : 'in'}_star2`;
      if (!drawPureConstellations._curtainCache || drawPureConstellations._curtainCacheKey !== cacheKey) {
        drawPureConstellations._curtainCacheKey = cacheKey;
        drawPureConstellations._curtainCache = new Map();
      }
      const cCache = drawPureConstellations._curtainCache;
      const tileHalfPx = Math.ceil(half * 1.55);
      const tileSizePx = tileHalfPx * 2;
      const descendDropPx = reduceMotion ? 0 : (descendEase * (isPortrait ? 32 : 28));

      for (let ci = 0; ci < seqLen; ci++) {
        const key = CONSTELLATION_SEQUENCE_ORDER[ci];
        if (!key || !(window.__XMAS_V68_ENGINE__?.constellations?.[key] || CONSTELLATIONS_3D_DATA[key])) continue;
        const cIdx = ci % cols;
        const rIdx = Math.floor(ci / cols);
        const cx = padX + (cIdx + 0.5) * slotW;

        const archNorm = cols > 1 ? (cIdx / (cols - 1)) * 2 - 1 : 0;
        const archLift = isPortrait ? 0 : (1 - archNorm * archNorm) * (rIdx === 0 ? -18 : -12);
        const cy = topY + (rIdx + 0.44) * slotH + archLift + descendDropPx;
        const stagger = Math.max(0, Math.min(1, (elapsed - _curStart - ci * 0.06) / 0.8));
        const itemAl = masterAl * stagger;
        if (itemAl <= 0.015) continue;
        let tile = cCache.get(key);
        if (!tile) {
          tile = document.createElement('canvas');
          tile.width = Math.ceil(tileSizePx * dprCache);
          tile.height = Math.ceil(tileSizePx * dprCache);
          const tctx = tile.getContext('2d');
          tctx.scale(dprCache, dprCache);
          drawConstellation3DCanvas(tctx, key, tileHalfPx, tileHalfPx, half, 2.2, 2.2, {
            staticPreview: true,
            coreRadius: isPortrait ? 0.92 : 1.05
          });
          cCache.set(key, tile);
        }
        const accent = CONSTELLATION_LABEL_ACCENT[key] || '#fde68a';
        const breath = 0.86 + Math.sin(t * 1.65 + ci * 0.85) * 0.14;
        ctx.save();

        ctx.globalCompositeOperation = 'lighter';
        const nebulaR = half * 1.28;
        const nebula = ctx.createRadialGradient(cx, cy, 2, cx, cy, nebulaR);
        nebula.addColorStop(0, accent);
        nebula.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = itemAl * 0.14 * breath;
        ctx.fillStyle = nebula;
        ctx.beginPath(); ctx.arc(cx, cy, nebulaR, 0, Math.PI * 2); ctx.fill();

        ctx.globalAlpha = itemAl * Math.min(1, 0.92 * breath);
        ctx.drawImage(tile, cx - tileHalfPx, cy - tileHalfPx, tileSizePx, tileSizePx);

        if (!reduceMotion) {
          for (let sp = 0; sp < 2; sp++) {
            const ph = t * (2.2 + sp * 0.7) + ci * 1.9 + sp * 2.8;
            const tw = Math.pow(Math.max(0, Math.sin(ph)), 3);
            if (tw < 0.08) continue;
            const sx = cx + Math.cos(ci * 2.4 + sp * 3.1) * half * (0.42 + sp * 0.24);
            const sy = cy + Math.sin(ci * 1.7 + sp * 2.7) * half * (0.36 + sp * 0.20);
            const sr = (3.2 + sp * 1.4) * (0.55 + tw * 0.65);
            ctx.globalAlpha = itemAl * tw * 0.85;
            ctx.fillStyle = sp === 0 ? '#fffdf5' : accent;
            ctx.beginPath();
            ctx.moveTo(sx, sy - sr);
            ctx.quadraticCurveTo(sx, sy, sx + sr, sy);
            ctx.quadraticCurveTo(sx, sy, sx, sy + sr);
            ctx.quadraticCurveTo(sx, sy, sx - sr, sy);
            ctx.quadraticCurveTo(sx, sy, sx, sy - sr);
            ctx.fill();
          }
        }
        ctx.restore();
        const ko = CONSTELLATION_NAMES_KO[key] || key;
        drawConstellationLabel(ctx, ko, cx, cy + half * 0.92 + 2, accent, itemAl * 0.92, labelFs, false, true);
      }
    }
  }

  let _previewConstellOverlay = null;
  let _previewConstellKeyHandler = null;
  window.previewConstellations = function previewConstellations() {
    if (_previewConstellOverlay) {
      _previewConstellOverlay.remove();
      _previewConstellOverlay = null;
      if (_previewConstellKeyHandler) {
        window.removeEventListener('keydown', _previewConstellKeyHandler);
        _previewConstellKeyHandler = null;
      }
      return { visible: false };
    }
    const cache = getSilhouetteCache();
    const wrap = document.createElement('div');
    wrap.id = 'constellation-preview-overlay';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(7,11,26,0.94);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:18px;cursor:pointer;';
    const title = document.createElement('div');
    title.textContent = '12개 실루엣 이중 불꽃 별점묘 QA 미리보기 (클릭 또는 ESC 닫기)';
    title.style.cssText = 'color:#fef3c7;font:600 15px/1.4 system-ui,sans-serif;margin-bottom:10px;letter-spacing:0.02em;text-align:center;';
    const cv = document.createElement('canvas');
    cv.width = 1280; cv.height = 820;
    cv.style.cssText = 'max-width:96vw;max-height:84vh;border:1px solid rgba(238,186,53,0.45);border-radius:14px;background:linear-gradient(180deg,#070b1a 0%,#0f1730 58%,#1a2342 100%);';
    const pctx = cv.getContext('2d');
    const cols = 4, rows = 3, padX = 54, padY = 48;
    const slotW = (cv.width - padX * 2) / cols;
    const slotH = (cv.height - padY * 2) / rows;
    cache.forEach((entry, ci) => {
      const colIdx = ci % cols, rowIdx = Math.floor(ci / cols);
      const sx = padX + colIdx * slotW;
      const sy = padY + rowIdx * slotH;
      const cx = sx + slotW * 0.5;
      const cy = sy + slotH * 0.44;
      const half = Math.min(slotW, slotH) * 0.31;
      pctx.strokeStyle = 'rgba(255,255,255,0.08)';
      pctx.lineWidth = 1;
      pctx.strokeRect(sx + 8, sy + 8, slotW - 16, slotH - 16);
      const key3d = CONSTELLATION_SEQUENCE_ORDER[ci];
      drawConstellation3DCanvas(pctx, key3d, cx, cy, half, 2.2, 2.2, { staticPreview: true, coreRadius: 1.9, stride: 1 });
      pctx.fillStyle = '#fef3c7';
      pctx.font = '500 14px system-ui,sans-serif';
      pctx.textAlign = 'center';
      const extDs = (window.__XMAS_V68_ENGINE__ && window.__XMAS_V68_ENGINE__.constellations) || CONSTELLATIONS_3D_DATA;
      const extEntry = extDs[key3d];
      const realPts = Array.isArray(extEntry) ? extEntry.length : (extEntry && extEntry.points ? extEntry.points.length : entry.points.length);
      pctx.fillText(`${ci + 1}. ${entry.name} (${realPts}pts)`, cx, sy + slotH - 20);
    });
    wrap.appendChild(title);
    wrap.appendChild(cv);
    const close = () => {
      if (_previewConstellOverlay) {
        _previewConstellOverlay.remove();
        _previewConstellOverlay = null;
      }
      if (_previewConstellKeyHandler) {
        window.removeEventListener('keydown', _previewConstellKeyHandler);
        _previewConstellKeyHandler = null;
      }
    };
    wrap.addEventListener('click', close);
    _previewConstellKeyHandler = (ev) => { if (ev.key === 'Escape') close(); };
    window.addEventListener('keydown', _previewConstellKeyHandler);
    document.body.appendChild(wrap);
    _previewConstellOverlay = wrap;
    return { visible: true, count: cache.length };
  };

  let treeDimCur = 0.78;
  function getFwProfile() {
    const isPortrait = W < H;
    const isMobile = isMobileDevice || W < 640 || isPortrait;
    const q = getQuality();
    const fwMax = q === 'low' ? 150 : q === 'balanced' ? (isMobile ? 270 : 360) : (isMobile ? 460 : 860);
    const shellScale = Math.min(1.18, Math.max(0.68, Math.min(W, H) / 620));
    const xMin = isPortrait ? 0.18 : 0.12;
    const xMax = isPortrait ? 0.82 : 0.88;
    const yMin = isPortrait ? 0.12 : 0.14;
    const yMax = isPortrait ? 0.43 : 0.35;
    return { isPortrait, isMobile, fwMax, shellScale, xMin, xMax, yMin, yMax };
  }
  function scheduleNextFinaleWish(elapsedNow) {
    const total = finaleWishQueue.length;
    const rem = total - finaleWishCursor;
    const hiddenActive = isHiddenFinaleActive();
    const wEnd = hiddenActive ? 178.5 : 182.0;
    if (total === 0 || rem <= 0) { finaleNextWishAt = 9999; return; }
    const avail = Math.max(0, wEnd - Math.max(120.0, elapsedNow));
    const idealGap = total >= 12
      ? Math.max(3.6, avail / Math.max(1, rem))
      : Math.max(4.5, Math.min(hiddenActive ? 8.0 : 11.0, avail / Math.max(1, rem)));
    finaleNextWishAt = Math.min(wEnd - 0.5, Math.max(120.0, elapsedNow + (finaleWishCursor === 0 ? 1.2 : idealGap)));
  }
  function syncFinaleTimerFromEpoch() {
    if (finaleTimer <= 0 || finaleStartEpoch <= 0 || finaleEndsEpoch <= 0) return;
    const now = Date.now();
    if (now < finaleStartEpoch) {
      finaleTimer = getFinaleDuration();
      return;
    }
    finaleTimer = Math.max(0, (finaleEndsEpoch - now) * 0.001);
    if (finaleTimer <= 0) stopGrandFinale(false);
  }
  function syncGrandFinaleState(state = {}) {
    isPublicFinaleActive = state.isPublic !== false;
    const dur = getFinaleDuration();
    const startedAt = Number(state.startedAt);
    const endsAt = Number(state.endsAt) || startedAt + dur * 1000;
    if (!Number.isFinite(startedAt) || !Number.isFinite(endsAt)) return false;

    const now = Date.now();
    if (endsAt <= now) {
      stopGrandFinale(false);
      return true;
    }

    setMenuOpen(false);
    const keepSnow = Math.max(snowAccum, targetSnowAccum);
    snowAccum = keepSnow; targetSnowAccum = keepSnow;
    clearHanabiTimers();
    preShowFired.clear(); preShowStage = 0; preShowBreath = 0; preShowLayerLit = 0;
    finaleStartEpoch = startedAt;
    finaleEndsEpoch = endsAt;
    const elapsed = Math.max(0, (now - startedAt) * 0.001);
    finaleTimer = Math.max(0, (endsAt - now) * 0.001);
    setThemeMode(false);
    bigSecEl.classList.remove('show');
    crystalTimerEl.classList.remove('active');
    document.body.classList.toggle('rtp-unlocked', isHiddenFinaleActive());
    if (elapsed > 0) jumpFinaleTo(Math.min(dur - 0.5, elapsed));
    else {
      document.body.classList.add('finale-active');
      syncCarouselMount();
      if (merryEl) { merryEl.classList.remove('countdown-logo'); merryEl.classList.add('finale-logo'); merryEl.classList.remove('is-done'); merryEl.style.setProperty('--fp', '0%'); }
      setFinaleHudOpen(false);
    }
    return true;
  }
  let savedRtpBeforeAdminPreview = null;
  function startHiddenFinalePreview() {
    isPublicFinaleActive = false;
    if (savedRtpBeforeAdminPreview === null) savedRtpBeforeAdminPreview = Boolean(rtpUnlocked);
    rtpUnlocked = true;
    triggerGrandFinale(false);
    showToast('✨ 히든 피날레(328초 · 히든 3막 포함)를 시작했습니다.');
    return true;
  }
  function applyQaSeconds(s) {
    if (finaleTimer > 0) stopGrandFinale(false);
    preShowFired.clear(); preShowStage = 0; preShowBreath = 0; preShowLayerLit = 0;
    if (s === 0) {
      qaModeRun = false;
      virtualOffsetMs = 0; lastTriggeredMidnightYear = -1; lastCdSec = -1; lastRenderedSec = -999;
      if (countdownHmsEl) countdownHmsEl.textContent = '';
      if (merryEl && finaleTimer <= 0) { merryEl.classList.remove('countdown-logo', 'is-done'); merryEl.style.removeProperty('--fp'); }
      showToast('⏰ 실시간 모드로 복귀했습니다.');
    } else {
      const now = new Date();
      const xmas = now >= new Date(now.getFullYear(), 11, 26) ? new Date(now.getFullYear() + 1, 11, 25) : new Date(now.getFullYear(), 11, 25);
      qaModeRun = true;
      virtualOffsetMs = (xmas.getTime() - s * 1000) - Date.now();
      lastTriggeredMidnightYear = -1; lastCdSec = -1; lastRenderedSec = -999;
      showToast(`⏱️ 크리스마스 ${s}초 전으로 이동했습니다.`);
    }
    updateClock();
  }
  window.christmasWorld = Object.freeze({
    syncFinaleState: syncGrandFinaleState,
    startHiddenFinale: startHiddenFinalePreview,
    stopFinale: (showMsg = true) => stopGrandFinale(showMsg),
    jumpQaSeconds: applyQaSeconds,
    resetQaState: () => { resetQaAndFinale(); showToast('🔄 QA 모드 및 진행 중인 연출을 초기화했습니다.'); },
    getFinaleState: () => {
      const dur = getFinaleDuration();
      return {
        active: finaleTimer > 0,
        startedAt: finaleStartEpoch,
        endsAt: finaleEndsEpoch,
        elapsed: finaleTimer > 0 ? dur - finaleTimer : dur,
        remaining: Math.max(0, finaleTimer)
      };
    }
  });
  function triggerGrandFinale(isAuto = false) {
    try { ensureAudio(); } catch (_) {}
    isPublicFinaleActive = false;
    setMenuOpen(false);
    const dur = getFinaleDuration();
    const sh = getHiddenShift();
    const keepSnow = Math.max(snowAccum, targetSnowAccum);
    snowAccum = keepSnow; targetSnowAccum = keepSnow;
    finaleStartEpoch = Date.now();
    finaleEndsEpoch = finaleStartEpoch + dur * 1000;
    finaleTimer = dur; lastSalvoBucket = -1;
    constellSeqStart = 160.0 + sh;
    buildFinaleWishQueue();
    finaleWishCursor = 0; finaleNextWishAt = finaleWishQueue.length > 0 ? 120.8 : 9999;
    clearHanabiTimers();
    preShowFired.clear(); finaleCueFired.clear(); finaleCueTasks = []; finaleBreathPause = false;
    preShowStage = 0; preShowBreath = 0; preShowLayerLit = 0;
    snowman.hatPop = 0; snowman.wobble = 0;
    friends.forEach(fr => { fr.wobble = 0; fr.hopT = 0; });
    finaleWishEchoDone = false; finaleOpeningDone = false; finaleHanabiLaunched = false; isUserInteractingOpening = false;
    finaleHiddenEndingDone = false; finaleAct6ToastDone = false; lastConstellChimeIdx = -1; finaleAudioResetDone = false;
    curtainCtaShownThisRun = false;
    if (curtainCtaHideTimer) { clearTimeout(curtainCtaHideTimer); curtainCtaHideTimer = null; }
    finaleShowStep = -1; finalePyroBucket = -1; finaleWaveCd = 0;
    finaleQueue = []; finaleNextBurstAt = 3.2; finaleBloomFlash = 0; finaleRimAlpha = 0;
    activeFwMsg = null; textFwPts.length = 0;
    burstFlashes.length = 0;
    if (fhProgFillEl) fhProgFillEl.style.width = '0%';
    bigSecEl.classList.remove('show');
    crystalTimerEl.classList.remove('active');
    setThemeMode(false);
    playChime(523.25, 0.8, 0.12);
    document.body.classList.add('finale-active');
    document.body.classList.toggle('rtp-unlocked', isHiddenFinaleActive());
    syncCarouselMount();
    if (merryEl) { merryEl.classList.remove('countdown-logo'); merryEl.classList.add('finale-logo'); merryEl.classList.remove('is-done'); merryEl.style.setProperty('--fp', '0%'); }
    lastHudSec = -1; lastHudPhase = ''; lastLogoPct = -1;
    setFinaleHudOpen(false);
    const _ctaStart = $('postcard-cta-btn'); if (_ctaStart) _ctaStart.classList.remove('show');
    showToast(isAuto
      ? (isHiddenFinaleActive() ? '🎄 메리 크리스마스! 별빛이 모이며 히든 그랜드 피날레를 시작합니다.' : '🎄 메리 크리스마스! 별빛이 모이며 피날레를 시작합니다.')
      : (isHiddenFinaleActive() ? '🎆 히든 그랜드 피날레를 시작합니다.' : '🎆 크리스마스 그랜드 피날레를 시작합니다.'));
    window.dispatchEvent(new CustomEvent('christmas:finale-state', {
      detail: window.christmasWorld.getFinaleState()
    }));
  }
  const ACT_PALETTES = {
    1: ['#f43f5e', '#3b82f6', '#fb923c', '#fde68a'],
    2: ['#ef4444', '#f97316', '#facc15', '#22c55e', '#38bdf8', '#a855f7'],
    3: ['#8b5cf6', '#c4b5fd', '#fde68a', '#fb7185'],
    4: ['#10b981', '#22d3ee', '#e879f9', '#fb7185'],
    5: ['#f43f5e', '#fb923c', '#fde68a', '#10b981', '#22d3ee', '#a855f7', '#e879f9', '#3b82f6'],
    6: ['#fde68a', '#fffbeb']
  };
  let actRainIdx = 0;
  function getCurrentActNumber(elapsed = (finaleTimer > 0 ? getFinaleDuration() - finaleTimer : 0)) {
    return resolveCurrentActNumber(elapsed, isHiddenFinaleActive(), getHiddenShift());
  }

  function getActPalette(elapsed) {
    const act = getCurrentActNumber(elapsed);
    return ACT_PALETTES[act] || ACT_PALETTES[1];
  }
  function pickActColor(elapsed, offset = 0) {
    const pal = getActPalette(elapsed);
    if (getCurrentActNumber(elapsed) === 2) {
      return pal[(actRainIdx++ + offset) % pal.length];
    }
    return pal[Math.floor(Math.random() * pal.length)];
  }
  function getFinalePhaseInfo(elapsed) {
    return resolveFinalePhaseInfo(elapsed, isHiddenFinaleActive(), getHiddenShift());
  }
  function playPhaseTransitionCue(step) {
    if (step === 2) playFantasyBell([523.25, 659.25, 783.99], 0.08, 0.9, 0.075);
    else if (step === 3) playFantasyBell([392.0, 493.88, 587.33, 783.99], 0.11, 1.35, 0.08);
    else if (step === 4) playFantasyBell([440.0, 554.37, 659.25, 880.0], 0.07, 1.05, 0.085);
    else if (step === 5) playFantasyBell([523.25, 659.25, 783.99, 1046.5, 1318.5], 0.06, 1.4, 0.095);
    else if (step === 6) playFantasyBell([783.99, 659.25, 523.25], 0.16, 1.6, 0.075);
  }
  function stopGrandFinale(showMsg = true) {
    finaleTimer = 0; finaleStartEpoch = 0; finaleEndsEpoch = 0; finaleShowStep = -1; finalePyroBucket = -1; finaleWaveCd = 0;
    finaleWishQueue = [];
    clearHanabiTimers(); preShowFired.clear(); finaleCueFired.clear(); finaleCueTasks = []; finaleBreathPause = false; finaleQueue = []; finaleNextBurstAt = 3.2; finaleWishEchoDone = false; finaleOpeningDone = false; finaleHanabiLaunched = false; isUserInteractingOpening = false; finaleHiddenEndingDone = false; finaleAct6ToastDone = false; curtainCtaShownThisRun = false; lastConstellChimeIdx = -1; finaleAudioResetDone = false; preShowStage = 0; preShowBreath = 0; preShowLayerLit = 0;
    if (curtainCtaHideTimer) { clearTimeout(curtainCtaHideTimer); curtainCtaHideTimer = null; }
    finaleBloomFlash = 0; finaleRimAlpha = 0; activeFwMsg = null; textFwPts.length = 0; rockets.length = 0; burstFlashes.length = 0; niagaraCurtains.length = 0;
    lastHudSec = -1; lastHudPhase = '';
    clearFinaleBanner();
    if (finaleHudFoldTimer) { clearTimeout(finaleHudFoldTimer); finaleHudFoldTimer = null; }
    document.body.classList.remove('finale-active');
    setFinaleHudOpen(false);
    syncCarouselMount();
    if (merryEl) { merryEl.classList.remove('finale-logo', 'is-done'); merryEl.style.removeProperty('--fp'); }
    lastHudSec = -1; lastHudPhase = ''; lastLogoPct = -1;
    if (savedRtpBeforeAdminPreview !== null) {
      rtpUnlocked = savedRtpBeforeAdminPreview;
      savedRtpBeforeAdminPreview = null;
    }
    isPublicFinaleActive = false;
    document.body.classList.toggle('rtp-unlocked', Boolean(rtpUnlocked));
    if (showMsg) showToast('⏹ 피날레를 종료했습니다.');
    window.dispatchEvent(new CustomEvent('christmas:finale-state', {
      detail: window.christmasWorld.getFinaleState()
    }));
  }
  function jumpFinaleTo(targetElapsed) {
    if (finaleTimer <= 0) triggerGrandFinale(false);
    const hiddenActive = isHiddenFinaleActive();
    const dur = getFinaleDuration();
    const sh = getHiddenShift();
    let mapped = targetElapsed;
    if (hiddenActive) {
      if (targetElapsed === 160) mapped = 160 + sh;
      else if (targetElapsed === 185) mapped = 214 + sh;
      else if (targetElapsed === 255) mapped = 255 + sh;
      else if (targetElapsed === 290) mapped = 290 + sh;
      else if (targetElapsed === 292) mapped = 292 + sh;
    }
    const effClamped = Math.max(0, Math.min(dur - 0.5, mapped));
    finaleTimer = dur - effClamped;
    finaleStartEpoch = Date.now() - effClamped * 1000;
    finaleEndsEpoch = finaleStartEpoch + dur * 1000;
    clearHanabiTimers();
    clearFinaleBanner();
    finaleCueFired.clear(); finaleCueTasks = []; finaleBreathPause = false;
    snowman.hatPop = 0; snowman.wobble = 0;
    finaleQueue = []; rockets.length = 0; burstFlashes.length = 0;
    fws.length = 0; niagaraCurtains.length = 0; smokePuffs.length = 0;
    finaleWishEchoDone = false;
    finalePyroBucket = -1;
    finaleHiddenEndingDone = false;
    finaleAct6ToastDone = effClamped >= (290.0 + sh);
    finaleAudioResetDone = Boolean(hiddenActive && effClamped >= (214.0 + sh));
    lastConstellChimeIdx = -1;
    constellSeqStart = 160.0 + sh;
    buildFinaleWishQueue();
    finaleWishCursor = 0;
    textFwPts.length = 0;
    finaleHanabiLaunched = effClamped >= 0.05;
    finaleOpeningDone = effClamped >= 3.6;
    finaleNextBurstAt = effClamped < 3.6 ? 3.6 : effClamped + 0.12;
    curtainCtaShownThisRun = false;
    if (curtainCtaHideTimer) { clearTimeout(curtainCtaHideTimer); curtainCtaHideTimer = null; }
    if (effClamped >= (292 + sh) && hiddenActive) {
      finaleShowStep = 6; playPhaseTransitionCue(6);
      curtainCtaShownThisRun = true;
      if (typeof markCurtainCallReached === 'function') markCurtainCallReached();
      const _ctaJmp = $('postcard-cta-btn');
      if (_ctaJmp) {
        _ctaJmp.classList.add('show');
        curtainCtaHideTimer = setTimeout(() => { _ctaJmp.classList.remove('show'); curtainCtaHideTimer = null; }, 28000);
      }
    }
    else if (effClamped >= 290 + sh) { finaleShowStep = 6; playPhaseTransitionCue(6); }
    else if (effClamped >= 255 + sh) { finaleShowStep = 5; finaleBloomFlash = 0.65; playPhaseTransitionCue(5); }
    else if (effClamped >= (hiddenActive ? (214 + sh) : 185)) { finaleShowStep = 4; finaleBloomFlash = 0.45; playPhaseTransitionCue(4); }
    else if (hiddenActive && effClamped >= 160 + sh) { finaleShowStep = 3.5; playPhaseTransitionCue(3); }
    else if (effClamped >= 120) { finaleShowStep = 3; playPhaseTransitionCue(3); }
    else if (effClamped >= 30) { finaleShowStep = 2; playPhaseTransitionCue(2); }
    else if (effClamped >= 3.6) { finaleShowStep = 1; }
    else { finaleShowStep = 0; finaleHanabiLaunched = false; finaleOpeningDone = false; finaleNextBurstAt = 3.2; }
    const wishCap = hiddenActive ? (160.0 + sh) : 185.0;
    if (finaleWishQueue.length > 0 && effClamped < wishCap) {
      finaleNextWishAt = Math.max(effClamped + 1.0, effClamped < 120 ? 120.8 : effClamped + 1.5);
    } else {
      finaleNextWishAt = 9999;
    }
    lastHudSec = -1; lastHudPhase = '';
    activeFwMsg = null;
    document.body.classList.add('finale-active');
    document.body.classList.toggle('rtp-unlocked', hiddenActive);
    syncSoundHudButton();
    syncCarouselMount();
    lastLogoPct = -1;
    if (arguments[1]) wakeFinaleHud();
    else setFinaleHudOpen(false);
  }
  if (fhStopEl) fhStopEl.addEventListener('click', e => { e.stopPropagation(); stopGrandFinale(true); });
  const fhStepsEl = document.querySelector('#finale-hud .fh-steps');
  if (fhStepsEl) {
    fhStepsEl.addEventListener('pointerdown', e => e.stopPropagation());
    fhStepsEl.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
    fhStepsEl.addEventListener('touchmove', e => e.stopPropagation(), { passive: true });
  }
  fhChips.forEach(btn => btn.addEventListener('click', e => {
    e.stopPropagation();
    const sec = Number(btn.getAttribute('data-jump') || 3);
    clearToast();
    jumpFinaleTo(sec, true);
    try { btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (_) {}
    const lbl = btn.getAttribute('title') || btn.textContent.trim();
    showFinaleBanner(lbl, 1650);
  }));
  const pad2 = n => String(n).padStart(2, '0');
  let targetSnowAccum = 0.0, snowAccum = 0.0;

    let lastRenderedSec = -999, currentSecLeft = 999999;

  function wasAutoFinalePlayed(year) {
    try { return sessionStorage.getItem(`xmas-finale-${year}`) === '1'; }
    catch (_) { return lastTriggeredMidnightYear === year; }
  }
  function updateClock() {
    if (document.body?.dataset?.season === 'ny2027') {
      lastRenderedSec = -1;
      return;
    }
    const now = new Date(Date.now() + virtualOffsetMs);
    const y = now.getFullYear(), m = now.getMonth(), d = now.getDate(), hr = now.getHours();
    const mid = new Date(y, m, d);
    const christmasMidnight = new Date(y, 11, 25);
    const lastChristmas = (m === 11 && d >= 25) ? christmasMidnight : new Date(y - 1, 11, 25);
    const daysSinceLastXmas = Math.floor((mid - lastChristmas) / 86400000);
    const isPostChristmasHoliday = daysSinceLastXmas >= 0 && daysSinceLastXmas <= 14;
    const xmas = now >= new Date(y, 11, 26) ? new Date(y + 1, 11, 25) : christmasMidnight;
    const diffMs = xmas - now;
    const secLeft = Math.ceil(diffMs / 1000);
    currentSecLeft = secLeft;
    document.body.classList.toggle('countdown-active', !isPostChristmasHoliday && secLeft <= 300 && secLeft > 0 && finaleTimer <= 0);

    const afterChristmasMs = now - christmasMidnight;
    const activeFinDurMs = getFinaleDuration() * 1000;
    const canAutoStartFinale = qaModeRun || !wasAutoFinalePlayed(y);
    if (afterChristmasMs >= 0 && afterChristmasMs < activeFinDurMs &&
        lastTriggeredMidnightYear !== y && finaleTimer <= 0 &&
        canAutoStartFinale) {
      const fromQa = qaModeRun;
      qaModeRun = false;
      lastTriggeredMidnightYear = y;
      if (!fromQa) {
        try { sessionStorage.setItem(`xmas-finale-${y}`, "1"); } catch (_) {}
      }
      document.body.classList.remove('countdown-active');
      if (countdownHmsEl) countdownHmsEl.textContent = '';
      if (merryEl) {
        merryEl.classList.remove('countdown-logo', 'is-done');
        merryEl.style.removeProperty('--fp');
      }
      playFantasyBell([164.81, 329.63, 659.25, 830.61, 987.77], 0.04, 2.2, 0.095);
      if (!fromQa && afterChristmasMs > 2500) {
        syncGrandFinaleState({
          startedAt: christmasMidnight.getTime(),
          endsAt: christmasMidnight.getTime() + activeFinDurMs
        });
        showToast('🎄 메리 크리스마스! 실시간 피날레에 합류했습니다.');
      } else {
        triggerGrandFinale(true);
      }
    }

    if (secLeft === lastRenderedSec) return;
    lastRenderedSec = secLeft;

    const days = ['일', '월', '화', '수', '목', '금', '토'];
    todayEl.textContent = `${y}년 ${m + 1}월 ${d}일 (${days[now.getDay()]})`;
    clockEl.textContent = `${pad2(hr)}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;

    if (autoDayNight && finaleTimer <= 0 && currentSecLeft > 300 && virtualOffsetMs === 0) {
      const shouldBeWhite = hr >= 7 && hr < 18;
      if (shouldBeWhite !== isWhiteMode) setThemeMode(shouldBeWhite);
    }

    const fantasyNotes = {
      10: [493.88], 9: [659.25], 8: [783.99], 7: [739.99], 6: [659.25],
      5: [987.77], 4: [880.00], 3: [739.99], 2: [659.25, 783.99],
      1: [329.63, 659.25, 987.77]
    };

    if (diffMs <= 0 || isPostChristmasHoliday) {
      ddayEl.textContent = daysSinceLastXmas <= 0
        ? 'MERRY D-DAY 🎄'
        : `MERRY CHRISTMAS · D+${daysSinceLastXmas} 🎄`;
      crystalTimerEl.classList.remove('active');
      if (merryEl && finaleTimer <= 0) { merryEl.classList.remove('countdown-logo', 'is-done'); merryEl.style.removeProperty('--fp'); }
      bigSecEl.classList.remove('show');
    } else {
      const daysLeft = Math.ceil((xmas - mid) / 86400000);
      ddayEl.textContent = `D-${daysLeft} (${pad2(Math.floor((secLeft % 86400) / 3600))}:${pad2(Math.floor((secLeft % 3600) / 60))}:${pad2(secLeft % 60)})`;

      if (secLeft <= 300 && secLeft > 10 && finaleTimer <= 0) {
        if (isWhiteMode) setThemeMode(false);
        if (!crystalTimerEl.classList.contains('active')) {
          playFantasyBell([493.88, 659.25, 783.99, 987.77], 0.13, 1.3, 0.07);
          showToast('✨ 자정까지 5분 남았습니다. 친구들이 광장에 모입니다.');
        }
        crystalTimerEl.classList.add('active');
        bigSecEl.classList.remove('show');
        const hmsTxt = `${pad2(Math.floor(secLeft / 3600))}:${pad2(Math.floor((secLeft % 3600) / 60))}:${pad2(secLeft % 60)}`;
        ctValEl.textContent = `${pad2(Math.floor(secLeft / 60))} : ${pad2(secLeft % 60)}`;
        if (countdownHmsEl) countdownHmsEl.textContent = hmsTxt;
        const cdFillPct = Math.max(0, Math.min(100, ((300 - secLeft) / 290) * 100));
        if (merryEl) {
          merryEl.classList.add('countdown-logo');
          merryEl.classList.toggle('is-done', cdFillPct >= 99.5);
          merryEl.style.setProperty('--fp', `${cdFillPct.toFixed(1)}%`);
        }
        crystalTimerEl.style.setProperty('--cd-pct', `${((secLeft - 10) / 290) * 100}%`);
        crystalTimerEl.style.borderColor = secLeft <= 60 ? 'rgba(251, 191, 36, 0.95)' : 'rgba(255, 215, 0, 0.72)';
        if (secLeft > 300) userShookSnowInPreShow = false;
        const autoSnow = Math.min(0.42, ((300 - secLeft) / 240) * 0.42);
        if (!userShookSnowInPreShow && autoSnow > targetSnowAccum) targetSnowAccum = autoSnow;

        if (secLeft <= 300 && !preShowFired.has(300)) {
          preShowFired.add(300); preShowStage = 300;
          ACT_PALETTES[1].forEach((col, ci) => addFirework(W * (0.26 + ci * 0.16), H * 0.56, 'peony', col));
        }
        if (secLeft <= 180 && !preShowFired.has(180)) {
          preShowFired.add(180); preShowStage = 180;
          [0.24, 0.40, 0.60, 0.76].forEach((xf, ci) => addFirework(W * xf, H * 0.34, 'peony', ACT_PALETTES[1][ci]));
          showToast('✨ 전야제 — 4방향 개막 신호탄이 피어오릅니다.');
        }
        if (secLeft <= 120 && !preShowFired.has(120)) {
          preShowFired.add(120); preShowStage = 120;
          starPulseRing = 1.05;
          [0.32, 0.44, 0.56, 0.68].forEach(xf => addFirework(W * xf, H * 0.50, 'ring', '#fde68a'));
          playFantasyBell([523.25, 659.25, 783.99, 987.77], 0.11, 1.15, 0.068);
        }
        if (secLeft <= 60 && !preShowFired.has(60)) {
          preShowFired.add(60); preShowStage = 60;
          starPulseRing = 1.4;
          playFantasyBell([493.88, 659.25, 783.99], 0.12, 1.2, 0.075);
          showToast('⭐ 자정 1분 전 — 별빛 공명이 시작됩니다.');
        }
        if (secLeft <= 30 && secLeft > 13 && secLeft % 2 === 0 && !preShowFired.has(`hb_${secLeft}`)) {
          preShowFired.add(`hb_${secLeft}`);
          starPulseRing = Math.max(starPulseRing, 0.90);
          const hbCap = userShookSnowInPreShow ? 0.16 : 0.42;
          if (targetSnowAccum < hbCap) targetSnowAccum = Math.min(hbCap, targetSnowAccum + 0.012);
          playChime(196, 0.42, 0.048);
        }
        if (secLeft <= 20 && !preShowFired.has(20)) {
          preShowFired.add(20);
          if (sleighHit.r > 0) parachutes.push({ x: sleighHit.x, y: sleighHit.y + 12, vy: 52, phase: 0 });
          else parachutes.push({ x: W * 0.5, y: H * 0.18, vy: 52, phase: 0 });
          playChime(880, 0.35, 0.06);
          showToast('🎁 썰매가 자정 전 선물을 살짝 떨어뜨렸습니다.');
        }
        if (secLeft <= 13 && secLeft >= 4) {
          preShowLayerLit = Math.min(10, 14 - secLeft);
          starPulseRing = 0.65;
          playChime(523.25 + preShowLayerLit * 44, 0.28, 0.055);
          if (secLeft % 2 === 0 && snowman.sr > 0) {
            snowman.waveT = 0.85;
            popups.push({ x: snowman.sx, y: snowman.sy - 26, vy: -36, al: 0.95, kind: 0 });
          }
          friends.forEach((fr, fi) => {
            if (fr.sr > 0 && secLeft % 2 === fi) {
              fr.hopT = 0.55;
              popups.push({ x: fr.sx, y: fr.sy - 18, vy: -34, al: 0.9, kind: 1 });
            }
          });
        }
        if (secLeft % 10 === 0 && !isWhiteMode) {
          shootingStar = { x: W * 0.15, y: H * 0.1, vx: 320, vy: 115, life: 1.8 };
        }
      } else if (secLeft <= 10 && secLeft > 0 && finaleTimer <= 0) {
        if (secLeft <= 6 && secLeft > 3) preShowBreath = 1;
        else if (secLeft <= 3 && secLeft > 1) { preShowBreath = 2; starPulseRing = 1.25; }
        else if (secLeft === 1) { preShowBreath = 3; triggerHaptic(32); }
        if (isWhiteMode) setThemeMode(false);
        crystalTimerEl.classList.remove('active');
        if (countdownHmsEl) countdownHmsEl.textContent = `00:00:${String(secLeft).padStart(2, '0')}`;
        if (merryEl) {
          merryEl.classList.add('countdown-logo', 'is-done');
          merryEl.style.setProperty('--fp', '100%');
        }
        bigSecEl.classList.add('show');
        bigSecEl.textContent = String(secLeft);
        bigSecEl.classList.add('pulse');
        setTimeout(() => bigSecEl.classList.remove('pulse'), 160);
        playFantasyBell(fantasyNotes[secLeft], 0.07, 1.2, 0.085);
        starPulseRing = 1.0;
      } else {
        if (secLeft > 300) {
          preShowFired.clear(); preShowStage = 0; preShowBreath = 0; preShowLayerLit = 0;
          if (countdownHmsEl) countdownHmsEl.textContent = '';
          if (merryEl && finaleTimer <= 0) {
            merryEl.classList.remove('countdown-logo', 'is-done');
            merryEl.style.removeProperty('--fp');
          }
        }
        crystalTimerEl.classList.remove('active');
        bigSecEl.classList.remove('show');
      }
    }
  }

  if (merryEl) merryEl.style.pointerEvents = 'auto';
  function resetQaAndFinale() {
    qaModeRun = false;
    virtualOffsetMs = 0; lastTriggeredMidnightYear = -1; lastCdSec = -1; lastRenderedSec = -999;
    finaleTimer = 0; finaleStartEpoch = 0; finaleEndsEpoch = 0; finaleShowStep = -1; finalePyroBucket = -1; finaleWaveCd = 0; finaleWishCursor = 0; finaleNextWishAt = 120.0;
    clearHanabiTimers(); preShowFired.clear(); finaleCueFired.clear(); finaleCueTasks = []; finaleBreathPause = false; finaleQueue = []; finaleNextBurstAt = 3.2; finaleWishEchoDone = false; finaleOpeningDone = false; finaleHanabiLaunched = false; isUserInteractingOpening = false; finaleHiddenEndingDone = false; finaleAct6ToastDone = false; curtainCtaShownThisRun = false; lastConstellChimeIdx = -1; finaleAudioResetDone = false; preShowStage = 0; preShowBreath = 0; preShowLayerLit = 0;
    if (curtainCtaHideTimer) { clearTimeout(curtainCtaHideTimer); curtainCtaHideTimer = null; }
    finaleBloomFlash = 0; finaleRimAlpha = 0; lastSalvoBucket = -1;
    fws.length = 0; rockets.length = 0; textFwPts.length = 0; smokePuffs.length = 0; ashPts.length = 0; burstFlashes.length = 0; niagaraCurtains.length = 0;
    camViewIdx = 0; cam3DActive = false; treeCenterZ = 0; document.body.classList.remove('snowman-pov'); setBtnVal('btn-view', '기본'); $('btn-view').classList.remove('active');
    camYOffset = -30; camScaleMult = 1.0; camPitch = 0; camZOffset = 0; targetZoom = getDefaultZoom(isSnowGlobe);
    if (finaleHudFoldTimer) { clearTimeout(finaleHudFoldTimer); finaleHudFoldTimer = null; }
    document.body.classList.remove('finale-active');
    if (finaleHudEl) finaleHudEl.classList.remove('open');
    if (countdownHmsEl) countdownHmsEl.textContent = '';
    if (merryEl) { merryEl.classList.remove('finale-logo', 'countdown-logo', 'is-done'); merryEl.style.removeProperty('--fp'); }
    lastHudSec = -1; lastHudPhase = ''; lastLogoPct = -1;
    crystalTimerEl.classList.remove('active');
    bigSecEl.classList.remove('show', 'pulse');
    updateClock();
  }

  const canvas = $('c');
  let ctx = null;
  let ctxHasOpaqueBackbuffer = false;
  try {
    ctx = canvas.getContext('2d', { alpha: false });
    ctxHasOpaqueBackbuffer = Boolean(ctx);
  } catch (_) {}
  if (!ctx) ctx = canvas.getContext('2d');
  const detectMobileDevice = () => window.matchMedia ? window.matchMedia('(max-width: 1024px), (pointer: coarse)').matches : window.innerWidth <= 1024;
  let isMobileDevice = detectMobileDevice();
  let qualityPreference = 'auto';
  try { qualityPreference = localStorage.getItem('xmas_quality_v472') || 'auto'; } catch (_) {}
  if (!['auto','high','balanced','low'].includes(qualityPreference)) qualityPreference = 'auto';
  let autoQuality = isMobileDevice ? 'balanced' : 'high';
  const getQuality = () => qualityPreference === 'auto' ? autoQuality : qualityPreference;
  const qualityDprCap = () => {
    const q = getQuality();
    if (isMobileDevice) return q === 'low' ? 1 : 1.5;
    return ({ high: 2, balanced: 1.5, low: 1 })[q];
  };
  let currentDpr = 1;
  let lastFrameWorkMs = 0;
  let gpuFx = null;
  let gpuFxTried = false;
  function ensureGpuFx() {
    if (gpuFxTried) return gpuFx;
    const api = window.__XMAS_GPU_FX__;
    if (!api || typeof api.createGpuParticleRenderer !== 'function') return null;
    gpuFxTried = true;
    try {
      gpuFx = api.createGpuParticleRenderer({ allowSoftware: false });
      if (gpuFx) gpuFx.resize(W, H, currentDpr);
    } catch (err) {
      gpuFx = null;
      console.warn('[gpuFx fallback]', err);
    }
    return gpuFx;
  }
  const computeNextDpr = (w, h) => {
    const cap = qualityDprCap();
    const rawDpr = window.devicePixelRatio || 1;
    const q = getQuality();
    const budget = isMobileDevice ? (q === 'low' ? 950000 : 1350000) : (q === 'low' ? 1400000 : 2600000);
    const fn = window.__XMAS_GPU_FX__?.computeAdaptiveDpr;
    if (fn) return fn({ width: w, height: h, deviceDpr: rawDpr, maxCap: cap, maxPixelBudget: budget });
    const budgetDpr = Math.sqrt(budget / Math.max(1, w * h));
    return Math.round(Math.min(rawDpr, cap, Math.max(1, budgetDpr)) * 100) / 100;
  };
  let qualityFrameCount = 0, qualitySlowFrames = 0, qualityFastFrames = 0;
  const qualitySelect = $('quality-select');
  if (qualitySelect) qualitySelect.value = qualityPreference;
  qualitySelect?.addEventListener('change', () => {
    qualityPreference = qualitySelect.value;
    try { localStorage.setItem('xmas_quality_v472', qualityPreference); } catch (_) {}
    resize(); showToast(`📱 화면 품질: ${qualitySelect.selectedOptions[0]?.textContent || qualityPreference}`);
  });
  let W = 800, H = 600, nightGrad, whiteGrad, fwsInitialized = false;
  function getDefaultZoom(globe = isSnowGlobe) {
    const isPortrait = W < H;
    if (globe) return isPortrait ? 920 : 760;
    return isPortrait ? 850 : 670;
  }
  function resize() {
    const prevW = W || 0;
    const prevH = H || 0;
    isMobileDevice = detectMobileDevice();
    W = Math.max(1, window.innerWidth);
    H = Math.max(1, window.innerHeight);
    currentDpr = computeNextDpr(W, H);
    canvas.width = Math.round(W * currentDpr);
    canvas.height = Math.round(H * currentDpr);
    ctx.setTransform(currentDpr, 0, 0, currentDpr, 0, 0);
    if (gpuFx) gpuFx.resize(W, H, currentDpr);

    if (fwsInitialized && prevW > 0 && prevH > 0 && (prevW !== W || prevH !== H) && fws.length > 0) {
      const sx = W / prevW;
      const sy = H / prevH;
      for (let i = 0; i < fws.length; i++) {
        const fp = fws[i];
        fp.x *= sx; fp.y *= sy;
        fp.px *= sx; fp.py *= sy;
        if (fp.ox !== undefined) { fp.ox *= sx; fp.oy *= sy; }
        fp.vx *= sx; fp.vy *= sy;
        if (fp.vx0 !== undefined) { fp.vx0 *= sx; fp.vy0 *= sy; }
      }
    }

    if (niagaraCurtains.length > 0 && window.__XMAS_FINALE_CHOREO__?.createNiagaraCurtainState) {
      const prev = niagaraCurtains[0];
      const next = window.__XMAS_FINALE_CHOREO__.createNiagaraCurtainState(W, H, W < H, getFwProfile().isMobile, prev.duration);
      next.age = prev.age;
      niagaraCurtains[0] = next;
      lastNiagaraSpan = { leftX: Math.round(next.layout.leftX), rightX: Math.round(next.layout.rightX), widthPx: Math.round(next.layout.widthPx), topY: Math.round(next.layout.topY), bottomY: Math.round(next.layout.bottomY) };
    }
    const maxR = Math.max(W, H) * 0.75;
    nightGrad = ctx.createRadialGradient(W * 0.5, H * 0.42, 10, W * 0.5, H * 0.42, maxR);
    nightGrad.addColorStop(0, '#0f1c33'); nightGrad.addColorStop(0.62, '#050914'); nightGrad.addColorStop(1, '#010206');
    whiteGrad = ctx.createRadialGradient(W * 0.5, H * 0.42, 10, W * 0.5, H * 0.42, maxR);
    whiteGrad.addColorStop(0, '#f4f7fb'); whiteGrad.addColorStop(0.58, '#dbe7f3'); whiteGrad.addColorStop(1, '#bdd1e6');
  }
  const scheduleResize = debounce(resize, 90);
  worldScope.addCleanup(() => scheduleResize.cancel());
  worldScope.on(window, 'resize', scheduleResize, { passive: true });
  if (window.visualViewport) worldScope.on(window.visualViewport, 'resize', scheduleResize, { passive: true });
  worldScope.on(window, 'orientationchange', () => worldScope.setTimeout(resize, 160), { passive: true });
  worldScope.on(window, 'fullscreenchange', () => worldScope.setTimeout(resize, 60));
  resize();
  window.__XMAS_PERF__ = {
    get gpuActive() { return Boolean(gpuFx && gpuFx.isActive); },
    get gpuSoftware() { return Boolean(gpuFx && gpuFx.isSoftware); },
    get gpuRenderer() { return gpuFx ? gpuFx.rendererName : 'uninitialized'; },
    get quality() { return getQuality(); },
    get autoQuality() { return autoQuality; },
    get dpr() { return currentDpr; },
    get isMobile() { return isMobileDevice; },
    get lastWorkMs() { return Math.round(lastFrameWorkMs * 100) / 100; },
    get hasAlphaFalse() { return ctxHasOpaqueBackbuffer; },
    get niagaraCount() { return niagaraCurtains.length; },
    get niagaraSparks() { let n = 0; for (let i = 0; i < niagaraCurtains.length; i++) n += (niagaraCurtains[i].sparks?.length || 0); return n; },
    get lastNiagaraSpan() { return lastNiagaraSpan; },
    get ribbonCount() { let n = 0; for (let i = 0; i < fws.length; i++) if (fws[i].ribbon) n++; return n; },
    setNightMode(on = true) { setThemeMode(!on); },
    startHiddenFinale() { return startHiddenFinalePreview(); },
    triggerPhotoShow(mode = 'act5') { return triggerPhotoFinaleShow(mode); },
    clearShow() { fws.length = 0; niagaraCurtains.length = 0; smokePuffs.length = 0; burstFlashes.length = 0; },
  };

  const spriteCache = new Map();
  function getGlowSprite(color) {
    if (spriteCache.has(color)) return spriteCache.get(color);
    if (spriteCache.size > 48) spriteCache.delete(spriteCache.keys().next().value);
    const size = 48, off = document.createElement('canvas'); off.width = off.height = size;
    const octx = off.getContext('2d'), half = size / 2;
    const grad = octx.createRadialGradient(half, half, 1, half, half, half);
    grad.addColorStop(0, '#ffffff'); grad.addColorStop(0.28, color); grad.addColorStop(1, 'rgba(0,0,0,0)');
    octx.fillStyle = grad; octx.beginPath(); octx.arc(half, half, half, 0, Math.PI * 2); octx.fill();
    spriteCache.set(color, off); return off;
  }
  const starSpriteCache = new Map();
  function getStarSprite(color) {
    if (starSpriteCache.has(color)) return starSpriteCache.get(color);
    if (starSpriteCache.size > 48) starSpriteCache.delete(starSpriteCache.keys().next().value);
    const size = 64, off = document.createElement('canvas'); off.width = off.height = size;
    const octx = off.getContext('2d'), h = size / 2;
    const g = octx.createRadialGradient(h, h, 1, h, h, h * 0.65);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.25, color); g.addColorStop(1, 'rgba(0,0,0,0)');
    octx.fillStyle = g; octx.beginPath(); octx.arc(h, h, h * 0.65, 0, Math.PI * 2); octx.fill();
    octx.fillStyle = '#ffffff';
    [0, Math.PI * 0.5].forEach(rot => {
      octx.save(); octx.translate(h, h); octx.rotate(rot);
      octx.beginPath(); octx.ellipse(0, 0, h * 0.92, 1.4, 0, 0, Math.PI * 2); octx.fill();
      octx.restore();
    });
    starSpriteCache.set(color, off); return off;
  }
  const smokeSpriteCache = new Map();
  function getSmokeSprite(color) {
    if (smokeSpriteCache.has(color)) return smokeSpriteCache.get(color);
    if (smokeSpriteCache.size > 24) smokeSpriteCache.delete(smokeSpriteCache.keys().next().value);
    const size = 96, off = document.createElement('canvas'); off.width = off.height = size;
    const octx = off.getContext('2d'), h = size / 2;
    const g = octx.createRadialGradient(h, h, 2, h, h, h);
    g.addColorStop(0, color); g.addColorStop(0.45, color); g.addColorStop(1, 'rgba(0,0,0,0)');
    octx.globalAlpha = 0.55;
    octx.fillStyle = g; octx.beginPath(); octx.arc(h, h, h, 0, Math.PI * 2); octx.fill();
    smokeSpriteCache.set(color, off); return off;
  }

const themes = [
    { colors: ['#ff2a55', '#ffd700', '#00d4ff', '#ff8800', '#ffffff'], glow: 'rgba(255,200,80,0.18)', wGlow: 'rgba(217,38,56,0.14)' },
    { colors: ['#ffd700', '#ffea70', '#ffaa00', '#ff6b00', '#ffffff'], glow: 'rgba(255,215,0,0.2)', wGlow: 'rgba(230,150,0,0.16)' },
    { colors: ['#00bfff', '#4da6ff', '#0077ff', '#80e5ff', '#ffffff'], glow: 'rgba(0,229,255,0.18)', wGlow: 'rgba(0,130,220,0.15)' },
    { colors: ['#ff3385', '#ff80b3', '#e6005c', '#ffd700', '#ffffff'], glow: 'rgba(255,77,148,0.18)', wGlow: 'rgba(220,30,100,0.15)' }
  ];

  const baseShapes = ['전나무', '6단 트리', '은하수 링', '하트 트리'];
  const CAROUSEL_SHAPE_IDX = 12;
  const CAROUSEL_SHAPE_LABEL = '🎠 인생은 회전목마';
  const secretShapes = [
    '🏰 대연회장', '🗿 모아이', '🌕 달빛 우쿨렐레',
    '🦌 행운의 노루', '🐝 꿈꾸는 꿀벌', '🧋 아아', '⚽ 럭키 세븐', '💿 LP Player'
  ];
  let rtpUnlocked = false;
  try { if (localStorage.getItem(STORAGE_KEY + '_rtp') === '1') rtpUnlocked = true; } catch (_) {}
  const shapes = rtpUnlocked ? [...baseShapes, ...secretShapes] : [...baseShapes];
  const _r9Id = getR9Id();
  const _r9St = { px: 0, py: 0, lampBright: true, catPurrT: 0, mugBurstL: 0, mugBurstR: 0, bookPulse: 0, bgMode: 0 };
  let _r9Hits = [];
  let _r9Prev = false;
  const _r9Panel = mountR9Panel();
  const _r9Allowed = () => Boolean(rtpUnlocked && isR9Open());
  const _r9Active = () => shapeIdx === _r9Id && _r9Allowed();
  function getShapeLabel(idx) {
    if (idx === _r9Id && _r9Allowed()) return getR9Title();
    if (idx === CAROUSEL_SHAPE_IDX) return CAROUSEL_SHAPE_LABEL;
    if (idx >= 0 && idx < baseShapes.length) return baseShapes[idx];
    if (idx >= 4 && idx < 4 + secretShapes.length) return secretShapes[idx - 4];
    return baseShapes[0];
  }
  function getShapeCycleOrder() {
    const baseOrder = [0, 1, 2, 3, CAROUSEL_SHAPE_IDX];
    if (!rtpUnlocked) return baseOrder;
    return isR9Open() ? [...baseOrder, 4, 5, 6, 7, 8, 9, 10, 11, _r9Id] : [...baseOrder, 4, 5, 6, 7, 8, 9, 10, 11];
  }

  const Tier3DCarousel = (function () {
    const TIER_CONFIGS = [
      { tier: 1, dir: 1, startOffset: 0, cardCount: 9 },
      { tier: 2, dir: -1, startOffset: 20, cardCount: 9 },
      { tier: 3, dir: 1, startOffset: 10, cardCount: 9 }
    ];

    const SEAL_SVGS = {
      '#AE0001': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.2c1.4 1.2 2.4 1 3.7.4.5 1.4 1.3 2 2.7 2.2-.3 1.4.2 2.5 1.2 3.5-1 1.1-1.3 2.3-.9 3.7-1.2.8-1.9 1.9-2 3.4-1.4.2-2.6.9-3.4 2.1L12 19.6l-1.3-1.1c-.8-1.2-2-1.9-3.4-2.1-.1-1.5-.8-2.6-2-3.4.4-1.4.1-2.6-.9-3.7 1-1 1.5-2.1 1.2-3.5 1.4-.2 2.2-.8 2.7-2.2 1.3.6 2.3.8 3.7-.4Z"/><path d="M9.6 10.6h.01M14.4 10.6h.01M10.4 13.6h3.2l-1.6 1.8Z"/></svg>',
      '#EEBA35': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 8.5 7 5l3 2.2h4L17 5l1.5 3.5c1.1 2.2.8 5.2-.8 7.2L12 19.5l-5.7-3.8c-1.6-2-1.9-5-.8-7.2Z"/><path d="M9.4 7.5 8.2 15M14.6 7.5l1.2 15M10.6 16.5h2.8"/><circle cx="9.8" cy="11.6" r=".8" fill="currentColor" stroke="none"/><circle cx="14.2" cy="11.6" r=".8" fill="currentColor" stroke="none"/></svg>',
      '#223164': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6.2c.8-.9 2-.9 2.6.1l1.2.9-1 .8c2.6-1 5.1-.5 6.4 1.6-1.9-.2-3.5.7-4.7 2.1l2.1.4c-1.6 1.2-3.5 1.8-5.4 1.9l.8 4.4-2-1.1-2 1.1.8-4.4c-1.9-.1-3.8-.7-5.4-1.9l2.1-.4c-1.2-1.4-2.8-2.3-4.7-2.1 1.3-2.1 3.8-2.6 6.4-1.6L10 7.2c.4-.8 1.2-1 2-1Z"/></svg>',
      '#2A623D': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 6.2c1.8 0 2.5-1.1 1.5-2.1-.9-.8-2.8-.6-3.7.7-1 1.3-.3 3 1.4 3.5 2.5.7 3.7 2.2 3.1 4-.7 2-3.3 2.7-6.2 2.2-2.6-.5-4.3.7-4.1 2.5.2 1.7 2.2 2.8 5.2 2.6 2.8-.2 5.3-1.2 6.5-2.6"/><circle cx="15.1" cy="5.4" r=".7" fill="currentColor" stroke="none"/></svg>'
    };
    const IDLE_MS = 5000;

    function sealInfo(hex) {
      const k = String(hex || '').toUpperCase();
      if (k === '#2A623D' || k === '#1A472A' || k === '#15803D') {
        return { key: '#2A623D', bg: 'radial-gradient(circle at 32% 28%, #4c9a68 0%, #2A623D 52%, #12311d 100%)', svg: SEAL_SVGS['#2A623D'] };
      }
      if (k === '#223164' || k === '#222F5B' || k === '#0F1D4A') {
        return { key: '#223164', bg: 'radial-gradient(circle at 32% 28%, #4c6cb8 0%, #223164 52%, #0d1738 100%)', svg: SEAL_SVGS['#223164'] };
      }
      if (k === '#EEBA35' || k === '#FFD25F' || k === '#FFD700') {
        return { key: '#EEBA35', bg: 'radial-gradient(circle at 32% 28%, #ffe484 0%, #EEBA35 58%, #9e6d0b 100%)', svg: SEAL_SVGS['#EEBA35'] };
      }
      return { key: '#AE0001', bg: 'radial-gradient(circle at 32% 28%, #d93829 0%, #AE0001 52%, #690001 100%)', svg: SEAL_SVGS['#AE0001'] };
    }

    function safeSealColor(hex) {
      const k = String(hex || '').toUpperCase();
      if (/^#[0-9A-F]{6}$/.test(k)) return k;
      return '#AE0001';
    }

    class Tier3DCarousel {
      constructor(mountParent, options) {
        this.mountParent = mountParent;
        this.opts = options || {};
        this.destroyed = false;
        this.modalOpen = false;
        this.activeModalItem = null;
        this.editMode = false;
        this.editSealCol = '#AE0001';
        this.confirmDeleteOpen = false;
        this.isComposing = false;
        this.chromeHidden = Boolean(this.opts.chromeHidden);

        this.displayList = [];
        this.activeIdx = 0;
        this.autoPlay = true;
        this.cycleTimer = 0;
        this.fadeTimer = 0;
        this.emergeTimer = 0;
        this.arrivalPulseTimer = 0;
        this.idleTimer = 0;
        this._listeners = [];
        this._measureCanvas = document.createElement('canvas');
        this._measureCtx = this._measureCanvas.getContext('2d');
        this._lastSizedText = '';
        this._lastSizedW = 0;
        this._lastSizedH = 0;
        this._resizeObserver = null;

        this._buildDOM();
        this._bindEvents();
        this._initLayoutObservers();
        this.setChromeHidden(this.chromeHidden);
        this.refresh();
        this._startAutoCycle();
        this._armIdle();
      }

      _initLayoutObservers() {
        const relayout = debounce(() => {
          if (this.destroyed || !this.spotTextEl) return;
          const total = this.displayList.length;
          const raw = total === 0
            ? '첫 마법 서신을 띄워 보세요'
            : (this.displayList[Math.min(this.activeIdx, total - 1)]?.text || '');
          this._layoutSpotlightText(raw, true);
        }, 90);
        if (typeof ResizeObserver === 'function' && this.spotlightEl) {
          this._resizeObserver = new ResizeObserver(() => relayout());
          this._resizeObserver.observe(this.spotlightEl);
        }
        this._listen(window, 'resize', relayout, { passive: true });
        if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
          document.fonts.ready.then(() => {
            if (!this.destroyed) relayout();
          }).catch(() => {});
        }
      }

      _listen(target, type, handler, opts) {
        target.addEventListener(type, handler, opts);
        this._listeners.push(() => target.removeEventListener(type, handler, opts));
      }

      _clampLen(str, trim) {
        const s = trim ? String(str || '').trim() : String(str || '');
        return Array.from(s).slice(0, MAX_WISH_LEN).join('');
      }

      _buildDOM() {
        const root = document.createElement('div');
        root.id = 'c3d-carousel-root';
        root.setAttribute('tabindex', '-1');
        root.setAttribute('aria-label', '인생은 회전목마 마법 서신 순차 스포트라이트');

        root.innerHTML = [
          '<div class="c3d-tier-carousel__topbar" role="region" aria-label="마법 서신 표시 설정">',
          '  <button type="button" class="c3d-tier-carousel__pill-btn" data-action="toggle-public"><span class="c3d-tier-carousel__dot"></span><span class="c3d-tier-carousel__toggle-label">내 서신</span></button>',
          '  <button type="button" class="c3d-tier-carousel__pill-btn c3d-tier-carousel__pill-btn--sky" data-action="cycle-sky" aria-label="밤하늘 분위기 변경"></button>',
          '  <button type="button" class="c3d-tier-carousel__pill-btn c3d-tier-carousel__pill-btn--compose" data-action="compose">+ 쓰기</button>',
          '</div>',
          '<div class="c3d-tier-carousel__spotlight" role="region" aria-live="polite" aria-label="회전목마 위 마법 서신">',
          '  <button type="button" class="c3d-tier-carousel__spot-card c3d-tier-carousel__spot-card--empty" data-action="open-spot">',
          '    <div class="c3d-tier-carousel__letter-text"></div>',
          '    <div class="c3d-tier-carousel__spot-author"></div>',
          '  </button>',
          '  <div class="c3d-tier-carousel__controls" role="group" aria-label="서신 순차 보기 제어">',
          '    <button type="button" class="c3d-tier-carousel__btn" data-action="prev" aria-label="이전 서신">◀</button>',
          '    <button type="button" class="c3d-tier-carousel__btn c3d-tier-carousel__btn--active" data-action="toggle-auto" aria-label="자동 넘김 일시정지">❚❚ 자동</button>',
          '    <span class="c3d-tier-carousel__spot-idx">0 / 0</span>',
          '    <button type="button" class="c3d-tier-carousel__btn" data-action="next" aria-label="다음 서신">▶</button>',
          '  </div>',
          '</div>',
          '<div class="c3d-tier-carousel__modal" role="dialog" aria-modal="true" aria-label="마법 서신 상세">',
          '  <div class="c3d-tier-carousel__modal-panel" tabindex="-1">',
          '    <div class="c3d-tier-carousel__modal-seal-wrap">',
          '      <div class="c3d-tier-carousel__modal-seal" aria-hidden="true"></div>',
          '      <div class="c3d-tier-carousel__modal-origin"></div>',
          '    </div>',
          '    <div class="c3d-tier-carousel__modal-divider" aria-hidden="true">✦</div>',
          '    <div class="c3d-tier-carousel__modal-letter-body">',
          '      <div class="c3d-tier-carousel__modal-quote"></div>',
          '      <div class="c3d-tier-carousel__modal-author"></div>',
          '      <div class="c3d-tier-carousel__modal-edit">',
          '        <textarea rows="2" maxlength="45" class="c3d-tier-carousel__modal-input" aria-label="마법 서신 내용 수정" placeholder="서신 내용을 입력하세요"></textarea>',
          '        <div class="c3d-tier-carousel__modal-counter">0 / 45</div>',
          '        <div class="c3d-tier-carousel__modal-seals" role="radiogroup" aria-label="수호 인장 선택">',
          '          <button type="button" class="c3d-tier-carousel__modal-seal-opt" data-seal="#AE0001" style="background:radial-gradient(circle at 32% 28%,#d93829,#AE0001 52%,#690001)" aria-label="붉은 사자">' + SEAL_SVGS['#AE0001'] + '</button>',
          '          <button type="button" class="c3d-tier-carousel__modal-seal-opt" data-seal="#EEBA35" style="background:radial-gradient(circle at 32% 28%,#ffe484,#EEBA35 58%,#9e6d0b)" aria-label="황금 오소리">' + SEAL_SVGS['#EEBA35'] + '</button>',
          '          <button type="button" class="c3d-tier-carousel__modal-seal-opt" data-seal="#223164" style="background:radial-gradient(circle at 32% 28%,#4c6cb8,#223164 56%,#0d1738)" aria-label="푸른 독수리">' + SEAL_SVGS['#223164'] + '</button>',
          '          <button type="button" class="c3d-tier-carousel__modal-seal-opt" data-seal="#2A623D" style="background:radial-gradient(circle at 32% 28%,#4c9a68,#2A623D 56%,#12311d)" aria-label="초록 뱀">' + SEAL_SVGS['#2A623D'] + '</button>',
          '        </div>',
          '        <div class="c3d-tier-carousel__modal-msg" role="alert"></div>',
          '      </div>',
          '    </div>',
          '    <div class="c3d-tier-carousel__modal-confirm">',
          '      <div class="c3d-tier-carousel__modal-confirm-text">이 마법 서신을 삭제할까요?</div>',
          '      <div class="c3d-tier-carousel__modal-actions">',
          '        <button type="button" class="c3d-tier-carousel__modal-btn" data-modal-action="cancel-delete">취소</button>',
          '        <button type="button" class="c3d-tier-carousel__modal-btn c3d-tier-carousel__modal-btn--danger" data-modal-action="confirm-delete">삭제 확인</button>',
          '      </div>',
          '    </div>',
          '    <div class="c3d-tier-carousel__modal-actions c3d-tier-carousel__modal-footer">',
          '      <button type="button" class="c3d-tier-carousel__modal-btn" data-modal-action="edit">수정</button>',
          '      <button type="button" class="c3d-tier-carousel__modal-btn c3d-tier-carousel__modal-btn--danger" data-modal-action="delete">삭제</button>',
          '      <button type="button" class="c3d-tier-carousel__modal-btn" data-modal-action="cancel-edit" style="display:none">취소</button>',
          '      <button type="button" class="c3d-tier-carousel__modal-btn c3d-tier-carousel__modal-btn--primary" data-modal-action="save-edit" style="display:none">저장</button>',
          '      <button type="button" class="c3d-tier-carousel__modal-close">닫기</button>',
          '    </div>',
          '  </div>',
          '</div>'
        ].join('');

        this.rootEl = root;
        this.topbarEl = root.querySelector('.c3d-tier-carousel__topbar');
        this.publicBtnEl = root.querySelector('[data-action="toggle-public"]');
        this.statusDotEl = root.querySelector('.c3d-tier-carousel__dot');
        this.toggleLabelEl = root.querySelector('.c3d-tier-carousel__toggle-label');
        this.skyBtnEl = root.querySelector('[data-action="cycle-sky"]');
        this.spotCardEl = root.querySelector('.c3d-tier-carousel__spot-card');
        this.spotAuthorEl = root.querySelector('.c3d-tier-carousel__spot-author');
        this.spotIdxEl = root.querySelector('.c3d-tier-carousel__spot-idx');
        this.spotTextEl = root.querySelector('.c3d-tier-carousel__letter-text');
        this.controlsEl = root.querySelector('.c3d-tier-carousel__controls');
        this.prevBtnEl = root.querySelector('[data-action="prev"]');
        this.nextBtnEl = root.querySelector('[data-action="next"]');
        this.autoBtnEl = root.querySelector('[data-action="toggle-auto"]');
        this.modalEl = root.querySelector('.c3d-tier-carousel__modal');
        this.modalPanelEl = root.querySelector('.c3d-tier-carousel__modal-panel');
        this.modalSealEl = root.querySelector('.c3d-tier-carousel__modal-seal');
        this.modalOriginEl = root.querySelector('.c3d-tier-carousel__modal-origin');
        this.modalQuoteEl = root.querySelector('.c3d-tier-carousel__modal-quote');
        this.modalAuthorEl = root.querySelector('.c3d-tier-carousel__modal-author');
        this.modalEditBoxEl = root.querySelector('.c3d-tier-carousel__modal-edit');
        this.modalInputEl = root.querySelector('.c3d-tier-carousel__modal-input');
        this.modalCounterEl = root.querySelector('.c3d-tier-carousel__modal-counter');
        this.modalSealsEl = root.querySelector('.c3d-tier-carousel__modal-seals');
        this.modalMsgEl = root.querySelector('.c3d-tier-carousel__modal-msg');
        this.modalConfirmEl = root.querySelector('.c3d-tier-carousel__modal-confirm');
        this.modalFooterEl = root.querySelector('.c3d-tier-carousel__modal-footer');
        this.modalEditBtnEl = root.querySelector('[data-modal-action="edit"]');
        this.modalDelBtnEl = root.querySelector('[data-modal-action="delete"]');
        this.modalSaveBtnEl = root.querySelector('[data-modal-action="save-edit"]');
        this.modalCancelEditBtnEl = root.querySelector('[data-modal-action="cancel-edit"]');
        this.modalCloseEl = root.querySelector('.c3d-tier-carousel__modal-close');

        this.mountParent.appendChild(root);
        requestAnimationFrame(() => {
          if (!this.destroyed && this.rootEl) {
            this.rootEl.classList.add('c3d-tier-carousel--mounted');
          }
        });
      }

      _updateModalCounter() {
        if (!this.modalCounterEl || !this.modalInputEl) return;
        const len = Array.from(String(this.modalInputEl.value || '')).length;
        this.modalCounterEl.textContent = len + ' / ' + MAX_WISH_LEN;
        this.modalCounterEl.style.color = len >= MAX_WISH_LEN ? '#b91c1c' : (len >= MAX_WISH_LEN - 5 ? '#b45309' : '#78350f');
      }

      _measureLine(str, fontSize, letterSpacing) {
        const mctx = this._measureCtx;
        const text = String(str || '');
        if (!text) return 0;
        if (!mctx) return Array.from(text).length * fontSize * 0.85;
        mctx.font = '700 ' + fontSize + 'px "Cinzel", "Cormorant Garamond", "Noto Serif KR", "AppleMyungjo", Georgia, serif';
        const rawW = mctx.measureText(text).width;
        const extra = Math.max(0, Array.from(text).length - 1) * (letterSpacing || 0);
        return rawW + extra;
      }

      _layoutSpotlightText(rawText, forceResize = false) {
        if (!this.spotlightEl || !this.spotTextEl) return;
        const normalized = normalizePreservingWhitespace(rawText);
        const isEmpty = Boolean(this.spotCardEl && this.spotCardEl.classList.contains('c3d-tier-carousel__spot-card--empty'));
        const rootRect = this.rootEl ? this.rootEl.getBoundingClientRect() : null;
        const spotRect = this.spotlightEl.getBoundingClientRect();
        const availW = Math.max(180, Math.min(556, Math.floor((spotRect.width || (rootRect ? rootRect.width : window.innerWidth) - 24) - 24)));
        const vw = window.innerWidth || 1024;
        const vh = window.innerHeight || 768;
        const isShortLandscape = vw > vh && vh < 560;
        const controlsH = this.controlsEl ? Math.max(30, this.controlsEl.offsetHeight || 34) : 34;
        const authorH = this.spotAuthorEl ? Math.max(18, this.spotAuthorEl.offsetHeight || 22) : 22;
        const spotH = spotRect.height || Math.round(vh * (vw < vh ? 0.24 : 0.27));
        const maxH = Math.max(44, Math.min(isShortLandscape ? 78 : (vw < vh ? 132 : 122), Math.floor(spotH - controlsH - authorH - 22)));

        if (!forceResize && normalized === this._lastSizedText && Math.abs(availW - this._lastSizedW) < 2 && Math.abs(maxH - this._lastSizedH) < 2) {
          return;
        }
        this._lastSizedText = normalized;
        this._lastSizedW = availW;
        this._lastSizedH = maxH;

        const charLen = Array.from(normalized.replace(/\n/g, '')).length;
        const isMultiOrLong = normalized.includes('\n') || charLen >= 16;
        const tier = charLen <= 12 ? 'short' : (charLen <= 26 ? 'medium' : 'long');
        this.spotlightEl.setAttribute('data-len-tier', tier);

        const maxFont = isEmpty
          ? Math.min(24, Math.max(16, Math.round(vw * 0.036)))
          : (isMultiOrLong
            ? (vw < 480 ? 26 : 32)
            : (vw < 480 ? 30 : (vw < 768 ? 35 : 40)));
        const minFont = isEmpty ? 13 : 13.5;

        const layout = fitWishTextLayout({
          text: normalized,
          maxWidth: availW,
          maxHeight: maxH,
          minFontSize: minFont,
          maxFontSize: maxFont,
          fontStep: 0.5,
          maxLines: isShortLandscape ? 3 : 5,
          balanceSingleParagraph: true,
          lineHeightFn: (sz) => (sz >= 32 ? 1.28 : (sz >= 24 ? 1.36 : 1.44)),
          letterSpacingFn: (sz) => (sz >= 32 ? sz * 0.05 : (sz >= 22 ? sz * 0.03 : sz * 0.012)),
          measureText: (s, sz, ls) => this._measureLine(s, sz, ls),
        });

        const lineFactor = Math.min(1, Math.max(0, (layout.lines.length - 1) / 3));
        const ratio = Math.min(1, Math.max(0, ((charLen - 4) / 41) * 0.6 + lineFactor * 0.4));
        const vpadPx = Math.round(24 - ratio * 18);
        const gapPx = Math.round(11 - ratio * 6);
        const cardVpadPx = Math.round(8 - ratio * 5);
        this.spotlightEl.style.setProperty('--spot-vpad', 'clamp(' + Math.max(4, Math.round(vpadPx * 0.45)) + 'px, ' + (vpadPx * 0.085).toFixed(2) + 'dvh, ' + vpadPx + 'px)');
        this.spotlightEl.style.setProperty('--spot-gap', gapPx + 'px');
        this.spotlightEl.style.setProperty('--spot-card-vpad', cardVpadPx + 'px');
        this.spotlightEl.style.setProperty('--spot-card-bpad', Math.max(2, Math.round(cardVpadPx * 0.6)) + 'px');

        this.spotTextEl.style.fontSize = layout.fontSize + 'px';
        this.spotTextEl.style.lineHeight = String(layout.lineHeight);
        this.spotTextEl.style.letterSpacing = layout.letterSpacing + 'px';
        this.spotTextEl.setAttribute('data-sized', '1');
        this.spotTextEl.textContent = layout.text;
      }

      _applySpotlightBalance(text) {
        this._layoutSpotlightText(text, false);
      }

      _armIdle() {
        if (this.destroyed || !this.rootEl) return;
        this.rootEl.classList.remove('c3d-tier-carousel--idle');
        clearTimeout(this.idleTimer);
        if (this.modalOpen) return;
        this.idleTimer = setTimeout(() => {
          if (!this.destroyed && this.rootEl && !this.modalOpen) {
            this.rootEl.classList.add('c3d-tier-carousel--idle');
          }
        }, IDLE_MS);
      }

      _setAuthorMeta(authorName, isPublic, sealCol) {
        if (!this.spotAuthorEl) return;
        this.spotAuthorEl.textContent = '';
        if (sealCol) {
          const dot = document.createElement('span');
          dot.className = 'c3d-tier-carousel__seal-dot';
          dot.style.backgroundColor = sealCol;
          dot.style.color = sealCol;
          dot.setAttribute('aria-hidden', 'true');
          this.spotAuthorEl.appendChild(dot);
        }
        const label = document.createElement('span');
        const tag = sealCol ? (isPublic ? ' · 광장' : ' · 나') : '';
        label.textContent = authorName + tag;
        this.spotAuthorEl.appendChild(label);
      }

      _renderSpotlight(animateFade) {
        if (this.destroyed || !this.spotCardEl) return;
        if (!this.spotlightEl && this.rootEl) {
          this.spotlightEl = this.rootEl.querySelector('.c3d-tier-carousel__spotlight');
        }
        const apply = (wasTransition) => {
          if (this.destroyed) return;
          const total = this.displayList.length;
          if (total === 0) {
            const emptyMsg = '첫 마법 서신을 띄워 보세요';
            this.spotCardEl.classList.add('c3d-tier-carousel__spot-card--empty');
            this.spotCardEl.classList.remove('c3d-tier-carousel__spot-card--public', 'c3d-tier-carousel__spot-card--fading', 'c3d-tier-carousel__spot-card--emerging');
            this.spotCardEl.removeAttribute('data-seal-col');
            this._applySpotlightBalance(emptyMsg);
            this._setAuthorMeta('회전목마 우편함', false, '');
            if (this.spotIdxEl) this.spotIdxEl.textContent = '0 / 0';
            this.prevBtnEl.disabled = true;
            this.nextBtnEl.disabled = true;
            this.autoBtnEl.disabled = true;
            return;
          }
          if (this.activeIdx >= total) this.activeIdx = 0;
          if (this.activeIdx < 0) this.activeIdx = total - 1;
          const item = this.displayList[this.activeIdx];
          const isPub = Boolean(item.isPublic);
          const seal = safeSealColor(item.sealCol);
          const authorName = resolvePublicLetterAuthor(item, !isPub) || (isPub ? '광장의 마법사' : '나의 서신');
          this.spotCardEl.classList.remove('c3d-tier-carousel__spot-card--empty');
          this.spotCardEl.classList.toggle('c3d-tier-carousel__spot-card--public', isPub);
          this.spotCardEl.setAttribute('data-seal-col', seal);
          this._applySpotlightBalance(item.text);
          this._setAuthorMeta(authorName, isPub, seal);
          if (this.spotIdxEl) this.spotIdxEl.textContent = (this.activeIdx + 1) + ' / ' + total;
          this.prevBtnEl.disabled = total <= 1;
          this.nextBtnEl.disabled = total <= 1;
          this.autoBtnEl.disabled = total <= 1;
          this.autoBtnEl.classList.toggle('c3d-tier-carousel__btn--active', this.autoPlay && total > 1);
          this.autoBtnEl.textContent = this.autoPlay ? '❚❚ 자동' : '▶ 자동';
          this.spotCardEl.classList.remove('c3d-tier-carousel__spot-card--fading');
          if (wasTransition) {
            this.spotCardEl.classList.remove('c3d-tier-carousel__spot-card--emerging');
            void this.spotCardEl.offsetWidth;
            this.spotCardEl.classList.add('c3d-tier-carousel__spot-card--emerging');
            clearTimeout(this.emergeTimer);
            this.emergeTimer = setTimeout(() => {
              if (!this.destroyed && this.spotCardEl) {
                this.spotCardEl.classList.remove('c3d-tier-carousel__spot-card--emerging');
              }
            }, 580);
          }
        };
        if (animateFade && this.displayList.length > 1) {
          const outgoingIsPublic = this.spotCardEl.classList.contains('c3d-tier-carousel__spot-card--public');
          const outgoingSeal = this.spotCardEl.getAttribute('data-seal-col') || '#fde68a';
          const reduced = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          this.spotCardEl.classList.remove('c3d-tier-carousel__spot-card--emerging', 'c3d-tier-carousel__spot-card--fading');
          void this.spotCardEl.offsetWidth;
          this.spotCardEl.classList.add('c3d-tier-carousel__spot-card--fading');
          if (!reduced && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('christmas:carousel-dissolve', {
              detail: { isPublic: outgoingIsPublic, sealCol: outgoingSeal }
            }));
          }
          clearTimeout(this.fadeTimer);
          this.fadeTimer = setTimeout(() => apply(true), reduced ? 160 : 600);
        } else {
          apply(false);
        }
      }

      _step(delta) {
        const total = this.displayList.length;
        if (total <= 1) return;
        this.activeIdx = (this.activeIdx + delta + total) % total;
        this._renderSpotlight(true);
      }

      _startAutoCycle() {
        clearInterval(this.cycleTimer);
        this.cycleTimer = setInterval(() => {
          if (this.destroyed || this.modalOpen || !this.autoPlay || this.displayList.length <= 1) return;
          this._step(1);
        }, 5200);
      }

      refresh() {
        if (this.destroyed || !this.rootEl) return;
        const data = typeof this.opts.getLetters === 'function'
          ? this.opts.getLetters()
          : { mine: [], plaza: [], roomConnected: false, showPublic: true };
        const mine = Array.isArray(data.mine) ? data.mine : [];
        const plaza = Array.isArray(data.plaza) ? data.plaza : [];
        const connected = Boolean(data.roomConnected);
        const showPublic = Boolean(data.showPublic);

        this.displayList = (connected && showPublic ? mine.concat(plaza) : mine.slice()).filter(x => x && x.text);

        this.statusDotEl.classList.toggle('c3d-tier-carousel__dot--live', connected);
        if (connected) {
          this.toggleLabelEl.textContent = showPublic ? '광장 포함' : '내 서신';
          const countHint = showPublic
            ? '내 ' + mine.length + ' · 광장 ' + plaza.length + ' (누르면 내 서신만 보기)'
            : '내 서신 ' + mine.length + ' (누르면 광장 서신 포함)';
          this.publicBtnEl.title = countHint;
          this.publicBtnEl.setAttribute('aria-label', countHint);
          this.publicBtnEl.setAttribute('aria-pressed', String(showPublic));
          this.publicBtnEl.className = 'c3d-tier-carousel__pill-btn ' + (showPublic ? 'c3d-tier-carousel__pill-btn--on' : 'c3d-tier-carousel__pill-btn--off');
        } else {
          this.toggleLabelEl.textContent = '광장 연결';
          const offHint = '내 서신 ' + mine.length + ' · 광장에 입장해 공용 서신을 함께 볼 수 있습니다';
          this.publicBtnEl.title = offHint;
          this.publicBtnEl.setAttribute('aria-label', offHint);
          this.publicBtnEl.setAttribute('aria-pressed', 'false');
          this.publicBtnEl.className = 'c3d-tier-carousel__pill-btn c3d-tier-carousel__pill-btn--off';
        }
        if (this.skyBtnEl && typeof this.opts.getSkyMeta === 'function') {
          const sm = this.opts.getSkyMeta();
          this.skyBtnEl.textContent = sm.label;
          this.skyBtnEl.title = '밤하늘 분위기 전환: ' + sm.label;
        }
        this._renderSpotlight(false);
      }

      setChromeHidden(hidden) {
        this.chromeHidden = Boolean(hidden);
        if (this.rootEl) {
          this.rootEl.classList.toggle('c3d-tier-carousel--chrome-hidden', this.chromeHidden);
        }
      }

      focusLetterById(id, pulse) {
        if (this.destroyed || !this.rootEl || !id) return;
        clearTimeout(this.fadeTimer);
        clearTimeout(this.emergeTimer);
        this.fadeTimer = 0;
        this.emergeTimer = 0;
        const idx = this.displayList.findIndex(x => x && x.id === id);
        if (idx >= 0) {
          this.activeIdx = idx;
          this._renderSpotlight(false);
          this._startAutoCycle();
        }
        if (pulse && this.spotCardEl) {
          this.spotCardEl.classList.remove('c3d-tier-carousel__spot-card--just-sent');
          void this.spotCardEl.offsetWidth;
          this.spotCardEl.classList.add('c3d-tier-carousel__spot-card--just-sent');
          clearTimeout(this.arrivalPulseTimer);
          this.arrivalPulseTimer = setTimeout(() => {
            if (!this.destroyed && this.spotCardEl) {
              this.spotCardEl.classList.remove('c3d-tier-carousel__spot-card--just-sent');
            }
          }, 1250);
        }
      }

      _syncModalMode() {
        const data = typeof this.opts.getLetters === 'function' ? this.opts.getLetters() : {};
        const item = this.activeModalItem;
        const canManage = Boolean(item && !item.isPublic && !data.isSharedView && item.id);
        this.modalQuoteEl.style.display = this.editMode ? 'none' : 'flex';
        if (this.modalAuthorEl) this.modalAuthorEl.style.display = this.editMode ? 'none' : 'block';
        this.modalEditBoxEl.classList.toggle('c3d-tier-carousel__modal-edit--open', this.editMode);
        this.modalConfirmEl.classList.toggle('c3d-tier-carousel__modal-confirm--open', this.confirmDeleteOpen);
        this.modalFooterEl.style.display = this.confirmDeleteOpen ? 'none' : 'flex';
        this.modalEditBtnEl.style.display = canManage && !this.editMode ? 'inline-flex' : 'none';
        this.modalDelBtnEl.style.display = canManage && !this.editMode ? 'inline-flex' : 'none';
        this.modalSaveBtnEl.style.display = canManage && this.editMode ? 'inline-flex' : 'none';
        this.modalCancelEditBtnEl.style.display = canManage && this.editMode ? 'inline-flex' : 'none';
        this.modalCloseEl.style.display = this.editMode ? 'none' : 'inline-flex';
        this._updateModalCounter();
        const opts = this.modalSealsEl.querySelectorAll('.c3d-tier-carousel__modal-seal-opt');
        opts.forEach((b) => {
          b.classList.toggle('c3d-tier-carousel__modal-seal-opt--sel', b.getAttribute('data-seal') === this.editSealCol);
        });
      }

      _applyModalSeal(sealHex) {
        const s = sealInfo(sealHex);
        this.modalSealEl.style.background = s.bg;
        this.modalSealEl.setAttribute('data-seal', s.key);
        try {
          const parsed = new DOMParser().parseFromString(String(s.svg || ""), "image/svg+xml");
          const svgNode = parsed.documentElement;
          if (svgNode && svgNode.nodeName.toLowerCase() === "svg") {
            this.modalSealEl.replaceChildren(document.importNode(svgNode, true));
          } else {
            this.modalSealEl.textContent = "";
          }
        } catch (_) {
          this.modalSealEl.textContent = "";
        }
      }

      _saveEdit() {
        if (!this.activeModalItem || this.activeModalItem.isPublic) return;
        const clean = this._clampLen(this.modalInputEl.value, true);
        if (!clean) {
          this.modalMsgEl.textContent = '서신 내용을 입력해 주세요.';
          if (this.modalInputEl.focus) this.modalInputEl.focus();
          return;
        }
        const ok = typeof this.opts.onUpdateLetter === 'function'
          ? this.opts.onUpdateLetter(this.activeModalItem.id, { text: clean, sealCol: this.editSealCol })
          : false;
        if (!ok) {
          this.modalMsgEl.textContent = '지금은 서신을 수정할 수 없습니다.';
          return;
        }
        this.activeModalItem = {
          id: this.activeModalItem.id,
          text: clean,
          sealCol: this.editSealCol,
          author: this.activeModalItem.author,
          isPublic: false
        };
        const seal = safeSealColor(this.editSealCol);
        this._applyModalSeal(seal);
        this.modalQuoteEl.textContent = clean;
        this.modalMsgEl.textContent = '';
        this.editMode = false;
        this._syncModalMode();
        this.refresh();
      }

      _openModal(item) {
        const seal = safeSealColor(item.sealCol);
        const authorName = resolvePublicLetterAuthor(item, !item.isPublic) || (item.isPublic ? '광장의 마법사' : '나의 서신');
        this.activeModalItem = { id: item.id, user_id: item.user_id || '', text: item.text, sealCol: seal, author: authorName, isPublic: Boolean(item.isPublic) };
        this.editMode = false;
        this.confirmDeleteOpen = false;
        this.editSealCol = seal;
        this.modalMsgEl.textContent = '';
        this.modalInputEl.value = item.text || '';
        this.modalOpen = true;
        clearTimeout(this.idleTimer);
        this.rootEl.classList.remove('c3d-tier-carousel--idle');
        this.rootEl.classList.add('c3d-tier-carousel--modal-open');
        this._applyModalSeal(seal);
        this.modalOriginEl.textContent = item.isPublic ? '광장의 마법 서신' : '내가 쓴 마법 서신';
        this.modalQuoteEl.textContent = item.text;
        if (this.modalAuthorEl) this.modalAuthorEl.textContent = '— ' + authorName + ' 올림 —';
        this._syncModalMode();
        this.modalEl.classList.add('c3d-tier-carousel__modal--open');
        if (this.modalPanelEl && this.modalPanelEl.focus) this.modalPanelEl.focus({ preventScroll: true });
      }

      _closeModal() {
        this.modalOpen = false;
        this.editMode = false;
        this.confirmDeleteOpen = false;
        this.activeModalItem = null;
        this.modalMsgEl.textContent = '';
        this.modalEl.classList.remove('c3d-tier-carousel__modal--open');
        this.rootEl.classList.remove('c3d-tier-carousel--modal-open');
        this._armIdle();
        if (this.rootEl && this.rootEl.focus) this.rootEl.focus({ preventScroll: true });
      }

      _bindEvents() {
        this._listen(this.topbarEl, 'click', (e) => {
          const btn = e.target && e.target.closest ? e.target.closest('button') : null;
          if (!btn || !this.topbarEl.contains(btn)) return;
          e.stopPropagation();
          const act = btn.getAttribute('data-action');
          if (act === 'compose') {
            if (typeof this.opts.onCompose === 'function') this.opts.onCompose();
          } else if (act === 'cycle-sky') {
            if (typeof this.opts.onCycleSky === 'function') this.opts.onCycleSky();
            this.refresh();
          } else if (act === 'toggle-public') {
            const data = typeof this.opts.getLetters === 'function' ? this.opts.getLetters() : { roomConnected: false };
            if (data.roomConnected) {
              if (typeof this.opts.onTogglePublic === 'function') this.opts.onTogglePublic();
              this.refresh();
            } else if (typeof this.opts.onOpenRoom === 'function') {
              this.opts.onOpenRoom();
            }
          }
        });
        this._listen(this.topbarEl, 'pointerdown', (e) => e.stopPropagation());
        this._listen(this.topbarEl, 'touchstart', (e) => e.stopPropagation(), { passive: true });

        this._listen(this.spotCardEl, 'click', (e) => {
          e.stopPropagation();
          if (this.displayList.length === 0) {
            if (typeof this.opts.onCompose === 'function') this.opts.onCompose();
          } else {
            const cur = this.displayList[this.activeIdx] || this.displayList[0];
            if (cur) this._openModal(cur);
          }
        });
        this._listen(this.spotCardEl, 'pointerdown', (e) => e.stopPropagation());
        this._listen(this.spotCardEl, 'touchstart', (e) => e.stopPropagation(), { passive: true });

        this._listen(this.controlsEl, 'click', (e) => {
          const btn = e.target && e.target.closest ? e.target.closest('button') : null;
          if (!btn || !this.controlsEl.contains(btn)) return;
          e.stopPropagation();
          const act = btn.getAttribute('data-action');
          if (act === 'prev') { this._step(-1); this._startAutoCycle(); }
          else if (act === 'next') { this._step(1); this._startAutoCycle(); }
          else if (act === 'toggle-auto') {
            this.autoPlay = !this.autoPlay;
            this._renderSpotlight(false);
          }
        });
        this._listen(this.controlsEl, 'pointerdown', (e) => e.stopPropagation());
        this._listen(this.controlsEl, 'touchstart', (e) => e.stopPropagation(), { passive: true });

        this._listen(this.modalCloseEl, 'click', (e) => {
          e.stopPropagation();
          this._closeModal();
        });
        this._listen(this.modalPanelEl, 'click', (e) => {
          const btn = e.target && e.target.closest ? e.target.closest('button') : null;
          if (!btn || !this.modalPanelEl.contains(btn)) return;
          const sealOpt = btn.getAttribute('data-seal');
          if (sealOpt) {
            e.stopPropagation();
            this.editSealCol = safeSealColor(sealOpt);
            this._syncModalMode();
            return;
          }
          const act = btn.getAttribute('data-modal-action');
          if (!act) return;
          e.stopPropagation();
          if (act === 'edit' && this.activeModalItem && !this.activeModalItem.isPublic) {
            this.editMode = true;
            this.confirmDeleteOpen = false;
            this.editSealCol = safeSealColor(this.activeModalItem.sealCol);
            this.modalInputEl.value = this.activeModalItem.text || '';
            this.modalMsgEl.textContent = '';
            this._syncModalMode();
            if (this.modalInputEl.focus) this.modalInputEl.focus();
          } else if (act === 'cancel-edit') {
            this.editMode = false;
            this.modalMsgEl.textContent = '';
            this._syncModalMode();
          } else if (act === 'save-edit') {
            this._saveEdit();
          } else if (act === 'delete' && this.activeModalItem && !this.activeModalItem.isPublic) {
            this.confirmDeleteOpen = true;
            this._syncModalMode();
          } else if (act === 'cancel-delete') {
            this.confirmDeleteOpen = false;
            this._syncModalMode();
          } else if (act === 'confirm-delete' && this.activeModalItem && !this.activeModalItem.isPublic) {
            const targetId = this.activeModalItem.id;
            if (typeof this.opts.onDeleteLetter === 'function' && this.opts.onDeleteLetter(targetId)) {
              this._closeModal();
              this.refresh();
            }
          }
        });
        this._listen(this.modalInputEl, 'compositionstart', () => { this.isComposing = true; });
        this._listen(this.modalInputEl, 'compositionend', () => {
          this.isComposing = false;
          const raw = String(this.modalInputEl.value || '');
          const clamped = this._clampLen(raw, false);
          if (clamped !== raw) {
            this.modalInputEl.value = clamped;
            this.modalMsgEl.textContent = '최대 ' + MAX_WISH_LEN + '자까지 입력할 수 있습니다.';
          }
          this._updateModalCounter();
        });
        this._listen(this.modalInputEl, 'input', () => {
          if (!this.isComposing) {
            const raw = String(this.modalInputEl.value || '');
            const clamped = this._clampLen(raw, false);
            if (clamped !== raw) {
              this.modalInputEl.value = clamped;
              this.modalMsgEl.textContent = '최대 ' + MAX_WISH_LEN + '자까지 입력할 수 있습니다.';
            } else {
              this.modalMsgEl.textContent = '';
            }
          }
          this._updateModalCounter();
        });
        this._listen(this.modalInputEl, 'keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey && !this.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            this._saveEdit();
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            this.editMode = false;
            this.modalMsgEl.textContent = '';
            this._syncModalMode();
          }
        });
        this._listen(this.modalEl, 'click', (e) => {
          e.stopPropagation();
          if (e.target === this.modalEl) this._closeModal();
        });
        this._listen(this.modalEl, 'pointerdown', (e) => e.stopPropagation());
        this._listen(this.modalEl, 'touchstart', (e) => e.stopPropagation(), { passive: true });
        this._listen(this.rootEl, 'keydown', (e) => {
          this._armIdle();
          if (e.key === 'Escape' && this.modalOpen) {
            e.stopPropagation();
            this._closeModal();
          }
        });
        const wake = () => this._armIdle();
        this._listen(window, 'pointermove', wake, { passive: true });
        this._listen(window, 'pointerdown', wake, { passive: true });
        this._listen(window, 'touchstart', wake, { passive: true });
        this._listen(this.topbarEl, 'pointerenter', wake, { passive: true });
        this._listen(this.topbarEl, 'focusin', wake);
        this._listen(this.controlsEl, 'pointerenter', wake, { passive: true });
        this._listen(this.controlsEl, 'focusin', wake);
      }

      destroy() {
        if (this.destroyed) return;
        this.destroyed = true;
        clearInterval(this.cycleTimer);
        clearTimeout(this.fadeTimer);
        clearTimeout(this.emergeTimer);
        clearTimeout(this.arrivalPulseTimer);
        clearTimeout(this.idleTimer);
        this.cycleTimer = 0;
        this.fadeTimer = 0;
        this.emergeTimer = 0;
        this.arrivalPulseTimer = 0;
        this.idleTimer = 0;
        this._listeners.forEach((off) => { try { off(); } catch (_) {} });
        this._listeners.length = 0;
        if (this._resizeObserver) {
          try { this._resizeObserver.disconnect(); } catch (_) {}
          this._resizeObserver = null;
        }
        if (this.rootEl && this.rootEl.parentNode) {
          this.rootEl.parentNode.removeChild(this.rootEl);
        }
      }
    }

    return {
      mount: (parentEl, options) => new Tier3DCarousel(parentEl, options)
    };
  })();

  let carouselInstance = null;
  let carouselRoomConnected = false;
  let carouselShowPublic = true;
  try {
    const savedPub = localStorage.getItem(STORAGE_KEY + '_carousel_pub');
    if (savedPub === '0') carouselShowPublic = false;
  } catch (_) {}

  function getCarouselLettersPayload() {
    let mySavedAuthor = '';
    try { mySavedAuthor = String(window.__XMAS_ROOM_STATE__?.getMyNickname?.() || localStorage.getItem('xmas_public_nickname_v482') || '').trim(); } catch (_) {}
    const mine = wishList.map(w => ({
      id: w.id,
      text: String(w.text || '').trim(),
      sealCol: normSealCol(w.sealCol),
      author: String(mySavedAuthor || w.author || w.nickname || '').trim(),
      isPublic: false
    })).filter(x => x.text);
    const seenMineIds = new Set(mine.map(x => x.id).filter(Boolean));
    const seenMineTexts = new Set(mine.map(x => x.text.replace(/\s+/g, ' ').toLowerCase()));
    const myRemote = window.__XMAS_ROOM_STATE__?.getMyRemoteWishes?.();
    if (Array.isArray(myRemote)) {
      for (const rw of myRemote) {
        const t = String(rw.content || rw.text || '').trim();
        if (!t) continue;
        const rid = rw.client_id || rw.id;
        const tk = t.replace(/\s+/g, ' ').toLowerCase();
        if ((rid && seenMineIds.has(rid)) || seenMineTexts.has(tk)) continue;
        seenMineIds.add(rid);
        seenMineTexts.add(tk);
        mine.push({
          id: rid,
          text: t,
          sealCol: normSealCol(rw.seal_color || rw.sealCol),
          author: String(rw.nickname || rw.author || mySavedAuthor || '').trim() || '나의 서신',
          isPublic: false
        });
      }
    }
    const plaza = publicLetters.map(l => ({
      id: l.id,
      user_id: l.user_id || '',
      text: String(l.text || '').trim(),
      sealCol: normSealCol(l.sealCol),
      author: resolvePublicLetterAuthor(l, false),
      isPublic: true
    })).filter(x => x.text);
    return {
      mine,
      plaza,
      roomConnected: carouselRoomConnected,
      showPublic: carouselShowPublic,
      isSharedView: Boolean(isSharedWishView)
    };
  }

  let carouselSkyModeIdx = 1;
  const CAROUSEL_SKY_MODES = [
    { id: 'deep',     label: '🌌 깊은 밤', bg: [18, 20, 44, 5, 7, 18],   aurora: 0.0,  milky: 0.0,  cometRate: 0.42 },
    { id: 'milkyway', label: '✨ 은하수',  bg: [28, 26, 62, 7, 9, 24],   aurora: 0.12, milky: 1.0,  cometRate: 0.58 },
    { id: 'aurora',   label: '💚 오로라',  bg: [18, 38, 60, 6, 12, 26],  aurora: 1.35, milky: 0.35, cometRate: 0.40 },
    { id: 'meteor',   label: '🌠 유성우',  bg: [14, 24, 54, 4, 8, 22],   aurora: 0.22, milky: 0.65, cometRate: 1.65 }
  ];
  try {
    const savedSky = localStorage.getItem(STORAGE_KEY + '_carousel_sky');
    const foundIdx = CAROUSEL_SKY_MODES.findIndex(m => m.id === savedSky);
    if (foundIdx >= 0) carouselSkyModeIdx = foundIdx;
  } catch (_) {}
  const carouselComets = [];
  const carouselArrivalRings = [];
  let carouselCometTimer = 0.9;
  const carouselExtraStars = Array.from({ length: 76 }, (_, i) => {
    const s = Math.sin(i * 127.1 + 311.7) * 43758.5453123;
    const t2 = Math.sin(i * 269.5 + 183.3) * 43758.5453123;
    const r = Math.sin(i * 419.2 + 73.1) * 43758.5453123;
    return {
      x: s - Math.floor(s),
      y: (t2 - Math.floor(t2)) * 0.72,
      sz: 0.9 + (r - Math.floor(r)) * 1.9,
      ph: i * 1.37
    };
  });
  function drawCarouselNightSky(t, dt) {
    if (isWhiteMode || shapeIdx !== CAROUSEL_SHAPE_IDX) {
      carouselComets.length = 0;
      carouselArrivalRings.length = 0;
      return;
    }
    const mode = CAROUSEL_SKY_MODES[carouselSkyModeIdx] || CAROUSEL_SKY_MODES[1];
    ctx.save();

    if (mode.milky > 0.05) {
      ctx.save();
      ctx.translate(W * 0.52, H * 0.28);
      ctx.rotate(-0.34);
      const mwW = Math.max(W, H) * 1.18, mwH = Math.min(W, H) * 0.42;
      const mwGrad = ctx.createLinearGradient(0, -mwH * 0.5, 0, mwH * 0.5);
      mwGrad.addColorStop(0, 'rgba(99, 102, 241, 0)');
      mwGrad.addColorStop(0.32, `rgba(147, 197, 253, ${0.075 * mode.milky})`);
      mwGrad.addColorStop(0.50, `rgba(254, 243, 199, ${0.115 * mode.milky})`);
      mwGrad.addColorStop(0.68, `rgba(167, 139, 250, ${0.070 * mode.milky})`);
      mwGrad.addColorStop(1, 'rgba(99, 102, 241, 0)');
      ctx.fillStyle = mwGrad;
      ctx.fillRect(-mwW * 0.5, -mwH * 0.5, mwW, mwH);
      ctx.restore();
    }

    for (let i = 0; i < carouselExtraStars.length; i++) {
      const st = carouselExtraStars[i];
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * (1.1 + (i % 5) * 0.28) + st.ph));
      const sx = st.x * W, sy = st.y * H;
      ctx.globalAlpha = tw * (mode.id === 'deep' ? 0.62 : 0.82);
      ctx.fillStyle = (i % 7 === 0) ? '#fde68a' : ((i % 5 === 0) ? '#bae6fd' : '#f8fafc');
      ctx.beginPath();
      ctx.arc(sx, sy, st.sz * (0.75 + tw * 0.35), 0, Math.PI * 2);
      ctx.fill();
    }

    if (mode.aurora > 0.05) {
      for (let band = 0; band < 3; band++) {
        const g = ctx.createLinearGradient(0, H * 0.02, 0, H * 0.44);
        g.addColorStop(0, 'rgba(16, 185, 129, 0)');
        g.addColorStop(0.45, band === 0
          ? `rgba(52, 211, 153, ${0.11 * mode.aurora})`
          : (band === 1 ? `rgba(56, 189, 248, ${0.095 * mode.aurora})` : `rgba(192, 132, 252, ${0.09 * mode.aurora})`));
        g.addColorStop(1, 'rgba(16, 185, 129, 0)');
        ctx.globalAlpha = 1;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, H * 0.44);
        for (let x = 0; x <= W + 40; x += 48) {
          const yWave = H * (0.11 + band * 0.055) + Math.sin(x * 0.0046 + t * (0.55 + band * 0.18) + band * 2.1) * (20 + band * 8);
          ctx.lineTo(x, yWave);
        }
        ctx.lineTo(W + 40, H * 0.44);
        ctx.closePath();
        ctx.fill();
      }
    }

    carouselCometTimer -= dt * mode.cometRate;
    const maxComets = mode.id === 'meteor' ? 4 : 2;
    if (carouselCometTimer <= 0 && carouselComets.length < maxComets) {
      carouselCometTimer = (mode.id === 'meteor' ? (0.55 + Math.random() * 0.9) : (1.9 + Math.random() * 2.4));
      const fromRight = Math.random() < 0.65;
      const spd = 250 + Math.random() * 190;
      const ang = fromRight ? (Math.PI - (0.46 + Math.random() * 0.24)) : (0.46 + Math.random() * 0.24);
      carouselComets.push({
        x: fromRight ? (W * (0.28 + Math.random() * 0.82)) : (W * (-0.1 + Math.random() * 0.6)),
        y: -24 - Math.random() * 36,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0,
        maxLife: 1.55 + Math.random() * 1.15,
        tailLen: 0.34 + Math.random() * 0.24,
        hue: Math.random() < 0.55 ? 'gold' : (Math.random() < 0.5 ? 'ice' : 'rose'),
        sz: 1.0 + Math.random() * 0.75
      });
    }
    for (let i = carouselComets.length - 1; i >= 0; i--) {
      const c = carouselComets[i];
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.life += dt;
      if (c.life >= c.maxLife || c.y > H * 0.78 || c.x < -160 || c.x > W + 160) {
        carouselComets.splice(i, 1);
        continue;
      }
      const p = c.life / c.maxLife;
      const fade = p < 0.14 ? (p / 0.14) : (p > 0.74 ? Math.max(0, (1 - p) / 0.26) : 1);
      const tx = c.x - c.vx * c.tailLen;
      const ty = c.y - c.vy * c.tailLen;
      const headRgb = c.hue === 'gold' ? '254, 243, 199' : (c.hue === 'ice' ? '224, 242, 254' : '254, 226, 226');
      const midRgb = c.hue === 'gold' ? '251, 191, 36' : (c.hue === 'ice' ? '96, 165, 250' : '244, 114, 182');

      const tg = ctx.createLinearGradient(c.x, c.y, tx, ty);
      tg.addColorStop(0, `rgba(${headRgb}, ${0.95 * fade})`);
      tg.addColorStop(0.28, `rgba(${midRgb}, ${0.58 * fade})`);
      tg.addColorStop(1, `rgba(${midRgb}, 0)`);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = tg;
      ctx.lineWidth = (4.8 * c.sz);
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(tx, ty); ctx.stroke();

      ctx.strokeStyle = `rgba(255, 255, 255, ${0.86 * fade})`;
      ctx.lineWidth = 1.65 * c.sz;
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.lineTo(c.x - c.vx * c.tailLen * 0.52, c.y - c.vy * c.tailLen * 0.52);
      ctx.stroke();

      ctx.globalAlpha = 0.92 * fade;
      const glowImg = c.hue === 'ice' ? cyanSprite : goldSprite;
      const d = 32 * c.sz;
      ctx.drawImage(glowImg, c.x - d * 0.5, c.y - d * 0.5, d, d);
    }

    for (let i = carouselArrivalRings.length - 1; i >= 0; i--) {
      const rr = carouselArrivalRings[i];
      rr.life += dt;
      if (rr.life >= rr.maxLife) {
        carouselArrivalRings.splice(i, 1);
        continue;
      }
      const p = rr.life / rr.maxLife;
      const ease = 1 - Math.pow(1 - p, 2.6);
      const rRad = 12 + ease * rr.maxR;
      const al = Math.max(0, 1 - p);
      ctx.globalAlpha = al * 0.72;
      ctx.strokeStyle = rr.col;
      ctx.lineWidth = 3.2 * (1 - p * 0.65);
      ctx.beginPath();
      ctx.ellipse(rr.x, rr.y, rRad, rRad * 0.48, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = al * 0.48;
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(rr.x, rr.y, rRad * 0.68, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function isCarouselAllowedInCurrentState() {
    if (shapeIdx !== CAROUSEL_SHAPE_IDX) return false;
    if (finaleTimer <= 0) return true;
    const el = getFinaleDuration() - finaleTimer;
    const wishEnd = isHiddenFinaleActive() ? (160.0 + getHiddenShift()) : 185.0;
    return el >= 120.0 && el < wishEnd;
  }

  let lastCarouselAllowed = null;
  function syncViewLabel() {
    if (typeof viewModes === 'undefined' || !viewModes.length) return;
    const vm = viewModes[camViewIdx] || viewModes[0];
    setBtnVal('btn-view', (shapeIdx === CAROUSEL_SHAPE_IDX && camViewIdx === 3) ? '회전목마' : vm.val);
  }
  function syncCarouselMount() {
    syncViewLabel();
    const shouldMount = isCarouselAllowedInCurrentState();
    lastCarouselAllowed = shouldMount;
    document.body.classList.toggle('carousel-mode', shouldMount);
    if (shouldMount) {
      if (!carouselInstance) {
        carouselInstance = Tier3DCarousel.mount(document.body, {
          chromeHidden: typeof isMenuHidden === 'boolean' ? isMenuHidden : false,
          getLetters: getCarouselLettersPayload,
          getSkyMeta: () => CAROUSEL_SKY_MODES[carouselSkyModeIdx] || CAROUSEL_SKY_MODES[1],
          onCycleSky: () => {
            carouselSkyModeIdx = (carouselSkyModeIdx + 1) % CAROUSEL_SKY_MODES.length;
            const cur = CAROUSEL_SKY_MODES[carouselSkyModeIdx];
            try { localStorage.setItem(STORAGE_KEY + '_carousel_sky', cur.id); } catch (_) {}
            carouselCometTimer = 0.15;
            showToast(cur.label + ' 밤하늘로 전환했습니다.');
          },
          onTogglePublic: () => {
            carouselShowPublic = !carouselShowPublic;
            try { localStorage.setItem(STORAGE_KEY + '_carousel_pub', carouselShowPublic ? '1' : '0'); } catch (_) {}
            showToast(carouselShowPublic ? '💌 광장 공용 서신을 함께 표시합니다.' : '🔒 내가 쓴 마법 서신만 표시합니다.');
          },
          onUpdateLetter: (id, patch) => {
            const ok = window.christmasWishes?.updateById(id, patch);
            if (ok) showToast('✏️ 마법 서신을 수정했습니다.');
            return Boolean(ok);
          },
          onDeleteLetter: (id) => {
            const ok = window.christmasWishes?.removeById(id);
            if (ok) showToast('🗑️ 마법 서신을 삭제했습니다.');
            return Boolean(ok);
          },
          onCompose: () => {
            const wb = document.getElementById('btn-wish');
            if (wb) wb.click();
          },
          onOpenRoom: () => {
            const rp = document.getElementById('room-pill');
            if (rp) rp.click();
          }
        });
      } else {
        carouselInstance.setChromeHidden(typeof isMenuHidden === 'boolean' ? isMenuHidden : false);
        carouselInstance.refresh();
      }
    } else if (carouselInstance) {
      carouselInstance.destroy();
      carouselInstance = null;
    }
  }

  window.addEventListener('christmas:wishes-changed', () => {
    if (carouselInstance) carouselInstance.refresh();
  });
  window.addEventListener('christmas:public-letters-changed', () => {
    if (carouselInstance) carouselInstance.refresh();
  });
  window.addEventListener('christmas:room-connection', (e) => {
    carouselRoomConnected = Boolean(e && e.detail && e.detail.connected);
    if (carouselInstance) carouselInstance.refresh();
  });
  window.addEventListener('christmas:nickname-changed', () => {
    if (carouselInstance) carouselInstance.refresh();
  });
  window.addEventListener('christmas:carousel-dissolve', (e) => {
    if (shapeIdx !== CAROUSEL_SHAPE_IDX || finaleTimer > 0) return;
    const isPub = Boolean(e && e.detail && e.detail.isPublic);
    const colA = isPub ? '#bae6fd' : '#fff3c4';
    const colB = isPub ? '#38bdf8' : '#f5c762';
    const spotEl = document.querySelector('#c3d-carousel-root .c3d-tier-carousel__spot-card');
    const rect = spotEl ? spotEl.getBoundingClientRect() : null;
    const xStart = rect ? rect.left + rect.width * 0.14 : W * 0.30;
    const xEnd = rect ? rect.left + rect.width * 0.86 : W * 0.70;
    const yMid = rect ? rect.top + rect.height * 0.48 : H * 0.24;
    const hSpan = rect ? Math.max(24, rect.height * 0.72) : 44;
    const count = getQuality() === 'low' ? 14 : 28;
    for (let i = 0; i < count && cursorDust.length < 240; i++) {
      const f = i / Math.max(1, count - 1);
      const px = xStart + (xEnd - xStart) * f + (Math.random() - 0.5) * 18;
      const py = yMid + (Math.random() - 0.5) * hSpan;
      cursorDust.push({
        x: px,
        y: py,
        vx: -58 - f * 96 - Math.random() * 52,
        vy: -14 + (Math.random() - 0.5) * 26,
        al: 0.72 + Math.random() * 0.28,
        sz: 1.6 + Math.random() * 2.4,
        col: i % 3 === 0 ? colA : colB
      });
    }
  });

  let ukeStep = 0;
  function playUkuleleChord() {
    const chords = [
      [261.63, 329.63, 392.00, 523.25],
      [196.00, 246.94, 293.66, 392.00],
      [220.00, 261.63, 329.63, 440.00],
      [174.61, 220.00, 261.63, 349.23]
    ];
    playFantasyBell(chords[ukeStep++ % chords.length], 0.055, 1.4, 0.085);
  }

  function playEmileBell(isMoai = false) {
    try {
      ensureAudio();
      const now = audioCtx.currentTime;
      const baseF = isMoai ? 98.0 : 130.81;
      [baseF, baseF * 1.006, baseF * 2.0, baseF * 2.76].forEach((f, idx) => {
        const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
        osc.type = idx < 2 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(f, now);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(idx < 2 ? 0.11 : 0.035, now + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, now + (isMoai ? 2.6 : 4.2));
        osc.connect(g); g.connect(audioCtx.destination);
        osc.start(now); osc.stop(now + (isMoai ? 2.6 : 4.2));
        osc.onended = () => { osc.disconnect(); g.disconnect(); };
      });
    } catch (_) {}
  }
  function playIceClink() {
    if (!sfxEnabled) return;
    ensureAudio(); if (!audioCtx) return;
    try {
      const now = audioCtx.currentTime;
      [2180, 2940, 3520].forEach((freq, i) => {
        const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
        osc.type = 'sine'; osc.frequency.setValueAtTime(freq, now + i * 0.045);
        g.gain.setValueAtTime(0.0001, now + i * 0.045);
        g.gain.exponentialRampToValueAtTime(0.055 / (i + 1), now + i * 0.045 + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.045 + 0.32);
        osc.connect(g); g.connect(audioCtx.destination);
        osc.start(now + i * 0.045); osc.stop(now + i * 0.045 + 0.35);
        osc.onended = () => { osc.disconnect(); g.disconnect(); };
      });
    } catch (_) {}
  }
  function playBeeChime() {
    if (!sfxEnabled) return;
    ensureAudio(); if (!audioCtx) return;
    try {
      const now = audioCtx.currentTime;
      [587.33, 739.99, 880.0, 1174.66].forEach((freq, i) => {
        const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + i * 0.055);
        g.gain.setValueAtTime(0.0001, now + i * 0.055);
        g.gain.exponentialRampToValueAtTime(0.055, now + i * 0.055 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.055 + 0.38);
        osc.connect(g); g.connect(audioCtx.destination);
        osc.start(now + i * 0.055); osc.stop(now + i * 0.055 + 0.42);
        osc.onended = () => { osc.disconnect(); g.disconnect(); };
      });
    } catch (_) {}
  }
  function playVinylChord(isStart = true) {
    if (!sfxEnabled) return;
    ensureAudio(); if (!audioCtx) return;
    try {
      const now = audioCtx.currentTime;
      const notes = isStart ? [220, 261.63, 329.63, 392.0, 493.88] : [329.63, 261.63, 220];
      notes.forEach((freq, i) => {
        const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.035);
        g.gain.setValueAtTime(0.0001, now + i * 0.035);
        g.gain.exponentialRampToValueAtTime(0.038, now + i * 0.035 + 0.04);
        g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.035 + (isStart ? 1.15 : 0.55));
        osc.connect(g); g.connect(audioCtx.destination);
        osc.start(now + i * 0.035); osc.stop(now + i * 0.035 + (isStart ? 1.2 : 0.6));
        osc.onended = () => { osc.disconnect(); g.disconnect(); };
      });
    } catch (_) {}
  }
  const sleighs = ['루돌프 썰매', '황금 마차', '로켓 썰매', '눈사람 드론'];
  const decoModes = [
    { val: 'OFF', kind: -2, col: '#94a3b8' }, { val: '황금 별', kind: 0, col: '#ffd700' },
    { val: '루비 하트', kind: 1, col: '#ff2a55' }, { val: '지팡이 사탕', kind: 2, col: '#ff4d94' },
    { val: '아이스 볼', kind: 3, col: '#00e5ff' }, { val: '모두 표시', kind: -1, col: '#cbd5e1' }
  ];

  let themeIdx = 0, shapeIdx = 0, sleighIdx = 0, decoIdx = 0;
  let softCoreBlob = null;
  function getSoftCoreBlob() {
    if (softCoreBlob) return softCoreBlob;
    const sz = 128, off = document.createElement('canvas');
    off.width = off.height = sz;
    const oc = off.getContext('2d');
    const g = oc.createRadialGradient(sz * 0.5, sz * 0.5, 4, sz * 0.5, sz * 0.5, sz * 0.5);
    g.addColorStop(0.0, 'rgba(9, 46, 26, 0.42)');
    g.addColorStop(0.45, 'rgba(6, 32, 18, 0.24)');
    g.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    oc.fillStyle = g;
    oc.fillRect(0, 0, sz, sz);
    softCoreBlob = off;
    return off;
  }

  function drawTreeCoreSilhouette(cosR, sinR) {
    if (shapeIdx !== 1 && shapeIdx !== 4) return;
    const wScale = W < H ? 0.86 : 1.0;
    const isTall6 = shapeIdx === 1;
    const topY = isTall6 ? -treeH * 0.54 : -treeH * 0.56;
    const botY = isTall6 ? (-treeH * 0.64 + treeH * 0.90) : treeH * 0.36;
    const rimY = isTall6 ? (-treeH * 0.64 + treeH * 1.18) : treeH * 0.53;
    const rimP = projRaw(0, rimY, 0, cosR, sinR);
    const blob = getSoftCoreBlob();
    ctx.save();
    if (rimP.sc > 0 && Number.isFinite(rimP.y) && shapeIdx !== 4) {
      ctx.beginPath();
      ctx.rect(0, 0, W, Math.max(1, rimP.y - 2 * Math.max(0.5, rimP.sc)));
      ctx.clip();
    }
    ctx.globalAlpha = isWhiteMode ? 0.54 : (shapeIdx === 4 ? 0.78 : 0.68);
    const steps = isTall6 ? 6 : 7;
    for (let i = 0; i < steps; i++) {
      const f = (i + 0.5) / steps;
      const y = topY + (botY - topY) * f;
      const p = projRaw(0, y, 0, cosR, sinR);
      if (p.sc <= 0 || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const baseR = Math.max(4, (isTall6 ? (26 + i * 24) * 0.98 : (26 + f * maxR * 1.06)) * wScale * p.sc);
      ctx.drawImage(blob, p.x - baseR, p.y - baseR * 0.82, baseR * 2, baseR * 1.64);
    }
    ctx.restore();
  }

  const goldSprite = getGlowSprite('#ffd700'), redNoseSprite = getGlowSprite('#ff1a1a'), cyanSprite = getGlowSprite('#00d4ff');

  const pts = [], snow = [], fws = [], trail = [], cursorDust = [], userOrnaments = [], popups = [], trainSteam = [];
  fwsInitialized = true;
  const lumosOrbs = [], frostMandala = [], flyingLetters = [], parachutes = [], globeGlitter = [], musicNotesFx = [];
  const rockets = [], textFwPts = [];
  let activeFwMsg = null;
  const hallAmbMotes = Array.from({ length: 32 }, (_, i) => ({ x: Math.random(), y: Math.random(), sp: 0.008 + Math.random() * 0.014, ph: i * 1.17 }));
  const cafeBokehDots = Array.from({ length: 14 }, (_, i) => ({ x: 0.08 + (i / 13) * 0.84, y: 0.14 + Math.sin(i * 2.1) * 0.22 + 0.12, r: 22 + (i % 4) * 18, ph: i * 0.9 }));
  let castleTourT = 0, castleActiveHouse = -1, snowOwlFlutterT = 0, spiritGlowT = 0, knightBurstT = 0;
  let ukeStrumT = 0, beeHopT = 0, coffeeSwirlT = 0, lpPlaying = true, lpAngle = 0, lpSpeed = 1.0, lpArmAngle = 0, lpNoteTimer = 0;
  let camYOffset = -30, camScaleMult = 1.0, camPitch = 0, camZOffset = 0, starPulseRing = 0;
  let camViewIdx = 0, cam3DActive = false, treeCenterZ = 0;
  const cam3D = { x: 0, y: 0, z: -1000, lx: 0, ly: 0, lz: 0, yaw: 0, pitch: 0 };
  const viewModes = [
    { val: '기본', msg: '🎥 기본 시점으로 전환했습니다.' },
    { val: '눈사람', msg: '⛄ 눈사람 시점으로 전환했습니다.' },
    { val: '썰매', msg: '🛷 썰매 시점으로 전환했습니다.' },
    { val: '기차', msg: '🚂 기차 시점으로 전환했습니다.' }
  ];
  const stageWingHits = [];
  function getStageSpread() {
    if (isSnowGlobe) return 1.0;
    return W >= H ? 1.62 : 1.12;
  }
  let finaleBloomFlash = 0, finaleRimAlpha = 0, finaleRimCol = '#ffd700';
  let finaleShowStep = -1, finaleWaveCd = 0, finaleWishCursor = 0, finaleNextWishAt = 120.0, lastSalvoBucket = -1, finalePyroBucket = -1;
  const smokePuffs = [], ashPts = [], burstFlashes = [];
  let cachedSkyGrad = null, cachedSkyKey = '';
  const ambBg = { r1: 15, g1: 28, b1: 51, r2: 5, g2: 9, b2: 20, wr1: 244, wg1: 247, wb1: 251, wr2: 219, wg2: 231, wb2: 243 };

  const secretBgTargets = {
    4: [46, 30, 26, 16, 12, 16],
    5: [36, 52, 74, 14, 22, 36],
    6: [22, 42, 78, 8, 16, 36],
    7: [58, 74, 102, 24, 34, 54],
    8: [76, 46, 86, 20, 18, 44],
    9: [56, 34, 20, 20, 12, 8],
    10: [18, 30, 68, 8, 14, 34],
    11: [52, 34, 24, 18, 12, 10],
    12: [32, 26, 56, 12, 10, 26]
  };
  const secretWhiteTargets = {
    4: [244, 232, 214, 214, 192, 168],
    5: [230, 238, 246, 198, 212, 228],
    6: [228, 238, 250, 190, 208, 230],
    7: [236, 242, 248, 206, 218, 232],
    8: [214, 226, 244, 250, 228, 206],
    9: [244, 234, 220, 218, 196, 174],
    10: [236, 242, 252, 204, 214, 236],
    11: [248, 240, 226, 226, 206, 182],
    12: [248, 240, 232, 234, 222, 212]
  };
  const treeH = 380, maxR = 155;

  const magicCandles = Array.from({ length: 24 }, (_, i) => ({
    angle: (i / 24) * Math.PI * 2 + (i % 3) * 0.25,
    radius: 175 + (i % 4) * 52,
    baseY: -225 + (i % 6) * 44,
    phase: Math.random() * Math.PI * 2,
    h: 15 + (i % 3) * 4
  }));

  const snowSprites = [
    { baseAngle: 0.78, dist: 168, phase: 0, hideT: 0, sx: 0, sy: 0, col: '#a5f3fc' },
    { baseAngle: 2.35, dist: 172, phase: 1.5, hideT: 0, sx: 0, sy: 0, col: '#fde68a' },
    { baseAngle: 3.92, dist: 168, phase: 3.1, hideT: 0, sx: 0, sy: 0, col: '#ddd6fe' },
    { baseAngle: 5.49, dist: 172, phase: 4.7, hideT: 0, sx: 0, sy: 0, col: '#a7f3d0' }
  ];
 const foundSprites = new Set();
  let korokPartyTimer = 0, hiddenAuroraUnlocked = false;
  if (window.innerWidth <= 1024) {
    document.body.classList.add('show-mobile-labels');
    setTimeout(() => document.body.classList.remove('show-mobile-labels'), 10000);
  }

  let goldenOrb = { active: false, timer: 6, angle: 0, sx: -999, sy: -999, glowBoost: 0 };
  for (let i = 0; i < 2100; i++) {
    const p = i / 2100, orn = i % 15 === 0, h = 138 + Math.random() * 22, l = 22 + Math.random() * 20;
    pts.push({
      type: orn ? 'orn' : 'leaf', idx: i, p, off: 0,
      jitterA: (Math.random() - 0.5) * 0.52, jitterR: Math.random(),
      snowThreshold: Math.min(0.95, Math.random() * 0.78 + (1 - p) * 0.12),
      x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, px: 0, py: 0, pz: 0, sc: 0,
      size: orn ? 3.45 : 2.45, leafFront: `hsl(${h}, 78%, ${l + 5}%)`, leafBack: `hsl(${h}, 70%, ${l - 6}%)`,
      cIdx: Math.floor(Math.random() * 5), phase: Math.random() * Math.PI * 2, ripple: 0
    });
  }
  for (let i = 0; i < 600; i++) {
    const p = i / 600;
    for (let off = -1; off <= 1; off += 2) {
      pts.push({ type: 'rib', idx: i, p, off, jitterA: 0, jitterR: 0.5, snowThreshold: 0.35 + Math.random() * 0.65, x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, px: 0, py: 0, pz: 0, sc: 0, size: 1.7, phase: p * Math.PI * 6 });
    }
  }
  for (let i = 0; i < 110; i++) {
    const y = treeH / 2 + Math.random() * 50, a = Math.random() * Math.PI * 2, r = Math.random() * 20;
    const bx = Math.cos(a) * r, bz = Math.sin(a) * r;
    pts.push({ type: 'trunk', baseX: bx, baseY: y, baseZ: bz, snowThreshold: 2.0, x: bx, y, z: bz, tx: bx, ty: y, tz: bz, px: 0, py: 0, pz: 0, sc: 0, size: 2.4, leafFront: '#634026', leafBack: '#422815' });
  }

  const gifts = [
    { angle: 0.4, dist: 58, w: 30, h: 25, box: '#d92638', rib: '#ffd700', openT: 0, opened: false, sx: 0, sy: 0, sw: 0, sh: 0, kind: 0, msg: '⭐ 황금 별의 축복을 받았습니다.' },
    { angle: 1.9, dist: 68, w: 34, h: 22, box: '#0284c7', rib: '#ffffff', openT: 0, opened: false, sx: 0, sy: 0, sw: 0, sh: 0, kind: 1, msg: '💖 따뜻한 사랑의 선물을 찾았습니다.' },
    { angle: 3.5, dist: 56, w: 28, h: 28, box: '#15803d', rib: '#ff2a55', openT: 0, opened: false, sx: 0, sy: 0, sw: 0, sh: 0, kind: 2, msg: '🍬 달콤한 지팡이 사탕을 찾았습니다.' },
    { angle: 5.0, dist: 64, w: 32, h: 23, box: '#f59e0b', rib: '#b91c1c', openT: 0, opened: false, sx: 0, sy: 0, sw: 0, sh: 0, kind: 3, msg: '🔮 마법 스노우볼을 찾았습니다.' }
  ];
  const friends = [
    { type: 'penguin', angle: 1.15, dist: 96, hopT: 0, wobble: 0, sx: 0, sy: 0, sr: 0, msg: '🐧 펭귄이 반갑게 인사했습니다.' },
    { type: 'fawn', angle: 4.25, dist: 102, hopT: 0, wobble: 0, sx: 0, sy: 0, sr: 0, msg: '🦌 아기 사슴이 눈밭에서 뛰어오릅니다.' }
  ];
  const snowman = { angle: 2.75, dist: 94, grow: 0, waveT: 0, hatPop: 0, wobble: 0, sx: -999, sy: -999, sr: 0 };
function applyTreeShape(mode) {
    _r9Panel.setVisible(mode === _r9Id && _r9Allowed() && document.body?.dataset?.season !== 'ny2027');
    if (mode === _r9Id && _r9Allowed()) {
      stageWingHits.length = 0;
      secretPropHits.length = 0;
      secretPropHit = { x: 0, y: 0, r: 0, mode: -1 };
      for (let i = 0; i < gifts.length; i++) { gifts[i].sx = -999; gifts[i].sy = -999; gifts[i].sw = 0; gifts[i].sh = 0; }
      for (let i = 0; i < friends.length; i++) { friends[i].sx = -999; friends[i].sy = -999; friends[i].sr = 0; }
      snowman.sx = -999; snowman.sy = -999; snowman.sr = 0;
      trainHit.r = 0; trainCarHits.length = 0;
      return;
    }
    if (mode >= 4) {
      if (mode >= 5) {
        for (let i = 0; i < gifts.length; i++) { gifts[i].sx = -999; gifts[i].sy = -999; gifts[i].sw = 0; gifts[i].sh = 0; }
      }
      for (let i = 0; i < friends.length; i++) { friends[i].sx = -999; friends[i].sy = -999; friends[i].sr = 0; }
      snowman.sx = -999; snowman.sy = -999; snowman.sr = 0;
      trainHit.r = 0; trainCarHits.length = 0;
    }
    if (mode === CAROUSEL_SHAPE_IDX) {
      stageWingHits.length = 0;
      for (let i = 0; i < userOrnaments.length; i++) { userOrnaments[i].sx = -999; userOrnaments[i].sy = -999; userOrnaments[i].sr = 0; }
    }
    const wScale = W < H ? 0.86 : 1.0;
    const h01 = (n) => {
      const v = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
      return v - Math.floor(v);
    };
    let sIdx = 0;
    const nonTrunkTotal = 3300;
    const deckTilt = -0.58;
    const dCd = Math.cos(deckTilt), dSd = Math.sin(deckTilt);

    const segDist = (px, py, x1, y1, x2, y2) => {
      const dx = x2 - x1, dy = y2 - y1;
      const lenSq = dx * dx + dy * dy || 1;
      const u = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
      return Math.hypot(px - (x1 + dx * u), py - (y1 + dy * u));
    };

    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      pt.c3d = null;
      pt.szMult = 1.0;
      pt.spinKind = null;
      const hideTrunk = mode === 3 || mode >= 5;
      if (pt.type === 'trunk') {
        const s = hideTrunk ? 0.05 : 1;
        pt.tx = pt.baseX * s;
        pt.ty = hideTrunk ? pt.baseY - 30 : pt.baseY + (mode === 4 ? 10 : 0);
        pt.tz = pt.baseZ * s;
        if (mode === 4) {
          pt.c3d = '#3e2718';
          pt.szMult = 1.15;
        }
        continue;
      }

      const p = pt.p, y = -treeH / 2 + p * treeH;
      if (mode === 0) {

        const a = pt.type === 'rib' ? p * Math.PI * 9 : p * Math.PI * 42 + pt.jitterA;
        const branchBunch = 1 + Math.sin(a * 7 + p * 6) * 0.14 + Math.cos(p * Math.PI * 10) * 0.06;
        const droop = pt.type === 'rib' ? pt.off * 2.5 : pt.jitterR * 11 * p;
        const r = (pt.type === 'rib' ? p * maxR + 8 : p * maxR * branchBunch * (0.72 + pt.jitterR * 0.34)) * wScale;
        pt.tx = Math.cos(a) * r; pt.ty = y + droop; pt.tz = Math.sin(a) * r;
      } else if (mode === 1) {

        const tallH = treeH * 1.18;
        const baseOffY = -treeH * 0.64;
        if (pt.type === 'rib') {
          const ringTier = pt.idx % 6;
          const ringP = (ringTier + 0.80) / 6;
          const ringA = (pt.idx / 600) * Math.PI * 24;
          const swag = 1 + Math.sin(ringA * 8) * 0.055;
          const ringY = baseOffY + ringP * tallH + pt.off * 1.2 + Math.sin(ringA * 8) * 2.5;
          const ringR = (24 + ringTier * 27) * 1.26 * swag * wScale;
          pt.tx = Math.cos(ringA) * ringR; pt.ty = ringY; pt.tz = Math.sin(ringA) * ringR;
        } else {
          const tierIdx = Math.min(5, Math.floor(p * 6)), localP = (p * 6) - tierIdx;
          const a = p * Math.PI * 68 + pt.jitterA;
          const swag = 1 + Math.sin(a * 8) * 0.065;
          const skirt = localP < 0.82
            ? (0.36 + Math.pow(localP / 0.82, 0.85) * 0.90)
            : (1.26 - ((localP - 0.82) / 0.18) * 0.82);
          const tierR = (24 + tierIdx * 27) * skirt * swag * wScale * (0.90 + pt.jitterR * 0.16);
          const tierY = baseOffY + ((tierIdx + localP * 1.03) / 6) * tallH;
          pt.tx = Math.cos(a) * tierR; pt.ty = tierY; pt.tz = Math.sin(a) * tierR;
        }
      } else if (mode === 2) {

        const r = (34 + Math.sin(p * Math.PI) * 142) * wScale;
        if (pt.type === 'rib') {
          const ringY = (pt.idx % 3 - 1) * 85, ringA = p * Math.PI * 16;
          pt.tx = Math.cos(ringA) * (135 * wScale); pt.ty = ringY + pt.off * 2; pt.tz = Math.sin(ringA) * (135 * wScale);
        } else {
          const strand = (pt.idx % 2) * Math.PI, a = p * Math.PI * 8 + strand + pt.jitterA * 0.4, spread = (pt.jitterR - 0.5) * 24;
          pt.tx = Math.cos(a) * (r + spread); pt.ty = y + spread * 0.45; pt.tz = Math.sin(a) * (r + spread);
        }
      } else if (mode === 3) {

        const u = p * Math.PI * 2, hx = 16 * Math.pow(Math.sin(u), 3) * wScale;
        const hy = -(13 * Math.cos(u) - 5 * Math.cos(2 * u) - 2 * Math.cos(3 * u) - Math.cos(4 * u)), sH = 10.6;
        if (pt.type === 'rib') {
          const phi = p * Math.PI * 16, thick = 38 * Math.sin(Math.abs(Math.sin(u)) * Math.PI * 0.5);
          pt.tx = hx * sH + Math.cos(phi) * 8; pt.ty = hy * sH - 15 + pt.off * 3; pt.tz = Math.sin(phi) * thick;
        } else {
          const shell = 0.55 + 0.45 * Math.sqrt(pt.jitterR), zSign = (pt.idx % 2 === 0 ? 1 : -1);
          pt.tx = hx * sH * shell; pt.ty = hy * sH * shell - 15; pt.tz = zSign * Math.sqrt(Math.max(0, 1 - shell * shell)) * 56;
        }
      } else if (mode === 4) {

        const grandH = treeH * 1.12;
        const topY = -treeH * 0.59;
        const maxGrandR = maxR * 1.18 * wScale;
        if (pt.type === 'rib') {

          const strand = pt.off > 0 ? 0 : Math.PI;
          const gp = 0.08 + p * 0.88;
          const a = gp * Math.PI * 11 + strand;
          const swagDip = Math.abs(Math.sin(gp * Math.PI * 11)) * 12 * gp;
          const flare = Math.pow(gp, 1.06);
          const r = (10 + flare * maxGrandR * 1.03);
          pt.tx = Math.cos(a) * r;
          pt.ty = topY + gp * grandH + swagDip;
          pt.tz = Math.sin(a) * r;
          pt.c3d = pt.idx % 5 === 0 ? '#fffbeb' : (pt.off > 0 ? '#f5d076' : '#e5b95c');
          pt.szMult = 1.08;
        } else {

          const tierCount = 9;
          const tPos = p * tierCount;
          const tIdx = Math.min(tierCount - 1, Math.floor(tPos));
          const lP = tPos - tIdx;
          const flare = Math.pow((tIdx + lP * 0.88) / tierCount, 1.08);
          const boughCurve = 0.42 + Math.pow(lP, 0.82) * 0.66;
          const a = pt.idx * 2.399963 + pt.jitterA * 0.35;
          const scallop = 1 + Math.sin(a * (6 + Math.min(5, Math.floor(tIdx * 0.7)))) * 0.13;
          const r = (8 + flare * maxGrandR) * boughCurve * scallop * (0.72 + pt.jitterR * 0.34);
          pt.tx = Math.cos(a) * r;
          pt.ty = topY + ((tIdx + lP * 1.02) / tierCount) * grandH + lP * lP * 10;
          pt.tz = Math.sin(a) * r;
          if (pt.type === 'leaf') {
            const outerTip = pt.jitterR > 0.78;
            pt.c3d = outerTip ? '#24794b' : (pt.jitterR > 0.42 ? '#125331' : '#092e1b');
            pt.szMult = outerTip ? 1.15 : 1.08;
          } else {
            pt.c3d = ['#f5d076', '#b91c1c', '#fffbeb', '#d97706', '#fde68a'][pt.cIdx % 5];
            pt.szMult = 1.12;
          }
        }
      } else {

        const k = sIdx++;
        const r1 = h01(k * 1.13 + mode * 17);
        const r2 = h01(k * 2.37 + mode * 31);
        const r3 = h01(k * 3.71 + mode * 53);

        if (mode === 6) {

          if (k < 1580) {

            const u = (k + 0.5) / 1580;
            const phi = Math.acos(1 - 2 * u);
            const th = k * 2.399963;
            const mr = 156 * wScale;
            const nx = Math.sin(phi) * Math.cos(th);
            const ny = Math.cos(phi);
            const nz = Math.sin(phi) * Math.sin(th);
            pt.tx = nx * mr;
            pt.ty = ny * mr - 16;
            pt.tz = nz * mr * 0.28 + 30;
            const maria =
              Math.hypot(nx + 0.34, ny + 0.22) < 0.27 ||
              Math.hypot(nx - 0.28, ny + 0.30) < 0.20 ||
              Math.hypot(nx + 0.16, ny - 0.22) < 0.22 ||
              Math.hypot(nx - 0.34, ny - 0.15) < 0.17 ||
              Math.hypot(nx - 0.02, ny + 0.06) < 0.14;
            const rim = Math.hypot(nx, ny) > 0.88;
            pt.c3d = rim ? '#fffef0' : (maria ? '#bfc9d9' : (r1 > 0.55 ? '#fff8d6' : '#f7e6a8'));
            pt.szMult = rim ? 1.12 : 1.04;
          } else if (k < 1860) {

            const u = (k - 1580) / 280;
            const lx = (u - 0.5) * 268 * wScale;
            const ridgeY = 74 + (u - 0.5) * (u - 0.5) * 105;
            const botY = 132 - Math.pow(Math.abs(u - 0.5) * 2, 1.8) * 12;
            const fy = r1;
            const isRim = fy < 0.18;
            pt.tx = lx;
            pt.ty = ridgeY + (botY - ridgeY) * fy;
            pt.tz = -18 + (r2 - 0.5) * 16;
            pt.c3d = isRim ? '#fef08a' : (r3 > 0.5 ? '#162144' : '#0f1730');
            pt.szMult = isRim ? 1.12 : 1.18;
          } else if (k < 2140) {

            const f1 = r1, f2 = r2;
            const gx = (-30 + f1 * 92) * wScale;
            const topCurve = 12 + Math.sin(f1 * Math.PI * 0.85) * 28 + f1 * 28;
            const botCurve = 90 + (1 - f1) * 10;
            const isEdge = f2 < 0.14 || f1 > 0.86;
            pt.tx = gx;
            pt.ty = topCurve + (botCurve - topCurve) * f2;
            pt.tz = -36 + Math.sin(f2 * Math.PI) * -14 + (r3 - 0.5) * 14;
            pt.c3d = isEdge ? '#fde68a' : (r3 > 0.5 ? '#1e2c5c' : '#111834');
            pt.szMult = 1.14;
          } else if (k < 2310) {

            const f = (k - 2140) / 170;
            const cy = 18 - f * 62;
            const cx = (-28 + Math.sin(f * Math.PI * 0.7) * 14 + f * 6) * wScale;
            const halfW = (14 + f * 6 - Math.pow(f - 0.65, 2) * 8) * wScale;
            const ang = r1 * Math.PI * 2;
            const isRim = Math.abs(Math.cos(ang)) > 0.82;
            pt.tx = cx + Math.cos(ang) * halfW;
            pt.ty = cy;
            pt.tz = -38 + Math.sin(ang) * 14;
            pt.c3d = isRim ? '#fef08a' : '#162042';
            pt.szMult = 1.12;
          } else if (k < 2450) {

            const u = k - 2310;
            if (u < 28) {
              const f = u / 28;
              pt.tx = (-18 + f * 7 + (r1 - 0.5) * 9) * wScale;
              pt.ty = -44 - f * 15;
              pt.tz = -38 + (r2 - 0.5) * 10;
              pt.c3d = r1 > 0.65 ? '#fde68a' : '#1e2948';
            } else if (u < 118) {
              const a = (u - 28) * 2.399963;
              const rad = Math.sqrt(r1) * 16.5;
              const hx = Math.cos(a) * rad * 0.92;
              const hy = Math.sin(a) * rad;
              pt.tx = (-10 + hx) * wScale;
              pt.ty = -72 + hy;
              pt.tz = -40 + Math.sqrt(Math.max(0, 1 - (rad / 17) ** 2)) * -10;
              pt.c3d = (hx > 6 && hy > -4) ? '#fef3c7' : '#131b38';
            } else {

              const ta = -0.8 + ((u - 118) / 22) * 2.2;
              pt.tx = (-6 + Math.cos(ta) * 12) * wScale;
              pt.ty = -88 + Math.sin(ta) * 7;
              pt.tz = -48;
              pt.c3d = '#fffbeb';
              pt.szMult = 1.18;
            }
          } else if (k < 2710) {

            const f = (k - 2450) / 260;
            const strand = k % 3;
            if (strand === 0) {

              pt.tx = (-20 - f * 66 + (r1 - 0.5) * 10) * wScale;
              pt.ty = -76 + f * 72 + Math.sin(f * Math.PI * 3) * 10;
              pt.tz = -34 + f * 18 + (r2 - 0.5) * 12;
              pt.c3d = f > 0.65 ? '#c4b5fd' : (r3 > 0.45 ? '#1f2952' : '#312e81');
            } else {

              const dir = strand === 1 ? -1 : 1;
              pt.tx = (-16 + dir * f * 104 - (dir < 0 ? 12 : 4)) * wScale;
              pt.ty = -52 + (dir < 0 ? f * 38 : -f * 26) + Math.sin(f * Math.PI * 2.5) * 18;
              pt.tz = -28 + Math.cos(f * Math.PI * 2) * 16;
              pt.c3d = r1 > 0.45 ? '#e0e7ff' : '#fde68a';
              pt.szMult = 0.96;
            }
          } else if (k < 3060) {

            const u = k - 2710;
            const ukeTilt = -0.46;
            const cu = Math.cos(ukeTilt), su = Math.sin(ukeTilt);
            if (u < 200) {

              const lower = u < 120;
              const rx = lower ? 22 : 15;
              const ry = lower ? 19 : 13;
              const cx = lower ? -14 : 6;
              const a = u * 2.399963;
              const rr = Math.sqrt(r1);
              const lx = cx + Math.cos(a) * rx * rr;
              const ly = Math.sin(a) * ry * rr;
              const isHole = !lower && rr < 0.36;
              pt.tx = (20 + lx * cu - ly * su) * wScale;
              pt.ty = 4 + lx * su + ly * cu;
              pt.tz = -50 + (r2 - 0.5) * 8;
              pt.c3d = isHole ? '#1e1b2e' : (rr > 0.85 ? '#fde68a' : (r3 > 0.4 ? '#d97706' : '#92400e'));
            } else if (u < 290) {

              const f = (u - 200) / 90;
              const isString = u % 4 === 0;
              const lx = isString ? (-18 + f * 72) : (16 + f * 44);
              const ly = isString ? ((u % 4) - 1.5) * 2.2 : (r1 - 0.5) * (f > 0.82 ? 12 : 7);
              pt.tx = (20 + lx * cu - ly * su) * wScale;
              pt.ty = 4 + lx * su + ly * cu;
              pt.tz = isString ? -55 : -51;
              pt.c3d = isString ? '#fffbeb' : '#78350f';
            } else {

              const isStrumHand = u < 325;
              const f = isStrumHand ? (u - 290) / 35 : (u - 325) / 25;
              if (isStrumHand) {
                pt.tx = (-10 + f * 26) * wScale;
                pt.ty = -30 + f * 32;
                pt.tz = -52;
                pt.spinKind = 'ukeHand';
              } else {
                pt.tx = (2 + f * 48) * wScale;
                pt.ty = -34 + f * 12;
                pt.tz = -52;
              }
              pt.c3d = '#fde68a';
            }
          } else {

            const ang = (k - 3060) * 2.399963;
            const rad = (118 + r1 * 62) * wScale;
            pt.tx = Math.cos(ang) * rad;
            pt.ty = Math.sin(ang) * rad * 0.85 - 24;
            pt.tz = (r2 - 0.5) * 90;
            pt.c3d = r3 > 0.5 ? '#fef08a' : '#e0f2fe';
            pt.szMult = 0.88;
          }
        } else if (mode === 5) {

          const smoothSnowCol = (nz, ny = 0, edgeDark = false) => {
            if (edgeDark) return '#3b536b';

            const shade = Math.max(0, Math.min(1, (nz + 1) * 0.5 + ny * 0.08));
            if (shade < 0.22) return '#f8fafc';
            if (shade < 0.38) return '#edf3fa';
            if (shade < 0.52) return '#dde8f4';
            if (shade < 0.66) return '#cbdaea';
            if (shade < 0.80) return '#b6cadf';
            return '#9cb3cb';
          };
          const headHalfWAt = (t) => {
            if (t < 0.08) return 44 + Math.sqrt(Math.max(0.02, t / 0.08)) * 24;
            if (t < 0.28) return 68 + ((t - 0.08) / 0.20) * 10;
            if (t < 0.72) return 78 + ((t - 0.28) / 0.44) * 4;
            if (t < 0.90) return 82 - ((t - 0.72) / 0.18) * 10;
            return 72 - ((t - 0.90) / 0.10) * 16;
          };
          const headHalfDAt = (t) => {
            if (t < 0.08) return 42 + Math.sqrt(Math.max(0.05, t / 0.08)) * 31;
            if (t > 0.76) return 73 - ((t - 0.76) / 0.24) * 11;
            return 73 + Math.sin(t * Math.PI) * 5;
          };
          const bodyHalfWAt = (t) => {
            if (t < 0.26) return 64 + (t / 0.26) * 30;
            if (t < 0.68) return 94 + Math.sin(((t - 0.26) / 0.42) * Math.PI) * 9;
            if (t < 0.92) return 94 - ((t - 0.68) / 0.24) * 9;
            return 85 * Math.sqrt(Math.max(0.28, 1 - Math.pow((t - 0.92) / 0.08, 2) * 0.55));
          };
          const bodyHalfDAt = (t) => (68 + Math.sin(t * Math.PI * 0.88) * 26);

          if (k < 210) {

            const rings = 14, segs = 15;
            const ri = Math.floor(k / segs);
            const si = k % segs;
            const fy = ri / (rings - 1);
            const ang = ((si + (ri % 2) * 0.5) / segs) * Math.PI * 2;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            const rRad = (1 - Math.pow(fy, 1.25) * 0.88) * 18.5;
            const ridge = Math.sin(fy * Math.PI * 5.0) > 0.76;
            pt.tx = sa * rRad * wScale;
            pt.ty = -62 + fy * 38 + ca * rRad * 0.72 + fy * 6;
            pt.tz = -(58 + fy * 62) * wScale;
            pt.c3d = ridge ? '#c2410c' : (ca < -0.45 ? '#fb923c' : (ca > 0.45 ? '#9a3412' : (Math.abs(sa) > 0.78 ? '#ea580c' : '#f97316')));
            pt.szMult = 1.18;
          } else if (k < 390) {

            const side = k % 2 === 0 ? -1 : 1;
            const u = Math.floor((k - 210) / 2);
            const eyeX = side * 35;
            const faceZ = (lx, ty) => {
              const hw = headHalfWAt(ty), hd = headHalfDAt(ty);
              return -Math.sqrt(Math.max(0.15, 1 - Math.min(0.95, (lx / hw) ** 2))) * hd - 3.5;
            };
            if (u < 34) {
              const fx = (u / 33 - 0.5) * 2;
              const lx = eyeX + fx * 17;
              const ly = -103 + fx * side * 2.0 + Math.abs(fx) * 1.4;
              pt.tx = lx * wScale;
              pt.ty = ly;
              pt.tz = faceZ(lx, (ly + 170) / 222) * wScale;
              pt.c3d = '#2d4156';
              pt.szMult = 1.24;
            } else if (u < 74) {
              const v = u - 34;
              const a = v * 2.399963;
              const rad = Math.sqrt((v + 0.5) / 40);
              const lx = eyeX + Math.cos(a) * rad * 8.0;
              const ly = -95 + Math.sin(a) * rad * 6.5;
              const isSpec = v === 2 || v === 5;
              pt.tx = lx * wScale;
              pt.ty = ly;
              pt.tz = (faceZ(lx, (ly + 170) / 222) - 1.2) * wScale;
              pt.c3d = isSpec ? '#cbd5e1' : (rad < 0.45 ? '#1a2b3d' : '#334b63');
              pt.szMult = 1.25;
            } else {
              const v = (u - 74) / 15;
              const lx = eyeX + (v - 0.5) * 24;
              const ly = -86 + Math.sin(v * Math.PI) * 1.8;
              pt.tx = lx * wScale;
              pt.ty = ly;
              pt.tz = faceZ(lx, (ly + 170) / 222) * wScale;
              pt.c3d = '#9bb2ca';
              pt.szMult = 1.08;
            }
          } else if (k < 560) {

            const u = k - 390;
            const colI = u % 34, rowI = Math.floor(u / 34);
            const fx = (colI / 33 - 0.5) * 2;
            const ang = fx * 0.96;
            const ly = -124 + rowI * 4.2 + fx * fx * 4.5;
            const ty = (ly + 170) / 222;
            const hw = headHalfWAt(ty), hd = headHalfDAt(ty);
            const extrude = rowI === 0 ? 5.5 : (rowI === 4 ? 2.5 : 8.5);
            pt.tx = Math.sin(ang) * (hw + extrude * 0.35) * wScale;
            pt.ty = ly;
            pt.tz = -Math.cos(ang) * (hd + extrude) * wScale;
            pt.c3d = rowI === 0 ? '#4d6782' : (rowI === 4 ? '#9bb3cc' : '#c0d2e4');
            pt.szMult = rowI === 0 ? 1.18 : 1.14;
          } else if (k < 660) {

            const u = k - 560;
            const rowI = Math.floor(u / 10), fy = rowI / 9;
            const fx = (u % 10) / 9 - 0.5;
            const halfW = 12 + fy * 6;
            const lx = fx * 2 * halfW;
            const ly = -108 + fy * 48;
            const ty = (ly + 170) / 222;
            const hd = headHalfDAt(ty);
            const isEdge = Math.abs(fx) > 0.38;
            pt.tx = lx * wScale;
            pt.ty = ly;
            pt.tz = -(hd + (isEdge ? 2 : 10 + fy * 5)) * wScale;
            pt.c3d = isEdge ? '#7892ac' : '#f4f8fc';
            pt.szMult = 1.14;
          } else if (k < 790) {

            const u = k - 660;
            if (u < 88) {
              const fx = (u / 87 - 0.5) * 2;
              const ang = fx * 0.62;
              const ly = 8 + fx * fx * 3.2;
              const ty = (ly + 170) / 222;
              pt.tx = Math.sin(ang) * headHalfWAt(ty) * wScale;
              pt.ty = ly;
              pt.tz = -Math.cos(ang) * (headHalfDAt(ty) + 3.2) * wScale;
              pt.c3d = '#395168';
              pt.szMult = 1.24;
            } else {
              const fx = ((u - 88) / 41 - 0.5) * 2;
              const ang = fx * 0.32;
              const ly = 20 + Math.abs(fx) * 1.4;
              const ty = (ly + 170) / 222;
              pt.tx = Math.sin(ang) * headHalfWAt(ty) * wScale;
              pt.ty = ly;
              pt.tz = -Math.cos(ang) * (headHalfDAt(ty) + 4.5) * wScale;
              pt.c3d = '#9bb2ca';
              pt.szMult = 1.12;
            }
          } else if (k < 1090) {

            const side = k % 2 === 0 ? -1 : 1;
            const u = Math.floor((k - 790) / 2);
            const rows = 15, segs = 10;
            const ri = Math.floor(u / segs);
            const si = u % segs;
            const fy = ri / (rows - 1);
            const ang = ((si + (ri % 2) * 0.5) / segs) * Math.PI * 2;
            const lobe = Math.sin(fy * Math.PI);
            const earCenterX = 76 + Math.pow(lobe, 0.52) * 13 + (fy > 0.7 ? (1 - fy) * 8 : 0);
            const earThickX = 6 + Math.pow(lobe, 0.6) * 8;
            const earThickZ = 12 + Math.pow(lobe, 0.5) * 11;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            pt.tx = side * (earCenterX + ca * earThickX) * wScale;
            pt.ty = -104 + fy * 114;
            pt.tz = sa * earThickZ * wScale;
            const isOutline = ri === 0 || ri === rows - 1 || (ca > 0.78 && Math.abs(sa) < 0.45);
            pt.c3d = isOutline ? '#48627c' : smoothSnowCol(sa, 0.06, false);
            pt.szMult = 1.14;
          } else if (k < 1270) {

            const btnIdx = Math.floor((k - 1090) / 60);
            const u = (k - 1090) % 60;
            const phi = Math.acos(1 - 2 * ((u + 0.5) / 60));
            const th = u * 2.399963;
            const btnY = [80, 110, 139][btnIdx];
            const bt = (btnY - 42) / 124;
            const btnZ = -bodyHalfDAt(bt) - 1.5;
            const rad = 11.4;
            const nx = Math.sin(phi) * Math.cos(th);
            const ny = -Math.cos(phi);
            const nz = Math.sin(phi) * Math.sin(th);
            const isGleam = nz < -0.5 && nx < -0.15 && ny < -0.15;
            pt.tx = nx * rad * wScale;
            pt.ty = btnY + ny * rad;
            pt.tz = (btnZ + nz * rad * 0.72) * wScale;
            pt.c3d = isGleam ? '#94a3b8' : (nz < -0.2 ? '#293548' : '#0f172a');
            pt.szMult = isGleam ? 1.16 : 1.24;
          } else if (k < 1610) {

            const side = k % 2 === 0 ? -1 : 1;
            const u = Math.floor((k - 1270) / 2);
            let x1 = 68, y1 = 96, x2 = 148, y2 = 34, rad = 5.4, segs = 7;
            let f = 0, localU = u, localLen = 96;
            if (u < 96) {
              localU = u; localLen = 96; rad = 6.8;
            } else if (u < 133) {
              localU = u - 96; localLen = 37; x1 = 114; y1 = 60; x2 = 128; y2 = 25; rad = 4.2; segs = 6;
            } else {
              localU = u - 133; localLen = 37; x1 = 112; y1 = 62; x2 = 148; y2 = 64; rad = 4.2; segs = 6;
            }
            const ri = Math.floor(localU / segs), si = localU % segs;
            const rows = Math.max(2, Math.ceil(localLen / segs));
            f = ri / Math.max(1, rows - 1);
            const rNow = rad * (1 - f * 0.34);
            const ang = ((si + (ri % 2) * 0.5) / segs) * Math.PI * 2;
            const cx = x1 + (x2 - x1) * f;
            const cy = y1 + (y2 - y1) * f;
            pt.tx = side * (cx + Math.cos(ang) * rNow * 0.72) * wScale;
            pt.ty = cy + Math.sin(ang) * rNow;
            pt.tz = (-8 + Math.cos(ang) * rNow) * wScale;
            pt.c3d = Math.sin(ang) < -0.35 ? '#9a653c' : (Math.cos(ang) > 0.4 ? '#4c2e18' : '#734828');
            pt.szMult = 1.18;
          } else if (k < 2550) {

            const j = k - 1610;
            if (j < 860) {
              const cols = 43, rows = 20;
              const ri = Math.min(rows - 1, Math.floor(j / cols));
              const ci = j % cols;
              const tY = (ri + 0.5) / rows;
              const ang = ((ci + (ri % 2) * 0.5) / cols) * Math.PI * 2;
              const ca = Math.cos(ang), sa = Math.sin(ang);
              pt.tx = sa * headHalfWAt(tY) * wScale;
              pt.ty = -170 + tY * 222;
              pt.tz = ca * headHalfDAt(tY) * wScale;
              const isEdgeBand = ri === rows - 1;
              pt.c3d = smoothSnowCol(ca, tY - 0.35, isEdgeBand);
              pt.szMult = 1.16;
            } else {

              const cu = j - 860;
              const rr = Math.sqrt((cu + 0.5) / 80);
              const ang = cu * 2.399963;
              pt.tx = Math.sin(ang) * rr * 48 * wScale;
              pt.ty = -170;
              pt.tz = Math.cos(ang) * rr * 46 * wScale;
              pt.c3d = rr > 0.84 ? '#48627c' : '#e6eff8';
              pt.szMult = 1.16;
            }
          } else {

            const j = k - 2550;
            if (j < 650) {
              const cols = 44, rows = Math.ceil(650 / cols);
              const ri = Math.min(rows - 1, Math.floor(j / cols));
              const ci = j % cols;
              const tY = (ri + 0.5) / rows;
              const ang = ((ci + (ri % 2) * 0.5) / cols) * Math.PI * 2;
              const ca = Math.cos(ang), sa = Math.sin(ang);
              pt.tx = sa * bodyHalfWAt(tY) * wScale;
              pt.ty = 40 + tY * 126;
              pt.tz = ca * bodyHalfDAt(tY) * wScale;
              const isNeck = tY < 0.09;
              pt.c3d = isNeck ? '#a4bad0' : smoothSnowCol(ca, tY - 0.3, ri === rows - 1);
              pt.szMult = 1.17;
            } else {
              const cu = j - 650;
              const rr = Math.sqrt((cu + 0.5) / 100);
              const ang = cu * 2.399963;
              pt.tx = Math.sin(ang) * rr * 84 * wScale;
              pt.ty = 166;
              pt.tz = Math.cos(ang) * rr * 76 * wScale;
              pt.c3d = rr > 0.86 ? '#3b536b' : '#b8cde0';
              pt.szMult = 1.16;
            }
          }
        } else if (mode === 7) {

          const hCX = 68 * wScale, hCY = -76, hCZ = -8;
          const fX = 0.85, fY = 0.10, fZ = -0.52;
          const rX = 0.52, rY = 0.00, rZ = 0.85;
          const uX = -0.08, uY = -0.99, uZ = -0.05;
          const deerCoat = (ny, nz, isRump = false, isBelly = false) => {
            if (isRump) return '#fffef8';
            if (isBelly) return ny > 0.65 ? '#faf3e6' : '#ede2d0';
            if (ny < -0.55) return '#9b8169';
            if (nz < -0.35) return '#c4ac92';
            if (nz > 0.45) return '#967c63';
            return '#b0967c';
          };

          if (k < 1220) {

            const cols = 47, rows = 26;
            const ri = Math.min(rows - 1, Math.floor(k / cols));
            const ci = k % cols;
            const phi = ((ri + 0.5) / rows) * Math.PI;
            const th = ((ci + (ri % 2) * 0.5) / cols) * Math.PI * 2;
            const cxN = -Math.cos(phi);
            const ring = Math.sin(phi);
            const girth = 1 + (cxN < -0.25 ? 0.10 : 0) + Math.sin((cxN + 0.2) * Math.PI) * 0.06;
            const ry = 40 * girth * ring;
            const rz = 33 * girth * ring * wScale;
            const ny = Math.cos(th), nz = Math.sin(th);
            pt.tx = (-14 + cxN * 72) * wScale;
            pt.ty = 8 + ny * ry - Math.sin(Math.abs(cxN) * Math.PI * 0.5) * (cxN < 0 ? 5 : 2);
            pt.tz = nz * rz;
            const isRumpPatch = cxN < -0.62 && ny > -0.42;
            const isBelly = ny > 0.44 && cxN > -0.60;
            pt.c3d = deerCoat(ny, nz, isRumpPatch, isBelly);
            pt.szMult = isRumpPatch ? 1.18 : 1.14;
            pt.spinKind = 'deerBody';
          } else if (k < 1310) {

            const u = k - 1220;
            const ri = Math.floor(u / 10), si = u % 10;
            const tf = ri / 8;
            const a = ((si + (ri % 2) * 0.5) / 10) * Math.PI * 2;
            const rad = (1 - Math.pow(tf, 1.35) * 0.72) * 11;
            pt.tx = (-84 - tf * 10) * wScale;
            pt.ty = -3 - tf * 6 + Math.sin(a) * rad * 1.15;
            pt.tz = Math.cos(a) * rad * 0.92;
            pt.c3d = tf > 0.7 ? '#f7f2e8' : '#fffef8';
            pt.szMult = 1.18;
            pt.spinKind = 'deerBody';
          } else if (k < 1630) {

            const u = k - 1310;
            const cols = 20, rows = 16;
            const ri = Math.floor(u / cols), ci = u % cols;
            const f = ri / (rows - 1);
            const a = ((ci + (ri % 2) * 0.5) / cols) * Math.PI * 2;
            const rad = (25 - f * 8.5) * wScale;
            const nx = (34 + f * 31) * wScale;
            const ny = 14 - f * 86;
            const nz = -f * 8;
            pt.tx = nx + Math.cos(a) * rad * 0.90;
            pt.ty = ny + Math.sin(a) * 5;
            pt.tz = nz + Math.sin(a) * rad * 0.84;
            const isFrontCream = Math.cos(a) > 0.22;
            pt.c3d = isFrontCream ? '#f1e7d7' : (Math.sin(a) > 0.35 ? '#9c836a' : '#b89f85');
            pt.szMult = 1.14;
            pt.spinKind = 'deerNeck';
            pt.earFrac = f;
          } else if (k < 2020) {

            const u = k - 1630;
            let fwdL = 0, wR = 0, wU = 0, col = '#c0a890';
            if (u < 360) {
              const cols = 20, rows = 18;
              const ri = Math.floor(u / cols), ci = u % cols;
              const uf = (ri + 0.5) / rows;
              fwdL = -16 + uf * 56;
              const backCap = uf < 0.16 ? Math.sqrt(Math.max(0.18, uf / 0.16)) : 1.0;
              const frontTaper = uf < 0.46 ? (16.5 + Math.sin(uf / 0.46 * Math.PI) * 4.5) : (19.5 - (uf - 0.46) / 0.54 * 12.2);
              const rad = frontTaper * backCap;
              const a = ((ci + (ri % 2) * 0.5) / cols) * Math.PI * 2;
              wR = Math.cos(a) * rad * 0.94;
              wU = Math.sin(a) * rad * 0.86;
              const isForehead = uf > 0.14 && uf < 0.46 && wU > 8.5;
              const isMuzzle = uf > 0.64;
              col = isForehead ? '#87725d' : (isMuzzle ? '#e8dccb' : (Math.cos(a) < -0.45 ? '#9f876f' : '#c2aa92'));
            } else {

              const cu = u - 360;
              const rr = Math.sqrt((cu + 0.5) / 30) * 10;
              const a = cu * 2.399963;
              fwdL = -16.5 - (1 - rr / 10) * 4;
              wR = Math.cos(a) * rr * 0.9;
              wU = Math.sin(a) * rr * 0.85;
              col = '#a58d75';
            }
            pt.tx = hCX + (fX * fwdL + rX * wR + uX * wU) * wScale;
            pt.ty = hCY + (fY * fwdL + rY * wR + uY * wU);
            pt.tz = hCZ + (fZ * fwdL + rZ * wR + uZ * wU) * wScale;
            pt.c3d = col;
            pt.szMult = 1.12;
            pt.spinKind = 'deerHead';
          } else if (k < 2150) {

            const u = k - 2020;
            let fwdL = 0, wR = 0, wU = 0, col = '#14100d', sz = 1.32;
            if (u < 52) {
              const side = u % 2 === 0 ? -1 : 1;
              const j = Math.floor(u / 2);
              if (j < 22) {
                const phi = Math.acos(1 - 2 * ((j + 0.5) / 22));
                const th = j * 2.399963;
                fwdL = 13.5 + Math.cos(phi) * 2.6;
                wR = side * (15.2 + Math.sin(phi) * Math.cos(th) * 2.8);
                wU = 5.8 + Math.sin(phi) * Math.sin(th) * 3.4;
                col = '#110d0b';
                sz = 1.30;
              } else {
                fwdL = 15.8;
                wR = side * (16.4 + (j - 22) * 0.25);
                wU = 7.4 + (j % 2) * 0.6;
                col = '#ffffff';
                sz = 1.12;
              }
            } else if (u < 104) {

              const j = u - 52;
              const rr = Math.sqrt((j + 0.5) / 52);
              const a = j * 2.399963;
              fwdL = 39.8 + (1 - rr) * 3.6;
              wR = Math.cos(a) * rr * 6.8;
              wU = -0.2 + Math.sin(a) * rr * 4.8;
              col = (j < 6 && Math.sin(a) > 0.3) ? '#e2e8f0' : '#1b1613';
              sz = 1.24;
            } else {
              const sf = (u - 104) / 25;
              fwdL = 34 + Math.sin(sf * Math.PI) * 3.8;
              wR = (sf - 0.5) * 11;
              wU = -6.8;
              col = '#29211c';
              sz = 1.12;
            }
            pt.tx = hCX + (fX * fwdL + rX * wR + uX * wU) * wScale;
            pt.ty = hCY + (fY * fwdL + rY * wR + uY * wU);
            pt.tz = hCZ + (fZ * fwdL + rZ * wR + uZ * wU) * wScale;
            pt.c3d = col;
            pt.szMult = sz;
            pt.spinKind = 'deerHead';
          } else if (k < 2470) {

            const side = k % 2 === 0 ? -1 : 1;
            const u = Math.floor((k - 2150) / 2);
            const rows = 16, segs = 10;
            const ri = Math.floor(u / segs), si = u % segs;
            const ef = ri / (rows - 1);
            const ang = ((si + (ri % 2) * 0.5) / segs) * Math.PI * 2;
            const width = Math.sin(Math.pow(ef, 0.72) * Math.PI) * 11.5;
            const thickness = 3.2 + Math.sin(ef * Math.PI) * 2.8;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            const cup = sa > 0 ? -1.4 : 0;
            const fwdL = -8 + ef * 2 + sa * thickness + cup;
            const wR = side * (12 + ef * 26) + ca * width * 0.85;
            const wU = 13 + ef * 43;
            const isRim = Math.abs(ca) > 0.82 || ef > 0.9;
            pt.tx = hCX + (fX * fwdL + rX * wR + uX * wU) * wScale;
            pt.ty = hCY + (fY * fwdL + rY * wR + uY * wU);
            pt.tz = hCZ + (fZ * fwdL + rZ * wR + uZ * wU) * wScale;
            pt.c3d = isRim ? '#574232' : (sa > 0.15 ? '#f7efe1' : '#9c836a');
            pt.szMult = 1.12;
            pt.spinKind = 'deerEar';
            pt.wingSide = side;
            pt.earFrac = ef;
          } else if (k < 2650) {

            const side = k % 2 === 0 ? -1 : 1;
            const u = Math.floor((k - 2470) / 2);
            let af = 0, fwdL = 0, wR = 0, wU = 0, rad = 2.6, a = 0;
            if (u < 50) {
              const ri = Math.floor(u / 5), si = u % 5;
              af = ri / 9; a = ((si + (ri % 2) * 0.5) / 5) * Math.PI * 2;
              rad = 3.2 - af * 1.4;
              fwdL = -2 - af * 8; wR = side * (6 + af * 14); wU = 17 + af * 52;
            } else if (u < 70) {
              const j = u - 50, ri = Math.floor(j / 4), si = j % 4;
              af = ri / 4; a = (si / 4) * Math.PI * 2;
              rad = 2.2 - af * 0.8;
              fwdL = -5 + af * 16; wR = side * (11 + af * 6); wU = 40 + af * 18;
            } else {
              const j = u - 70, ri = Math.floor(j / 4), si = j % 4;
              af = ri / 4; a = (si / 4) * Math.PI * 2;
              rad = 2.0 - af * 0.8;
              fwdL = -8 - af * 12; wR = side * (14 + af * 8); wU = 48 + af * 16;
            }
            pt.tx = hCX + (fX * (fwdL + Math.cos(a) * rad) + rX * (wR + Math.sin(a) * rad) + uX * wU) * wScale;
            pt.ty = hCY + (fY * (fwdL + Math.cos(a) * rad) + rY * (wR + Math.sin(a) * rad) + uY * wU);
            pt.tz = hCZ + (fZ * (fwdL + Math.cos(a) * rad) + rZ * (wR + Math.sin(a) * rad) + uZ * wU) * wScale;
            pt.c3d = af > 0.7 ? '#f7f1e3' : '#dfd2bc';
            pt.szMult = 1.12;
            pt.spinKind = 'deerHead';
          } else if (k < 3230) {

            const u = k - 2650;
            const legIdx = u % 4;
            const j = Math.floor(u / 4);
            const cols = 8, rows = 18;
            const ri = Math.min(rows - 1, Math.floor(j / cols));
            const ci = j % cols;
            const isFront = legIdx < 2;
            const side = legIdx % 2 === 0 ? -1 : 1;
            const lf = ri / (rows - 1);
            const kneeBump = Math.exp(-Math.pow((lf - 0.52) / 0.1, 2)) * 2.2;
            const hoofFlare = lf > 0.90 ? (lf - 0.90) * 28 : 0;
            const thighR = (isFront ? 13.5 : 17.5) * (1 - lf * 0.60) + kneeBump + hoofFlare;
            const baseX = isFront ? 36 : -54;
            const bendX = isFront ? Math.sin(lf * Math.PI) * 6 : -Math.sin(lf * Math.PI) * 14;
            const a = ((ci + (ri % 2) * 0.5) / cols) * Math.PI * 2;
            pt.tx = (baseX + bendX + side * lf * 4 + Math.cos(a) * thighR) * wScale;
            pt.ty = 20 + lf * 140;
            pt.tz = (side * 16 + Math.sin(a) * thighR * 0.88) * wScale;
            pt.c3d = lf > 0.89 ? '#2b2019' : (lf > 0.56 ? '#ccb59a' : (Math.sin(a) * side > 0.3 ? '#bfa68b' : '#a68d73'));
            pt.szMult = lf > 0.89 ? 1.18 : 1.12;
            pt.spinKind = 'deerLeg';
            pt.earFrac = lf;
          } else {
            const ang = (k - 3230) * 2.399963;
            const rr = (60 + r1 * 88) * wScale;
            pt.tx = Math.cos(ang) * rr;
            pt.ty = 154 + (r2 - 0.5) * 16;
            pt.tz = Math.sin(ang) * rr * 0.62;
            pt.c3d = '#fde68a';
            pt.szMult = 0.88;
          }
        } else if (mode === 8) {

          if (k < 1120) {

            const u = (k + 0.5) / 1120;
            const phi = Math.acos(1 - 2 * u);
            const th = k * 2.399963;
            const nx = Math.sin(phi) * Math.cos(th);
            const ny = -Math.cos(phi);
            const nz = Math.sin(phi) * Math.sin(th);
            const rx = 74 * wScale, ry = 63, rz = 65 * wScale;

            const ax = Math.abs(nx);
            const heartTopY = -0.30 - Math.sin(Math.min(1, ax / 0.62) * Math.PI * 0.85) * 0.34;
            const faceWidthOk = ax < (0.80 - Math.max(0, ny - 0.1) * 0.24);
            const inFace = nz < -0.22 && ny > heartTopY && ny < 0.78 && faceWidthOk;
            const isHeartEdge = inFace && (ny < heartTopY + 0.08 || ax > (0.72 - Math.max(0, ny - 0.1) * 0.22));
            const isBlush = inFace && nz < -0.34 && ax > 0.36 && ax < 0.73 && ny > 0.12 && ny < 0.44;
            const fuzz = 1 + (r1 - 0.5) * 0.035;
            pt.tx = nx * rx * fuzz;
            pt.ty = -52 + ny * ry * fuzz;
            pt.tz = -6 + nz * rz * fuzz;
            if (isBlush) {
              const blushD = Math.hypot((ax - 0.54) / 0.18, (ny - 0.28) / 0.15);
              pt.c3d = blushD < 0.65 ? '#ec8c6c' : '#f2ae7b';
              pt.szMult = 1.18;
            } else if (inFace) {
              pt.c3d = isHeartEdge ? '#e8b445' : (ny < -0.08 && ax < 0.45 ? '#fde047' : '#f5cb5f');
              pt.szMult = 1.17;
            } else {

              const rimFuzz = nz < 0.15 && Math.abs(ny) < 0.72 && ax > 0.82;
              pt.c3d = rimFuzz ? '#7a6350' : (r2 > 0.55 ? '#4e3f36' : (r3 > 0.35 ? '#362316' : '#24160c'));
              pt.szMult = 1.18;
            }
          } else if (k < 1460) {

            const u = k - 1120;
            if (u < 248) {
              const side = u % 2 === 0 ? -1 : 1;
              const v = Math.floor(u / 2);
              const ex = side * 31;
              const ey = -48;
              if (v < 24) {

                const a = v * 2.399963;
                const rad = Math.sqrt((v + 0.5) / 24);
                pt.tx = (ex - 5.2 + Math.cos(a) * rad * 6.0) * wScale;
                pt.ty = ey - 6.8 + Math.sin(a) * rad * 6.6;
                pt.tz = -74 * wScale;
                pt.c3d = '#ffffff';
                pt.szMult = 1.24;
              } else if (v < 34) {

                const a = (v - 24) * 2.399963;
                const rad = Math.sqrt((v - 23.5) / 10);
                pt.tx = (ex + 6.5 + Math.cos(a) * rad * 2.6) * wScale;
                pt.ty = ey + 7.2 + Math.sin(a) * rad * 2.6;
                pt.tz = -74 * wScale;
                pt.c3d = '#ffffff';
                pt.szMult = 1.18;
              } else if (v < 58) {

                const w = (v - 34) / 23;
                const sa = Math.PI * (0.15 + w * 0.70);
                pt.tx = (ex + Math.cos(sa) * 11.8) * wScale;
                pt.ty = ey + 4.5 + Math.sin(sa) * 11.5;
                pt.tz = -72 * wScale;
                pt.c3d = '#90633d';
                pt.szMult = 1.22;
              } else if (v < 104) {

                const w = v - 58;
                const a = w * 2.399963;
                const rad = Math.sqrt((w + 0.5) / 46);
                pt.tx = (ex + Math.cos(a) * rad * 15.8) * wScale;
                pt.ty = ey + Math.sin(a) * rad * 18.6;
                pt.tz = -70 * wScale;
                pt.c3d = rad > 0.88 ? '#3b2416' : '#1b0f08';
                pt.szMult = 1.28;
              } else {

                const w = (v - 104) / 19;
                const ang = Math.PI * (-0.92 + w * 1.84);
                pt.tx = (ex + Math.cos(ang) * 17.2) * wScale;
                pt.ty = ey + Math.sin(ang) * 20.0;
                pt.tz = -68 * wScale;
                pt.c3d = Math.sin(ang) < -0.15 ? '#26150b' : '#f7f2ee';
                pt.szMult = 1.16;
              }
            } else if (u < 284) {

              const side = u % 2 === 0 ? -1 : 1;
              const f = Math.floor((u - 248) / 2) / 17;
              pt.tx = side * (22 + f * 18) * wScale;
              pt.ty = -78 - Math.sin(f * Math.PI) * 4.5;
              pt.tz = -66 * wScale;
              pt.c3d = '#3b2416';
              pt.szMult = 1.18;
            } else if (u < 320) {

              const f = (u - 284) / 35;
              const sa = Math.PI * (0.12 + f * 0.76);
              pt.tx = Math.cos(sa) * 11.5 * wScale;
              pt.ty = -26 + Math.sin(sa) * 8.2;
              pt.tz = -72 * wScale;
              pt.c3d = '#4d2b18';
              pt.szMult = 1.20;
            } else {

              const a = (u - 320) * 2.399963;
              const rad = Math.sqrt((u - 319.5) / 20) * 5.2;
              pt.tx = Math.cos(a) * rad * wScale;
              pt.ty = -34 + Math.sin(a) * rad * 0.72;
              pt.tz = -71 * wScale;
              pt.c3d = '#fde047';
              pt.szMult = 1.16;
            }
          } else if (k < 1660) {

            const side = k % 2 === 0 ? -1 : 1;
            const u = Math.floor((k - 1460) / 2);
            if (u < 52) {
              const f = u / 51;
              const a = u * 2.399963;
              const rad = 3.8 - f * 0.4;
              const cx = side * (18 + Math.pow(f, 1.35) * 26);
              const cy = -108 - f * 38;
              pt.tx = (cx + Math.cos(a) * rad) * wScale;
              pt.ty = cy + Math.sin(a) * 1.4;
              pt.tz = -10 - f * 6 + Math.sin(a) * rad;
              pt.c3d = '#4a3222';
              pt.szMult = 1.16;
            } else {

              const v = u - 52;
              const phi = Math.acos(1 - 2 * ((v + 0.5) / 48));
              const th = v * 2.399963;
              const nx = Math.sin(phi) * Math.cos(th);
              const ny = -Math.cos(phi);
              const nz = Math.sin(phi) * Math.sin(th);
              const ballR = 10.2;
              pt.tx = (side * 44 + nx * ballR) * wScale;
              pt.ty = -148 + ny * ballR;
              pt.tz = -16 + nz * ballR;
              pt.c3d = (ny < -0.35 && nz < -0.2) ? '#8f725c' : '#3a2518';
              pt.szMult = 1.18;
            }
          } else if (k < 2440) {

            const u = k - 1660;
            if (u < 740) {
              const phi = Math.acos(1 - 2 * ((u + 0.5) / 740));
              const th = u * 2.399963;
              const py = -Math.cos(phi);
              const rx = 56 * wScale, ry = 58, rz = 53 * wScale;
              const nx = Math.sin(phi) * Math.cos(th);
              const nz = Math.sin(phi) * Math.sin(th);
              const fuzz = 1 + (r1 - 0.5) * 0.04;
              pt.tx = nx * rx * fuzz;
              pt.ty = 64 + py * ry * fuzz;
              pt.tz = 6 + nz * rz * fuzz;

              const isBrown = py < -0.52 || (py > -0.10 && py < 0.28) || py > 0.68;
              pt.c3d = isBrown
                ? (r2 > 0.5 ? '#362316' : '#1e130b')
                : (nz < -0.2 ? '#f5cb5f' : '#d9a43d');
              pt.szMult = 1.20;
            } else {

              const f = (u - 740) / 39;
              const a = u * 2.399963;
              const rad = (1 - f) * 7.8;
              pt.tx = Math.cos(a) * rad * wScale;
              pt.ty = 96 + f * 6 + Math.sin(a) * rad * 0.7;
              pt.tz = (54 + f * 24) * wScale;
              pt.c3d = f > 0.65 ? '#26170d' : '#4a3222';
              pt.szMult = 1.16;
            }
          } else if (k < 2700) {

            const pIdx = k % 4;
            const side = pIdx % 2 === 0 ? -1 : 1;
            const isArm = pIdx < 2;
            const u = Math.floor((k - 2440) / 4);
            const f = u / 64;
            const a = u * 2.399963;
            if (isArm) {
              const rad = f > 0.74 ? 9.5 : (10.5 - f * 2.0);
              pt.tx = side * (46 + f * 38 + Math.cos(a) * rad * 0.45) * wScale;
              pt.ty = 26 + f * 32 + Math.sin(a) * rad;
              pt.tz = (-8 - f * 12 + Math.cos(a) * rad * 0.8) * wScale;
              pt.c3d = f > 0.74 ? '#5a3d2a' : '#332014';
            } else {
              const rad = f > 0.72 ? 8.2 : (11.0 - f * 2.6);
              pt.tx = side * (25 + f * 6 + Math.cos(a) * rad * 0.85) * wScale;
              pt.ty = 112 + f * 36 + Math.sin(a) * 1.5;
              pt.tz = (4 - f * 10 + Math.sin(a) * rad * 0.85) * wScale;
              pt.c3d = f > 0.72 ? '#503624' : '#2f1d12';
            }
            pt.szMult = 1.18;
          } else if (k < 3200) {

            const wIdx = k % 4;
            const side = wIdx % 2 === 0 ? -1 : 1;
            const upper = wIdx < 2;
            const u = Math.floor((k - 2700) / 4);
            const t = (u + 0.5) / 125;
            const ang = u * 2.399963;
            const rr = Math.sqrt(t);
            const len = upper ? 88 : 58;
            const wid = upper ? 36 : 23;

            const localX = (rr * 0.55 + (Math.cos(ang) * 0.45 + 0.45) * 0.52) * len;
            const localY = Math.sin(ang) * wid * rr * (0.55 + localX / (len * 2.1));
            const tilt = upper ? -0.42 : 0.30;
            const ct = Math.cos(tilt), st = Math.sin(tilt);
            const rx = localX * ct - localY * st;
            const ry = localX * st + localY * ct;
            const isVein = Math.abs(Math.sin(ang * 3.0)) < 0.14 || Math.abs(Math.sin(localX * 0.09)) < 0.11;
            pt.tx = side * (38 + rx) * wScale;
            pt.ty = (upper ? 2 : 24) + ry;
            pt.tz = 32 + (localX * 0.34);
            pt.c3d = isVein
              ? '#b5a898'
              : (rr > 0.86 ? '#fce7f3' : (Math.sin(ang) > 0.25 ? '#e0f2fe' : '#f8fafc'));
            pt.spinKind = 'beeWing';
            pt.wingSide = side;
            pt.szMult = isVein ? 0.96 : 1.04;
          } else {

            const ang = (k - 3200) * 2.399963;
            const rad = (114 + r1 * 62) * wScale;
            pt.tx = Math.cos(ang) * rad;
            pt.ty = Math.sin(ang) * rad * 0.85;
            pt.tz = 20 + (r2 - 0.5) * 84;
            pt.c3d = r3 > 0.45 ? '#fde047' : '#fffbeb';
            pt.szMult = 0.88;
          }
        } else if (mode === 9) {

          const tilt = 0.19;
          const ct = Math.cos(tilt), st = Math.sin(tilt);
          let lx = 0, ly = 0, lz = 0;
          if (k < 290) {

            const sf = (k + 0.5) / 290;
            const a = k * 2.399963;
            const sr = 8.2 * wScale;
            lx = (16 + sf * 74) * wScale + Math.cos(a) * sr;
            ly = 82 - sf * 298;
            lz = -4 + Math.sin(a) * sr;
            pt.c3d = sf > 0.96 ? '#34d399' : (Math.cos(a) > 0.35 ? '#059669' : '#065f46');
            pt.szMult = 1.15;
          } else if (k < 1520) {

            const u = k - 290;
            const isRim = u < 200;
            const isBot = u >= 200 && u < 300;
            const cp = isRim ? 1.0 : (isBot ? 0.0 : r1);
            const a = u * 2.399963;
            const cupR = (66 + cp * 30) * wScale;

            const flute = 1 + (Math.cos(a * 12) * 0.015);
            lx = Math.cos(a) * cupR * flute;
            ly = 128 - cp * 234;
            lz = Math.sin(a) * cupR * flute;
            const isHighlight = Math.abs(Math.sin(a - 0.6)) > 0.93;
            pt.c3d = isRim ? '#f8fafc' : (isHighlight ? 'rgba(255,255,255,0.92)' : '#cbd5e1');
            pt.szMult = isRim ? 1.16 : 0.94;
          } else if (k < 2580) {

            const cp = r1;
            const a = k * 2.399963;
            const fillR = (60 + cp * 28) * Math.sqrt(0.35 + r2 * 0.65) * wScale;
            lx = Math.cos(a) * fillR;
            ly = 120 - cp * 204;
            lz = Math.sin(a) * fillR;
            if (cp < 0.36) pt.c3d = '#1e0b05';
            else if (cp < 0.62) pt.c3d = r3 > 0.45 ? '#5c280e' : '#3f1907';
            else if (cp < 0.84) pt.c3d = r3 > 0.5 ? '#b45309' : '#92400e';
            else pt.c3d = r3 > 0.45 ? '#f59e0b' : '#fde68a';
            pt.szMult = 1.14;
          } else {

            const cubes = [
              [-36, -90, -18, 22, 0.3], [10, -96, 12, 24, -0.25], [46, -86, -12, 20, 0.4],
              [-24, -56, 18, 24, -0.35], [26, -50, -14, 22, 0.2], [0, -76, -34, 21, 0.5],
              [-6, -24, 6, 20, -0.15]
            ];
            const c = cubes[k % cubes.length];
            const face = Math.floor(r1 * 6);
            const u1 = (r2 - 0.5) * 2, u2 = (r3 - 0.5) * 2;
            let cx = 0, cy = 0, cz = 0;
            if (face === 0) { cx = 1; cy = u1; cz = u2; }
            else if (face === 1) { cx = -1; cy = u1; cz = u2; }
            else if (face === 2) { cy = 1; cx = u1; cz = u2; }
            else if (face === 3) { cy = -1; cx = u1; cz = u2; }
            else if (face === 4) { cz = 1; cx = u1; cy = u2; }
            else { cz = -1; cx = u1; cy = u2; }
            const hr = c[3] * wScale;
            const cr = Math.cos(c[4]), sr = Math.sin(c[4]);
            lx = c[0] * wScale + (cx * cr - cz * sr) * hr;
            ly = c[1] + cy * hr;
            lz = c[2] * wScale + (cx * sr + cz * cr) * hr;
            const isEdge = Math.abs(u1) > 0.72 || Math.abs(u2) > 0.72;
            pt.c3d = isEdge ? '#ffffff' : (c[1] < -70 ? '#e0f2fe' : '#fde68a');
            pt.szMult = isEdge ? 1.14 : 1.02;
          }
          pt.tx = lx * ct - ly * st;
          pt.ty = lx * st + ly * ct + 8;
          pt.tz = lz;
        } else if (mode === 10) {

          const sgnPow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
          const torsoHW = (tn) => {
            const waist = 1 - Math.sin(tn * Math.PI) * 0.10 + (tn > 0.78 ? (tn - 0.78) * 0.22 : 0);
            const shoulderRound = tn < 0.08 ? (0.86 + Math.sqrt(Math.max(0.05, tn / 0.08)) * 0.14) : 1.0;
            return 92 * waist * shoulderRound * wScale;
          };
          const torsoHD = (tn) => {
            const waist = 1 - Math.sin(tn * Math.PI) * 0.09 + (tn > 0.78 ? (tn - 0.78) * 0.18 : 0);
            const chestRound = tn < 0.08 ? (0.78 + Math.sqrt(Math.max(0.05, tn / 0.08)) * 0.22) : 1.0;
            return 50 * waist * chestRound * wScale;
          };
          const jerseyShade = (nz, absNx, tn) => {

            if (absNx > 0.90 && tn > 0.28 && tn < 0.95) return '#0f1f4d';
            if (absNx > 0.85 && tn > 0.28 && tn < 0.95) return '#27437a';
            if (nz < -0.55) return '#ffffff';
            if (nz < -0.15) return '#f3f6fb';
            if (nz < 0.25) return '#e5ebf4';
            if (nz < 0.65) return '#d5dfec';
            return '#c5d2e3';
          };

          if (k < 460) {

            const faceSign = k % 2 === 0 ? -1 : 1;
            const u = Math.floor(k / 2);
            let px = 0, py = 0, isPin = false, isSig = false;
            if (u < 68) {
              const colI = u % 17, rowI = Math.floor(u / 17);
              px = -26 + (colI / 16) * 52;
              py = -63 + (rowI - 1.5) * 4.4;
              isPin = (rowI === 1 || rowI === 2) && colI > 1 && colI < 15;
            } else if (u < 204) {
              const f = Math.floor((u - 68) / 4) / 33;
              const wOff = ((u - 68) % 4 - 1.5) * 5.0;
              px = 21 - f * 30 + wOff;
              py = -56 + f * 124;
              isPin = Math.abs(wOff) < 2.9 && f > 0.03 && f < 0.94;
            } else {
              const sf = (u - 204) / 25;
              px = -13 + sf * 30;
              py = 8 - sf * 18 + Math.sin(sf * Math.PI * 3.5) * 6.5;
              isSig = true;
            }
            const tn = Math.max(0.06, Math.min(0.94, (py + 134) / 272));
            const hw = torsoHW(tn), hd = torsoHD(tn);
            const sx = px * wScale;
            const nx = Math.max(-0.95, Math.min(0.95, sx / hw));
            const sz = Math.pow(Math.max(0.04, 1 - nx * nx), 0.44) * hd + 2.8;
            pt.tx = sx; pt.ty = py; pt.tz = faceSign * sz;
            pt.c3d = isSig ? '#cbd5e1' : (isPin ? '#ffffff' : '#0f1f4d');
            pt.szMult = isSig ? 1.10 : (isPin ? 1.14 : 1.24);
          } else if (k < 660) {

            const u = k - 460;
            const side = u % 2 === 0 ? -1 : 1;
            const j = Math.floor(u / 2);
            const cols = 10, rows = 10;
            const ci = j % cols, ri = Math.floor(j / cols);
            const xf = ci / (cols - 1);
            const ang = (ri / (rows - 1) - 0.5) * Math.PI;
            const domeZ = Math.sin(ang) * (36 - xf * 6) * wScale;
            const domeY = -138 + xf * 26 + (1 - Math.cos(ang)) * 10;
            pt.tx = side * (36 + xf * 58) * wScale;
            pt.ty = domeY;
            pt.tz = domeZ;
            pt.c3d = xf < 0.14 ? '#0f1f4d' : (Math.sin(ang) > 0.35 ? '#d8e2ee' : '#f8fafc');
            pt.szMult = 1.20;
          } else if (k < 2360) {

            const u = k - 660;
            if (u < 120) {

              const j = u;
              const ringI = Math.floor(j / 40);
              const ang = ((j % 40) / 40) * Math.PI * 2;
              const radX = (ringI === 2 ? 32 : (ringI === 1 ? 37 : 42)) * wScale;
              const radZ = (ringI === 2 ? 24 : (ringI === 1 ? 28 : 32)) * wScale;
              pt.tx = Math.cos(ang) * radX;
              pt.ty = -134 + (ringI === 2 ? 6 : 0) + (Math.sin(ang) < 0 ? 4 : -2);
              pt.tz = Math.sin(ang) * radZ;
              pt.c3d = ringI === 2 ? '#1e293b' : (ringI === 1 ? '#e2e8f0' : '#0f1f4d');
              pt.szMult = 1.22;
            } else {
              const v = u - 120;
              const cols = 48;
              const rows = Math.ceil(1580 / cols);
              const rowI = Math.floor(v / cols);
              const colI = v % cols;
              const tyNorm = (rowI + 0.5) / rows;
              const ang = ((colI + (rowI % 2) * 0.5) / cols) * Math.PI * 2;
              const ca = Math.cos(ang), sa = Math.sin(ang);
              const hw = torsoHW(tyNorm), hd = torsoHD(tyNorm);
              pt.tx = sgnPow(ca, 0.84) * hw;
              pt.ty = -132 + tyNorm * 270;
              pt.tz = sgnPow(sa, 0.84) * hd;
              const isHem = tyNorm > 0.96;
              const isHemStripe = tyNorm > 0.92 && tyNorm <= 0.96;
              pt.c3d = isHem ? '#0f1f4d' : (isHemStripe ? '#cbd5e1' : jerseyShade(sa, Math.abs(ca), tyNorm));
              pt.szMult = isHem ? 1.20 : 1.19;
            }
          } else if (k < 3140) {

            const u = k - 2360;
            const side = u % 2 === 0 ? -1 : 1;
            const j = Math.floor(u / 2);
            const rows = 15, cols = 26;
            const rowI = Math.min(rows - 1, Math.floor(j / cols));
            const colI = j % cols;
            const sp = rowI / (rows - 1);
            const tubeA = ((colI + (rowI % 2) * 0.5) / cols) * Math.PI * 2;
            const sleeveR = (34 - sp * 4.5) * wScale;
            const droopY = -108 + sp * 62 + Math.pow(sp, 1.5) * 6;
            pt.tx = side * (66 + sp * 84) * wScale;
            pt.ty = droopY + Math.sin(tubeA) * sleeveR * 0.92;
            pt.tz = Math.cos(tubeA) * sleeveR * 0.92;
            const isCuffStripe = rowI === 10 || rowI === 12 || rowI === 14;
            const isInner = rowI === 14 && Math.cos(tubeA) > 0.6;
            pt.c3d = isInner ? '#09122b' : (isCuffStripe ? '#f8fafc' : (Math.cos(tubeA) < 0 ? '#1e3a8a' : '#0f1f4d'));
            pt.szMult = isCuffStripe ? 1.22 : 1.19;
          } else {

            const u = k - 3140;
            const st = u % 7;
            const j = Math.floor(u / 7);
            const sa = (st / 7) * Math.PI * 2 - Math.PI * 0.5;
            const rr = 172 * wScale;
            const starA = (j / 22) * Math.PI * 2;
            const starR = (j % 2 === 0 ? 11 : 4.5) * wScale;
            pt.tx = Math.cos(sa) * rr + Math.cos(starA) * starR;
            pt.ty = Math.sin(sa) * rr * 0.86 - 8 + Math.sin(starA) * starR;
            pt.tz = 68;
            pt.c3d = st % 2 === 0 ? '#fde047' : '#bfdbfe';
            pt.szMult = 1.06;
          }
        } else {

          const hw = 172 * wScale, hh = 132 * wScale;
          const topZ = -8, botZ = 34;
          if (k < 1360) {
            let lx = 0, ly = 0, lz = topZ;
            let col = '#b8a995', sz = 1.18;
            if (k < 480) {

              const cols = 24, rows = 20;
              const cx = (k % cols) / (cols - 1) - 0.5;
              const cy = Math.floor(k / cols) / (rows - 1) - 0.5;
              lx = cx * 2 * hw;
              ly = cy * 2 * hh;
              const inPlatter = Math.hypot(lx + 26 * wScale, ly - 2 * wScale) < 114 * wScale;
              const isBevel = Math.abs(cx) > 0.455 || Math.abs(cy) > 0.445;
              lz = isBevel ? topZ + 1.5 : topZ;
              col = isBevel ? '#d8b982' : (inPlatter ? '#140f0c' : ((Math.floor(k / cols) % 2 === 0) ? '#dfd6c7' : '#cfc4b2'));
              sz = isBevel ? 1.24 : 1.24;
            } else if (k < 1040) {

              const u = k - 480;
              const side = u % 4;
              const j = Math.floor(u / 4);
              const layers = 5;
              const lay = j % layers;
              const colI = Math.floor(j / layers);
              const sp = colI / 27;
              if (side === 0) { lx = -hw + sp * hw * 2; ly = -hh; }
              else if (side === 1) { lx = -hw + sp * hw * 2; ly = hh; }
              else if (side === 2) { lx = -hw; ly = -hh + sp * hh * 2; }
              else { lx = hw; ly = -hh + sp * hh * 2; }
              lz = topZ + (lay / (layers - 1)) * (botZ - topZ);
              const grain = Math.sin(sp * Math.PI * 5 + lay * 1.4) > 0.25;
              if (lay === 0) col = '#c89d66';
              else if (lay === 4) col = '#26170c';
              else if (side === 1) col = grain ? '#875730' : '#6c4324';
              else if (side === 3) col = grain ? '#754927' : '#5b371d';
              else col = grain ? '#5a361b' : '#452813';
              sz = 1.25;
            } else if (k < 1240) {

              const u = k - 1040;
              const cols = 20, rows = 10;
              const cx = (u % cols) / (cols - 1) - 0.5;
              const cy = Math.floor(u / cols) / (rows - 1) - 0.5;
              lx = cx * 2 * hw * 0.96;
              ly = cy * 2 * hh * 0.96;
              lz = botZ;
              col = '#2a1a0f';
              sz = 1.28;
            } else if (k < 1280) {

              const u = k - 1240;
              const fi = u % 4;
              const fx = fi % 2 === 0 ? -hw * 0.78 : hw * 0.78;
              const fy = fi < 2 ? -hh * 0.76 : hh * 0.76;
              const a = Math.floor(u / 4) * 0.628;
              lx = fx + Math.cos(a) * 14 * wScale;
              ly = fy + Math.sin(a) * 14 * wScale;
              lz = botZ + 8;
              col = Math.floor(u / 4) % 2 === 0 ? '#c4964f' : '#241a14';
              sz = 1.26;
            } else {

              const u = k - 1280;
              if (u < 28) {
                const a = (u / 28) * Math.PI * 2;
                const rad = (u % 3 === 0 ? 5 : 12) * wScale;
                lx = -140 * wScale + Math.cos(a) * rad;
                ly = 98 * wScale + Math.sin(a) * rad;
                lz = topZ - 5;
                col = u % 3 === 0 ? '#f5d08a' : '#2b1e15';
                sz = 1.22;
              } else if (u < 36) {

                const a = ((u - 28) / 8) * Math.PI * 2;
                lx = -114 * wScale + Math.cos(a) * 4 * wScale;
                ly = 104 * wScale + Math.sin(a) * 4 * wScale;
                lz = topZ - 5.5;
                col = '#ffb347';
                sz = 1.32;
              } else {
                const f = (u - 36) / 43;
                const isKnob = Math.abs(f - 0.56) < 0.08;
                lx = 138 * wScale + (isKnob ? ((u % 3) - 1) * 6 : 0);
                ly = (-38 + f * 124) * wScale;
                lz = isKnob ? topZ - 8 : topZ - 4;
                col = isKnob ? '#e7c98e' : '#3a2719';
                sz = isKnob ? 1.28 : 1.16;
              }
            }
            pt.tx = lx;
            pt.ty = ly * dCd - lz * dSd;
            pt.tz = ly * dSd + lz * dCd;
            pt.c3d = col;
            pt.szMult = sz;
          } else if (k < 2860) {

            const u = k - 1360;
            const plCX = -26 * wScale, plCY = 2 * wScale;
            let rr = 0, ang = 0, plLZ = -17, col = '#110e0d', sz = 1.14;
            if (u < 120) {
              rr = 114 * wScale;
              ang = (u / 120) * Math.PI * 2;
              plLZ = u % 2 === 0 ? -13.5 : -15.5;
              col = u % 3 === 0 ? '#f0d49c' : '#574332';
              sz = 1.18;
            } else if (u < 1140) {
              const gu = u - 120;
              const ringCount = 16;
              const ringIdx = Math.floor(gu / 64);
              const inRing = gu % 64;
              rr = (42 + (Math.min(ringCount - 1, ringIdx) / (ringCount - 1)) * 68) * wScale;
              ang = (inRing / 64) * Math.PI * 2 + ringIdx * 0.14;
              const sheen = Math.abs(Math.sin(ang * 2 - 0.7)) > 0.87;
              col = sheen ? '#dfd0b8' : (ringIdx % 2 === 0 ? '#0c0a09' : '#211b17');
              sz = sheen ? 1.22 : 1.17;
            } else if (u < 1460) {

              const lu = u - 1140;
              rr = Math.sqrt((lu + 0.5) / 320) * 39 * wScale;
              ang = lu * 2.399963;
              plLZ = -18.8;
              const lx = Math.cos(ang) * rr, ly = Math.sin(ang) * rr;
              const isBand = Math.abs(ly - 8 * wScale) < 3.2 || (Math.abs(ly + 10 * wScale) < 2.2 && Math.abs(lx) < 18 * wScale);
              col = rr > 34 * wScale ? '#2a1a12' : (rr > 21 * wScale ? (isBand ? '#f7ebd4' : '#c2593f') : (isBand ? '#8f3d28' : '#faf3e4'));
              sz = 1.20;
            } else {

              const su = u - 1460;
              const f = su / 39;
              rr = f < 0.35 ? 6.5 * wScale : 3.2 * wScale;
              ang = su * 2.399963;
              plLZ = -19 - f * 9;
              col = '#fde68a';
              sz = 1.28;
            }
            pt.spinKind = 'lp';
            pt.lpCX = plCX; pt.lpCY = plCY; pt.lpCD = dCd; pt.lpSD = dSd;
            pt.lpLX = Math.cos(ang) * rr;
            pt.lpLY = Math.sin(ang) * rr;
            pt.lpLZ = plLZ;
            const dx = plCX + pt.lpLX, dy = plCY + pt.lpLY;
            pt.tx = dx;
            pt.ty = dy * dCd - plLZ * dSd;
            pt.tz = dy * dSd + plLZ * dCd;
            pt.c3d = col;
            pt.szMult = sz;
          } else {

            const u = k - 2860;
            const armCX = 112 * wScale, armCY = -76 * wScale;
            let ax = 0, ay = 0, az = -28, col = '#ead7b4', sz = 1.18;
            if (u < 110) {
              const a = (u / 110) * Math.PI * 2;
              const isOuter = u % 3 !== 0;
              const rad = (isOuter ? 21 : 10) * wScale;
              ax = Math.cos(a) * rad; ay = Math.sin(a) * rad; az = isOuter ? -20 : -28;
              col = isOuter ? '#2c1d13' : '#e8cb92';
              sz = 1.22;
            } else if (u < 160) {
              const cu = u - 110;
              const f = cu / 49;
              const a = cu * 2.399963;
              ax = (12 + f * 18 + Math.cos(a) * 6) * wScale;
              ay = (-14 - f * 22 + Math.sin(a) * 6) * wScale;
              az = -29;
              col = f > 0.55 ? '#9c7c48' : '#f5e1b8';
              sz = 1.24;
            } else if (u < 360) {
              const au = u - 160;
              const f = Math.floor(au / 2) / 99;
              const off = (au % 2 === 0 ? -1.8 : 1.8) * wScale;
              ax = (-f * 78 + Math.sin(f * Math.PI * 2) * 14) * wScale + off;
              ay = (-8 + f * 142) * wScale;
              az = -29;
              col = au % 2 === 0 ? '#fdf2d6' : '#c09c64';
              sz = 1.20;
            } else {
              const hu = u - 360;
              const f = hu / 79;
              ax = (-78 - f * 20) * wScale + ((hu % 3) - 1) * 3.5;
              ay = (134 + f * 14) * wScale;
              az = -27 + f * 8;
              col = f > 0.78 ? '#fffbeb' : '#2c1d13';
              sz = f > 0.78 ? 1.36 : 1.20;
            }
            pt.spinKind = 'lpArm';
            pt.lpCX = armCX; pt.lpCY = armCY; pt.lpCD = dCd; pt.lpSD = dSd;
            pt.lpLX = ax; pt.lpLY = ay; pt.lpLZ = az;
            const dx = armCX + ax, dy = armCY + ay;
            pt.tx = dx;
            pt.ty = dy * dCd - az * dSd;
            pt.tz = dy * dSd + az * dCd;
            pt.c3d = col;
            pt.szMult = sz;
          }
        }
      }
    }
    if (mode === CAROUSEL_SHAPE_IDX) {

      const yOff = 38;
      let k = 0;
      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        if (pt.type === 'trunk') continue;
        const r1 = h01(k * 3.1 + 1), r2 = h01(k * 5.7 + 2), r3 = h01(k * 7.3 + 3);
        pt.spinKind = null;
        pt.horsePhase = 0;
        pt.szMult = 1.14;
        if (k < 120) {

          if (k < 36) {
            const phi = Math.acos(1 - 2 * ((k + 0.5) / 36));
            const th = k * 2.399963;
            pt.tx = Math.sin(phi) * Math.cos(th) * 9 * wScale;
            pt.ty = -160 + yOff - Math.cos(phi) * 9;
            pt.tz = Math.sin(phi) * Math.sin(th) * 9 * wScale;
            pt.c3d = '#fef08a';
            pt.szMult = 1.24;
            pt.spinKind = 'carouselBulb';
            pt.horsePhase = k * 0.4;
          } else {
            const f = (k - 36) / 83;
            const ang = k * 2.399963;
            const rad = (2 + Math.pow(f, 1.55) * 16) * wScale;
            pt.tx = Math.cos(ang) * rad;
            pt.ty = -150 + f * 38 + yOff;
            pt.tz = Math.sin(ang) * rad;
            pt.c3d = Math.floor(f * 6) % 2 === 0 ? '#fde047' : '#d97706';
            pt.szMult = 1.16;
          }
        } else if (k < 940) {

          const u = (k - 120) / 820;
          const fy = Math.sqrt(u);
          const ang = (k - 120) * 2.399963;
          const rad = (14 + Math.pow(fy, 1.18) * 130) * wScale;
          const y = -114 + Math.pow(fy, 0.82) * 58 + yOff;
          const slicePos = (((ang % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * 12;
          const stripeIdx = Math.floor(slicePos);
          const nearRib = Math.abs(slicePos - Math.round(slicePos)) < 0.085;
          pt.tx = Math.cos(ang) * rad;
          pt.ty = y;
          pt.tz = Math.sin(ang) * rad;
          if (nearRib) {
            pt.c3d = '#facc15';
            pt.szMult = 1.14;
          } else if (stripeIdx % 2 === 0) {
            pt.c3d = r1 > 0.45 ? '#991b1b' : '#7f1d1d';
            pt.szMult = 1.18;
          } else {
            pt.c3d = r2 > 0.45 ? '#fef3c7' : '#eedab8';
            pt.szMult = 1.16;
          }
        } else if (k < 1460) {

          const j = k - 940;
          if (j < 240) {

            const a = (j / 240) * Math.PI * 2;
            const row = j % 5;
            const wave = Math.abs(Math.sin(a * 6));
            const panelY = -56 + row * 5.4 + wave * 8 + yOff;
            const rad = 144 * wScale;
            const isGoldFrame = row === 0 || row === 4 || wave < 0.20;
            const isMedallion = row === 2 && wave > 0.56;
            pt.tx = Math.cos(a) * rad;
            pt.ty = panelY;
            pt.tz = Math.sin(a) * rad;
            pt.c3d = isMedallion ? '#fffbeb' : (isGoldFrame ? '#fde047' : '#881313');
            pt.szMult = isMedallion ? 1.28 : (isGoldFrame ? 1.18 : 1.16);
          } else if (j < 360) {

            const bIdx = j - 240;
            const upper = bIdx < 48;
            const count = upper ? 48 : 72;
            const m = upper ? bIdx : (bIdx - 48);
            const a = (m / count) * Math.PI * 2;
            const wave = upper ? 0 : Math.abs(Math.sin(a * 6)) * 8.5;
            const rad = (upper ? 142 : 148) * wScale;
            pt.tx = Math.cos(a) * rad;
            pt.ty = (upper ? -58 : -31 + wave) + yOff;
            pt.tz = Math.sin(a) * rad;
            pt.c3d = m % 2 === 0 ? '#fffbeb' : '#fde047';
            pt.szMult = 1.48;
            pt.spinKind = 'carouselBulb';
            pt.horsePhase = m * 0.65;
          } else {

            const gIdx = j - 360;
            const a = (gIdx / 160) * Math.PI * 2;
            const swag = Math.sin(a * 6) * Math.sin(a * 6) * 14;
            const isBow = Math.abs(Math.sin(a * 6)) < 0.16;
            const rad = 136 * wScale;
            pt.tx = Math.cos(a) * rad;
            pt.ty = -30 + swag + (r1 - 0.5) * 4 + yOff;
            pt.tz = Math.sin(a) * rad;
            pt.c3d = isBow ? '#dc2626' : (r2 > 0.5 ? '#166534' : '#14532d');
            pt.szMult = isBow ? 1.28 : 1.16;
          }
        } else if (k < 1780) {

          const j = k - 1460;
          const row = Math.floor(j / 20);
          const fy = row / 15;
          const a = ((j % 20) / 20 + row * 0.01) * Math.PI * 2;
          const panelPos = (((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * 8;
          const isFrame = Math.abs(panelPos - Math.round(panelPos)) < 0.12 || fy < 0.08 || fy > 0.92;
          const rad = (34 + (fy < 0.12 || fy > 0.88 ? 6 : 0)) * wScale;
          pt.tx = Math.cos(a) * rad;
          pt.ty = -32 + fy * 134 + yOff;
          pt.tz = Math.sin(a) * rad;
          pt.c3d = isFrame ? '#d97706' : ((fy > 0.18 && fy < 0.82) ? '#fef3c7' : '#fde68a');
          pt.szMult = isFrame ? 1.18 : 1.22;
        } else if (k < 2560) {

          const j = k - 1780;
          if (j < 180) {

            const poleIdx = j % 6;
            const u = Math.floor(j / 6) / 29;
            const a = (poleIdx / 6) * Math.PI * 2;
            const rad = 98 * wScale;
            pt.tx = Math.cos(a) * rad;
            pt.ty = -32 + u * 134 + yOff;
            pt.tz = Math.sin(a) * rad;
            pt.c3d = u > 0.1 && u < 0.9 ? '#fde047' : '#ca8a04';
            pt.szMult = 1.20;
          } else {

            const rem = j - 180;
            const bay = rem % 6;
            const u = Math.floor(rem / 6);
            const baseA = (bay / 6) * Math.PI * 2;
            const ringR = 98 * wScale;
            const tangentX = -Math.sin(baseA), tangentZ = Math.cos(baseA);
            const normX = Math.cos(baseA), normZ = Math.sin(baseA);
            const centerX = normX * ringR, centerZ = normZ * ringR;
            const baseY = 46 + yOff;
            if (bay < 5) {

              let lf = 0, ly = 0, lw = 0;
              let col = '#f8fafc';
              let sz = 1.20;
              if (u < 42) {

                const s = (u / 41 - 0.5) * 2;
                lf = s * 22;
                ly = Math.sin(u * 2.4) * 9;
                lw = Math.cos(u * 2.4) * 6.5;
                if (Math.abs(s) < 0.34 && ly < 4) {
                  col = Math.abs(s) < 0.22 ? '#b91c1c' : '#fde047';
                  sz = 1.24;
                }
              } else if (u < 66) {

                const s = (u - 42) / 23;
                lf = 16 + s * 10 + (s > 0.7 ? (s - 0.7) * 24 : 0);
                ly = -6 - Math.min(0.75, s) * 28 + (s > 0.75 ? (s - 0.75) * 20 : 0);
                lw = (Math.sin(u * 2.4) * 4.5);
                col = s < 0.6 && Math.sin(u * 2.4) < -0.2 ? '#e2e8f0' : '#fffdf8';
                sz = 1.18;
              } else if (u < 88) {

                const leg = u % 4;
                const s = Math.floor((u - 66) / 4) / 5;
                const isFront = leg < 2;
                lf = (isFront ? 14 + s * 13 : -14 - s * 11);
                ly = 8 + s * 22;
                lw = (leg % 2 === 0 ? -4 : 4);
                col = s > 0.8 ? '#d97706' : '#f1f5f9';
              } else {

                const s = (u - 88) / 11;
                lf = -22 - s * 12;
                ly = -2 + s * 14 + Math.sin(s * 3.1) * 3;
                lw = (s - 0.5) * 3;
                col = '#e2e8f0';
              }
              pt.tx = centerX + tangentX * lf + normX * lw;
              pt.ty = baseY + ly;
              pt.tz = centerZ + tangentZ * lf + normZ * lw;
              pt.c3d = col;
              pt.szMult = sz;
              pt.spinKind = 'carouselHorse';
              pt.horsePhase = bay * 1.25;
            } else {

              const s = (u / 99) * 2 - 1;
              const isBack = u > 66;
              const lf = s * 26;
              const ly = isBack ? (-12 + (u % 7) * 2.5) : (8 + Math.sin(s * 1.8) * 10);
              const lw = (u % 5 - 2) * 5;
              pt.tx = centerX + tangentX * lf + normX * lw;
              pt.ty = baseY + 12 + ly;
              pt.tz = centerZ + tangentZ * lf + normZ * lw;
              pt.c3d = isBack ? '#991b1b' : (Math.abs(s) > 0.72 ? '#fde047' : '#d97706');
              pt.szMult = 1.22;
            }
          }
        } else {

          const j = k - 2560;
          if (j < 420) {

            const rr = Math.sqrt((j + 0.5) / 420) * 158 * wScale;
            const a = j * 2.399963;
            const isRim = rr > 144 * wScale;
            pt.tx = Math.cos(a) * rr;
            pt.ty = 102 + yOff;
            pt.tz = Math.sin(a) * rr;
            pt.c3d = isRim ? '#fde047' : ((Math.floor(rr / 22) % 2 === 0) ? '#a16207' : '#854d0e');
            pt.szMult = isRim ? 1.22 : 1.16;
          } else {

            const s = j - 420;
            const row = s % 6;
            const fy = row / 5;
            const a = (s / 320) * Math.PI * 2;
            const rad = (158 + fy * 6) * wScale;
            const isGoldBand = row === 0 || row === 5 || (Math.floor(a * 6) % 2 === 0 && row === 2);
            pt.tx = Math.cos(a) * rad;
            pt.ty = 104 + fy * 28 + yOff;
            pt.tz = Math.sin(a) * rad;
            pt.c3d = isGoldBand ? '#fde047' : '#7f1d1d';
            pt.szMult = isGoldBand ? 1.22 : 1.18;
          }
        }
        k++;
      }
    }
    syncCarouselMount();
  }
    applyTreeShape(0);
  pts.forEach(pt => { pt.x = pt.tx; pt.y = pt.ty; pt.z = pt.tz; });

  for (let i = 0; i < 270; i++) {
    const layer = i < 110 ? 0 : (i < 225 ? 1 : 2);
    snow.push({
      layer,
      x: (Math.random() - 0.5) * 980, y: (Math.random() - 0.5) * 750, z: (Math.random() - 0.5) * 950,
      sp: layer === 0 ? (22 + Math.random() * 20) : (layer === 1 ? (36 + Math.random() * 32) : (26 + Math.random() * 20)),
      sz: layer === 0 ? (0.9 + Math.random() * 0.8) : (layer === 1 ? (1.6 + Math.random() * 1.4) : (3.0 + Math.random() * 1.8)),
      driftPhase: Math.random() * Math.PI * 2, driftFreq: 0.5 + Math.random() * 0.7
    });
  }
  for (let i = 0; i < 95; i++) {
    const a = Math.random() * Math.PI * 2;
    const rNorm = Math.pow(Math.random(), 0.72) * 0.72;
    const dxNorm = Math.cos(a) * rNorm;
    const bowlMaxY = Math.sqrt(Math.max(0.04, 0.94 * 0.94 - dxNorm * dxNorm));
    globeGlitter.push({
      a, rNorm, yNorm: bowlMaxY - Math.random() * 0.035,
      omega: 0, vyNorm: 0, vrNorm: 0,
      sz: 1.8 + Math.random() * 2.2,
      settled: true
    });
  }

  let globeShake = 0, sleighWobble = 0, rotY = 0, velY = 0.35, targetZoom = getDefaultZoom(false), zoom = targetZoom, windBoost = 0, lastBadgePct = -1;
  let sleighHit = { x: -999, y: -999, r: 0 }, trainAngle = 0, trainBoost = 0, trainHit = { x: -999, y: -999, r: 0 }, trainCarHits = [];
  let olafHop = 0, olafHopVel = 0, lastUserActivityT = performance.now(), lampLightLevel = 1.0, cabinLightLevel = 1.0, hideOrnaments = true, draggedOrnament = null;
  const landedGifts = [];
  const olafHeadSnow = Array.from({ length: 36 }, () => ({ x: Math.random(), y: Math.random(), r: 3.0 + Math.random() * 6.5, vy: 0.09 + Math.random() * 0.13, vx: (Math.random() - 0.5) * 0.05, ph: Math.random() * 6.28 }));
  const sleighWindDust = Array.from({ length: 26 }, () => ({ side: Math.random() < 0.5 ? -1 : 1, xOff: 0.03 + Math.random() * 0.24, y: 0.1 + Math.random() * 0.8, spd: 0.55 + Math.random() * 0.85, len: 14 + Math.random() * 24, ph: Math.random() * 6.28 }));
  let shootingStar = null, starSpawnTimer = 4.0;

  function triggerSnowGlobeShake(power = 1.0) {
    globeShake = Math.min(2.2, globeShake + power);
    sleighWobble = 1.0;
    snow.forEach(s => { s.y -= (35 + Math.random() * 80) * power; });
    globeGlitter.forEach(g => {
      g.settled = false;
      g.vyNorm = -(0.72 + Math.random() * 0.95) * Math.min(1.4, power);
      g.omega = (Math.random() < 0.5 ? -1 : 1) * (1.2 + Math.random() * 2.2) * Math.min(1.4, power);
      g.vrNorm = (Math.random() - 0.5) * 0.65 * Math.min(1.3, power);
    });
    playChime(1046.5, 0.45, 0.06);
  }
  window.addEventListener('devicemotion', e => {
    if (!isSnowGlobe || !e.accelerationIncludingGravity) return;
    const acc = Math.hypot(e.accelerationIncludingGravity.x || 0, e.accelerationIncludingGravity.y || 0);
    if (acc > 22) triggerSnowGlobeShake(0.9);
  });

  function addFirework(sx, sy, shellType = 'peony', customCol = null, priority = false) {
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;
    const prof = getFwProfile();
    const maxCap = priority ? (prof.fwMax + (prof.isMobile ? 160 : 380)) : prof.fwMax;
    const sc = prof.shellScale;
    if (priority) {
      const estNeed = (shellType === 'willow' || shellType === 'chrys') ? (prof.isMobile ? 48 : 66) : (prof.isMobile ? 34 : 46);
      ensureFwHeadroom(estNeed, maxCap);
    } else if (fws.length >= maxCap) {
      return;
    }
    const finEl = finaleTimer > 0 ? (getFinaleDuration() - finaleTimer) : -1;
    const actNum = finEl >= 0 ? getCurrentActNumber(finEl) : 0;
    const baseCols = actNum > 0 ? ACT_PALETTES[actNum] : themes[themeIdx % themes.length].colors;
    const cols = customCol ? [customCol, baseCols[0] || '#fb7185', baseCols[1] || '#38bdf8'] : baseCols;
    const mainCol = customCol || baseCols[Math.floor(Math.random() * baseCols.length)];
    const altCol = baseCols[(baseCols.indexOf(mainCol) + 1) % baseCols.length] || '#38bdf8';
    const shiftPool = actNum === 5 ? baseCols : null;
    const pickShift = (c) => shiftPool ? shiftPool[(shiftPool.indexOf(c) + 2 + Math.floor(Math.random() * 2)) % shiftPool.length] : null;
    const isBig = (shellType === 'willow' || shellType === 'chrys' || shellType === 'brocade' || shellType === 'palm');
    finaleRimAlpha = Math.max(finaleRimAlpha, isBig ? 0.78 : 0.45);
    finaleRimCol = mainCol;
    if (burstFlashes.length < (prof.isMobile ? 6 : 12)) {
      burstFlashes.push({ x: sx, y: sy, r: (isBig ? 96 : 62) * sc, al: isBig ? 0.56 : 0.36, col: mainCol });
    }
    const sndKind = isBig ? 'big' : 'burst';
    const acousticDelay = Math.max(55, Math.min(150, Math.round(70 + (1 - Math.min(1, sy / Math.max(1, H))) * 80)));
    HANABI_TIMERS.push(setTimeout(() => playFireworkSound(sndKind), acousticDelay));
    if ((isBig || shellType === 'pistil' || shellType === 'saturn') && smokePuffs.length < (prof.isMobile ? 12 : 22)) {
      smokePuffs.push({ x: sx, y: sy, r: 22 * sc, maxR: (78 + Math.random() * 34) * sc, al: 0.14, col: mainCol });
    }

    if (shellType === 'brocade') {
      const cnt = Math.min(prof.isMobile ? 42 : 58, maxCap - fws.length);
      for (let i = 0; i < cnt; i++) {
        const a = (Math.PI * 2 * i) / cnt + (Math.random() - 0.5) * 0.12;
        const sp = (118 + Math.random() * 145) * sc;
        fws.push({
          x: sx, y: sy, px: sx, py: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.88 - 18 * sc,
          al: 1, dc: 0.34 + Math.random() * 0.14,
          col: i % 3 === 0 ? altCol : (i % 2 === 0 ? mainCol : '#fde68a'),
          shiftCol: pickShift(mainCol),
          sz: (4.6 + Math.random() * 1.4) * Math.min(1.12, sc + 0.08),
          grav: 78, trail: true, strobe: i % 2 === 0, crackle: i % 8 === 0
        });
      }
      return;
    }
    if (shellType === 'palm') {
      const fronds = prof.isMobile ? 7 : 9;
      for (let i = 0; i < fronds && fws.length < maxCap; i++) {
        const a = -Math.PI * 0.5 + ((i - (fronds - 1) * 0.5) / (fronds * 0.5)) * 1.45 + (Math.random() - 0.5) * 0.12;
        const baseSp = (195 + Math.random() * 48) * sc;
        const colP = i % 2 === 0 ? mainCol : altCol;
        for (let k = 0; k < 3 && fws.length < maxCap; k++) {
          const mul = 1 - k * 0.16;
          fws.push({
            x: sx, y: sy, px: sx, py: sy, vx: Math.cos(a) * baseSp * mul, vy: Math.sin(a) * baseSp * mul,
            al: 1, dc: 0.48 + k * 0.09, col: k === 0 ? '#fffbeb' : colP, shiftCol: pickShift(colP),
            sz: (5.6 - k * 0.7) * Math.min(1.1, sc + 0.1), grav: 118, trail: true, crackle: k === 0 && i % 2 === 0
          });
        }
      }
      return;
    }
    if (shellType === 'saturn') {
      const tilt = (Math.random() < 0.5 ? 1 : -1) * 0.36;
      const cosT = Math.cos(tilt), sinT = Math.sin(tilt);
      const ringCnt = Math.min(prof.isMobile ? 22 : 28, maxCap - fws.length);
      for (let i = 0; i < ringCnt; i++) {
        const a = (Math.PI * 2 * i) / ringCnt;
        const lx = Math.cos(a) * 205 * sc, ly = Math.sin(a) * 62 * sc;
        fws.push({
          x: sx, y: sy, px: sx, py: sy, vx: lx * cosT - ly * sinT, vy: lx * sinT + ly * cosT,
          al: 1, dc: 0.68, col: altCol, sz: 4.1, grav: 76, trail: false, strobe: i % 3 === 0
        });
      }
      const coreCnt = Math.min(prof.isMobile ? 16 : 22, maxCap - fws.length);
      for (let i = 0; i < coreCnt; i++) {
        const a = (Math.PI * 2 * i) / coreCnt, sp = (68 + Math.random() * 44) * sc;
        fws.push({
          x: sx, y: sy, px: sx, py: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
          al: 1, dc: 0.78, col: mainCol, sz: 4.2, grav: 90, trail: true
        });
      }
      return;
    }
    if (shellType === 'heart') shellType = 'chrys';
    if (shellType === 'star') shellType = 'brocade';
    if (shellType === 'horsetail') {
      const cnt = Math.min(prof.isMobile ? 24 : 34, maxCap - fws.length);
      for (let i = 0; i < cnt; i++) {
        const spread = (Math.random() - 0.5) * 95 * sc;
        fws.push({
          x: sx + (Math.random() - 0.5) * 18, y: sy, px: sx, py: sy,
          vx: spread, vy: (-35 + Math.random() * 50) * sc,
          al: 1, dc: 0.25 + Math.random() * 0.14,
          col: i % 2 === 0 ? '#fde68a' : '#fffbeb',
          sz: 4.3, grav: 52, trail: true
        });
      }
      return;
    }
    if (shellType === 'falling_leaves') {
      const cnt = Math.min(prof.isMobile ? 22 : 28, maxCap - fws.length);
      for (let i = 0; i < cnt; i++) {
        const a = Math.random() * Math.PI * 2, sp = (65 + Math.random() * 95) * sc;
        fws.push({
          x: sx, y: sy, px: sx, py: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.65 - 20,
          al: 1, dc: 0.24 + Math.random() * 0.1,
          col: i % 2 === 0 ? '#fde68a' : (i % 3 === 0 ? '#fca5a5' : '#ffffff'),
          sz: 4.2, grav: 38, leaf: true, ph: Math.random() * 6.28, trail: false, strobe: true
        });
      }
      return;
    }
    if (shellType === 'half_and_half') {
      const cnt = Math.min(prof.isMobile ? 38 : 50, maxCap - fws.length);
      for (let i = 0; i < cnt; i++) {
        const a = (Math.PI * 2 * i) / cnt + (Math.random() - 0.5) * 0.1;
        const sp = (165 + Math.random() * 48) * sc;
        const c = Math.cos(a) >= 0 ? mainCol : altCol;
        fws.push({
          x: sx, y: sy, px: sx, py: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
          al: 1, dc: 0.68 + Math.random() * 0.22, col: c, sz: 4.1, grav: 135, trail: true, crackle: i % 10 === 0
        });
      }
      return;
    }
    if (shellType === 'ring') {
      const cnt = Math.min(prof.isMobile ? 28 : 36, maxCap - fws.length);
      for (let i = 0; i < cnt; i++) {
        const a = (Math.PI * 2 * i) / cnt, sp = 185 * sc;
        fws.push({ x: sx, y: sy, px: sx, py: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.78, al: 1, dc: 0.75, col: mainCol, sz: 4.2, grav: 90, trail: false, strobe: i % 4 === 0 });
      }
      return;
    }
    if (shellType === 'ghost_ring') {

      const cnt = Math.min(prof.isMobile ? 28 : 40, maxCap - fws.length);
      for (let i = 0; i < cnt; i++) {
        const frac = i / cnt;
        const a = Math.PI * 2 * frac;
        const sp = 152 * sc;
        fws.push({
          x: sx, y: sy, px: sx, py: sy,
          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.74,
          delay: frac * 0.42,
          al: 0.96, dc: 0.62,
          col: i % 2 === 0 ? mainCol : '#fef9c3',
          sz: 3.9, grav: 48, trail: true, drag: 0.968
        });
      }
      return;
    }
    if (shellType === 'pistil') {
      const outer = Math.min(prof.isMobile ? 34 : 44, maxCap - fws.length);
      for (let i = 0; i < outer; i++) {
        const a = (Math.PI * 2 * i) / outer, sp = (210 + Math.random() * 45) * sc;
        fws.push({ x: sx, y: sy, px: sx, py: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, al: 1, dc: 0.85, col: mainCol, sz: 4.0, grav: 145, trail: true, crackle: i % 9 === 0 });
      }
      for (let i = 0; i < 18 && fws.length < maxCap; i++) {
        const a = (Math.PI * 2 * i) / 18, sp = 95 * sc;
        fws.push({ x: sx, y: sy, px: sx, py: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, al: 1, dc: 1.05, col: altCol, sz: 3.6, grav: 115, trail: false });
      }
      return;
    }
    if (shellType === 'crossette') {
      const cnt = Math.min(prof.isMobile ? 10 : 12, maxCap - fws.length);
      for (let i = 0; i < cnt; i++) {
        const a = (Math.PI * 2 * i) / cnt, sp = (175 + Math.random() * 48) * sc;
        fws.push({ x: sx, y: sy, px: sx, py: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, al: 1, dc: 1.32, col: mainCol, sz: 5.0, grav: 108, split: true, trail: true });
      }
      return;
    }
    const isWillow = shellType === 'willow', isChrys = shellType === 'chrys', isStrobe = shellType === 'strobe';
    const baseCnt = isWillow || isChrys ? (prof.isMobile ? 48 : 66) : (prof.isMobile ? 34 : 46);
    const count = Math.min(baseCnt, maxCap - fws.length);
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.22;
      const sp = ((isWillow ? 102 : 128) + Math.random() * (isChrys ? 240 : 175)) * sc;
      fws.push({
        x: sx, y: sy, px: sx, py: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        al: 1, dc: isWillow ? 0.28 + Math.random() * 0.14 : (0.72 + Math.random() * 0.55),
        col: isWillow ? (actNum === 3 || actNum === 4 || actNum === 5 ? (i % 2 === 0 ? mainCol : altCol) : (i % 2 === 0 ? '#fde68a' : '#fb923c')) : baseCols[i % baseCols.length],
        shiftCol: pickShift(baseCols[i % baseCols.length]),
        sz: isWillow ? 4.4 : 3.6 + Math.random() * 2.1,
        grav: isWillow ? 60 : 160,
        trail: isWillow || isChrys,
        strobe: isStrobe || (isWillow && i % 4 === 0),
        crackle: (isChrys || shellType === 'peony') && i % 11 === 0
      });
    }
  }

  function launchMine(centerX, spreadCount = 12, customCol = null, priority = false) {
    const prof = getFwProfile();
    const maxCap = priority ? (prof.fwMax + (prof.isMobile ? 160 : 380)) : prof.fwMax;
    const sc = prof.shellScale;
    const targetCnt = prof.isMobile ? Math.max(8, spreadCount - 3) : spreadCount;
    if (priority) ensureFwHeadroom(targetCnt, maxCap);
    const cnt = Math.max(0, Math.min(targetCnt, maxCap - fws.length));
    const baseY = H * 0.84;
    const fanHalf = prof.isPortrait ? 0.34 : 0.62;
    const finElM = finaleTimer > 0 ? (getFinaleDuration() - finaleTimer) : -1;
    const palM = finElM >= 0 ? getActPalette(finElM) : themes[themeIdx % themes.length].colors;
    const col = customCol || palM[Math.floor(Math.random() * palM.length)];
    for (let i = 0; i < cnt; i++) {
      const frac = cnt > 1 ? (i / (cnt - 1)) - 0.5 : 0;
      const ang = -Math.PI * 0.5 + frac * fanHalf * 2 + (Math.random() - 0.5) * 0.08;
      const sp = (prof.isPortrait ? 280 : 250) + Math.random() * 145 * sc;
      fws.push({
        x: centerX, y: baseY, px: centerX, py: baseY, vx: Math.cos(ang) * sp * (prof.isPortrait ? 0.65 : 0.95), vy: Math.sin(ang) * sp,
        al: 1, dc: 0.72 + Math.random() * 0.32,
        col: customCol ? (i % 2 === 0 ? col : palM[i % palM.length]) : palM[i % palM.length], sz: 4.3, grav: 215, trail: true, strobe: i % 3 === 0, crackle: i % 5 === 0
      });
    }
    finaleRimAlpha = Math.max(finaleRimAlpha, 0.55);
    finaleRimCol = col;
    if (burstFlashes.length < (prof.isMobile ? 6 : 12)) {
      burstFlashes.push({ x: centerX, y: baseY - 12, r: 58 * sc, al: 0.42, col });
    }
    playFireworkSound('burst');
  }

  function launchRocket(startX, targetX, targetY, shellType = 'peony', col = null) {
    const maxR = getFwProfile().isMobile ? 20 : 32;
    if (rockets.length >= maxR) return;
    const dur = 0.55 + Math.random() * 0.25;
    const finElR = finaleTimer > 0 ? (getFinaleDuration() - finaleTimer) : -1;
    const rCol = col || (finElR >= 0 ? pickActColor(finElR) : '#fde68a');
    rockets.push({ x: startX, y: H * 0.84, vx: (targetX - startX) / dur, vy: (targetY - H * 0.84) / dur, t: 0, dur, shellType, col: rCol });
    playFireworkSound('launch');
  }

  const textSampleCanvas = document.createElement('canvas');
  const textSampleCtx = textSampleCanvas.getContext('2d', { willReadFrequently: true });
  const textFxCanvas = document.createElement('canvas');
  const textFxCtx = textFxCanvas.getContext('2d');

  function measureTrackedText(c, str, tracking = 0) {
    const s = String(str || '');
    if (!s) return 0;
    const raw = c.measureText(s).width;
    return raw + Math.max(0, Array.from(s).length - 1) * tracking;
  }

  function fillTrackedLine(c, str, cx, y, tracking = 0) {
    const s = String(str || '');
    if (!s) return;
    if (!tracking || Math.abs(tracking) < 0.05) {
      c.fillText(s, cx, y);
      return;
    }
    const chars = Array.from(s);
    const totalW = measureTrackedText(c, s, tracking);
    const prevAlign = c.textAlign;
    c.textAlign = 'left';
    let x = cx - totalW * 0.5;
    for (let i = 0; i < chars.length; i++) {
      c.fillText(chars[i], x, y);
      x += c.measureText(chars[i]).width + tracking;
    }
    c.textAlign = prevAlign;
  }

  function spawnTextFirework(textStr, customCol = null, holdEndSec = 3.6, lifeSec = 5.45, customYRatio = null, singleLine = false) {
    if (!textStr) return;
    const clean = normalizePreservingWhitespace(clampWishText(textStr));
    if (!clean.trim()) return;
    const fwProfTxt = getFwProfile();
    const cw = Math.min(singleLine ? 780 : (fwProfTxt.isPortrait ? 520 : 720), Math.round(W * (singleLine ? 0.92 : (fwProfTxt.isPortrait ? 0.88 : 0.80))));
    const maxDrawW = Math.max(140, cw - 48);
    const maxDrawH = Math.max(singleLine ? 56 : 96, Math.round(H * (singleLine ? 0.14 : (fwProfTxt.isPortrait ? 0.20 : 0.22))));
    const fontFamily = `'Noto Serif KR', 'Georgia', 'Apple SD Gothic Neo', 'Malgun Gothic', serif`;
    const makeFont = (sz) => `600 ${sz}px ${fontFamily}`;

    const charLen = Array.from(clean.replace(/\n/g, '')).length;
    const layout = fitWishTextLayout({
      text: clean,
      maxWidth: maxDrawW,
      maxHeight: maxDrawH,
      minFontSize: singleLine ? 18 : 15,
      maxFontSize: singleLine ? (fwProfTxt.isPortrait ? 38 : 50) : (fwProfTxt.isPortrait ? 34 : 42),
      fontStep: 1,
      maxLines: singleLine ? 1 : 4,
      balanceSingleParagraph: !singleLine,
      lineHeightFn: (sz) => (singleLine ? 1.24 : (sz >= 32 ? 1.38 : 1.46)),
      letterSpacingFn: (sz) => (singleLine ? sz * 0.04 : (sz >= 30 ? sz * 0.025 : sz * 0.01)),
      measureText: (s, sz, ls) => {
        textSampleCtx.font = makeFont(sz);
        return measureTrackedText(textSampleCtx, s, ls);
      },
    });

    const fontSize = layout.fontSize;
    const lines = layout.lines;
    const letterSpacing = layout.letterSpacing;
    const fontSpec = makeFont(fontSize);
    textSampleCtx.font = fontSpec;
    const lineStep = Math.round(fontSize * layout.lineHeight);
    const ch = Math.max(singleLine ? 98 : 114, lines.length * lineStep + Math.round(fontSize * 1.35));
    textSampleCanvas.width = cw; textSampleCanvas.height = ch;
    textSampleCtx.clearRect(0, 0, cw, ch);
    textSampleCtx.font = fontSpec;
    textSampleCtx.fillStyle = '#ffffff'; textSampleCtx.textAlign = 'center'; textSampleCtx.textBaseline = 'middle';
    const measuredMaxW = Math.min(maxDrawW, Math.max(80, ...lines.map(l => measureTrackedText(textSampleCtx, l, letterSpacing))));
    const firstY = ch * 0.5 - ((lines.length - 1) * lineStep) * 0.5;
    const lineYs = lines.map((_, li) => firstY + li * lineStep);
    lines.forEach((ln, li) => fillTrackedLine(textSampleCtx, ln, cw * 0.5, lineYs[li], letterSpacing));
    const imgData = textSampleCtx.getImageData(0, 0, cw, ch).data;
    const rawPts = [];
    const step = cw < 380 ? 4 : 5;
    for (let py = 0; py < ch; py += step) {
      for (let px = 0; px < cw; px += step) {
        if (imgData[(py * cw + px) * 4 + 3] > 150) rawPts.push({ dx: px - cw * 0.5, dy: py - ch * 0.5 });
      }
    }
    const stride = Math.max(1, Math.ceil(rawPts.length / (fwProfTxt.isMobile ? 96 : 160)));
    const cx = W * 0.5, cy = H * (customYRatio !== null ? customYRatio : (fwProfTxt.isPortrait ? 0.24 : 0.25));
    const col = isWhiteMode ? (customCol && customCol !== '#EEBA35' ? customCol : '#b91c1c') : (customCol || '#fde68a');

    const isCrowded = finaleWishQueue.length >= 12;
    const extraRead = singleLine ? 0 : Math.min(isCrowded ? 0.65 : 1.35, Math.max(0, (lines.length - 1) * (isCrowded ? 0.28 : 0.55) + Math.max(0, charLen - 22) * (isCrowded ? 0.012 : 0.025)));
    const effHoldEnd = holdEndSec + extraRead;
    const exitSpan = Math.max(singleLine ? 2.1 : 1.95, lifeSec - holdEndSec);
    const effLife = effHoldEnd + exitSpan;

    activeFwMsg = {
      lines, lineYs, cw, ch, fontSize, fontSpec, letterSpacing, maxDrawW, measuredMaxW,
      singleLine: Boolean(singleLine),
      exitSparkBucket: -1,
      cx, cy, col, age: 0, holdEnd: effHoldEnd, life: effLife
    };
    textFwPts.length = 0;
    for (let i = 0; i < rawPts.length; i += stride) {
      const rp = rawPts[i];
      const normX = Math.min(1, Math.max(0, (rp.dx + measuredMaxW * 0.5) / Math.max(1, measuredMaxW)));

      const scatterStart = effHoldEnd + (1 - normX) * exitSpan * 0.72;
      textFwPts.push({
        x: cx + rp.dx * 0.96, y: cy + rp.dy + 10, tx: cx + rp.dx, ty: cy + rp.dy,
        vx: -14 - Math.random() * 24 + (Math.random() - 0.5) * 10, vy: -10 - Math.random() * 18,
        normX, scatterStart,
        age: -normX * 0.52, holdEnd: effHoldEnd, life: effLife + 0.18 + Math.random() * 0.38,
        col, phase: Math.random() * 6.28, sz: 0.66 + Math.random() * 0.62
      });
    }
    playFireworkSound('big');
    playFantasyBell([523.25, 659.25, 783.99, 1046.5], 0.06, 1.3, 0.08);
  }

  let lastTreeTapTime = 0, lastTreeTapX = -999, lastTreeTapY = -999, treeHintCount = 0, treeMorphDiscovered = false;
  function triggerMorph(fx, fy) {
    const order = getShapeCycleOrder();
    const curPos = order.indexOf(shapeIdx);
    shapeIdx = order[(curPos + 1) % order.length];
    themeIdx = (themeIdx + 1) % themes.length;
    applyTreeShape(shapeIdx);
    addFirework(fx, fy);
    velY = 2.4; windBoost = 1.0;
    playChime(587.33, 0.4, 0.08);
    setBtnVal('btn-tree', getShapeLabel(shapeIdx));
  }

  let selectedSealCol = '#ff2a55', draggedWish = null, dragMoved = false, isDraggingCanvas = false, lx = 0, downX = 0, downY = 0, downTime = 0;
  let mouseX = -9999, mouseY = -9999, hasMouse = false, lastClickTime = 0, pinchDist = 0, longPressTimer = null;

  document.querySelectorAll('.parchment-modal, #top-bar, #menu-toggle, #finale-hud, #admin-modal').forEach(el => {
    el.addEventListener('mousedown', e => e.stopPropagation());
    el.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
  });

  let isMenuHidden = false;
  function buildEyeSvg(hidden) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const mk = (tag, attrs) => { const el = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };
    if (hidden) {
      svg.append(mk('path', { d: 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94' }));
      svg.append(mk('path', { d: 'M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19' }));
      svg.append(mk('line', { x1: '1', y1: '1', x2: '23', y2: '23' }));
    } else {
      svg.append(mk('path', { d: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z' }));
      svg.append(mk('circle', { cx: '12', cy: '12', r: '3' }));
    }
    return svg;
  }
  function setMenuOpen(visible) {
    isMenuHidden = !visible;
    topBar.classList.toggle('hidden', isMenuHidden);
    document.body.classList.toggle('menu-hidden', isMenuHidden);
    menuToggle.classList.toggle('dimmed', isMenuHidden);
    const labelSpan = document.createElement('span');
    labelSpan.textContent = isMenuHidden ? '메뉴 켜기' : '메뉴 끄기';
    menuToggle.replaceChildren(buildEyeSvg(isMenuHidden), labelSpan);
    menuToggle.setAttribute('aria-label', isMenuHidden ? '메뉴 켜기' : '메뉴 끄기');
    menuToggle.title = isMenuHidden ? '메뉴 켜기' : '메뉴 끄기';
    if (carouselInstance) carouselInstance.setChromeHidden(isMenuHidden);
  }
  menuToggle.addEventListener('click', e => { e.stopPropagation(); ensureAudio(); setMenuOpen(isMenuHidden); });
  let hintTimer = null;
  $('mobile-hint-btn').addEventListener('click', e => {
    e.stopPropagation();
    document.body.classList.toggle('show-mobile-labels');
    if (hintTimer) clearTimeout(hintTimer);
    if (document.body.classList.contains('show-mobile-labels')) {
      hintTimer = setTimeout(() => document.body.classList.remove('show-mobile-labels'), 8000);
    }
  });

  document.querySelectorAll('.ctrl-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const rect = btn.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5, cy = rect.top + rect.height * 0.5;
      for (let i = 0; i < 14 && cursorDust.length < 180; i++) {
        const a = (Math.PI * 2 * i) / 14;
        cursorDust.push({ x: cx, y: cy, vx: Math.cos(a) * 42, vy: Math.sin(a) * 42, al: 1, sz: 4, col: i % 2 === 0 ? '#ffd700' : '#38bdf8' });
      }
    });
  });

  $('btn-bg').addEventListener('click', e => {
    e.stopPropagation();
    if (autoDayNight) { autoDayNight = false; $('btn-auto').classList.remove('active'); setBtnVal('btn-auto', 'OFF'); }
    if (_r9Active()) {
      const m = ((_r9St.bgMode || 0) + 1) % 3;
      _r9St.bgMode = m;
      _r9St.lampBright = m === 0;
      setBtnVal('btn-bg', getR9ModeShort(m));
      showToast(getR9ModeFull(m));
      return;
    }
    setThemeMode(!isWhiteMode);
    showToast(isWhiteMode ? '❄️ 화이트 모드로 전환했습니다.' : '🌙 겨울밤 모드로 전환했습니다.');
  });

  $('btn-auto').addEventListener('click', e => {
    e.stopPropagation();
    autoDayNight = !autoDayNight;
    $('btn-auto').classList.toggle('active', autoDayNight);
    setBtnVal('btn-auto', autoDayNight ? 'ON' : 'OFF');
    if (autoDayNight) { updateClock(); showToast('🌓 자동 낮밤 전환을 켰습니다.'); }
    else showToast('🌓 자동 낮밤 전환을 껐습니다.');
  });
  $('btn-auto').classList.add('active');

  $('btn-tree').addEventListener('click', e => {
    e.stopPropagation();
    triggerMorph(W * 0.5, H * 0.42);
    syncCarouselMount();
    showToast(`🎄 트리 형태: ${getShapeLabel(shapeIdx)}`);
  });
  $('btn-sleigh').addEventListener('click', e => {
    e.stopPropagation();
    sleighIdx = (sleighIdx + 1) % sleighs.length;
    setBtnVal('btn-sleigh', sleighs[sleighIdx]);
    showToast(`🦌 산타 썰매: ${sleighs[sleighIdx]}`);
  });

 $('btn-snow').addEventListener('click', e => {
    e.stopPropagation();
    if (snowAccum > 0.08) {
      if (currentSecLeft <= 300 && currentSecLeft > 0) userShookSnowInPreShow = true;
      targetSnowAccum = 0; velY = 2.6; windBoost = 0.8;
      playChime(1318.5, 0.35, 0.05);
      showToast('❄️ 쌓인 눈을 털어냈습니다. 눈이 다시 내리기 시작합니다.');
    } else {
      userShookSnowInPreShow = false;
      targetSnowAccum = 1.0; windBoost = 1.0;
      playChime(1318.5, 0.4, 0.06);
      showToast('⛄ 함박눈이 내려 눈사람이 만들어집니다!');
    }
  });

  $('btn-view').addEventListener('click', e => {
    e.stopPropagation();
    const prev = camViewIdx;
    camViewIdx = (camViewIdx + 1) % viewModes.length;
    if (isSnowGlobe && camViewIdx !== 0) {
      isSnowGlobe = false;
      document.body.classList.remove('snowglobe-mode');
      $('btn-globe').classList.remove('active');
      setBtnVal('btn-globe', 'OFF');
      targetZoom = getDefaultZoom(false);
    }
    if (prev === 0 && camViewIdx !== 0) {
      const D = zoom + 330;
      cam3D.x = -Math.sin(rotY) * D; cam3D.y = -camYOffset; cam3D.z = -Math.cos(rotY) * D;
      cam3D.lx = 0; cam3D.ly = 0; cam3D.lz = 0;
    }
    const vm = viewModes[camViewIdx];
    const isCarNow = (shapeIdx === CAROUSEL_SHAPE_IDX);
    setBtnVal('btn-view', (isCarNow && camViewIdx === 3) ? '회전목마' : vm.val);
    $('btn-view').classList.toggle('active', camViewIdx !== 0);
    document.body.classList.toggle('snowman-pov', camViewIdx === 1 && !isSnowGlobe);
    document.body.classList.remove('theater-idle');
    lastUserActivityT = performance.now();
    if (camViewIdx !== 0) targetZoom = Math.max(420, Math.min(960, targetZoom));
    if (camViewIdx === 1) {
      olafHopVel = 78;
      if (isCarNow) carouselLanternPulse = 1.0;
      playFantasyBell([587.33, 739.99, 880], 0.06, 0.7, 0.06);
    } else if (camViewIdx === 2) {
      if (isCarNow) spawnCarouselNoteBurst(W * 0.5, H * 0.44, 6);
      playFantasyBell([783.99, 987.77, 1174.66, 1567.98], 0.05, 0.8, 0.06);
    } else if (camViewIdx === 3) {
      if (isCarNow) {
        carouselRidePhase = Math.atan2(cam3D.z, cam3D.x);
        carouselSpinBoost = Math.min(2.2, carouselSpinBoost + 0.9);
        playFantasyBell([523.25, 659.25, 783.99, 1046.5], 0.05, 0.9, 0.075);
      } else playTrainWhistle();
    } else { playPentaChime(0.04); }
    const viewToast = (isCarNow && camViewIdx === 3)
      ? '🎠 회전목마 시점으로 전환했습니다.'
      : vm.msg;
    showToast(viewToast);
  });
  $('btn-deco').addEventListener('click', e => {
    e.stopPropagation();
    decoIdx = (decoIdx + 1) % decoModes.length;
    const mode = decoModes[decoIdx], isActive = mode.kind >= 0;
    hideOrnaments = (mode.kind === -2);
    $('btn-deco').classList.toggle('active', isActive);
    canvas.classList.toggle('decorate-cursor', isActive);
    setBtnVal('btn-deco', mode.val);
    if (isActive)     showToast(`🎄 트리 나뭇잎을 누르면 ${mode.val} 장식이 달립니다.`);
    else if (hideOrnaments) showToast('🙈 트리 장식을 숨겼습니다.');
    else showToast('✨ 트리 장식을 표시합니다. 드래그로 이동하거나 길게 눌러 삭제할 수 있습니다.');
  });
  $('btn-globe').addEventListener('click', e => {
    e.stopPropagation();
    isSnowGlobe = !isSnowGlobe;
    document.body.classList.toggle('snowglobe-mode', isSnowGlobe);
    $('btn-globe').classList.toggle('active', isSnowGlobe);
    setBtnVal('btn-globe', isSnowGlobe ? 'ON' : 'OFF');
    targetZoom = getDefaultZoom(isSnowGlobe);
    if (isSnowGlobe) {
      if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
        DeviceMotionEvent.requestPermission().catch(() => {});
      }
      triggerSnowGlobeShake(0.9);
      showToast('🔮 크리스탈 스노우볼 모드입니다. 화면을 좌우로 흔들어 보세요.');
    }
  });

  $('btn-music').addEventListener('click', e => { e.stopPropagation(); closeAllModals(); $('asmr-modal').classList.add('open'); document.body.classList.add('modal-open'); });
  $('asmr-close').addEventListener('click', () => { $('asmr-modal').classList.remove('open'); document.body.classList.remove('modal-open'); });
  $('asmr-preset').addEventListener('click', () => {
    $('vol-music').value = 55; $('vol-fire').value = 45; $('vol-wind').value = 25; $('vol-train').value = 35;
    musicVol = 0.55; fireVol = 0.45; windVol = 0.25; trainVol = 0.35;
    updateAsmrVolumes();
    showToast('🔥 오르골과 자연 소리가 켜졌습니다.');
  });
  $('asmr-mute-all').addEventListener('click', () => {
    $('vol-music').value = 0; $('vol-fire').value = 0; $('vol-wind').value = 0; $('vol-train').value = 0;
    musicVol = 0; fireVol = 0; windVol = 0; trainVol = 0;
    updateAsmrVolumes();
    showToast('🔇 모든 배경 사운드를 껐습니다.');
  });
  $('bgm-track-bar').querySelectorAll('.bgm-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      bgmTrack = Number(btn.dataset.track) || 0;
      noteStep = 0;
      $('bgm-track-bar').querySelectorAll('.bgm-pill').forEach(b => b.classList.toggle('active', b === btn));
      if (musicVol <= 0) { $('vol-music').value = 55; musicVol = 0.55; }
      updateAsmrVolumes();
      showToast(`🎵 ${btn.textContent} 연주를 시작합니다.`);
    });
  });
  $('btn-sfx-toggle').addEventListener('click', () => {
    sfxEnabled = !sfxEnabled;
    $('btn-sfx-toggle').classList.toggle('active', sfxEnabled);
    $('btn-sfx-toggle').textContent = `🔔 효과음 & 상호작용: ${sfxEnabled ? 'ON' : 'OFF'}`;
    syncSoundHudButton();
    if (sfxEnabled) playChime(880, 0.3, 0.06);
  });
  $('vol-music').addEventListener('input', e => { musicVol = e.target.value / 100; updateAsmrVolumes(); });
  $('vol-fire').addEventListener('input', e => { fireVol = e.target.value / 100; updateAsmrVolumes(); });
  $('vol-wind').addEventListener('input', e => { windVol = e.target.value / 100; updateAsmrVolumes(); });
  $('vol-train').addEventListener('input', e => { trainVol = e.target.value / 100; updateAsmrVolumes(); });

  $('btn-finale').addEventListener('click', e => { e.stopPropagation(); setMenuOpen(false); triggerGrandFinale(false); });

  const POSTCARD_DB_NAME = 'xmas_postcard_gallery_v1';
  const POSTCARD_STORE = 'postcards';
  const POSTCARD_MAX_ITEMS = 24;
  const POSTCARD_LABELS = Object.freeze({
    none: '기본 엽서',
    parchment: '양피지 & 인장',
    frost: '겨울 서리 액자',
    curtain12: '열두 별 기념',
    curtain12_dense: '열두 별 (고밀도)',
    ny_gold: '샴페인 골드',
    ny_dawn: '새벽 해돋이',
    ny_polaroid: '기념 폴라로이드'
  });
  let curtainCallReached = false;
  try { curtainCallReached = sessionStorage.getItem('xmas_curtain_reached') === '1'; } catch (_) {}
  function markCurtainCallReached() {
    if (!isHiddenFinaleActive()) return;
    curtainCallReached = true;
    try { sessionStorage.setItem('xmas_curtain_reached', '1'); } catch (_) {}
    const cfBtn = $('snap-frame-curtain');
    if (cfBtn) cfBtn.hidden = false;
    const cfdBtn = $('snap-frame-curtain-dense');
    if (cfdBtn) cfdBtn.hidden = false;
  }

  let _postcardMemFallback = [];
  function openPostcardDB() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('no-idb'));
      try {
        const req = indexedDB.open(POSTCARD_DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(POSTCARD_STORE)) {
            db.createObjectStore(POSTCARD_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('idb-open-fail'));
      } catch (err) { reject(err); }
    });
  }
  async function savePostcardLocal(record) {
    try {
      const db = await openPostcardDB();
      await new Promise((res, rej) => {
        const tx = db.transaction(POSTCARD_STORE, 'readwrite');
        tx.objectStore(POSTCARD_STORE).put(record);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
      const all = await listPostcardsLocal();
      if (all.length > POSTCARD_MAX_ITEMS) {
        const toDrop = all.slice(POSTCARD_MAX_ITEMS);
        await Promise.all(toDrop.map(it => deletePostcardLocal(it.id)));
      }
    } catch (_) {
      _postcardMemFallback.unshift(record);
      if (_postcardMemFallback.length > POSTCARD_MAX_ITEMS) _postcardMemFallback.length = POSTCARD_MAX_ITEMS;
    }
  }
  async function listPostcardsLocal() {
    try {
      const db = await openPostcardDB();
      const rows = await new Promise((res, rej) => {
        const tx = db.transaction(POSTCARD_STORE, 'readonly');
        const rq = tx.objectStore(POSTCARD_STORE).getAll();
        rq.onsuccess = () => res(Array.isArray(rq.result) ? rq.result : []);
        rq.onerror = () => rej(rq.error);
      });
      return rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } catch (_) {
      return _postcardMemFallback.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }
  }
  async function deletePostcardLocal(id) {
    try {
      const db = await openPostcardDB();
      await new Promise((res, rej) => {
        const tx = db.transaction(POSTCARD_STORE, 'readwrite');
        tx.objectStore(POSTCARD_STORE).delete(id);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
    } catch (_) {
      _postcardMemFallback = _postcardMemFallback.filter(r => r.id !== id);
    }
  }

  let snapSnapshotCanvas = null;
  let snapActiveFrame = 'none';
  let snapActiveLightboxItem = null;

  function captureLiveSceneSnapshot() {
    const isNy = document.body?.dataset?.season === 'ny2027';
    const nyCanvas = isNy ? document.getElementById('ny2027-canvas') : null;
    const srcCanvas = (nyCanvas && nyCanvas.width > 0 && nyCanvas.height > 0) ? nyCanvas : canvas;
    const snap = document.createElement('canvas');
    snap.width = Math.max(1, srcCanvas.width || W);
    snap.height = Math.max(1, srcCanvas.height || H);
    const sctx = snap.getContext('2d');
    if (!sctx) return snap;
    sctx.drawImage(srcCanvas, 0, 0, snap.width, snap.height);
    if (nyCanvas) return snap;

    try {
      const carRoot = $('c3d-carousel-root');
      const carStyle = carRoot ? getComputedStyle(carRoot) : null;
      const carBox = carRoot ? carRoot.getBoundingClientRect() : null;
      const carVisible = Boolean(carRoot && carStyle && carStyle.display !== 'none' && carStyle.visibility !== 'hidden' && carBox && carBox.width > 10 && carBox.height > 10);
      if (shapeIdx === CAROUSEL_SHAPE_IDX && carVisible) {
        const card = carRoot.querySelector('.c3d-tier-carousel__spot-card');
        const textEl = carRoot.querySelector('.c3d-tier-carousel__letter-text');
        const authorEl = carRoot.querySelector('.c3d-tier-carousel__spot-author');
        const sealDotEl = carRoot.querySelector('.c3d-tier-carousel__seal-dot');
        const cRect = canvas.getBoundingClientRect();
        const scaleX = snap.width / Math.max(1, cRect.width);
        const scaleY = snap.height / Math.max(1, cRect.height);
        const cardStyle = card ? getComputedStyle(card) : null;
        const isEmpty = !card || card.classList.contains('c3d-tier-carousel__spot-card--empty');
        const isPublic = Boolean(card && card.classList.contains('c3d-tier-carousel__spot-card--public'));
        const isCardVisible = Boolean(card && cardStyle && cardStyle.display !== 'none' && cardStyle.visibility !== 'hidden');

        const isTransparentColor = col => {
          const s = String(col || '').trim().toLowerCase();
          if (!s || s === 'transparent') return true;
          const m = s.match(/rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)/);
          return Boolean(m && parseFloat(m[1]) <= 0.01);
        };

        const makeSpotlightFill = (ctx2, yTop, yBot) => {
          const grad = ctx2.createLinearGradient(0, yTop, 0, Math.max(yTop + 2, yBot));
          if (isWhiteMode) {
            if (isPublic) {
              grad.addColorStop(0, '#0c4a6e');
              grad.addColorStop(0.56, '#0369a1');
              grad.addColorStop(1, '#0284c7');
            } else {
              grad.addColorStop(0, '#78350f');
              grad.addColorStop(0.52, '#92400e');
              grad.addColorStop(1, '#b45309');
            }
          } else if (isPublic) {
            grad.addColorStop(0, '#f4fbff');
            grad.addColorStop(0.36, '#cceeff');
            grad.addColorStop(0.72, '#7dd3fc');
            grad.addColorStop(1, '#38bdf8');
          } else {
            grad.addColorStop(0, '#fffdf4');
            grad.addColorStop(0.36, '#f8e4ab');
            grad.addColorStop(0.72, '#e1bb63');
            grad.addColorStop(1, '#b98b37');
          }
          return grad;
        };

        const wrapLines = (ctx2, txt, maxWidth) => {
          const out = [];
          const paragraphs = String(txt || '').split(/\r?\n/);
          for (const para of paragraphs) {
            const trimmed = para.trim();
            if (!trimmed) { out.push(''); continue; }
            let line = '';
            const words = trimmed.split(/(\s+)/);
            for (const tok of words) {
              const test = line + tok;
              if (ctx2.measureText(test).width <= maxWidth || !line) {
                line = test;
              } else {
                out.push(line.trim());
                line = tok.trimStart();
                while (line && ctx2.measureText(line).width > maxWidth) {
                  let cut = line.length - 1;
                  while (cut > 1 && ctx2.measureText(line.slice(0, cut)).width > maxWidth) cut--;
                  out.push(line.slice(0, cut));
                  line = line.slice(cut);
                }
              }
            }
            if (line.trim()) out.push(line.trim());
          }
          return out;
        };

        if (!isEmpty && isCardVisible && textEl) {
          const rawText = String(textEl.textContent || '').trim();
          const tRect = textEl.getBoundingClientRect();
          if (rawText && tRect.width > 8 && tRect.height > 8) {
            const ts = getComputedStyle(textEl);
            const pxSize = Math.max(11, parseFloat(ts.fontSize || '20') * scaleY);
            const lhRaw = parseFloat(ts.lineHeight);
            const lineH = Number.isFinite(lhRaw) ? lhRaw * scaleY : pxSize * 1.36;
            const maxW = Math.max(pxSize * 2, tRect.width * scaleX * 1.02);
            const cx = (tRect.left + tRect.width * 0.5 - cRect.left) * scaleX;
            const topY = (tRect.top - cRect.top) * scaleY;

            sctx.save();
            sctx.font = `${ts.fontStyle || 'normal'} ${ts.fontWeight || '700'} ${pxSize.toFixed(1)}px ${ts.fontFamily || '"Noto Serif KR", Georgia, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif'}`;
            sctx.textAlign = 'center';
            sctx.textBaseline = 'top';
            const lines = wrapLines(sctx, rawText, maxW);
            const totalTextH = lines.length * lineH;
            const startY = topY + Math.max(0, (tRect.height * scaleY - totalTextH) * 0.5);
            const useCssColor = !isTransparentColor(ts.color);

            lines.forEach((ln, li) => {
              const ly = startY + li * lineH;
              sctx.shadowColor = isWhiteMode ? 'rgba(255, 248, 236, 0.88)' : (isPublic ? 'rgba(56, 189, 248, 0.42)' : 'rgba(217, 119, 6, 0.36)');
              sctx.shadowBlur = Math.max(8, pxSize * 0.45);
              sctx.shadowOffsetY = Math.max(1, scaleY * 1.5);
              sctx.fillStyle = useCssColor ? ts.color : makeSpotlightFill(sctx, ly, ly + lineH);
              sctx.fillText(ln, cx, ly);
              if (!isWhiteMode) {
                sctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
                sctx.shadowBlur = Math.max(4, pxSize * 0.22);
                sctx.fillText(ln, cx, ly);
              }
            });
            sctx.restore();
          }
        }

        if (!isEmpty && isCardVisible && authorEl) {
          const rawAuthor = String(authorEl.textContent || '').trim();
          const aRect = authorEl.getBoundingClientRect();
          if (rawAuthor && aRect.width > 4 && aRect.height > 4) {
            const as = getComputedStyle(authorEl);
            const aSize = Math.max(9, parseFloat(as.fontSize || '12') * scaleY);
            const ax = (aRect.left + aRect.width * 0.5 - cRect.left) * scaleX;
            const ay = (aRect.top + aRect.height * 0.5 - cRect.top) * scaleY;
            const authorFill = isTransparentColor(as.color)
              ? (isWhiteMode ? (isPublic ? '#0369a1' : '#78350f') : (isPublic ? '#e0f2fe' : '#fef3c7'))
              : as.color;
            sctx.save();
            sctx.font = `${as.fontStyle || 'normal'} ${as.fontWeight || '600'} ${aSize.toFixed(1)}px ${as.fontFamily || '-apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif'}`;
            sctx.textAlign = 'center';
            sctx.textBaseline = 'middle';
            const textW = sctx.measureText(rawAuthor).width;
            const sealHex = card.getAttribute('data-seal-col') || '';
            const dotR = Math.max(3, 3.5 * scaleY);
            const dotGap = sealDotEl && sealHex ? (dotR * 2 + 5 * scaleX) : 0;
            const textCenterX = ax + dotGap * 0.5;
            if (dotGap > 0) {
              const dotX = textCenterX - textW * 0.5 - dotR - 4 * scaleX;
              sctx.save();
              sctx.fillStyle = sealHex;
              sctx.shadowColor = sealHex;
              sctx.shadowBlur = Math.max(5, dotR * 2);
              sctx.beginPath();
              sctx.arc(dotX, ay, dotR, 0, Math.PI * 2);
              sctx.fill();
              sctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
              sctx.lineWidth = Math.max(0.8, scaleY * 0.9);
              sctx.stroke();
              sctx.restore();
            }
            sctx.shadowColor = isWhiteMode ? 'rgba(255, 248, 236, 0.9)' : 'rgba(4, 9, 22, 0.88)';
            sctx.shadowBlur = Math.max(4, aSize * 0.35);
            sctx.fillStyle = authorFill;
            sctx.fillText(rawAuthor, textCenterX, ay);
            sctx.restore();
          }
        }
      }
    } catch (_) {}
    return snap;
  }

  function renderPostcardToCanvas(outCanvas, fType, forPreview = false) {
    const nowYr = String(new Date(Date.now() + virtualOffsetMs).getFullYear());
    const isMemorial = (fType === 'curtain12' || fType === 'curtain12_dense');
    const src = snapSnapshotCanvas || canvas;
    const pW = isMemorial ? (forPreview ? 960 : 1600) : (forPreview ? Math.min(960, Math.max(480, W)) : W);
    const pH = isMemorial ? (forPreview ? 600 : 1000) : (forPreview ? Math.round(pW * (H / Math.max(1, W))) : H);
    outCanvas.width = pW;
    outCanvas.height = pH;
    const octx = outCanvas.getContext('2d');
    if (!octx) return;

    if (fType === 'curtain12_dense' && window.__XMAS_V68_ENGINE__?.drawHiddenPanoramaPostcard) {
      const ds = window.__XMAS_V68_ENGINE__.constellations || CONSTELLATIONS_3D_DATA;
      window.__XMAS_V68_ENGINE__.drawHiddenPanoramaPostcard(octx, ds, nowYr, pW, pH);
      return;
    }

    if (isMemorial) {
      const sky = octx.createLinearGradient(0, 0, 0, pH);
      sky.addColorStop(0, '#070b1a');
      sky.addColorStop(0.55, '#0f1730');
      sky.addColorStop(1, '#1a2342');
      octx.fillStyle = sky; octx.fillRect(0, 0, pW, pH);
      const sxScale = pW / 1600, syScale = pH / 1000;
      for (let si = 0; si < 96; si++) {
        const sx = (((si * 173) % 1540) + 30) * sxScale;
        const sy = (((si * 97) % 920) + 30) * syScale;
        const sr = ((si % 3 === 0) ? 2.1 : 1.1) * sxScale;
        octx.fillStyle = `rgba(255, 251, 235, ${0.25 + (si % 5) * 0.14})`;
        octx.beginPath(); octx.arc(sx, sy, sr, 0, Math.PI * 2); octx.fill();
      }
      const padX = 110 * sxScale, padY = 120 * syScale, cols = 4, rows = 3;
      const slotW = (pW - padX * 2) / cols;
      const slotH = (pH - padY * 2 - 60 * syScale) / rows;
      const rowJitter = [-16, 18, -10, 14];
      getSilhouetteCache().forEach((entry, ci) => {
        const colIdx = ci % cols, rowIdx = Math.floor(ci / cols);
        const cx = padX + colIdx * slotW + slotW * 0.5;
        const cy = padY + rowIdx * slotH + slotH * 0.5 + rowJitter[(ci + rowIdx) % 4] * syScale;
        const half = Math.min(slotW - 56 * sxScale, slotH - 44 * syScale) * 0.44;
        const key3d = CONSTELLATION_SEQUENCE_ORDER[ci];
        drawConstellation3DCanvas(octx, key3d, cx, cy, half, 2.2, 2.2, { staticPreview: true, coreRadius: forPreview ? 1.5 : 2.1, stride: forPreview ? 2 : 1 });
      });
      octx.strokeStyle = 'rgba(238, 186, 53, 0.55)'; octx.lineWidth = Math.max(2, 4 * sxScale);
      octx.strokeRect(24 * sxScale, 24 * syScale, pW - 48 * sxScale, pH - 48 * syScale);
      octx.fillStyle = '#fef3c7'; octx.font = `italic ${Math.round(28 * sxScale)}px Georgia, serif`; octx.textAlign = 'center';
      octx.fillText('All was well.', pW * 0.5, pH - 74 * syScale);
      octx.fillStyle = 'rgba(238, 186, 53, 0.92)';
      octx.beginPath(); octx.arc(pW - 92 * sxScale, pH - 86 * syScale, 36 * sxScale, 0, Math.PI * 2); octx.fill();
      octx.strokeStyle = '#fffbeb'; octx.lineWidth = Math.max(1.2, 2.2 * sxScale);
      octx.beginPath(); octx.arc(pW - 92 * sxScale, pH - 86 * syScale, 28 * sxScale, 0, Math.PI * 2); octx.stroke();
      octx.fillStyle = '#1e293b'; octx.font = `bold ${Math.round(16 * sxScale)}px Georgia, serif`;
      octx.fillText(nowYr, pW - 92 * sxScale, pH - 80 * syScale);
      return;
    }

    octx.drawImage(src, 0, 0, pW, pH);
    const minSide = Math.min(pW, pH);
    if (fType === 'parchment') {
      const bw = Math.max(10, Math.round(minSide * 0.026));
      octx.strokeStyle = '#d4a349'; octx.lineWidth = bw;
      octx.strokeRect(bw * 0.5, bw * 0.5, pW - bw, pH - bw);
      octx.strokeStyle = 'rgba(255, 248, 220, 0.55)'; octx.lineWidth = Math.max(1, Math.round(bw * 0.14));
      octx.strokeRect(bw + 4, bw + 4, pW - (bw + 4) * 2, pH - (bw + 4) * 2);
      const sr = Math.max(16, Math.round(minSide * 0.042));
      const sx = pW - bw - sr * 1.4, sy = pH - bw - sr * 1.4;
      octx.fillStyle = 'rgba(0,0,0,0.32)';
      octx.beginPath(); octx.arc(sx, sy + 2, sr * 1.04, 0, Math.PI * 2); octx.fill();
      octx.fillStyle = '#991b1b';
      octx.beginPath(); octx.arc(sx, sy, sr, 0, Math.PI * 2); octx.fill();
      octx.strokeStyle = '#fde68a'; octx.lineWidth = Math.max(1.2, sr * 0.08);
      octx.beginPath(); octx.arc(sx, sy, sr * 0.78, 0, Math.PI * 2); octx.stroke();
      octx.fillStyle = '#fef3c7'; octx.font = `bold ${Math.max(10, Math.round(sr * 0.48))}px Georgia, serif`;
      octx.textAlign = 'center'; octx.textBaseline = 'middle';
      octx.fillText(nowYr, sx, sy + 1);
    } else if (fType === 'frost') {
      const bw = Math.max(8, Math.round(minSide * 0.022));
      octx.strokeStyle = 'rgba(186, 230, 253, 0.88)'; octx.lineWidth = bw;
      octx.strokeRect(bw * 0.5, bw * 0.5, pW - bw, pH - bw);
      octx.strokeStyle = 'rgba(255, 255, 255, 0.65)'; octx.lineWidth = 1.5;
      octx.strokeRect(bw + 5, bw + 5, pW - (bw + 5) * 2, pH - (bw + 5) * 2);
      octx.fillStyle = 'rgba(240, 249, 255, 0.92)';
      octx.font = `italic ${Math.max(12, Math.round(minSide * 0.032))}px Georgia, serif`;
      octx.textAlign = 'right'; octx.textBaseline = 'alphabetic';
      octx.shadowColor = 'rgba(15, 23, 42, 0.65)'; octx.shadowBlur = 8;
      octx.fillText(`Winter ${nowYr}`, pW - bw - 16, pH - bw - 14);
      octx.shadowBlur = 0;
    } else if (fType === 'ny_gold') {
      const bw = Math.max(8, Math.round(minSide * 0.022));
      const barH = Math.max(48, Math.round(pH * 0.115));
      const fg = octx.createLinearGradient(0, pH - barH * 1.4, 0, pH);
      fg.addColorStop(0, 'rgba(6, 12, 28, 0)');
      fg.addColorStop(1, 'rgba(6, 12, 28, 0.82)');
      octx.fillStyle = fg;
      octx.fillRect(0, pH - barH * 1.4, pW, barH * 1.4);
      octx.strokeStyle = 'rgba(255, 209, 102, 0.90)';
      octx.lineWidth = Math.max(2, bw * 0.42);
      octx.strokeRect(bw * 0.7, bw * 0.7, pW - bw * 1.4, pH - bw * 1.4);
      octx.strokeStyle = 'rgba(255, 243, 196, 0.45)';
      octx.lineWidth = Math.max(1, bw * 0.14);
      octx.strokeRect(bw * 1.35, bw * 1.35, pW - bw * 2.7, pH - bw * 2.7);
      octx.fillStyle = '#FFE6A0';
      octx.font = `700 ${Math.max(14, Math.round(minSide * 0.036))}px Georgia, serif`;
      octx.textAlign = 'center';
      octx.textBaseline = 'middle';
      octx.fillText('HAPPY NEW YEAR 2027', pW * 0.5, pH - barH * 0.48);
      const sr = Math.max(15, Math.round(minSide * 0.038));
      const sx = pW - bw * 1.4 - sr * 1.35, sy = pH - barH * 0.50;
      octx.fillStyle = '#F59E0B';
      octx.beginPath(); octx.arc(sx, sy, sr, 0, Math.PI * 2); octx.fill();
      octx.strokeStyle = '#FFF7D6'; octx.lineWidth = Math.max(1.2, sr * 0.08);
      octx.beginPath(); octx.arc(sx, sy, sr * 0.78, 0, Math.PI * 2); octx.stroke();
      octx.fillStyle = '#0B1326'; octx.font = `bold ${Math.max(9, Math.round(sr * 0.46))}px Georgia, serif`;
      octx.fillText('2027', sx, sy + 1);
    } else if (fType === 'ny_dawn') {
      const bw = Math.max(7, Math.round(minSide * 0.020));
      const bg = octx.createLinearGradient(0, 0, pW, pH);
      bg.addColorStop(0, 'rgba(122, 227, 219, 0.85)');
      bg.addColorStop(0.5, 'rgba(255, 248, 231, 0.68)');
      bg.addColorStop(1, 'rgba(255, 174, 102, 0.88)');
      octx.strokeStyle = bg;
      octx.lineWidth = bw;
      octx.strokeRect(bw * 0.5, bw * 0.5, pW - bw, pH - bw);
      octx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      octx.lineWidth = 1.4;
      octx.strokeRect(bw + 4, bw + 4, pW - (bw + 4) * 2, pH - (bw + 4) * 2);
      octx.fillStyle = '#FFF8E7';
      octx.font = `italic ${Math.max(12, Math.round(minSide * 0.030))}px Georgia, serif`;
      octx.textAlign = 'right';
      octx.textBaseline = 'alphabetic';
      octx.shadowColor = 'rgba(8, 16, 36, 0.75)';
      octx.shadowBlur = 10;
      octx.fillText('Sunrise · 2027', pW - bw - 16, pH - bw - 14);
      octx.shadowBlur = 0;
    } else if (fType === 'ny_polaroid') {
      const pad = Math.max(12, Math.round(minSide * 0.036));
      const bot = Math.max(44, Math.round(pH * 0.14));
      octx.clearRect(0, 0, pW, pH);
      octx.fillStyle = '#F7F3E8';
      octx.fillRect(0, 0, pW, pH);
      octx.drawImage(src, pad, pad, pW - pad * 2, pH - pad - bot);
      octx.strokeStyle = 'rgba(15, 23, 42, 0.10)';
      octx.lineWidth = 1.5;
      octx.strokeRect(pad, pad, pW - pad * 2, pH - pad - bot);
      const stampD = new Date(Date.now() + virtualOffsetMs);
      const dateStr = `${stampD.getFullYear()}.${pad2(stampD.getMonth() + 1)}.${pad2(stampD.getDate())}`;
      octx.fillStyle = '#14213D';
      octx.font = `700 ${Math.max(13, Math.round(bot * 0.28))}px Georgia, serif`;
      octx.textAlign = 'left';
      octx.textBaseline = 'middle';
      octx.fillText('HAPPY NEW YEAR 2027', pad + 4, pH - bot * 0.48);
      octx.fillStyle = '#64748B';
      octx.font = `600 ${Math.max(11, Math.round(bot * 0.22))}px system-ui, "Apple SD Gothic Neo", sans-serif`;
      octx.textAlign = 'right';
      octx.fillText(dateStr, pW - pad - 4, pH - bot * 0.48);
    }
  }

  function formatPostcardDate(ts) {
    const d = new Date(ts || Date.now());
    return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`;
  }
  function triggerFileDownload(href, fname) {
    const link = document.createElement('a');
    link.download = fname; link.href = href; link.style.display = 'none';
    document.body.appendChild(link); link.click(); link.remove();
  }
  function updateSnapMetaLine() {
    const ml = $('snap-meta-line');
    if (!ml) return;
    const yr = new Date(Date.now() + virtualOffsetMs).getFullYear();
    const prefix = (snapActiveFrame === 'curtain12' || snapActiveFrame === 'curtain12_dense') ? '커튼콜 기념 카드' : '현재 장면';
    ml.textContent = `${prefix} · ${POSTCARD_LABELS[snapActiveFrame] || '기본 엽서'} · ${yr}`;
  }
  function renderSnapPreview() {
    const pv = $('snap-preview-canvas');
    if (!pv) return;
    renderPostcardToCanvas(pv, snapActiveFrame, true);
    $('snap-modal')?.querySelectorAll('.snap-frame-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.frame === snapActiveFrame);
    });
    updateSnapMetaLine();
  }
  async function refreshSnapGallery() {
    const grid = $('snap-gallery-grid');
    const tabGal = $('snap-tab-gallery');
    const items = await listPostcardsLocal();
    if (tabGal) tabGal.textContent = items.length > 0 ? `로컬 갤러리 (${items.length}/${POSTCARD_MAX_ITEMS})` : `로컬 갤러리 (0/${POSTCARD_MAX_ITEMS})`;
    const galFoot = $('snap-gallery-footnote');
    if (galFoot) galFoot.textContent = `현재 ${items.length} / ${POSTCARD_MAX_ITEMS}장 보관 (이 기기 전용 · 초과 시 오래된 항목 자동 정리)`;
    if (!grid) return;
    grid.textContent = '';
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'snap-empty';
      const isNyEmpty = document.body?.dataset?.season === 'ny2027';
      empty.textContent = isNyEmpty
        ? '아직 저장한 새해 엽서가 없어요. 만들기 탭에서 프레임을 골라 첫 장을 남겨 보세요.'
        : '아직 저장한 엽서가 없습니다. 만들기 탭에서 프레임을 골라 첫 크리스마스 엽서를 남겨 보세요.';
      grid.appendChild(empty);
      return;
    }
    items.forEach(item => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'snap-tile';
      const img = document.createElement('img');
      img.src = item.dataUrl;
      img.alt = `${item.label || '크리스마스 엽서'} (${formatPostcardDate(item.createdAt)})`;
      img.setAttribute('referrerpolicy', 'no-referrer');
      const cap = document.createElement('span');
      cap.className = 'snap-tile-cap';
      cap.textContent = `${item.label || '기본 엽서'} · ${formatPostcardDate(item.createdAt)}`;
      tile.append(img, cap);
      tile.addEventListener('click', () => openSnapLightbox(item));
      grid.appendChild(tile);
    });
  }
  function switchSnapTab(tabName) {
    const isGal = tabName === 'gallery';
    const tabC = $('snap-tab-create'), tabG = $('snap-tab-gallery');
    const viewC = $('snap-create-view'), viewG = $('snap-gallery-view');
    if (tabC) { tabC.classList.toggle('active', !isGal); tabC.setAttribute('aria-selected', String(!isGal)); }
    if (tabG) { tabG.classList.toggle('active', isGal); tabG.setAttribute('aria-selected', String(isGal)); }
    if (viewC) viewC.hidden = isGal;
    if (viewG) viewG.hidden = !isGal;
    if (isGal) refreshSnapGallery();
  }
  function openSnapLightbox(item) {
    const lb = $('snap-lightbox');
    const img = $('snap-lb-img');
    const meta = $('snap-lb-meta');
    if (!lb || !img || !item) return;
    snapActiveLightboxItem = item;
    img.src = item.dataUrl;
    if (meta) meta.textContent = `${item.label || '기본 엽서'} · ${formatPostcardDate(item.createdAt)}`;
    lb.classList.add('open');
  }
  function closeSnapLightbox() {
    const lb = $('snap-lightbox');
    if (lb) lb.classList.remove('open');
    snapActiveLightboxItem = null;
  }
  function openPostcardStudio(initialTab = 'create', initialFrame = 'none') {
    if (typeof closeAllModals === 'function') closeAllModals();
    snapSnapshotCanvas = captureLiveSceneSnapshot();
    const isNy = document.body?.dataset?.season === 'ny2027';
    const titleEl = $('snap-modal-title');
    if (titleEl) titleEl.textContent = isNy ? '2027 새해 엽서 보관함' : '엽서 보관함';
    const smEl = $('snap-modal');
    if (smEl) {
      smEl.querySelectorAll('.snap-frame-btn').forEach(b => {
        const f = b.dataset.frame;
        if (b.classList.contains('is-ny')) {
          b.hidden = !isNy;
        } else if (f === 'parchment' || f === 'frost') {
          b.hidden = isNy;
        }
      });
    }
    const cfBtn = $('snap-frame-curtain');
    if (cfBtn) cfBtn.hidden = isNy || !curtainCallReached;
    const cfdBtn = $('snap-frame-curtain-dense');
    if (cfdBtn) cfdBtn.hidden = isNy || !curtainCallReached;
    const framesBox = $('snap-modal')?.querySelector('.snap-frames');
    if (framesBox) framesBox.classList.toggle('has-curtain', Boolean(!isNy && curtainCallReached));
    const isInitMemorial = (initialFrame === 'curtain12' || initialFrame === 'curtain12_dense');
    const isInitNy = (initialFrame === 'ny_gold' || initialFrame === 'ny_dawn' || initialFrame === 'ny_polaroid');
    snapActiveFrame = (!isNy && isInitMemorial && curtainCallReached)
      ? initialFrame
      : (isNy && isInitNy)
        ? initialFrame
        : (isNy ? 'ny_gold' : (POSTCARD_LABELS[initialFrame] && !isInitMemorial && !isInitNy ? initialFrame : 'none'));
    const sm = $('snap-modal');
    if (sm) { sm.classList.add('open'); document.body.classList.add('modal-open'); }
    switchSnapTab(initialTab);
    renderSnapPreview();
    refreshSnapGallery();
  }
  function closePostcardStudio() {
    closeSnapLightbox();
    const sm = $('snap-modal');
    if (sm) sm.classList.remove('open');
    document.body.classList.remove('modal-open');
  }

  const _pcCta = $('postcard-cta-btn');
  function syncPostcardCtaOffset() {
    const dock = $('ui-wrap');
    if (!dock) return;
    const rect = dock.getBoundingClientRect();
    const dockFromBottom = rect.height > 0 ? Math.max(64, Math.round(window.innerHeight - rect.top)) : 108;
    document.documentElement.style.setProperty('--finale-dock-height', `${dockFromBottom}px`);
  }
  if (_pcCta) {
    _pcCta.addEventListener('click', e => {
      e.stopPropagation();
      _pcCta.classList.remove('show');
      if (curtainCallReached) openPostcardStudio('create', 'curtain12');
      else openPostcardStudio('create', 'none');
    });
    const _dockEl = $('ui-wrap');
    if (_dockEl && typeof ResizeObserver === 'function') {
      new ResizeObserver(syncPostcardCtaOffset).observe(_dockEl);
    }
    if (typeof MutationObserver === 'function') {
      new MutationObserver(syncPostcardCtaOffset).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    window.addEventListener('resize', syncPostcardCtaOffset, { passive: true });
    syncPostcardCtaOffset();
  }
  $('btn-snap').addEventListener('click', e => { e.stopPropagation(); if (_pcCta) _pcCta.classList.remove('show'); openPostcardStudio('create', 'none'); });
  $('snap-close').addEventListener('click', closePostcardStudio);
  if ($('snap-close-alt')) $('snap-close-alt').addEventListener('click', closePostcardStudio);
  if ($('snap-tab-create')) $('snap-tab-create').addEventListener('click', () => switchSnapTab('create'));
  if ($('snap-tab-gallery')) $('snap-tab-gallery').addEventListener('click', () => switchSnapTab('gallery'));
  $('snap-modal').querySelectorAll('.snap-frame-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const f = btn.dataset.frame;
      if ((f === 'curtain12' || f === 'curtain12_dense') && !curtainCallReached) return;
      snapActiveFrame = f;
      renderSnapPreview();
    });
  });
  if ($('snap-save-btn')) {
    $('snap-save-btn').addEventListener('click', async () => {
      try {
        const fType = ((snapActiveFrame === 'curtain12' || snapActiveFrame === 'curtain12_dense') && !curtainCallReached) ? 'none' : snapActiveFrame;
        const off = document.createElement('canvas');
        renderPostcardToCanvas(off, fType, false);
        const nowD = new Date(Date.now() + virtualOffsetMs);
        const yr = nowD.getFullYear();
        const stamp = `${yr}${pad2(nowD.getMonth() + 1)}${pad2(nowD.getDate())}`;
        const isNyPc = document.body?.dataset?.season === 'ny2027';
        const fname = isNyPc
          ? `HappyNewYear2027_Postcard_${stamp}_${fType}.png`
          : (fType === 'curtain12_dense'
              ? `Magic_Christmas_Dense_${yr}.png`
              : fType === 'curtain12'
                ? `Magic_Christmas_${yr}.png`
                : `Christmas_Postcard_${stamp}_${fType}.png`);
        const dataUrl = off.toDataURL('image/png');
        await savePostcardLocal({
          id: `pc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          createdAt: Date.now(),
          frame: fType,
          label: `${isNyPc ? '2027 ' : ''}${POSTCARD_LABELS[fType] || '기본 엽서'}`,
          fname,
          dataUrl,
          width: off.width,
          height: off.height
        });
        if (off.toBlob) {
          off.toBlob(async blob => {
            if (!blob) return;
            try {
              const file = new File([blob], fname, { type: 'image/png' });
              if (navigator.canShare?.({ files: [file] })) {
                await navigator.share({ files: [file], title: 'Christmas Living World 엽서' });
                return;
              }
            } catch (_) {}
            const url = URL.createObjectURL(blob);
            triggerFileDownload(url, fname);
            setTimeout(() => URL.revokeObjectURL(url), 4000);
          }, 'image/png');
        } else {
          triggerFileDownload(dataUrl, fname);
        }
        await refreshSnapGallery();
        showToast('엽서를 기기에 저장하고 로컬 갤러리에 보관했습니다.');
      } catch (_) {
        showToast('이미지 저장을 지원하지 않는 환경입니다.');
      }
    });
  }
  if ($('snap-lb-close')) $('snap-lb-close').addEventListener('click', closeSnapLightbox);
  if ($('snap-lightbox')) {
    $('snap-lightbox').addEventListener('click', e => { if (e.target.id === 'snap-lightbox') closeSnapLightbox(); });
    ['mousedown', 'touchstart'].forEach(ev => $('snap-lightbox').addEventListener(ev, e => e.stopPropagation(), { passive: true }));
  }
  if ($('snap-lb-dl')) $('snap-lb-dl').addEventListener('click', () => {
    if (!snapActiveLightboxItem) return;
    triggerFileDownload(snapActiveLightboxItem.dataUrl, snapActiveLightboxItem.fname || 'Christmas_Postcard.png');
    showToast('엽서를 기기에 다시 저장했습니다.');
  });
  if ($('snap-lb-del')) $('snap-lb-del').addEventListener('click', async () => {
    if (!snapActiveLightboxItem) return;
    await deletePostcardLocal(snapActiveLightboxItem.id);
    closeSnapLightbox();
    await refreshSnapGallery();
    showToast('로컬 갤러리에서 엽서를 삭제했습니다.');
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('snap-lightbox')?.classList.contains('open')) closeSnapLightbox();
  });

  $('btn-share').addEventListener('click', async e => {
    e.stopPropagation();
    const hashStr = wishList.length > 0 ? '#w=' + await encodeWishesCompact(wishList) : '';
    try { history.replaceState(null, '', hashStr || window.location.pathname + window.location.search); } catch (_) {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(window.location.href)
        .then(() => showToast(`🔗 마법 서신 링크를 복사했습니다. (${wishList.length}개)`))
        .catch(() => showToast('상단 주소창의 URL을 복사해 공유해 주세요.'));
    } else showToast('상단 주소창의 URL을 복사해 공유해 주세요.');
  });

   const sealMeta = Object.freeze({
    '#AE0001': { name: '황금 갈기 사자', desc: '🦁 황금 갈기 사자 — 진홍과 황금의 인장', textCol: '#740001', dark: '#740001', accent: '#EEBA30' },
    '#2A623D': { name: '은빛 뱀', desc: '🐍 은빛 뱀 — 초록과 은빛의 인장', textCol: '#1A472A', dark: '#1A472A', accent: '#E2E8F0' },
    '#223164': { name: '청동 날개 독수리', desc: '🦅 청동 날개 독수리 — 파랑과 청동의 인장', textCol: '#0F1D4A', dark: '#0F1D4A', accent: '#946B2D' },
    '#EEBA35': { name: '황금빛 오소리', desc: '🦡 황금빛 오소리 — 노랑과 검정의 인장', textCol: '#372E29', dark: '#372E29', accent: '#FFD25F' }
  });
  const legacyColMap = {
    '#ae0001': '#AE0001', '#ff2a55': '#AE0001',
    '#2a623d': '#2A623D', '#10b981': '#2A623D',
    '#222f5b': '#223164', '#00d4ff': '#223164',
    '#ecb939': '#EEBA35', '#ffd700': '#EEBA35'
  };
  const normSealCol = c => {
    if (!c) return '#AE0001';
    if (sealMeta[c]) return c;
    return legacyColMap[c] || legacyColMap[c.toLowerCase()] || '#AE0001';
  };
  selectedSealCol = '#AE0001';

  function updateWishBtnBadge() {
    setBtnVal('btn-wish', wishList.length > 0 ? `${wishList.length}개 등록` : '쓰기');
  }
  let isSharedWishView = false;
  (async () => {
    let loaded = [], isSharedLink = false;
    if (window.location.hash.startsWith('#w=')) {
      loaded = await decodeWishesCompact(window.location.hash.slice(3));
      isSharedLink = true;
      isSharedWishView = true;
    } else {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) loaded = JSON.parse(raw);
      } catch (_) {}
    }
    if (Array.isArray(loaded) && loaded.length > 0) {
      const seenWishLoadIds = new Set();
      loaded.slice(0, MAX_WISHES).forEach((item, idx) => {
        if (!Array.isArray(item) || !item[0]) return;
        const [text, sealCol, yOffset, phase, storedId, storedAuthor] = item;
        let id = (typeof storedId === 'string' && storedId.trim()) ? storedId.trim() : newWishId();
        if (seenWishLoadIds.has(id)) id = newWishId();
        seenWishLoadIds.add(id);
        const wObj = {
          id,
          text: clampWishText(text),
          sealCol: normSealCol(sealCol),
          author: typeof storedAuthor === 'string' ? storedAuthor.trim() : '',
          yOffset: Number.isFinite(Number(yOffset)) ? Number(yOffset) : (-110 + idx * 24),
          phase: Number.isFinite(Number(phase)) ? Number(phase) : (idx * 1.4),
          hitBox: null, currentAng: 0, delivering: isSharedLink
        };
        wishList.push(wObj);
        if (isSharedLink) {
          flyingLetters.push({ progress: idx * 0.08, col: wObj.sealCol, targetWish: wObj, trailPts: [] });
        }
      });
      updateWishBtnBadge();
      if (!isSharedLink) saveWishesLocal();
      if (isSharedLink) showToast(`💌 공유된 마법 서신 ${wishList.length}개를 전달합니다. (열람 전용)`);
      window.dispatchEvent(new CustomEvent('christmas:wishes-changed', {
        detail: { wishes: getWishSnapshot(), skipRemote: isSharedLink }
      }));
    }
  })();
  const wishModal = $('wish-modal'), wishInput = $('wish-input'), wishCharCountEl = $('wish-char-count');
  let wishInputComposing = false;
  function updateWishCharCounter() {
    if (!wishCharCountEl) return;
    const len = Array.from(String(wishInput.value || '')).length;
    wishCharCountEl.textContent = `${len} / ${MAX_WISH_LEN}`;
    wishCharCountEl.style.color = len >= MAX_WISH_LEN ? '#b91c1c' : (len >= MAX_WISH_LEN - 5 ? '#b45309' : '#78350f');
  }
  function enforceWishLength(notify) {
    const raw = String(wishInput.value || '');
    const clamped = clampWishLive(raw);
    if (clamped !== raw) {
      wishInput.value = clamped;
      if (notify) showToast(`✏️ 마법 서신은 최대 ${MAX_WISH_LEN}자까지 입력할 수 있습니다.`);
    }
    updateWishCharCounter();
  }
  $('seal-selector').querySelectorAll('.seal-opt').forEach(opt => {
    opt.addEventListener('click', () => {
      $('seal-selector').querySelectorAll('.seal-opt').forEach(o => {
        o.classList.remove('selected');
        o.setAttribute('aria-checked', 'false');
      });
      opt.classList.add('selected');
      opt.setAttribute('aria-checked', 'true');
      selectedSealCol = opt.dataset.col;
    });
  });
  wishInput.addEventListener('compositionstart', () => { wishInputComposing = true; });
  wishInput.addEventListener('compositionend', () => { wishInputComposing = false; enforceWishLength(true); });
  wishInput.addEventListener('input', () => {
    if (!wishInputComposing) enforceWishLength(true);
    else updateWishCharCounter();
    playChime(1800 + Math.random() * 400, 0.04, 0.015, 'triangle');
  });

  function closeWishModalWithEffect(isSealed) {
    wishModal.classList.add(isSealed ? 'fly-seal' : 'dust-out');
    setTimeout(() => { wishModal.classList.remove('open', 'fly-seal', 'dust-out'); document.body.classList.remove('modal-open'); try { window.scrollTo(0, 0); } catch (_) {} }, 420);
  }

  let wishSubmitBusy = false;
  async function addWishItem() {
    if (wishSubmitBusy) return;
    const sanitize = window.__XMAS_WISH_HELPERS__?.sanitizeWishContent || (s => clampWishText(String(s ?? '').normalize('NFC').replace(/[\x01-\x1F\x7F]/g, ' ').replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '').replace(/[\s\u00A0\u3000]+/g, ' ').trim()));
    const text = sanitize(wishInput.value);
    if (!text) return;
    wishSubmitBusy = true;
    try {
    const isSecretMatch = await verifyRtpSecret(text);
    if (isSecretMatch) {
      closeWishModalWithEffect(true);
      if (!rtpUnlocked) {
        rtpUnlocked = true;
        shapes.push(...secretShapes);
        try { localStorage.setItem(STORAGE_KEY + '_rtp', '1'); } catch (_) {}
      }
      shapeIdx = 4;
      applyTreeShape(shapeIdx);
      setBtnVal('btn-tree', getShapeLabel(shapeIdx));
      addFirework(W * 0.5, H * 0.4);
      playFantasyBell([523.25, 659.25, 783.99, 1046.5], 0.08, 1.5, 0.095);
      showToast('🪄 비밀 주문이 발동되었습니다. 8개의 비밀 트리를 해금했습니다.');
      saveWishesLocal();
      return;
    }
    const blockReason = window.__XMAS_ROOM_STATE__?.getBlockReason?.();
    if (blockReason) {
      showToast(blockReason);
      return;
    }
    if (wishList.length >= MAX_WISHES) { showToast(`✨ 마법 서신은 최대 ${MAX_WISHES}개까지 등록할 수 있습니다.`); return; }
    const idx = wishList.length;
    const safeSeal = normSealCol(selectedSealCol);
    let wishAuthor = '';
    try { wishAuthor = String(window.__XMAS_ROOM_STATE__?.getMyNickname?.() || localStorage.getItem('xmas_public_nickname_v482') || '').trim(); } catch (_) {}
    const wishObj = { id: newWishId(), text, sealCol: safeSeal, author: wishAuthor, yOffset: -115 + ((idx * 38) % 230), phase: idx * 1.4, hitBox: null, currentAng: 0, delivering: true };
    wishList.push(wishObj);
    commitWishChange();
    closeWishModalWithEffect(true);
    const isCarouselSend = (shapeIdx === CAROUSEL_SHAPE_IDX && finaleTimer <= 0);
    flyingLetters.push({ progress: 0, col: safeSeal, targetWish: wishObj, trailPts: [], isCarouselFlight: isCarouselSend });
    if (isCarouselSend) {
      playFantasyBell([523.25, 659.25, 783.99, 987.77], 0.06, 1.35, 0.065);
      carouselComets.push({
        x: W * (Math.random() < 0.5 ? 0.06 : 0.94),
        y: -18,
        vx: (Math.random() < 0.5 ? 1 : -1) * (270 + Math.random() * 90),
        vy: 145 + Math.random() * 40,
        life: 0,
        maxLife: 1.75,
        tailLen: 0.46,
        hue: selectedSealCol === '#223164' ? 'ice' : (selectedSealCol === '#AE0001' ? 'rose' : 'gold'),
        sz: 1.35
      });
      if (carouselInstance && typeof carouselInstance.focusLetterById === 'function') {
        carouselInstance.focusLetterById(wishObj.id, true);
      }
    } else {
      playChime(659.25, 0.55, 0.1);
    }
    const meta = sealMeta[selectedSealCol] || sealMeta['#AE0001'];
    if (finaleTimer > 0) {
      const elapsed = getFinaleDuration() - finaleTimer;
      const wCap = isHiddenFinaleActive() ? (160.0 + getHiddenShift()) : 185.0;
      if (elapsed >= 120.0 && elapsed < wCap) {
        spawnTextFirework(text, selectedSealCol);
        showToast(`🎆 '${text}' 소원을 3막 불꽃 글씨로 표현합니다.`);
      } else if (elapsed < 120.0) {
        buildFinaleWishQueue();
        finaleNextWishAt = Math.min(wCap - 2.0, Math.max(120.0, 120.0 + Math.random() * 3.0));
        showToast(`💌 '${text}' 소원을 저장했습니다. 3막에 불꽃 글씨로 표시됩니다.`);
      } else {
        showToast(`💌 '${text}' 소원을 저장했습니다. 다음 피날레의 3막에 표시됩니다.`);
      }
    } else if (!isCarouselSend) {
      showToast(`📜 ${meta.name}을 소환해 마법 서신을 띄웠습니다.`);
    }
    } finally {
      wishSubmitBusy = false;
    }
  }

 $('btn-wish').addEventListener('click', e => {
    e.stopPropagation(); closeAllModals(); wishInput.value = '';
    updateWishCharCounter();
    $('wish-count-label').textContent = `${wishList.length} / ${MAX_WISHES}`;
    wishModal.classList.add('open'); document.body.classList.add('modal-open');
    if (window.innerWidth > 1024) wishInput.focus();
  });
  wishInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !wishInputComposing && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      addWishItem();
    }
  });
  $('wish-save').addEventListener('click', addWishItem);
  let wishClearArmedUntil = 0, wishClearTimer = null;
  $('wish-clear').addEventListener('click', () => {
    if (wishList.length === 0) { showToast('삭제할 마법 서신이 없습니다.'); return; }
    const btn = $('wish-clear');
    if (Date.now() > wishClearArmedUntil) {
      wishClearArmedUntil = Date.now() + 3500;
      btn.textContent = '정말 삭제?';
      clearTimeout(wishClearTimer);
      wishClearTimer = setTimeout(() => { btn.textContent = '초기화'; wishClearArmedUntil = 0; }, 3500);
      return;
    }
    clearTimeout(wishClearTimer); wishClearArmedUntil = 0; btn.textContent = '초기화';
    wishList.length = 0; commitWishChange();
    closeWishModalWithEffect(false); showToast('트리의 마법 서신을 모두 삭제했습니다.');
  });
  $('wish-close').addEventListener('click', () => closeWishModalWithEffect(false));

  function findHitWishRibbon(cx, cy) {
    for (let i = wishList.length - 1; i >= 0; i--) {
      const hb = wishList[i].hitBox;
      if (hb && cx >= hb.x - 10 && cx <= hb.x + hb.w + 10 && cy >= hb.y - 10 && cy <= hb.y + hb.h + 10) return wishList[i];
    }
    return null;
  }

  function clearLongPress() {
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
  }

  function handlePointerDown(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    ensureAudio();
    downX = lx = x; downY = y; downTime = performance.now(); dragMoved = false;
    clearLongPress();
    const hitW = findHitWishRibbon(x, y);
    if (hitW) {
      draggedWish = hitW; isDraggingCanvas = false;
      longPressTimer = setTimeout(() => {
        if (!dragMoved && draggedWish === hitW) {
          const idx = wishList.indexOf(hitW);
          if (idx !== -1) {
            wishList.splice(idx, 1);
            commitWishChange();
            playChime(440, 0.35, 0.08);
            showToast(`🗑️ '${hitW.text}' 마법 서신을 삭제했습니다.`);
          }
          draggedWish = null;
        }
      }, 650);
      return;
    }
    if (!hideOrnaments && shapeIdx !== CAROUSEL_SHAPE_IDX) {
      for (let i = userOrnaments.length - 1; i >= 0; i--) {
        const uo = userOrnaments[i];
        if (uo.sr > 0 && Math.hypot(x - uo.sx, y - uo.sy) <= uo.sr) {
          draggedOrnament = uo; isDraggingCanvas = false;
          longPressTimer = setTimeout(() => {
            if (!dragMoved && draggedOrnament === uo) {
              const idx = userOrnaments.indexOf(uo);
              if (idx !== -1) {
                userOrnaments.splice(idx, 1);
                playChime(440, 0.3, 0.07);
                showToast('🗑️ 선택한 트리 장식을 삭제했습니다.');
              }
              draggedOrnament = null;
            }
          }, 650);
          return;
        }
      }
    }
    isDraggingCanvas = true; velY = 0;
  }

  function handlePointerMove(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (hasMouse && Math.hypot(x - mouseX, y - mouseY) > 2 && cursorDust.length < 140) {
      cursorDust.push({ x, y, vx: (Math.random() - 0.5) * 26, vy: 12 + Math.random() * 24, al: 1, sz: 3.5 + Math.random() * 2.5, col: Math.random() < 0.7 ? '#ffd700' : '#38bdf8' });
    }
    mouseX = x; mouseY = y; hasMouse = true;
    if (_r9Active()) {
      _r9St.px += (((x / Math.max(1, W)) - 0.5) * 2 - _r9St.px) * 0.14;
      _r9St.py += (((y / Math.max(1, H)) - 0.5) * 2 - _r9St.py) * 0.14;
      return;
    }
    snowSprites.forEach(sp => { if (sp.sx > 0 && Math.hypot(x - sp.sx, y - sp.sy) < 55) sp.hideT = 2.5; });
    if (Math.random() < 0.65) {
      let touchedTree = false;
      for (let i = 0; i < pts.length; i += 3) {
        const pt = pts[i];
        if (pt.type === 'orn' && pt.sc > 0 && Math.hypot(pt.px - x, pt.py - y) < 34) {
          pt.ripple = 1.0; touchedTree = true;
        }
      }
      if (touchedTree && Math.random() < 0.14) playPentaChime(0.024);
    }

    if (draggedWish) {
      if (Math.hypot(x - downX, y - downY) >= 6) { dragMoved = true; clearLongPress(); }
      if (dragMoved) {
        draggedWish.yOffset = Math.max(-155, Math.min(155, (y - H * 0.5 + 30)));
        const normY = Math.max(0.15, Math.min(0.95, (draggedWish.yOffset + treeH * 0.5) / treeH));
        const rx = shapeIdx === 3 ? 135 : (normY * maxR + 24);
        const stepAng = (x - lx) / Math.max(85, rx * 1.15);
        const curFrontAng = draggedWish.currentAng + rotY;
        const clampedFront = Math.max(-1.05, Math.min(1.05, curFrontAng + stepAng));
        draggedWish.phase += (clampedFront - curFrontAng);
      }
      lx = x; return;
    }
    if (draggedOrnament) {
      if (Math.hypot(x - downX, y - downY) >= 4) { dragMoved = true; clearLongPress(); }
      if (dragMoved) {
        let bestPt = null, bestDist = 115;
        for (let i = 0; i < pts.length; i++) {
          const pt = pts[i];
          if (pt.type === 'leaf' && pt.sc > 0 && pt.pz <= treeCenterZ + 35) {
            const d = Math.hypot(pt.px - x, pt.py - y);
            if (d < bestDist) { bestDist = d; bestPt = pt; }
          }
        }
        if (bestPt) draggedOrnament.anchor = bestPt;
      }
      lx = x; return;
    }
    if (!isDraggingCanvas) return;
    const dx = x - lx;
    if (Math.hypot(x - downX, y - downY) >= 5) dragMoved = true;
    velY = dx * 0.4; rotY += dx * 0.008;
    if (Math.abs(dx) > 15) {
      if (isSnowGlobe) { triggerSnowGlobeShake(Math.min(1.2, Math.abs(dx) * 0.015)); if (Math.random() < 0.16) playSnowWhoosh(); }
      else if (finaleTimer <= 0 && snowAccum > 0.05) {
        targetSnowAccum = Math.max(0, targetSnowAccum - Math.abs(dx) * 0.002);
        if (targetSnowAccum <= 0.22 && currentSecLeft <= 300 && currentSecLeft > 0) userShookSnowInPreShow = true;
      }
    }
    lx = x;
  }

  function handlePointerUp(x, y) {
    clearLongPress();
    const isClick = !dragMoved && (performance.now() - downTime < 300);
    if (draggedWish) {
      if (!isClick) {
        playChime(1046.5, 0.3, 0.06);
        showToast('✨ 마법 서신의 위치를 정돈했습니다.');
          commitWishChange();
      } else {
        if (!draggedWish.delivering) {
          draggedWish.delivering = true;
          flyingLetters.push({ progress: 0.15, col: draggedWish.sealCol, targetWish: draggedWish, trailPts: [] });
        }
        playFantasyBell([659.25, 987.77], 0.08, 0.9, 0.075);
        const meta = sealMeta[normSealCol(draggedWish.sealCol)] || sealMeta['#AE0001'];
        showToast(`✨ ${meta.name}이 '${draggedWish.text}' 서신을 다시 수호합니다.`);
	}
      draggedWish = null; isDraggingCanvas = false; return;
    }
    if (isDraggingCanvas && isClick && Number.isFinite(x) && Number.isFinite(y)) {
      if (_r9Active()) {
        const hit = _r9Hits.find(h => Math.hypot(x - h.x, y - h.y) <= h.r);
        if (hit) {
          if (hit.id === 'book') {
            _r9St.bookPulse = 1.0;
            playFantasyBell([523.25, 659.25], 0.05, 0.7, 0.06);
            _r9Panel.toggleOpen(true);
          } else if (hit.id === 'cat') {
            _r9St.catPurrT = 1.0;
            playFantasyBell([392.0, 493.88], 0.08, 0.9, 0.05);
          } else if (hit.id === 'lamp') {
            _r9St.lampBright = !_r9St.lampBright;
            playChime(_r9St.lampBright ? 784 : 494, 0.18, 0.04);
          } else if (hit.id === 'mugL') {
            _r9St.mugBurstL = 1.0;
          } else if (hit.id === 'mugR') {
            _r9St.mugBurstR = 1.0;
          }
        }
        isDraggingCanvas = false;
        return;
      }
      const publicHit = findPublicLetterHit(x, y);
      if (publicHit) { openPublicLetter(publicHit); isDraggingCanvas = false; return; }
    }
    if (draggedOrnament) {
      if (dragMoved) {
        playChime(880, 0.25, 0.06);
        showToast('✨ 트리 장식 위치를 옮겼습니다!');
      } else {
        draggedOrnament.scalePop = 0.55;
        playChime(1046.5, 0.22, 0.05);
      }
      draggedOrnament = null;
      isDraggingCanvas = false;
      return;
    }

    if (isDraggingCanvas && isClick && Number.isFinite(x) && Number.isFinite(y)) {
      const now = performance.now();
      if (now - lastClickTime > 120) {
        lastClickTime = now;

        const caughtIdx = parachutes.findIndex(pc => Math.hypot(x - (pc.x + Math.sin(pc.phase) * 14), y - pc.y) <= 36);
        if (caughtIdx !== -1) {
          const pc = parachutes.splice(caughtIdx, 1)[0];
          addFirework(pc.x, pc.y);
          playFantasyBell([523.25, 659.25, 783.99, 1046.5], 0.08, 1.4, 0.09);
          if (!hiddenAuroraUnlocked) {
            hiddenAuroraUnlocked = true;
            themes.push({ colors: ['#34d399', '#a7f3d0', '#38bdf8', '#fde047', '#ffffff'], glow: 'rgba(52,211,153,0.24)', wGlow: 'rgba(16,185,129,0.18)' });
          }
          themeIdx = themes.length - 1;
          showToast('🎁 산타의 선물을 잡아 [히든 오로라 빛]을 해금했습니다.');
          isDraggingCanvas = false; return;
        }

        if (snowAccum >= 0.72) {
          const spIdx = snowSprites.findIndex(sp => sp.sx > 0 && Math.hypot(x - sp.sx, y - sp.sy) <= 36);
          if (spIdx !== -1) {
            const sp = snowSprites[spIdx];
            foundSprites.add(spIdx);
            addFirework(sp.sx, sp.sy);
            playFantasyBell([783.99, 1046.5], 0.07, 0.8, 0.08);
            if (foundSprites.size >= 4) {
              foundSprites.clear();
              korokPartyTimer = 6.0;
              goldenOrb.glowBoost = 6.0;
              showToast('🌱 숲의 눈 정령 4마리를 모두 찾아 황금 별빛을 받았습니다.');
            } else {
              showToast(`❄️ 눈 정령을 찾았습니다. (${foundSprites.size}/4)`);
            }
            isDraggingCanvas = false; return;
          }
        }
        const hitSecret = (shapeIdx >= 4) ? (
          secretPropHits.find(h => Math.hypot(x - h.x, y - h.y) <= h.r) ||
          ((secretPropHit.r > 0 && Math.hypot(x - secretPropHit.x, y - secretPropHit.y) <= secretPropHit.r) ? secretPropHit : null)
        ) : null;
        if (hitSecret) {
          addFirework(hitSecret.x, hitSecret.y, 'pistil');
          const m = hitSecret.mode;
          if (m === 4) {
            let _s9 = 0;
            if (hitSecret.isOwl) {
              _s9 = 3;
              snowOwlFlutterT = 1.0;
              playFantasyBell([659.25, 880, 1046.5, 1318.5], 0.07, 1.2, 0.085);
              showToast('🦉 눈부엉이가 대연회장의 축복을 전합니다.');
            } else if (typeof hitSecret.houseIdx === 'number') {
              const _m9 = [1, 2, 4, 5];
              _s9 = _m9[hitSecret.houseIdx] || 0;
              castleActiveHouse = hitSecret.houseIdx;
              castleTourT = 1.0;
              playFantasyBell([523.25, 659.25, 783.99, 1046.5], 0.07, 1.2, 0.085);
              showToast(`🏰 ${hitSecret.houseName} 가문과 수호 전령이 화답합니다.`);
            } else {
              castleActiveHouse = -1;
              castleTourT = 1.0;
              playFantasyBell([493.88, 659.25, 987.77, 1318.5], 0.08, 1.3, 0.085);
              showToast('🏰 대연회장의 촛불들이 한층 밝게 타오릅니다.');
            }
            if (rtpUnlocked && _s9 > 0 && feedR9(_s9)) {
              shapeIdx = _r9Id;
              applyTreeShape(_r9Id);
              setBtnVal('btn-tree', getShapeLabel(_r9Id));
              playFantasyBell([523.25, 659.25, 783.99, 987.77, 1046.5], 0.08, 1.6, 0.085);
              showToast(`✨ ${getR9Title()}`);
            }
          } else if (m === 5) {
            bellWave = 1.0; playEmileBell(true);
            frostMandala.push({ x: hitSecret.x, y: hitSecret.y + 85, r: 10, maxR: 115, al: 1.0 });
            showToast('🗿 모아이 석상의 고대 공명이 단풍눈숲에 울립니다.');
          } else if (m === 6) {
            ukeStrumT = 1.0;
            playUkuleleChord();
            for (let k = 0; k < 5; k++) musicNotesFx.push({ x: hitSecret.x + (Math.random() - 0.5) * 28, y: hitSecret.y - 10, vx: (Math.random() - 0.5) * 34, vy: -52 - Math.random() * 28, al: 1.0, sym: k % 2 === 0 ? '♪' : '♫', col: '#FEF4AF' });
            showToast('🌕 보름달숲 아래 우쿨렐레 선율이 울려 퍼집니다.');
          } else if (m === 7) {
            spiritGlowT = 1.0; goldenOrb.glowBoost = 3.2;
            playFantasyBell([523.25, 659.25, 783.99, 987.77, 1174.66], 0.07, 1.4, 0.085);
            showToast('🦌 행운의 노루가 따스한 금빛 물결을 피웁니다.');
          } else if (m === 8) {
            beeHopT = 1.0; playBeeChime();
            for (let k = 0; k < 6; k++) musicNotesFx.push({ x: hitSecret.x + (Math.random() - 0.5) * 44, y: hitSecret.y - 18, vx: (Math.random() - 0.5) * 42, vy: -42 - Math.random() * 28, al: 1.0, sym: k % 2 === 0 ? '✦' : '♪', col: '#fde68a' });
            showToast('🐝 꿈꾸는 꿀벌이 달콤한 황금 가루를 흩날립니다.');
          } else if (m === 9) {
            coffeeSwirlT = 1.0; playIceClink();
            for (let k = 0; k < 7 && cursorDust.length < 180; k++) cursorDust.push({ x: hitSecret.x + (Math.random() - 0.5) * 56, y: hitSecret.y - 24, vx: (Math.random() - 0.5) * 68, vy: -40 - Math.random() * 48, al: 0.92, sz: 3.4, col: k % 2 === 0 ? '#ffffff' : '#fcd34d' });
            showToast('🧋 딸그랑! 시원한 아아 얼음이 춤춥니다.');
          } else if (m === 10) {
            knightBurstT = 1.0;
            playFantasyBell([523.25, 659.25, 783.99, 1046.5], 0.06, 1.2, 0.09);
            showToast('⚽ 럭키 세븐! 7개의 별빛이 스타디움을 밝힙니다.');
          } else if (m === 11) {
            lpPlaying = !lpPlaying;
            playVinylChord(lpPlaying);
            showToast(lpPlaying ? '💿 LP Player 재생을 시작합니다.' : '⏸ LP Player를 잠시 멈췄습니다.');
          }
          isDraggingCanvas = false; return;
        }
        if (decoIdx > 0 && decoModes[decoIdx].kind >= 0) {
          if (shapeIdx === CAROUSEL_SHAPE_IDX) {
            showToast('🎠 회전목마 트리에서는 하단 장식을 사용하지 않습니다.');
          } else {
            const activeDeco = decoModes[decoIdx];
            let bestPt = null, bestDist = 65;
            pts.forEach(pt => { if (pt.type === 'leaf' && pt.sc > 0 && pt.pz <= treeCenterZ + 25) { const d = Math.hypot(pt.px - x, pt.py - y); if (d < bestDist) { bestDist = d; bestPt = pt; } } });
            if (bestPt) {
              if (userOrnaments.length >= 80) userOrnaments.shift();
              userOrnaments.push({ anchor: bestPt, kind: activeDeco.kind, col: activeDeco.col, scalePop: 0.15, phase: Math.random() * 6 });
              addFirework(x, y); playChime(783.99, 0.35, 0.08);
            } else showToast('🎄 트리 나뭇잎을 터치해 장식을 달아 주세요.');
          }

        } else if (sleighHit.r > 0 && Math.hypot(x - sleighHit.x, y - sleighHit.y) <= sleighHit.r) {
          parachutes.push({ x: sleighHit.x, y: sleighHit.y + 12, vy: 55, phase: 0 });
          playChime(880, 0.4, 0.08); showToast('🎅 산타 썰매에서 낙하산 선물이 내려옵니다.');
        } else if (shapeIdx < 4 && shapeIdx !== 3 && ((trainHit.r > 0 && Math.hypot(x - trainHit.x, y - trainHit.y) <= trainHit.r) || trainCarHits.some(c => Math.hypot(x - c.x, y - c.y) <= c.r))) {
          const whistlePt = trainHit.r > 0 ? trainHit : (trainCarHits[0] || { x, y });
          trainBoost = 2.6; addFirework(whistlePt.x, whistlePt.y - 12); playTrainWhistle();
          showToast('🚂 크리스마스 특급 열차가 기적을 울립니다.');
        } else if (shapeIdx < 4 && shapeIdx !== 3 && snowman.grow > 0.7 && snowman.sr > 0 && Math.hypot(x - snowman.sx, y - snowman.sy) <= snowman.sr) {
          snowman.waveT = 1.0;
          popups.push({ x: snowman.sx, y: snowman.sy - 24, vy: -42, al: 1.1, kind: 0 });
          playChime(987.77, 0.35, 0.08);
          showToast('⛄ 눈사람이 나뭇가지 팔을 흔듭니다.');
        } else if (shapeIdx < 4 && shapeIdx !== 3 && friends.some(fr => {
          if (fr.sr > 0 && Math.hypot(x - fr.sx, y - fr.sy) <= fr.sr) {
            fr.hopT = 1.0; popups.push({ x: fr.sx, y: fr.sy - 16, vy: -40, al: 1.1, kind: 1 });
            playChime(880, 0.35, 0.08); showToast(fr.msg); return true;
          }
          return false;
        })) {

        } else if (shapeIdx !== CAROUSEL_SHAPE_IDX && stageWingHits.some(sw => Math.hypot(x - sw.x, y - sw.y) < sw.r)) {
          playPentaChime(0.05);
          for (let k = 0; k < 14; k++) cursorDust.push({ x, y, vx: (Math.random() - 0.5) * 140, vy: (Math.random() - 0.5) * 140, al: 1, sz: 4, col: '#fde68a' });
          showToast('🏮 가로등이 따뜻한 빛을 밝힙니다.');
        } else if (shapeIdx <= 4 && shapeIdx !== 3 && gifts.some(g => {
          if (x >= g.sx - 8 && x <= g.sx + g.sw + 8 && y >= g.sy - 8 && y <= g.sy + g.sh + 8) {
            g.openT = 1.0; g.opened = true; addFirework(g.sx + g.sw * 0.5, g.sy);
            popups.push({ x: g.sx + g.sw * 0.5, y: g.sy - 12, vy: -45, al: 1.2, kind: g.kind });
            playChime(659.25, 0.5, 0.09); showToast(g.msg); return true;
          }
          return false;
        })) {

        } else if (shapeIdx === CAROUSEL_SHAPE_IDX && cam3DActive) {
          if (camViewIdx === 1) {
            olafHopVel = 115;
            carouselLanternPulse = 1.0;
            spawnCarouselRingBurst(x, Math.min(y, H * 0.56), '#fde68a');
            playFantasyBell([587.33, 739.99, 880, 1174.66], 0.05, 0.8, 0.075);
            showToast('🏮 색동 등불이 차례로 켜지며 눈사람이 깡충 뜁니다.');
          } else if (camViewIdx === 2) {
            spawnCarouselRingBurst(x, y, '#f9a8d4');
            spawnCarouselNoteBurst(x, y, 7);
            addFirework(x, Math.min(y, H * 0.55));
            playFantasyBell([783.99, 987.77, 1174.66, 1567.98], 0.05, 0.9, 0.075);
            showToast('🎀 별빛 리본과 함께 지붕 별빛 링 폭죽이 터집니다.');
          } else if (camViewIdx === 3) {
            carouselSpinBoost = Math.min(2.6, carouselSpinBoost + 1.35);
            spawnCarouselNoteBurst(x, y, 9);
            playFantasyBell([523.25, 659.25, 783.99, 1046.5, 1318.5], 0.045, 1.05, 0.085);
            showToast('🎠 오르골 종소리와 함께 회전목마가 힘차게 달립니다.');
          }
        } else if (shapeIdx === CAROUSEL_SHAPE_IDX && !cam3DActive && y < H * 0.72) {
          spawnCarouselRingBurst(x, y, '#fde68a');
          addFirework(x, Math.min(y, H * 0.58));
          playFantasyBell([659.25, 880, 1046.5], 0.05, 0.8, 0.065);
        } else if (cam3DActive && camViewIdx === 2) {
          const dropX = Math.max(48, Math.min(W - 48, x));
          const dropY = Math.min(H * 0.36, Math.max(H * 0.12, y * 0.42));
          parachutes.push({ x: dropX, y: dropY, vy: 56, phase: Math.random() * 6.28 });
          playChime(880, 0.38, 0.08);
          showToast('🎅 산타 썰매에서 낙하산 선물이 내려옵니다.');
        } else {
          const hitTree = pts.some(pt => pt.sc > 0 && pt.pz <= treeCenterZ + 35 && Math.hypot(pt.px - x, pt.py - y) < 28);
          if (hitTree) {
            const nowTap = performance.now();
            if ((nowTap - lastTreeTapTime) < 380 && Math.hypot(x - lastTreeTapX, y - lastTreeTapY) < 60) {
              lastTreeTapTime = 0;
              treeMorphDiscovered = true;
              triggerMorph(x, y);
            } else {
              lastTreeTapTime = nowTap; lastTreeTapX = x; lastTreeTapY = y;
              windBoost = Math.max(windBoost, 0.35);
              for (let k = 0; k < 14; k++) cursorDust.push({ x, y, vx: (Math.random() - 0.5) * 145, vy: -30 - Math.random() * 115, al: 1, sz: 3.8 + Math.random() * 2, col: k % 2 ? '#fef08a' : '#fffbeb' });
              playPentaChime(0.05);
              if (!treeMorphDiscovered && treeHintCount < 2) {
                treeHintCount++;
                showToast(treeHintCount === 1 ? '✨ 트리를 한 번 더 빠르게 톡톡! 모양이 바뀝니다.' : '💡 더블 탭으로 다른 트리로 변신할 수 있어요.');
              }
            }
          }
          else if (cam3DActive && camViewIdx === 1) {
            olafHopVel = 115;
            for (let k = 0; k < 16; k++) cursorDust.push({ x, y, vx: (Math.random() - 0.5) * 160, vy: -40 - Math.random() * 110, al: 1, sz: 4.5, col: '#e0f2fe' });
            playChime(1046.5, 0.35, 0.07);
            showToast('⛄ 눈사람이 깡충 뛰었습니다.');
          } else {
            if (finaleTimer > 0 && shapeIdx < 4 && shapeIdx !== 3 && snowman.grow > 0.5 && snowman.sr > 0 && Math.hypot(x - snowman.sx, y - snowman.sy) <= snowman.sr * 1.15) {
              snowman.waveT = 1.0; snowman.hatPop = 0.85;
              popups.push({ x: snowman.sx, y: snowman.sy - 26, vy: -46, al: 1.1, kind: 0 });
              playChime(1046.5, 0.32, 0.08); triggerHaptic(18);
            } else if (finaleTimer > 0 && shapeIdx < 4 && shapeIdx !== 3 && friends.some(fr => {
              if (fr.sr > 0 && Math.hypot(x - fr.sx, y - fr.sy) <= fr.sr * 1.15) {
                fr.hopT = 1.0; fr.wobble = 1.0;
                popups.push({ x: fr.sx, y: fr.sy - 18, vy: -42, al: 1.1, kind: 1 });
                playChime(987.77, 0.30, 0.08); triggerHaptic(18);
                return true;
              }
              return false;
            })) {

            } else if (finaleTimer > 0 && y < H * 0.65) {
              const types = ['peony', 'chrys', 'ring', 'crossette'];
              launchRocket(W * 0.5 + (x - W * 0.5) * 0.3, x, y, types[Math.floor(Math.random() * types.length)]);
            } else {
              lumosOrbs.push({ x, y, al: 1.0, r: 8 });
              if (snowAccum > 0.25 && y > H * 0.55) frostMandala.push({ x, y, r: 6, maxR: 38 + snowAccum * 42, al: 0.95 });
              playPentaChime(0.045);
            }
          }
        }
      }
    }
    isDraggingCanvas = false;
  }

  canvas.addEventListener('mousedown', e => handlePointerDown(e.clientX, e.clientY));
  window.addEventListener('mousemove', e => handlePointerMove(e.clientX, e.clientY));
  window.addEventListener('mouseup', e => handlePointerUp(e.clientX, e.clientY));
  canvas.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      clearLongPress(); isDraggingCanvas = false; draggedWish = null; draggedOrnament = null;
      pinchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    } else if (e.touches.length === 1) {
      pinchDist = 0; handlePointerDown(e.touches[0].clientX, e.touches[0].clientY);
    }
  }, { passive: true });
  const isInteractiveOverlayTarget = target => Boolean(target && typeof target.closest === 'function' && target.closest('#room-panel, #admin-modal, .parchment-modal, #presence-popover, #c3d-carousel-root .c3d-tier-carousel__modal'));
  window.addEventListener('touchmove', e => {
    if (isInteractiveOverlayTarget(e.target)) return;
    if (e.touches.length === 2 && pinchDist > 0) {
      const nd = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      lastUserActivityT = performance.now();
      const minZ = cam3DActive ? 420 : 360, maxZ = cam3DActive ? 960 : 1150;
      targetZoom = Math.max(minZ, Math.min(maxZ, targetZoom - (nd - pinchDist) * 1.4));
      pinchDist = nd;
    } else if (e.touches.length === 1 && pinchDist === 0) {
      handlePointerMove(e.touches[0].clientX, e.touches[0].clientY);
    }
  }, { passive: true });
  window.addEventListener('touchend', e => {
    if (isInteractiveOverlayTarget(e.target)) { pinchDist = 0; isDraggingCanvas = false; return; }
    if (e.touches.length < 2) pinchDist = 0;
    const t = e.changedTouches[0];
    if (e.touches.length === 0) handlePointerUp(t?.clientX, t?.clientY);
  });
  window.addEventListener('wheel', e => {
    if (isInteractiveOverlayTarget(e.target)) return;
    lastUserActivityT = performance.now();
    const minZ = cam3DActive ? 420 : 360, maxZ = cam3DActive ? 960 : 1150;
    targetZoom = Math.max(minZ, Math.min(maxZ, targetZoom + e.deltaY * 0.45));
  }, { passive: true });
  window.addEventListener('pointermove', () => { lastUserActivityT = performance.now(); }, { passive: true });
  window.addEventListener('pointerdown', () => { lastUserActivityT = performance.now(); }, { passive: true });
  function projRaw(x, y, z, cosR, sinR) {
    if (cam3DActive) {
      const dx = x - cam3D.x, dy = y - cam3D.y, dz = z - cam3D.z;
      const cosY = Math.cos(cam3D.yaw), sinY = Math.sin(cam3D.yaw);
      const tx = dx * cosY - dz * sinY;
      const tz0 = dx * sinY + dz * cosY;
      const cosP = Math.cos(cam3D.pitch), sinP = Math.sin(cam3D.pitch);
      const ty = dy * cosP - tz0 * sinP;
      const tz = dy * sinP + tz0 * cosP;
      if (tz < 24) return { x: W * 0.5, y: H * 0.5, z: tz, sc: -1 };
      const effZoom = Math.max(420, Math.min(960, zoom));
      const sc = effZoom / tz;
      return { x: W * 0.5 + tx * sc, y: H * 0.5 + ty * sc, z: tz, sc };
    }
    const rx = x * cosR - z * sinR, rz0 = x * sinR + z * cosR;
    const cosP = Math.cos(camPitch), sinP = Math.sin(camPitch);
    const ry = y * cosP - rz0 * sinP;
    const rz = y * sinP + rz0 * cosP + camZOffset;
    const denom = zoom + rz + 330;
    if (denom < 35) return { x: W * 0.5, y: H * 0.5, z: rz, sc: -1 };
    const sc = (zoom / denom) * camScaleMult;
    return { x: W * 0.5 + rx * sc, y: H * 0.5 + ry * sc + camYOffset, z: rz, sc };
  }

  function drawSnowflakePattern(cx, cy, r, alpha) {
    ctx.save(); ctx.translate(cx, cy); ctx.globalAlpha = alpha;
    ctx.strokeStyle = isWhiteMode ? '#38bdf8' : '#e0f2fe';
    ctx.lineWidth = Math.max(1.2, r * 0.04); ctx.lineCap = 'round';
    for (let k = 0; k < 6; k++) {
      ctx.rotate(Math.PI / 3);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -r);
      ctx.moveTo(0, -r * 0.45); ctx.lineTo(-r * 0.22, -r * 0.65);
      ctx.moveTo(0, -r * 0.45); ctx.lineTo(r * 0.22, -r * 0.65);
      ctx.moveTo(0, -r * 0.72); ctx.lineTo(-r * 0.16, -r * 0.88);
      ctx.moveTo(0, -r * 0.72); ctx.lineTo(r * 0.16, -r * 0.88);
      ctx.stroke();
    }
    ctx.restore();
  }

 function drawStar(cx, cy, oR, iR) {
    if (starPulseRing > 0) {
      starPulseRing = Math.max(0, starPulseRing - 0.025);
      const _sr = Math.min(1, Math.max(0, starPulseRing));
      const _sRad = Math.max(0.5, (1 - _sr) * 75);
      ctx.save(); ctx.strokeStyle = `rgba(253, 224, 71, ${_sr * 0.85})`; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(cx, cy, _sRad, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
    if (shapeIdx >= 5 && finaleTimer <= 0) {
      ctx.save(); ctx.globalAlpha = 0.55;
      ctx.drawImage(getStarSprite(isWhiteMode ? '#f59e0b' : '#fde68a'), cx - oR * 1.4, cy - oR * 1.4, oR * 2.8, oR * 2.8);
      ctx.restore(); return;
    }
    ctx.save();
    const isFinStar = finaleTimer > 0;
    const haloR = isFinStar ? oR * 3.0 : oR * 1.85;
    ctx.globalAlpha = isFinStar ? 1.0 : 0.38;
    ctx.drawImage(goldSprite, cx - haloR, cy - haloR, haloR * 2, haloR * 2);
    ctx.globalAlpha = isFinStar ? 1.0 : 0.32;
    ctx.drawImage(getStarSprite('#fffbeb'), cx - haloR * 0.95, cy - haloR * 0.95, haloR * 1.9, haloR * 1.9);
    ctx.globalAlpha = 1.0;
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(-t * 0.35);
    ctx.strokeStyle = isWhiteMode
      ? (isFinStar ? 'rgba(217,119,6,0.45)' : 'rgba(217,119,6,0.22)')
      : (isFinStar ? 'rgba(255,245,184,0.45)' : 'rgba(255,245,184,0.20)'); ctx.lineWidth = 1.2;
    for (let k = 0; k < 4; k++) {
      ctx.rotate(Math.PI * 0.25);
      ctx.beginPath(); ctx.moveTo(-oR * 1.45, 0); ctx.lineTo(oR * 1.45, 0); ctx.stroke();
    }
    ctx.restore();
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? oR : iR, a = (i * Math.PI) / 5 - Math.PI / 2;
      i === 0 ? ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r) : ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    ctx.closePath(); ctx.fillStyle = isWhiteMode ? '#d97706' : '#fff5b8'; ctx.fill(); ctx.restore();
  }

  function drawVectorOrnament(cx, cy, r, kind, col) {
    ctx.save(); ctx.translate(cx, cy);
    const haloScale = cam3DActive && r > 10 ? Math.max(0.45, 10 / r) : 1.0;
    const halo = r * 2.6 * haloScale;
    ctx.save(); ctx.globalAlpha *= haloScale;
    ctx.drawImage(getGlowSprite(col), -halo, -halo, halo * 2, halo * 2);
    ctx.restore();
    ctx.fillStyle = 'rgba(5, 11, 20, 0.55)'; ctx.beginPath(); ctx.arc(0, 0, r * 1.05, 0, Math.PI * 2); ctx.fill();
    const grad = ctx.createRadialGradient(-r * 0.28, -r * 0.28, r * 0.08, 0, 0, r * 0.95);
    grad.addColorStop(0, '#ffffff'); grad.addColorStop(0.35, col); grad.addColorStop(1, 'rgba(15, 23, 42, 0.6)');
    if (kind === 0) {
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const rad = i % 2 === 0 ? r * 1.15 : r * 0.5, a = (i * Math.PI) / 5 - Math.PI / 2;
        i === 0 ? ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad) : ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
      }
      ctx.closePath(); ctx.fillStyle = grad; ctx.fill();
    } else if (kind === 1) {
      ctx.beginPath(); ctx.moveTo(0, r * 0.68);
      ctx.bezierCurveTo(-r * 1.2, -r * 0.15, -r * 0.58, -r * 0.98, 0, -r * 0.34);
      ctx.bezierCurveTo(r * 0.58, -r * 0.98, r * 1.2, -r * 0.15, 0, r * 0.68);
      ctx.fillStyle = grad; ctx.fill();
    } else if (kind === 2) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)'; ctx.lineWidth = Math.max(2.4, r * 0.44); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(0, -r * 0.25, r * 0.42, Math.PI, 0); ctx.lineTo(r * 0.42, r * 0.68); ctx.stroke();
      ctx.strokeStyle = '#ff2a55'; ctx.setLineDash([r * 0.32, r * 0.32]);
      ctx.beginPath(); ctx.arc(0, -r * 0.25, r * 0.42, Math.PI, 0); ctx.lineTo(r * 0.42, r * 0.68); ctx.stroke();
    } else {
      ctx.fillStyle = '#ffd700'; ctx.fillRect(-r * 0.22, -r * 0.98, r * 0.44, r * 0.26);
      ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.8)'; ctx.beginPath(); ctx.arc(-r * 0.28, -r * 0.28, r * 0.22, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function drawSantaAvatar(x, y) {
    ctx.fillStyle = '#e62e3d'; ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffe0bd'; ctx.beginPath(); ctx.arc(x + 1, y - 8, 4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(x + 3, y - 7, 3.5, 0, Math.PI); ctx.fill();
    ctx.fillStyle = '#e62e3d'; ctx.beginPath(); ctx.moveTo(x - 3, y - 10); ctx.lineTo(x + 4, y - 10); ctx.lineTo(x - 4, y - 17); ctx.closePath(); ctx.fill();
  }

  function drawSantaSleigh(cx, cy, sc, dir, t, type) {
    ctx.save(); ctx.translate(cx, cy); ctx.scale(sc * dir, sc);
    if (type < 2) {
      const isGold = type === 1;
      ctx.fillStyle = isGold ? '#f5b800' : '#d92638';
      ctx.beginPath(); ctx.moveTo(-42, 4); ctx.quadraticCurveTo(-38, 16, -15, 16); ctx.lineTo(8, 16); ctx.quadraticCurveTo(16, 16, 14, 4); ctx.lineTo(2, 4); ctx.lineTo(-4, 10); ctx.lineTo(-28, 10); ctx.lineTo(-34, 0); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = isGold ? '#ffffff' : '#ffd700'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(-44, 20); ctx.lineTo(14, 20); ctx.quadraticCurveTo(22, 20, 20, 13); ctx.stroke();
      ctx.fillStyle = isGold ? '#d92638' : '#2b580c'; ctx.beginPath(); ctx.arc(-28, 3, 8, 0, Math.PI * 2); ctx.fill();
      drawSantaAvatar(-14, 3);
      ctx.strokeStyle = isGold ? 'rgba(255,255,255,0.85)' : 'rgba(255,215,0,0.75)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(-8, 1); ctx.lineTo(68, 2); ctx.stroke();
      [24, 52].forEach((dx, idx) => {
        const gallop = Math.sin(t * 10 + idx) * 2.5;
        ctx.save(); ctx.translate(dx, gallop);
        ctx.fillStyle = isGold ? '#f8fafc' : '#a86832';
        ctx.beginPath(); ctx.ellipse(0, 4, 9, 4.5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(7, -2, 3, 5, -0.4, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(10, -6, 4.5, 3, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = isGold ? '#cbd5e1' : '#8c5220'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-5, 7); ctx.lineTo(-9 - gallop, 15); ctx.moveTo(5, 7); ctx.lineTo(9 + gallop, 15); ctx.stroke();
        ctx.strokeStyle = isGold ? '#ffd700' : '#e6c29f'; ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.moveTo(8, -8); ctx.lineTo(6, -15); ctx.moveTo(7, -12); ctx.lineTo(10, -14); ctx.stroke();
        if (idx === 1) ctx.drawImage(isGold ? cyanSprite : redNoseSprite, 7, -14, 16, 16);
        ctx.restore();
      });
    } else if (type === 2) {
      ctx.fillStyle = '#0ea5e9'; ctx.beginPath(); ctx.moveTo(-36, 0); ctx.quadraticCurveTo(0, -14, 34, 4); ctx.quadraticCurveTo(0, 16, -36, 10); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffd700'; ctx.beginPath(); ctx.moveTo(22, -2); ctx.lineTo(42, 4); ctx.lineTo(22, 10); ctx.closePath(); ctx.fill();
      drawSantaAvatar(-4, -4); ctx.drawImage(goldSprite, -54, -10, 28, 28);
    } else {
      ctx.translate(0, Math.sin(t * 8) * 2);
      ctx.strokeStyle = '#64748b'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(-24, -16); ctx.lineTo(24, -16); ctx.stroke();
      ctx.fillStyle = '#38bdf8'; ctx.fillRect(-30, -19, 14, 3); ctx.fillRect(16, -19, 14, 3);
      ctx.fillStyle = '#e11d48'; ctx.fillRect(-16, -8, 32, 22);
      ctx.fillStyle = '#ffd700'; ctx.fillRect(-3, -8, 6, 22); ctx.fillRect(-16, 1, 32, 5);
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(24, 4, 7, 0, Math.PI * 2); ctx.arc(24, -5, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#f97316'; ctx.beginPath(); ctx.moveTo(28, -5); ctx.lineTo(34, -4); ctx.lineTo(28, -3); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  function drawGiftBoxes(cosR, sinR, dt, t) {
    if (shapeIdx === 3 || shapeIdx >= 5) {
      for (let i = 0; i < gifts.length; i++) { gifts[i].sx = -999; gifts[i].sy = -999; gifts[i].sw = 0; gifts[i].sh = 0; }
      return;
    }
    const isRoyal = shapeIdx === 4;
    const baseY = treeH / 2 + (isRoyal ? 54 : 42);
    const sp = getStageSpread();

    const centerP = projRaw(0, baseY + 1, 0, cosR, sinR);
    if (centerP.sc > 0) {
      const skR = (isRoyal ? 128 : 96) * centerP.sc;
      ctx.save();
      const skirtG = ctx.createRadialGradient(centerP.x, centerP.y, skR * 0.15, centerP.x, centerP.y, skR);
      if (isRoyal) {
        skirtG.addColorStop(0, 'rgba(127, 29, 29, 0.85)');
        skirtG.addColorStop(0.76, 'rgba(88, 20, 20, 0.78)');
        skirtG.addColorStop(1, 'rgba(42, 12, 12, 0)');
      } else {
        skirtG.addColorStop(0, isWhiteMode ? 'rgba(185, 28, 28, 0.42)' : 'rgba(153, 27, 27, 0.56)');
        skirtG.addColorStop(0.78, isWhiteMode ? 'rgba(127, 29, 29, 0.25)' : 'rgba(69, 10, 10, 0.36)');
        skirtG.addColorStop(1, 'rgba(0, 0, 0, 0)');
      }
      ctx.fillStyle = skirtG;
      ctx.beginPath();
      ctx.ellipse(centerP.x, centerP.y, skR, skR * 0.27, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isRoyal ? 'rgba(245, 208, 118, 0.68)' : 'rgba(253, 230, 138, 0.45)';
      ctx.lineWidth = Math.max(1.2, 2.0 * centerP.sc);
      ctx.beginPath();
      ctx.ellipse(centerP.x, centerP.y, skR * 0.82, skR * 0.22, 0, 0, Math.PI * 2);
      ctx.stroke();

      for (let bi = 0; bi < (isRoyal ? 12 : 8); bi++) {
        const ba = (bi / (isRoyal ? 12 : 8)) * Math.PI * 2 + 0.22;
        const br = (isRoyal ? 46 : 36) + (bi % 2) * 14;
        const bp = projRaw(Math.cos(ba) * br, baseY - 2, Math.sin(ba) * br, cosR, sinR);
        if (bp.sc <= 0) continue;
        const bRad = Math.max(2.6, (bi % 3 === 0 ? 7.2 : 5.4) * bp.sc);
        const bCol = isRoyal
          ? (bi % 3 === 0 ? '#d4a349' : (bi % 3 === 1 ? '#991b1b' : '#fef3c7'))
          : (bi % 3 === 0 ? '#fbbf24' : (bi % 3 === 1 ? '#ef4444' : '#38bdf8'));
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.beginPath(); ctx.ellipse(bp.x, bp.y + bRad * 0.65, bRad * 0.9, bRad * 0.35, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = bCol;
        ctx.beginPath(); ctx.arc(bp.x, bp.y, bRad, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.62)';
        ctx.beginPath(); ctx.arc(bp.x - bRad * 0.3, bp.y - bRad * 0.3, bRad * 0.28, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    const sorted = gifts.map((g, idx) => {
      g.openT = Math.max(0, g.openT - dt * 0.6);
      const d = g.dist * sp * (isRoyal ? 1.14 : 1.0);
      const p = projRaw(Math.cos(g.angle) * d, baseY, Math.sin(g.angle) * d, cosR, sinR);
      return { ref: g, idx, ...p };
    }).sort((a, b) => b.z - a.z);

    for (let i = 0; i < sorted.length; i++) {
      const item = sorted[i], g = item.ref;
      if (item.sc <= 0) continue;
      const wiggle = !g.opened ? Math.sin(t * 4.5 + item.idx) * 0.9 : 0;
      const w = g.w * item.sc * (isRoyal ? 1.15 : 1.0);
      const h = g.h * item.sc * (isRoyal ? 1.18 : 1.0);
      const bx = item.x - w * 0.5 + wiggle, by = item.y - h;
      g.sx = bx; g.sy = by; g.sw = w; g.sh = h;

      const boxMain = isRoyal ? ['#7f1d1d', '#14532d', '#1e3a5f', '#78350f'][item.idx % 4] : g.box;
      const ribMain = isRoyal ? '#e8c468' : g.rib;

      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.beginPath();
      ctx.ellipse(item.x + wiggle, item.y + 1.5 * item.sc, w * 0.62, h * 0.20, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = boxMain;
      ctx.beginPath(); ctx.roundRect(bx, by, w, h, 2.5 * item.sc); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(bx + w * 0.68, by, w * 0.32, h);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(bx, by, w * 0.16, h);

      ctx.fillStyle = ribMain;
      ctx.fillRect(item.x - w * 0.11 + wiggle, by, w * 0.22, h);
      ctx.fillRect(bx, by + h * 0.38, w, h * 0.18);

      const lidLift = Math.sin(g.openT * Math.PI) * 10 * item.sc;
      const lidY = by - 5 * item.sc - lidLift;
      ctx.fillStyle = boxMain;
      ctx.beginPath(); ctx.roundRect(bx - 2.2 * item.sc, lidY, w + 4.4 * item.sc, 6 * item.sc, 2 * item.sc); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(bx - 2.2 * item.sc, lidY, w + 4.4 * item.sc, 2 * item.sc);
      ctx.fillStyle = ribMain;
      ctx.fillRect(item.x - w * 0.13 + wiggle, lidY, w * 0.26, 6 * item.sc);

      ctx.save();
      ctx.strokeStyle = ribMain;
      ctx.lineWidth = Math.max(1.5, 2.6 * item.sc);
      ctx.beginPath();
      ctx.ellipse(item.x - w * 0.16 + wiggle, lidY - 3.2 * item.sc, w * 0.15, h * 0.13, -0.35, 0, Math.PI * 2);
      ctx.ellipse(item.x + w * 0.16 + wiggle, lidY - 3.2 * item.sc, w * 0.15, h * 0.13, 0.35, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      if (snowAccum > 0.25 && g.openT <= 0.1 && !isRoyal) {
        ctx.fillStyle = isWhiteMode ? '#f8fafc' : '#ffffff';
        ctx.fillRect(bx - 1, lidY - 2 * item.sc, w + 2, 2.8 * item.sc * snowAccum);
      }
    }
  }

  function drawTrainTrack(cosR, sinR) {
    if (shapeIdx === 3 || shapeIdx >= 4) return;
    const railR = 132 * getStageSpread(), baseY = treeH / 2 + 43;
    const twoPi = Math.PI * 2;
    const isTrainPOV = cam3DActive && camViewIdx === 3;

    const getRailSnow = (ang) => {
      const behind = ((trainAngle - ang) % twoPi + twoPi) % twoPi;
      const meltedSpan = 0.56;
      const refreezeSpan = 2.65;
      if (behind <= meltedSpan) return 0;
      const t = Math.min(1, (behind - meltedSpan) / refreezeSpan);
      return t * t * (3 - 2 * t);
    };
    const snowStrength = Math.max(0.32, Math.min(1.0, snowAccum * 1.15));

    ctx.save();
    ctx.lineCap = 'round';
    const tieCount = 44;
    for (let i = 0; i < tieCount; i++) {
      const a = (i / tieCount) * twoPi;
      const scover = getRailSnow(a) * snowStrength;
      const p1 = projRaw(Math.cos(a) * (railR - 7), baseY + 0.5, Math.sin(a) * (railR - 7), cosR, sinR);
      const p2 = projRaw(Math.cos(a) * (railR + 7), baseY + 0.5, Math.sin(a) * (railR + 7), cosR, sinR);
      if (p1.sc > 0 && p2.sc > 0) {
        const lw = Math.max(1.2, 2.8 * Math.min(p1.sc, p2.sc));

        ctx.strokeStyle = isWhiteMode
          ? `rgba(105, 62, 34, ${0.68 - scover * 0.34})`
          : `rgba(128, 76, 40, ${0.72 - scover * 0.38})`;
        ctx.lineWidth = lw;
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();

        if (scover > 0.12) {
          ctx.strokeStyle = isWhiteMode
            ? `rgba(226, 232, 240, ${scover * 0.85})`
            : `rgba(241, 245, 249, ${scover * 0.72})`;
          ctx.lineWidth = Math.max(1.0, lw * (0.7 + scover * 0.55));
          ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
        }
      }
    }

    const segs = 64;
    [-4.5, 4.5].forEach(dr => {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * twoPi, a1 = ((i + 1) / segs) * twoPi;
        const aMid = (a0 + a1) * 0.5;
        const behind = ((trainAngle - aMid) % twoPi + twoPi) % twoPi;
        const scover = getRailSnow(aMid) * snowStrength;
        const p0 = projRaw(Math.cos(a0) * (railR + dr), baseY, Math.sin(a0) * (railR + dr), cosR, sinR);
        const p1 = projRaw(Math.cos(a1) * (railR + dr), baseY, Math.sin(a1) * (railR + dr), cosR, sinR);
        if (p0.sc <= 0 || p1.sc <= 0) continue;
        const scMin = Math.min(p0.sc, p1.sc);

        const isWarmMelted = behind < 1.15;
        ctx.strokeStyle = isWhiteMode
          ? (isWarmMelted ? 'rgba(30, 41, 59, 0.88)' : 'rgba(71, 85, 105, 0.55)')
          : (isWarmMelted ? 'rgba(15, 23, 42, 0.92)' : 'rgba(148, 163, 184, 0.36)');
        ctx.lineWidth = Math.max(1.2, (isWarmMelted ? 2.4 : 2.0) * scMin);
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();

        if (behind >= 0.42 && behind < 1.25) {
          const heatFade = 1 - (behind - 0.42) / 0.83;
          ctx.strokeStyle = `rgba(251, 191, 36, ${heatFade * 0.42})`;
          ctx.lineWidth = Math.max(0.9, 1.3 * scMin);
          ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
        }

        if (scover > 0.08) {
          const alpha = Math.min(0.95, scover * (isTrainPOV ? 0.92 : 0.86));
          ctx.strokeStyle = isWhiteMode
            ? `rgba(248, 250, 252, ${alpha})`
            : `rgba(240, 249, 255, ${alpha})`;
          ctx.lineWidth = Math.max(1.4, (1.8 + scover * 2.8) * scMin);
          ctx.beginPath(); ctx.moveTo(p0.x, p0.y - 0.4 * scMin); ctx.lineTo(p1.x, p1.y - 0.4 * scMin); ctx.stroke();
        }
      }
    });
    if (isTrainPOV) {
      for (let s = 0; s < 9; s++) {
        const wa = trainAngle - 0.50 - s * 0.075;
        const side = (s % 2 === 0 ? -1 : 1) * (4.2 + (s % 3) * 1.4);
        const wp = projRaw(Math.cos(wa) * (railR + side), baseY - 1.5 - (s % 3) * 1.6, Math.sin(wa) * (railR + side), cosR, sinR);
        if (wp.sc > 0) {
          ctx.globalAlpha = (1 - s / 9) * (0.28 + trainBoost * 0.22);
          ctx.fillStyle = isWhiteMode ? '#cbd5e1' : '#e0f2fe';
          ctx.beginPath(); ctx.arc(wp.x, wp.y, Math.max(1.2, (2.2 + s * 0.25) * wp.sc), 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }
  function drawStageWings(cosR, sinR, t, isFrontPass) {
    if (!isFrontPass) stageWingHits.length = 0;
    if (isSnowGlobe || W < H || shapeIdx === 3 || shapeIdx >= 4) return;
    const baseY = treeH / 2 + 43;
    const wCos = cam3DActive ? cosR : 1, wSin = cam3DActive ? sinR : 0;

    const cabins = [
      { kind: 'cabin', x: -395, z: 120, w: 68, h: 46, d: 52, side: -1, idx: 0 },
      { kind: 'cabin', x: -290, z: 185, w: 52, h: 36, d: 42, side: -1, idx: 1 },
      { kind: 'cabin', x: 310, z: 170, w: 58, h: 40, d: 46, side: 1, idx: 2 },
      { kind: 'cabin', x: 425, z: 105, w: 72, h: 48, d: 56, side: 1, idx: 3 }
    ];
    const lamps = [
      { kind: 'lamp', x: -332, z: 122, h: 112, idx: 0 },
      { kind: 'lamp', x: 358, z: 108, h: 112, idx: 1 },
      { kind: 'lamp', x: -232, z: 186, h: 98, idx: 2 },
      { kind: 'lamp', x: 250, z: 172, h: 98, idx: 3 }
    ];

    const renderList = [];
    for (const cb of cabins) {
      const p = projRaw(cb.x, baseY, cb.z, wCos, wSin);
      if (p.sc <= 0 || p.sc > 3.2) continue;
      if ((isFrontPass && p.z <= treeCenterZ) || (!isFrontPass && p.z > treeCenterZ)) {
        renderList.push({ obj: cb, p, z: p.z });
      }
    }
    for (const lp of lamps) {
      const p = projRaw(lp.x, baseY, lp.z, wCos, wSin);
      if (p.sc <= 0 || p.sc > 3.2) continue;
      if ((isFrontPass && p.z <= treeCenterZ) || (!isFrontPass && p.z > treeCenterZ)) {
        renderList.push({ obj: lp, p, z: p.z });
      }
    }
    renderList.sort((a, b) => b.z - a.z);

    for (const entry of renderList) {
      const item = entry.obj, p = entry.p;
      if (item.kind === 'cabin') {
        const hw = item.w * 0.5, hd = item.d * 0.5, h = item.h, rh = h * 1.84, ovX = 1.24, ovZ = 1.18, eDrop = 5;
        const P = (vx, vy, vz) => projRaw(item.x + vx, baseY + vy, item.z + vz, wCos, wSin);
        const v000 = P(-hw, 0, -hd), v100 = P(hw, 0, -hd), v101 = P(hw, 0, hd), v001 = P(-hw, 0, hd);
        const v010 = P(-hw, -h, -hd), v110 = P(hw, -h, -hd), v111 = P(hw, -h, hd), v011 = P(-hw, -h, hd);
        const rFW = P(0, -rh, -hd), rBW = P(0, -rh, hd);
        const rF = P(0, -rh, -hd * ovZ), rB = P(0, -rh, hd * ovZ);
        const eLF = P(-hw * ovX, -h + eDrop, -hd * ovZ), eRF = P(hw * ovX, -h + eDrop, -hd * ovZ);
        const eLB = P(-hw * ovX, -h + eDrop, hd * ovZ), eRB = P(hw * ovX, -h + eDrop, hd * ovZ);
        const allV = [v000, v100, v101, v001, v010, v110, v111, v011, rFW, rBW, rF, rB, eLF, eRF, eLB, eRB];
        if (allV.some(v => v.sc <= 0)) continue;

        ctx.save();
        if (cabinLightLevel > 0.02) {
          ctx.globalAlpha = 0.22 * cabinLightLevel;
          ctx.drawImage(goldSprite, p.x - item.w * p.sc * 0.8, p.y - item.h * p.sc * 0.3, item.w * p.sc * 1.6, item.h * p.sc * 0.6);
        }
        ctx.globalAlpha = 1;

        const wallFront = isWhiteMode ? '#785a40' : '#422c1d';
        const wallSide = isWhiteMode ? '#5c432e' : '#2d1c12';
        const roofCol = isWhiteMode ? '#64748b' : '#1e293b';
        const roofDark = isWhiteMode ? '#475569' : '#0f172a';

        const faces = [
          { pts: [v000, v100, v110, rFW, v010], col: wallFront, kind: 'front' },
          { pts: [v001, v101, v111, rBW, v011], col: wallFront, kind: 'back' },
          { pts: [v000, v001, v011, v010], col: wallSide, kind: 'left' },
          { pts: [v100, v101, v111, v110], col: wallSide, kind: 'right' },
          { pts: [eLF, eLB, rB, rF], col: roofCol, kind: 'roofL' },
          { pts: [eRF, eRB, rB, rF], col: roofDark, kind: 'roofR' }
        ];
        faces.forEach(f => { f.z = f.pts.reduce((s, q) => s + q.z, 0) / f.pts.length; });
        faces.sort((a, b) => b.z - a.z);

        for (const f of faces) {
          ctx.fillStyle = f.col;
          ctx.beginPath();
          ctx.moveTo(f.pts[0].x, f.pts[0].y);
          for (let k = 1; k < f.pts.length; k++) ctx.lineTo(f.pts[k].x, f.pts[k].y);
          ctx.closePath();
          ctx.fill();
          if (f.kind === 'roofL' || f.kind === 'roofR') {
            ctx.fillStyle = f.kind === 'roofL' ? 'rgba(248, 250, 252, 0.88)' : 'rgba(226, 232, 240, 0.72)';
            ctx.beginPath();
            ctx.moveTo(f.pts[0].x, f.pts[0].y);
            ctx.lineTo(f.pts[1].x, f.pts[1].y);
            ctx.lineTo(f.pts[2].x, f.pts[2].y);
            ctx.lineTo(f.pts[3].x, f.pts[3].y);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = Math.max(1.8, 3.2 * p.sc);
            ctx.lineCap = 'round';
            const eaveFront = f.kind === 'roofL' ? eLF : eRF;
            ctx.beginPath(); ctx.moveTo(eaveFront.x, eaveFront.y); ctx.lineTo(rF.x, rF.y); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(rF.x, rF.y); ctx.lineTo(rB.x, rB.y); ctx.stroke();
          } else if (f.kind === 'front' || f.kind === 'back') {
            const zSign = f.kind === 'front' ? -hd : hd;
            const win1 = [P(-hw * 0.64, -h * 0.70, zSign), P(-hw * 0.24, -h * 0.70, zSign), P(-hw * 0.24, -h * 0.38, zSign), P(-hw * 0.64, -h * 0.38, zSign)];
            const win2 = [P(hw * 0.24, -h * 0.70, zSign), P(hw * 0.64, -h * 0.70, zSign), P(hw * 0.64, -h * 0.38, zSign), P(hw * 0.24, -h * 0.38, zSign)];
            const door = [P(-hw * 0.15, -h * 0.50, zSign), P(hw * 0.15, -h * 0.50, zSign), P(hw * 0.15, 0, zSign), P(-hw * 0.15, 0, zSign)];
            ctx.fillStyle = cabinLightLevel > 0.35 ? `rgba(254, 240, 138, ${Math.min(1, cabinLightLevel)})` : '#94a3b8';
            for (const wq of [win1, win2]) {
              ctx.beginPath(); ctx.moveTo(wq[0].x, wq[0].y);
              for (let k = 1; k < 4; k++) ctx.lineTo(wq[k].x, wq[k].y);
              ctx.closePath(); ctx.fill();
            }
            const atticW = P(0, -h * 1.24, zSign);
            if (atticW.sc > 0) {
              ctx.beginPath(); ctx.arc(atticW.x, atticW.y, Math.max(2, item.w * 0.08 * atticW.sc), 0, Math.PI * 2); ctx.fill();
            }
            ctx.fillStyle = '#92400e';
            ctx.beginPath(); ctx.moveTo(door[0].x, door[0].y);
            for (let k = 1; k < 4; k++) ctx.lineTo(door[k].x, door[k].y);
            ctx.closePath(); ctx.fill();
          }
        }
        const chB = P(hw * 0.36 * item.side, -rh * 0.85, 0), chT = P(hw * 0.36 * item.side, -rh * 1.15, 0);
        if (chB.sc > 0 && chT.sc > 0) {
          ctx.strokeStyle = isWhiteMode ? '#64748b' : '#334155';
          ctx.lineWidth = Math.max(3, item.w * 0.14 * chT.sc);
          ctx.lineCap = 'butt';
          ctx.beginPath(); ctx.moveTo(chB.x, chB.y); ctx.lineTo(chT.x, chT.y); ctx.stroke();
          for (let s = 0; s < 3; s++) {
            const smT = (t * 0.45 + s * 0.33 + item.idx * 0.2) % 1;
            ctx.globalAlpha = (1 - smT) * 0.26;
            ctx.fillStyle = isWhiteMode ? '#94a3b8' : '#e2e8f0';
            ctx.beginPath();
            ctx.arc(chT.x + Math.sin(t * 1.5 + s) * 4 * chT.sc, chT.y - smT * 26 * chT.sc, (3 + smT * 4.5) * chT.sc, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      } else {
        const top = projRaw(item.x, baseY - item.h, item.z, wCos, wSin);
        if (top.sc <= 0) continue;
        const armL = projRaw(item.x - 10, baseY - item.h + 8, item.z, wCos, wSin);
        const armR = projRaw(item.x + 10, baseY - item.h + 8, item.z, wCos, wSin);
        stageWingHits.push({ x: top.x, y: top.y, r: Math.max(22, 24 * top.sc) });
        ctx.save();
        if (lampLightLevel > 0.02) {
          ctx.globalAlpha = (0.24 + finaleRimAlpha * 0.12) * lampLightLevel;
          ctx.drawImage(goldSprite, p.x - 34 * p.sc, p.y - 11 * p.sc, 68 * p.sc, 22 * p.sc);
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = isWhiteMode ? '#475569' : '#1e293b';
        ctx.fillRect(p.x - 5 * p.sc, p.y - 10 * p.sc, 10 * p.sc, 10 * p.sc);
        ctx.strokeStyle = isWhiteMode ? '#475569' : '#334155';
        ctx.lineWidth = Math.max(2.0, 4.0 * p.sc);
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(top.x, top.y); ctx.stroke();
        if (armL.sc > 0 && armR.sc > 0) {
          ctx.lineWidth = Math.max(1.5, 2.8 * top.sc);
          ctx.beginPath(); ctx.moveTo(armL.x, armL.y); ctx.lineTo(armR.x, armR.y); ctx.stroke();
        }
        ctx.fillStyle = isWhiteMode ? '#475569' : '#0f172a';
        ctx.beginPath(); ctx.moveTo(top.x - 10 * top.sc, top.y - 6 * top.sc); ctx.lineTo(top.x, top.y - 15 * top.sc); ctx.lineTo(top.x + 10 * top.sc, top.y - 6 * top.sc); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.4, 2.2 * top.sc);
        ctx.beginPath(); ctx.moveTo(top.x - 8 * top.sc, top.y - 7 * top.sc); ctx.lineTo(top.x, top.y - 15 * top.sc); ctx.lineTo(top.x + 8 * top.sc, top.y - 7 * top.sc); ctx.stroke();
        if (lampLightLevel > 0.02) {
          const glowPulse = (0.44 + Math.sin(t * 2.4 + item.idx * 1.6) * 0.08) * lampLightLevel;
          ctx.globalAlpha = Math.min(0.65, glowPulse);
          ctx.drawImage(goldSprite, top.x - 20 * top.sc, top.y - 20 * top.sc, 40 * top.sc, 40 * top.sc);
          ctx.fillStyle = '#fef08a';
          ctx.beginPath(); ctx.arc(top.x, top.y, 3.8 * top.sc, 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.fillStyle = isWhiteMode ? '#64748b' : '#1e293b';
          ctx.beginPath(); ctx.arc(top.x, top.y, 3.4 * top.sc, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }
    }
  }
  function drawChristmasTrain(cosR, sinR, isFrontPass) {
    if (shapeIdx === 3 || shapeIdx >= 4 || (cam3DActive && camViewIdx === 3)) { trainHit.r = 0; trainCarHits.length = 0; return; }
    const railR = 132 * getStageSpread(), baseY = treeH / 2 + 40;
    const cars = [
      { offset: 0, col: '#b91c1c', dark: '#7f1d1d', isEngine: true, isOpenRear: false },
      { offset: -0.23, col: '#15803d', dark: '#14532d', isEngine: false, isOpenRear: false },
      { offset: -0.45, col: '#1d4ed8', dark: '#1e3a8a', isEngine: false, isOpenRear: true }
    ];
    const rodOff = Math.sin(trainAngle * 14) * 2.2;
    for (let i = cars.length - 1; i >= 0; i--) {
      if (cam3DActive && camViewIdx === 3 && i === 2) continue;
      const c = cars[i], ang = trainAngle + c.offset, tx = Math.cos(ang) * railR, tz = Math.sin(ang) * railR;
      const p = projRaw(tx, baseY, tz, cosR, sinR);
      if (p.sc <= 0 || (isFrontPass && p.z > treeCenterZ) || (!isFrontPass && p.z <= treeCenterZ)) continue;
      const nextP = projRaw(Math.cos(ang + 0.05) * railR, baseY, Math.sin(ang + 0.05) * railR, cosR, sinR);
      const dir = nextP.x >= p.x ? 1 : -1;
      trainCarHits.push({ x: p.x, y: p.y - 10 * p.sc, r: Math.max(c.isEngine ? 44 : 38, (c.isEngine ? 48 : 42) * p.sc) });
      if (c.isEngine) {
        trainHit = { x: p.x, y: p.y - 10 * p.sc, r: Math.max(44, 48 * p.sc) };
        const fElTrain = finaleTimer > 0 ? (getFinaleDuration() - finaleTimer) : -1;
        const _shTr = getHiddenShift();
        const steamRate = (fElTrain >= (160 + _shTr) && fElTrain < (214 + _shTr) && isHiddenFinaleActive()) ? 0.14 : (lowPerfMode ? 0.22 : 0.45);
        if (Math.random() < steamRate && trainSteam.length < (lowPerfMode ? 42 : 90)) {
          trainSteam.push({ x: tx, y: baseY - 24, z: tz, vy: -28 - Math.random() * 18, al: 0.85, sz: 3.5 + Math.random() * 3 });
        }

        if (fElTrain >= 30 && fElTrain < (254 + _shTr) && !(isHiddenFinaleActive() && fElTrain >= 120 && fElTrain < (214 + _shTr)) && !(fElTrain >= 120 && fElTrain < 185) && Math.random() < (lowPerfMode ? 0.08 : 0.18) && fws.length < 220) {
          const tPal = getActPalette(fElTrain);
          const scCol = tPal[Math.floor(Math.random() * tPal.length)] || '#fde68a';
          fws.push({ x: p.x + 10 * p.sc * dir, y: p.y - 26 * p.sc, px: p.x, py: p.y - 24 * p.sc, vx: (Math.random() - 0.5) * 42, vy: -72 - Math.random() * 58, al: 0.9, dc: 1.5, col: scCol, sz: 2.3, grav: 110, drag: 0.95, trail: true });
        }
      }
      ctx.save(); ctx.translate(p.x, p.y); ctx.scale(p.sc * dir, p.sc);
      ctx.fillStyle = '#0f172a'; ctx.fillRect(-17, -5, 34, 3);
      if (c.isEngine) {
        ctx.fillStyle = '#b45309';
        ctx.beginPath(); ctx.moveTo(15, -3); ctx.lineTo(21, -2); ctx.lineTo(15, -9); ctx.closePath(); ctx.fill();
        ctx.fillStyle = c.dark; ctx.fillRect(-15, -21, 13, 17);
        ctx.fillStyle = '#fef08a'; ctx.fillRect(-12, -18, 7, 6);
        ctx.fillStyle = '#78350f'; ctx.fillRect(-17, -23, 16, 2.5);
        ctx.fillStyle = '#f8fafc'; ctx.fillRect(-16, -24.5, 14, 1.8);
        ctx.fillStyle = c.col; ctx.fillRect(-2, -16, 17, 12);
        ctx.fillStyle = '#ffd700'; ctx.fillRect(2, -16, 2, 12); ctx.fillRect(10, -16, 2, 12);
        ctx.fillStyle = '#eab308'; ctx.beginPath(); ctx.arc(5, -17, 3, Math.PI, 0); ctx.fill();
        ctx.fillStyle = '#1e293b'; ctx.fillRect(10, -24, 4, 8);
        ctx.fillStyle = '#ffd700'; ctx.fillRect(9, -25, 6, 2);
        ctx.fillStyle = '#fef08a'; ctx.beginPath(); ctx.arc(16, -12, 2.8, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 0.25; ctx.drawImage(goldSprite, 10, -24, 24, 24); ctx.globalAlpha = 1;
        [-10, 0, 10].forEach((wx, wi) => {
          const wr = wi === 0 ? 4.4 : 3.6;
          ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.arc(wx, -2.5, wr, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#b91c1c'; ctx.beginPath(); ctx.arc(wx, -2.5, wr * 0.52, 0, Math.PI * 2); ctx.fill();
        });
        ctx.strokeStyle = '#ffd700'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(-10 + rodOff, -2.5); ctx.lineTo(10 + rodOff, -2.5); ctx.stroke();
      } else {
        const bodyW = c.isOpenRear ? 20 : 28;
        const bodyX = c.isOpenRear ? -4 : -14;
        ctx.fillStyle = c.col; ctx.fillRect(bodyX, -17, bodyW, 13);
        ctx.fillStyle = '#ffd700'; ctx.fillRect(bodyX, -10, bodyW, 1.8);
        ctx.fillStyle = c.dark; ctx.fillRect(bodyX - 1.5, -19.5, bodyW + 3, 2.8);
        ctx.fillStyle = '#f8fafc'; ctx.fillRect(bodyX - 1, -20.8, bodyW + 2, 1.6);
        const fElWin = finaleTimer > 0 ? (getFinaleDuration() - finaleTimer) : -1;
        const _shWin = getHiddenShift();
        const winWave = (fElWin >= (isHiddenFinaleActive() ? (214 + _shWin) : 185) && fElWin < (255 + _shWin)) ? (Math.sin(t * 9 + i * 1.4) > 0.1) : false;
        ctx.fillStyle = winWave ? '#7dd3fc' : '#fef08a';
        if (!c.isOpenRear) {
          [-10, -2, 6].forEach((wx, wi) => {
            if (winWave && wi % 2 === 0) ctx.fillStyle = '#fbcfe8';
            else ctx.fillStyle = winWave ? '#fde68a' : '#fef08a';
            ctx.fillRect(wx, -15, 5, 4.5);
          });
        } else {
          [0, 8].forEach(wx => { ctx.fillRect(wx, -15, 5, 4.5); });
          ctx.strokeStyle = '#eab308'; ctx.lineWidth = 1.6;
          ctx.strokeRect(-14, -12, 10, 8);
          ctx.fillStyle = '#ef4444'; ctx.beginPath(); ctx.arc(-14.5, -10, 2, 0, Math.PI * 2); ctx.fill();
        }
        [-9, 9].forEach(wx => {
          ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.arc(wx, -2.5, 3.6, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#cbd5e1'; ctx.beginPath(); ctx.arc(wx, -2.5, 1.6, 0, Math.PI * 2); ctx.fill();
        });
      }
      ctx.restore();
    }
  }
   function drawForestFriendsAndSnowman(cosR, sinR, t, dt, isFrontPass) {
    if (shapeIdx === 3 || shapeIdx >= 4) {
      snowman.sr = 0; snowman.sx = -999; snowman.sy = -999;
      for (let i = 0; i < friends.length; i++) { friends[i].sr = 0; friends[i].sx = -999; friends[i].sy = -999; }
      return;
    }
    const baseY = treeH / 2 + 43;
    const isGathering = (currentSecLeft <= 300 && currentSecLeft > 0 && finaleTimer <= 0);
    const isFinalTen = (isGathering && currentSecLeft <= 10);
    const spMult = getStageSpread();
    const gatherDist = (W < H ? 68 : 78) * (isGathering ? 1 : spMult);

    for (let i = 0; i < friends.length; i++) {
      const fr = friends[i];
      if (isGathering && fr.gatherAnchor === undefined) fr.gatherAnchor = -rotY + Math.PI * 0.5 + (i === 0 ? -0.35 : 0.35);
      if (!isGathering) fr.gatherAnchor = undefined;
      const targetAngle = isGathering ? fr.gatherAnchor : fr.angle;
      const targetDist = isGathering ? gatherDist : fr.dist * spMult;
      fr.curAngle = fr.curAngle ?? fr.angle;
      fr.curDist = fr.curDist ?? fr.dist;
      fr.curAngle += (targetAngle - fr.curAngle) * Math.min(1, dt * 1.5);
      fr.curDist += (targetDist - fr.curDist) * Math.min(1, dt * 1.5);

      const angDiff = Math.abs(((trainAngle - fr.curAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      const trainReact = angDiff < 0.35 ? Math.sin(t * 10) * 4.5 : 0;

      const p = projRaw(Math.cos(fr.curAngle) * fr.curDist, baseY, Math.sin(fr.curAngle) * fr.curDist, cosR, sinR);
      if (p.sc <= 0 || (isFrontPass && p.z > treeCenterZ) || (!isFrontPass && p.z <= treeCenterZ)) continue;
      fr.sx = p.x; fr.sy = p.y - 12 * p.sc; fr.sr = Math.max(30, 24 * p.sc);

      const _shFr = getHiddenShift();
      const hopSpeed = isFinalTen ? 4.2 : ((finaleTimer > 0 && (getFinaleDuration() - finaleTimer) >= (255 + _shFr)) ? 3.8 : 1.6);
      const hopHeight = isFinalTen ? 6.5 : (isGathering ? 1.5 : (preShowBreath === 2 ? 0.3 : 2.5));
      const fElFr = finaleTimer > 0 ? (getFinaleDuration() - finaleTimer) : -1;
      const isCurtainWave = (fElFr >= (290.0 + _shFr));
      fr.wobble = Math.max(0, (fr.wobble || 0) - dt * 1.8);
      const hop = (preShowBreath === 2 ? 0 : Math.abs(Math.sin(t * hopSpeed + i * 1.4)) * hopHeight * p.sc) + Math.sin(fr.hopT * Math.PI) * 18 * p.sc + Math.abs(trainReact) * p.sc;
      const wobAng = Math.sin(t * 18 + i) * fr.wobble * 0.28;

      ctx.save(); ctx.translate(p.x, p.y - hop);
      const gazeTilt = preShowBreath === 2 ? -0.10 : (isCurtainWave && fr.type === 'penguin' ? Math.sin(t * 1.4 + i) * 0.12 : 0);
      const totalRot = wobAng + gazeTilt;
      if (Math.abs(totalRot) > 0.005) ctx.rotate(totalRot);
      ctx.scale(p.sc, p.sc);
      if (fr.type === 'penguin') {
        ctx.fillStyle = '#1e293b'; ctx.beginPath(); ctx.ellipse(0, -10, 7, 10, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.ellipse(0, -9, 4.5, 7.5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = (fElFr >= 255 && fElFr < 290) ? finaleRimCol : '#e11d48'; ctx.fillRect(-6, -14, 12, 3);
        ctx.fillStyle = '#f97316'; ctx.beginPath(); ctx.moveTo(-2, -16); ctx.lineTo(3, -15); ctx.lineTo(-2, -14); ctx.closePath(); ctx.fill();
        if (isCurtainWave) {

          const blink = Math.sin(t * 1.1 + i * 2) > 0.86;
          if (!blink) {
            ctx.fillStyle = '#0f172a';
            ctx.beginPath(); ctx.arc(1.8, -17.5, 1.0, 0, Math.PI * 2); ctx.fill();
          } else {
            ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(0.8, -17.5); ctx.lineTo(2.8, -17.5); ctx.stroke();
          }
          ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(6, -11); ctx.lineTo(12, -16 + Math.sin(t * 6 + i) * 3.5); ctx.stroke();
        }
      } else {
        ctx.fillStyle = '#b45309'; ctx.beginPath(); ctx.ellipse(0, -9, 8, 5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(6, -15, 4.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#78350f'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-4, -5); ctx.lineTo(-4, 0); ctx.moveTo(4, -5); ctx.lineTo(4, 0); ctx.stroke();
        ctx.fillStyle = '#ef4444'; ctx.beginPath(); ctx.arc(10, -15, 1.8, 0, Math.PI * 2); ctx.fill();
      }

      if (fElFr >= 120 && fElFr < (isHiddenFinaleActive() ? 160 : 185)) {
        const spX = 11, spY = -18 + Math.sin(t * 5 + i) * 2;
        ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(4, -12); ctx.lineTo(spX, spY); ctx.stroke();
        ctx.fillStyle = Math.sin(t * 24 + i) > 0 ? '#fffbeb' : '#fde68a';
        ctx.beginPath(); ctx.arc(spX, spY, 2.5 + Math.sin(t * 20) * 0.8, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    const targetGrow = (snowAccum >= 0.95 || isGathering || finaleTimer > 0 || camViewIdx === 1) ? 1 : 0;
    snowman.grow += (targetGrow - snowman.grow) * Math.min(1, dt * 2.5);
    snowman.waveT = Math.max(0, snowman.waveT - dt * 1.4);
    snowman.hatPop = Math.max(0, (snowman.hatPop || 0) - dt * 1.25);
    if (snowman.grow > 0.05 && !(cam3DActive && camViewIdx === 1)) {
      if (isGathering && snowman.gatherAnchor === undefined) snowman.gatherAnchor = -rotY + Math.PI * 0.5;
      if (!isGathering) snowman.gatherAnchor = undefined;
      const smAngle = isGathering ? snowman.gatherAnchor : snowman.angle;
      const smDist = isGathering ? (gatherDist + 6) : snowman.dist * spMult;
      const sp = projRaw(Math.cos(smAngle) * smDist, baseY, Math.sin(smAngle) * smDist, cosR, sinR);
      if (sp.sc > 0 && ((isFrontPass && sp.z <= treeCenterZ) || (!isFrontPass && sp.z > treeCenterZ))) {
        snowman.sx = sp.x; snowman.sy = sp.y - 16 * sp.sc; snowman.sr = Math.max(32, 26 * sp.sc);
        const fElSm = finaleTimer > 0 ? (getFinaleDuration() - finaleTimer) : -1;
        const _shSm = getHiddenShift();
        const smJump = (fElSm >= (255 + _shSm) && fElSm < (290 + _shSm)) ? Math.abs(Math.sin(t * 3.5)) * 4 * sp.sc : 0;
        const hatLift = Math.sin(snowman.hatPop * Math.PI) * 18;
        ctx.save(); ctx.translate(sp.x, sp.y - smJump); if (preShowBreath === 2) ctx.rotate(-0.09); ctx.scale(sp.sc * snowman.grow, sp.sc * snowman.grow);
        ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, -10, 11, 0, Math.PI * 2); ctx.arc(0, -25, 7.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#e11d48'; ctx.fillRect(-7, -19, 14, 3.5); ctx.fillRect(2, -19, 3.5, 9);
        ctx.save(); ctx.translate(0, -hatLift); ctx.rotate(Math.sin(snowman.hatPop * Math.PI * 2) * 0.18);
        ctx.fillStyle = '#e11d48'; ctx.fillRect(-6, -34, 12, 3);
        ctx.fillStyle = '#1e293b'; ctx.fillRect(-4.5, -40, 9, 6);
        ctx.restore();
        ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.arc(-2.5, -26.5, 1.2, 0, Math.PI * 2); ctx.arc(2.5, -26.5, 1.2, 0, Math.PI * 2); ctx.arc(0, -12, 1.3, 0, Math.PI * 2); ctx.arc(0, -7, 1.3, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#f97316'; ctx.beginPath(); ctx.moveTo(0, -25); ctx.lineTo(7, -24); ctx.lineTo(0, -23); ctx.closePath(); ctx.fill();
        const waveFreq = (fElSm >= (290.0 + _shSm)) ? Math.sin(t * 5.2) * 0.65 : Math.sin(snowman.waveT * Math.PI * 4) * 0.5;
        ctx.strokeStyle = '#78350f'; ctx.lineWidth = 1.8; ctx.beginPath();
        ctx.moveTo(-9, -13); ctx.lineTo(-18, -19 + waveFreq * 8); ctx.moveTo(9, -13); ctx.lineTo(18, -19 - waveFreq * 8); ctx.stroke();
        if (fElSm >= 120 && fElSm < (isHiddenFinaleActive() ? (160 + _shSm) : 185)) {
          ctx.fillStyle = Math.sin(t * 22) > 0 ? '#fffbeb' : '#fde68a';
          ctx.beginPath(); ctx.arc(19, -20 - waveFreq * 8, 2.7, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }
    } else snowman.sr = 0;
  }
        function drawMagicalCreature(x, y, sc, dir, t, rawCol, state = null) {
    const col = normSealCol(rawCol);
    ctx.save();
    ctx.translate(x, y);
    const tilt = (state && typeof state.tilt === 'number') ? state.tilt : 0;
    ctx.scale(sc * dir * 1.55, sc * 1.55);
    if (tilt !== 0) ctx.rotate(tilt);
    ctx.drawImage(getGlowSprite(col), -38, -38, 76, 76);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (col === '#AE0001') {

      const isPerchedL = !!(state && state.perched);
      const cycle = isPerchedL ? t * 1.4 : t * 7.2, bodyBounce = isPerchedL ? Math.sin(cycle) * 0.6 : Math.sin(cycle) * 2.0, spineBend = isPerchedL ? Math.cos(cycle) * 0.4 : Math.cos(cycle) * 1.5;
      ctx.translate(0, bodyBounce);

      const tailWave = Math.sin(cycle - 1.0) * 6;
      ctx.strokeStyle = '#D3A625'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(-13, -1); ctx.bezierCurveTo(-20, -10 + tailWave, -26, 2 - tailWave, -31, -5 + tailWave * 0.5); ctx.stroke();
      ctx.fillStyle = '#740001'; ctx.beginPath(); ctx.ellipse(-32, -5 + tailWave * 0.5, 3.8, 2.4, -0.4, 0, Math.PI * 2); ctx.fill();

      const fHip = Math.sin(cycle) * 0.7, fKnee = Math.max(0, Math.sin(cycle - 0.7)) * 0.85;
      const bHip = Math.sin(cycle + Math.PI) * 0.7, bKnee = Math.max(0, Math.sin(cycle + Math.PI - 0.7)) * 0.85;

      ctx.strokeStyle = '#D3A625'; ctx.lineWidth = 2.6;
      const bx2 = -10 + Math.sin(bHip + 0.5) * 5.5, by2 = 3 + Math.cos(bHip + 0.5) * 4.5;
      ctx.beginPath(); ctx.moveTo(-10, 1); ctx.lineTo(bx2, by2); ctx.lineTo(bx2 - 2, by2 + 4.5); ctx.stroke();
      const fx2 = 5 + Math.sin(fHip + 0.5) * 5.5, fy2 = 3 + Math.cos(fHip + 0.5) * 4.5;
      ctx.beginPath(); ctx.moveTo(5, 1); ctx.lineTo(fx2, fy2); ctx.lineTo(fx2 + 2.5, fy2 + 4.5); ctx.stroke();

      ctx.fillStyle = '#EEBA30'; ctx.strokeStyle = '#740001'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(-14, -2); ctx.quadraticCurveTo(-3, -6 - spineBend, 8, -5);
      ctx.quadraticCurveTo(12, 0, 8, 5); ctx.quadraticCurveTo(-3, 4 - spineBend * 0.5, -13, 3); ctx.closePath(); ctx.fill(); ctx.stroke();

      ctx.strokeStyle = '#EEBA30'; ctx.lineWidth = 3.0;
      const bx1 = -10 + Math.sin(bHip) * 6.5, by1 = 3 + Math.cos(bHip) * 5;
      ctx.beginPath(); ctx.moveTo(-10, 1); ctx.lineTo(bx1, by1); ctx.lineTo(bx1 + Math.sin(bHip - bKnee) * 6, by1 + Math.cos(bHip - bKnee) * 5); ctx.stroke();
      const fx1 = 6 + Math.sin(fHip) * 6.5, fy1 = 3 + Math.cos(fHip) * 5;
      ctx.beginPath(); ctx.moveTo(6, 1); ctx.lineTo(fx1, fy1); ctx.lineTo(fx1 + Math.sin(fHip + fKnee) * 6, fy1 + Math.cos(fHip + fKnee) * 5); ctx.stroke();

      ctx.fillStyle = '#740001'; ctx.strokeStyle = '#000000'; ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2, r = (i % 2 === 0 ? 10.2 : 8.4) + Math.sin(cycle + i) * 0.5;
        const px = 8.5 + Math.cos(a) * r, py = -3.5 + Math.sin(a) * r;
        i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      }
      ctx.closePath(); ctx.fill(); ctx.stroke();

      ctx.fillStyle = '#AE0001'; ctx.beginPath(); ctx.arc(9.5, -3.5, 7.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#EEBA30'; ctx.strokeStyle = '#740001'; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.arc(10.5, -9.2, 2.3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      ctx.fillStyle = '#EEBA30';
      ctx.beginPath(); ctx.moveTo(10, -8); ctx.lineTo(17.5, -6.5); ctx.lineTo(19.5, -3.5); ctx.lineTo(17.5, -0.8); ctx.lineTo(12.5, 0.2);
      ctx.quadraticCurveTo(9, -3.5, 10, -8); ctx.closePath(); ctx.fill(); ctx.stroke();

      ctx.fillStyle = '#000000'; ctx.beginPath(); ctx.arc(19.0, -4.2, 1.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.ellipse(13.8, -5.2, 1.4, 0.9, -0.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#000000'; ctx.beginPath(); ctx.arc(14.1, -5.2, 0.6, 0, Math.PI * 2); ctx.fill();

    } else if (col === '#2A623D') {

      const waveT = t * 6.5, segs = [];
      for (let s = 0; s < 16; s++) segs.push({ x: 11 - s * 3.1, y: Math.sin(waveT - s * 0.52) * (2.2 + s * 0.40) });

      for (let s = 0; s < segs.length - 1; s++) {
        const taper = 1 - (s / (segs.length - 1)) * 0.84;
        ctx.strokeStyle = '#1A472A'; ctx.lineWidth = 7.4 * taper + 1.2;
        ctx.beginPath(); ctx.moveTo(segs[s].x, segs[s].y); ctx.lineTo(segs[s + 1].x, segs[s + 1].y); ctx.stroke();

        ctx.strokeStyle = '#2A623D'; ctx.lineWidth = 5.0 * taper + 0.6;
        ctx.beginPath(); ctx.moveTo(segs[s].x, segs[s].y); ctx.lineTo(segs[s + 1].x, segs[s + 1].y); ctx.stroke();

        ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)'; ctx.lineWidth = 1.6 * taper + 0.35;
        ctx.beginPath(); ctx.moveTo(segs[s].x, segs[s].y - 1.1 * taper); ctx.lineTo(segs[s + 1].x, segs[s + 1].y - 1.1 * taper); ctx.stroke();

        if (s % 2 === 0 && s < 13) {
          ctx.fillStyle = '#E2E8F0';
          ctx.beginPath(); ctx.arc(segs[s].x, segs[s].y - 0.3 * taper, 1.35 * taper + 0.4, 0, Math.PI * 2); ctx.fill();
        }
      }

      const hy = segs[0].y;
      ctx.save(); ctx.translate(13.5, hy); ctx.rotate(Math.cos(waveT) * 0.22);
      ctx.fillStyle = '#2A623D'; ctx.strokeStyle = '#1A472A'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(-4, -4); ctx.lineTo(6.5, -2.2); ctx.lineTo(7.5, 0.5); ctx.lineTo(4.5, 3.2); ctx.lineTo(-4, 3.8); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#AAAAAA'; ctx.beginPath(); ctx.arc(2.2, -1.3, 1.3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#000000'; ctx.beginPath(); ctx.ellipse(2.4, -1.3, 0.4, 1.0, 0, 0, Math.PI * 2); ctx.fill();

      if (Math.sin(t * 4.2) > -0.1) {
        const tLen = 4.5 + Math.sin(t * 16) * 1.8;
        ctx.strokeStyle = '#AE0001'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(7.5, 0.5); ctx.lineTo(7.5 + tLen, -1.2); ctx.moveTo(7.5 + tLen * 0.55, 0.5); ctx.lineTo(7.5 + tLen, 2.0); ctx.stroke();
      }
      ctx.restore();
    } else if (col === '#223164') {

      ctx.scale(0.80, 0.80);
      const perched = !!(state && state.perched);
      const flaring = !!(state && state.flaring);
      const cyclePos = (t * 0.20) % 1;
      const isSoar = perched ? false : (flaring ? false : cyclePos < 0.70);
      const flapBlend = (perched || isSoar) ? 0 : (flaring ? 0.85 : Math.sin(((cyclePos - 0.70) / 0.30) * Math.PI));
      const phi = t * 4.4;
      const sPhi = Math.sin(phi), cPhi = Math.cos(phi);
      const wristFold = (!perched && sPhi < 0) ? Math.min(1, -sPhi) * flapBlend : 0;
      const spanScale = perched ? 0.44 : (1.0 - wristFold * 0.26);
      const fig8X = Math.sin(phi * 2) * 3.0 * flapBlend;
      const bodyHeave = perched ? Math.sin(t * 1.4) * 0.7 : ((sPhi * 3.0) * flapBlend - (isSoar ? Math.sin(t * 1.1) * 1.1 : 0));
      const bodyPitch = perched ? -0.32 : (flaring ? -0.45 : (-0.08 + cPhi * 0.05 * flapBlend));

      const shX = 2.0, shY = -1.5;
      const elX = perched ? -4.5 : (-7.2 * spanScale + fig8X * 0.3);
      const elY = perched ? 1.5 : (-3.0 + sPhi * 9.5 * flapBlend + (isSoar ? -5.0 : 0));
      const wrX = perched ? -9.8 : (-16.0 * spanScale + fig8X * 0.65 + wristFold * 4.0);
      const wrY = perched ? 3.8 : (-2.0 + Math.sin(phi - 0.6) * 14.5 * flapBlend + (isSoar ? -7.4 : 0));
      const tipX = perched ? -15.5 : (-27.0 * spanScale + fig8X + wristFold * 6.0);
      const tipY = perched ? 6.2 : (-0.8 + Math.sin(phi - 1.1) * 17.5 * flapBlend + (isSoar ? -10.2 : 0));

      ctx.translate(0, -bodyHeave);
      ctx.rotate(bodyPitch);

      if (!perched && (isSoar || sPhi > 0.45)) {
        ctx.save();
        ctx.globalAlpha = isSoar ? 0.34 : 0.20;
        ctx.strokeStyle = '#93c5fd';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.quadraticCurveTo(tipX - 10, tipY + 1.2, tipX - 20, tipY + 3.0);
        ctx.stroke();
        ctx.restore();
      }

      ctx.fillStyle = '#18244a'; ctx.strokeStyle = '#090f24'; ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(shX - 0.5, shY - 0.5);
      ctx.quadraticCurveTo(elX * 0.8, elY * 0.78 - 3.5, wrX * 0.88, wrY * 0.82 - 2.0);
      ctx.lineTo(tipX * 0.88, tipY * 0.85 - 1.0);
      ctx.lineTo(tipX * 0.76, tipY * 0.74 + 3.2);
      ctx.quadraticCurveTo(elX * 0.6, elY * 0.45 + 1.2, 4.0, 0.2);
      ctx.closePath(); ctx.fill(); ctx.stroke();

      const tailFan = 4.6 + (isSoar ? 3.8 : Math.max(0, sPhi) * 3.0);
      ctx.fillStyle = '#0F1D4A'; ctx.strokeStyle = '#946B2D'; ctx.lineWidth = 0.95;
      for (let f = -2; f <= 2; f++) {
        const fy = (f / 2) * tailFan;
        ctx.beginPath();
        ctx.moveTo(-9.5, 1.0);
        ctx.lineTo(-24.2 + Math.abs(f) * 1.4, fy - 1.2);
        ctx.lineTo(-22.2 + Math.abs(f) * 1.4, fy + 2.4);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }

      ctx.strokeStyle = '#d4a853'; ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-3.2, 4.8); ctx.lineTo(-7.2, 7.6); ctx.lineTo(-10.2, 7.1);
      ctx.moveTo(-7.2, 7.6); ctx.lineTo(-9.8, 9.2);
      ctx.stroke();

      ctx.fillStyle = '#223164'; ctx.strokeStyle = '#0b1433'; ctx.lineWidth = 1.15;
      ctx.beginPath(); ctx.ellipse(0, 0, 12.8, 5.8, -0.07, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#2f458a';
      ctx.beginPath(); ctx.ellipse(3.6, -1.0, 6.9, 3.0, -0.08, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = '#0F1D4A'; ctx.strokeStyle = '#080e24'; ctx.lineWidth = 1.05;
      ctx.beginPath(); ctx.arc(10.8, -3.5, 5.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#3b529c';
      ctx.beginPath(); ctx.moveTo(6.2, -6.7); ctx.lineTo(10.4, -8.6); ctx.lineTo(14.4, -6.6); ctx.quadraticCurveTo(10.5, -4.6, 6.2, -6.7); ctx.fill();

      const slotGap = wristFold * 2.2;
      ctx.fillStyle = '#946B2D'; ctx.strokeStyle = '#1e160c'; ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(shX + 1.2, shY - 0.5);
      ctx.quadraticCurveTo(elX * 0.55 + 1.5, elY - 4.2, elX, elY - 1.8);
      ctx.quadraticCurveTo(wrX * 0.9, wrY - 3.0, wrX, wrY);

      ctx.lineTo(tipX, tipY - 1.8 - slotGap * 0.5);
      ctx.lineTo(tipX + 4.0, tipY + 0.5 - slotGap * 0.15);
      ctx.lineTo(tipX - 0.6, tipY + 1.8 + slotGap * 0.35);
      ctx.lineTo(tipX + 4.4, tipY + 3.6 + slotGap * 0.65);
      ctx.lineTo(tipX + 0.5, tipY + 5.2 + slotGap * 0.95);
      ctx.lineTo(tipX + 6.0, tipY + 6.6 + slotGap * 0.7);
      ctx.quadraticCurveTo((elX + wrX) * 0.5 + 2.5, (elY + wrY) * 0.5 + 3.2, 4.4, 1.2);
      ctx.closePath(); ctx.fill(); ctx.stroke();

      ctx.fillStyle = '#c89b4b';
      ctx.beginPath();
      ctx.moveTo(shX, shY - 0.6);
      ctx.quadraticCurveTo(elX * 0.65, elY - 1.8, wrX * 0.85, wrY + 0.6);
      ctx.quadraticCurveTo(elX * 0.55, elY + 2.0, 2.8, 0.2);
      ctx.closePath(); ctx.fill();

      ctx.fillStyle = '#e5b85b'; ctx.strokeStyle = '#3b240b'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.moveTo(15.2, -5.0); ctx.quadraticCurveTo(22.4, -4.5, 20.6, 1.5); ctx.lineTo(18.0, -1.2); ctx.lineTo(15.0, -1.2); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#FFD25F'; ctx.beginPath(); ctx.arc(12.2, -4.4, 1.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#000000'; ctx.beginPath(); ctx.arc(12.6, -4.4, 0.75, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#080e24'; ctx.lineWidth = 1.0;
      ctx.beginPath(); ctx.moveTo(10.6, -6.0); ctx.lineTo(14.0, -5.2); ctx.stroke();

    } else {

      const isPerchedB = !!(state && state.perched);
      const walkT = isPerchedB ? t * 1.5 : t * 7.8, hop = isPerchedB ? 0 : Math.abs(Math.sin(walkT)) * 2.4, step = isPerchedB ? 0 : Math.sin(walkT) * 4.0, sniff = Math.sin(t * 9) * 1.0;
      ctx.translate(0, -hop);

      ctx.fillStyle = '#372E29'; ctx.strokeStyle = '#000000'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.ellipse(-15.5, -1 + Math.sin(t * 10) * 2.2, 4.8, 2.6, -0.35, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      ctx.strokeStyle = '#000000'; ctx.lineWidth = 3.0;
      ctx.beginPath();
      ctx.moveTo(-9, 3); ctx.lineTo(-11 - step, 8.5); ctx.moveTo(-5, 3); ctx.lineTo(-3 + step, 8.5);
      ctx.moveTo(5, 3); ctx.lineTo(3 - step, 8.5); ctx.moveTo(9, 3); ctx.lineTo(11 + step, 8.5);
      ctx.stroke();

      ctx.fillStyle = '#372E29'; ctx.strokeStyle = '#000000'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.ellipse(-1, 1.2, 13.5, 6.2, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      ctx.fillStyle = '#EEBA35';
      ctx.beginPath(); ctx.ellipse(-1, -1.8, 13.0, 4.4, 0, Math.PI, Math.PI * 2); ctx.fill();

      ctx.fillStyle = '#000000'; ctx.strokeStyle = '#FFD25F'; ctx.lineWidth = 1.0;
      ctx.beginPath(); ctx.arc(8.5, -6.2, 2.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      ctx.fillStyle = '#FFD25F'; ctx.strokeStyle = '#372E29'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.ellipse(11.8, -2.2 + sniff * 0.35, 6.4, 4.6, -0.08, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      ctx.strokeStyle = '#000000'; ctx.lineWidth = 2.1;
      ctx.beginPath(); ctx.moveTo(7.5, -4.8); ctx.lineTo(16.0, -3.0 + sniff * 0.35); ctx.stroke();

      ctx.fillStyle = '#000000'; ctx.beginPath(); ctx.arc(18.0, -1.8 + sniff, 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#7D6B5D'; ctx.beginPath(); ctx.arc(13.0, -3.3, 1.2, 0, Math.PI * 2); ctx.fill();
    }

    const wave1 = Math.sin(t * 7.5) * 2.2, wave2 = Math.cos(t * 7.5) * 3.0;
    ctx.fillStyle = 'rgba(254, 243, 199, 0.9)';
    ctx.strokeStyle = '#92400e'; ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(-4, 9.5);
    ctx.quadraticCurveTo(-18, 8 + wave1, -34, 10 + wave2);
    ctx.lineTo(-31, 13.5 + wave2);
    ctx.lineTo(-35, 16 + wave2);
    ctx.quadraticCurveTo(-18, 14.5 + wave1, -4, 15.5);
    ctx.closePath(); ctx.fill(); ctx.stroke();

    ctx.fillStyle = '#fef3c7'; ctx.strokeStyle = '#78350f'; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.roundRect(-5, 9, 15, 7, 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#d97706';
    ctx.beginPath(); ctx.roundRect(-7.2, 8.2, 2.6, 8.6, 1.3); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.roundRect(9.6, 8.2, 2.6, 8.6, 1.3); ctx.fill(); ctx.stroke();

    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(2.5, 12.5, 3.0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fef08a'; ctx.lineWidth = 0.7; ctx.stroke();
    ctx.restore();
  }

  function getTreeTopY() {
    return shapeIdx === 3 ? -treeH / 2 - 42 : (shapeIdx === 1 ? -treeH * 0.67 - 18 : (shapeIdx === 0 ? -treeH * 0.45 - 38 : -treeH / 2 - 18));
  }
  function drawWishRibbonsAndAscension(cosR, sinR, t) {
    const countdownActive = (currentSecLeft <= 300 && currentSecLeft > 0 && finaleTimer <= 0);
    const starTarget = projRaw(0, getTreeTopY(), 0, cosR, sinR);

    if (countdownActive) {
      const easeIO = p => { p = Math.max(0, Math.min(1, p)); return p * p * (3 - 2 * p); };
      const isPort = W < H;
      const gSc = isPort ? 0.42 : 0.50;
      const groundY = H * (isPort ? 0.77 : 0.79);
      const railR = 132 * getStageSpread();

    if (currentSecLeft > 180) {
      const sealP = easeIO((300 - currentSecLeft) / 120);
      const sealDefs = [
        { col: '#AE0001', ang: 0.10, y: -treeH * 0.20 },
        { col: '#EEBA35', ang: 1.67, y:  treeH * 0.12 },
        { col: '#2A623D', ang: 3.24, y:  treeH * 0.02 },
        { col: '#223164', ang: 4.81, y: -treeH * 0.34 }
      ];
      sealDefs.forEach((d, idx) => {
        const ang = d.ang - t * 0.08;
        const p = projRaw(Math.cos(ang) * maxR * 0.78, d.y, Math.sin(ang) * maxR * 0.78, cosR, sinR);
        const pulse = 1 + Math.sin(t * 1.8 + idx) * 0.10;
        ctx.save();
        ctx.globalAlpha = 0.40 + sealP * 0.42;
        ctx.drawImage(getGlowSprite(d.col), p.x - 18 * pulse, p.y - 18 * pulse, 36 * pulse, 36 * pulse);
        ctx.fillStyle = d.col;
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(5, 8 * p.sc), 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      });
    } else if (currentSecLeft <= 180 && currentSecLeft > 120) {

      const wakeP = easeIO((180 - currentSecLeft) / 60);

      const lionTrain = projRaw(Math.cos(trainAngle) * railR, treeH / 2 + 40, Math.sin(trainAngle) * railR, cosR, sinR);
      const lionChase = Math.sin(t * 1.35);
      const lionX = lionTrain.x + lionChase * (isPort ? 34 : 52);
      const lionY = lionTrain.y - 24 - Math.abs(lionChase) * 18;
      drawMagicalCreature(lionX, lionY, gSc * (0.80 + wakeP * 0.20), lionChase >= 0 ? 1 : -1, t, '#AE0001', { perched: false, tilt: -Math.abs(lionChase) * 0.10 });

      const giftRef = landedGifts.length > 0 ? landedGifts[landedGifts.length - 1] : null;
      const badgerBase = giftRef ? { x: giftRef.x - 22, y: H * 0.79 } : projRaw(maxR * 0.54, treeH * 0.32, 34, cosR, sinR);
      const digCycle = (Math.sin(t * 1.55) + 1) * 0.5;
      const badgerX = badgerBase.x + (digCycle - 0.5) * 18;
      const badgerY = badgerBase.y + (digCycle > 0.82 ? 7 : 0);
      drawMagicalCreature(badgerX, badgerY, gSc * 0.92, -1, t + 1.4, '#EEBA35', { perched: false });
      if (digCycle > 0.82 && cursorDust.length < 180) {
        cursorDust.push({ x: badgerX - 8, y: badgerY + 8, vx: -8, vy: -12, al: 0.72, sz: 3.0, col: '#e2e8f0' });
      }

      const snakeTrainAng = trainAngle - 0.45;
      const snakeTrain = projRaw(Math.cos(snakeTrainAng) * railR, treeH / 2 + 36, Math.sin(snakeTrainAng) * railR, cosR, sinR);
      const snakeDir = projRaw(Math.cos(snakeTrainAng + 0.05) * railR, treeH / 2 + 36, Math.sin(snakeTrainAng + 0.05) * railR, cosR, sinR).x >= snakeTrain.x ? 1 : -1;
      drawMagicalCreature(snakeTrain.x + Math.sin(t * 2) * 4, snakeTrain.y - 22, gSc * 0.88, snakeDir, t + 2.6, '#2A623D', { perched: false, crawling: false, tilt: Math.sin(t * 2) * 0.08 });

      const eagleAng = -t * 0.55 + 1.2;
      const eagleR = isPort ? 82 : 118;
      const eagleX = starTarget.x + Math.cos(eagleAng) * eagleR;
      const eagleY = starTarget.y - 24 + Math.sin(eagleAng) * 46;
      const eagleDir = Math.cos(eagleAng + 0.02) >= 0 ? 1 : -1;
      drawMagicalCreature(eagleX, eagleY, gSc * 0.94, eagleDir, t + 0.8, '#223164', { perched: false, flaring: true });
    } else if (currentSecLeft <= 120 && currentSecLeft > 10) {

      const orbitP = easeIO((120 - currentSecLeft) / 110);
      const shrinkP = easeIO((30 - currentSecLeft) / 20);
      const orbitAngle = t * (0.18 + orbitP * 0.12);
      const orbitR = maxR * (0.56 - shrinkP * 0.26);

      const lionTrain = projRaw(Math.cos(trainAngle) * railR, treeH / 2 + 40, Math.sin(trainAngle) * railR, cosR, sinR);
      const lionChase = Math.sin(t * 1.15);
      drawMagicalCreature(lionTrain.x + lionChase * 42, lionTrain.y - 20 - Math.abs(lionChase) * 14, gSc * 0.90, lionChase >= 0 ? 1 : -1, t, '#AE0001', { perched: false, tilt: -Math.abs(lionChase) * 0.08 });

      const badgerAngle = -0.55 + orbitAngle;
      const badger = projRaw(Math.cos(badgerAngle) * orbitR, treeH * 0.18, Math.sin(badgerAngle) * orbitR, cosR, sinR);
      const digging = (Math.sin(t * 1.8) + 1) * 0.5;
      drawMagicalCreature(badger.x, badger.y + (digging > 0.78 ? 6 : 0), gSc * 0.88, -1, t + 1.4, '#EEBA35', { perched: false });

      const snakeTrainAng = trainAngle - 0.45;
      const snakeTrain = projRaw(Math.cos(snakeTrainAng) * railR, treeH / 2 + 36, Math.sin(snakeTrainAng) * railR, cosR, sinR);
      drawMagicalCreature(snakeTrain.x + Math.sin(t * 1.8) * 5, snakeTrain.y - 20, gSc * 0.86, 1, t + 2.6, '#2A623D', { perched: false, crawling: false, tilt: Math.sin(t * 1.8) * 0.07 });

      const eagleAng = -t * 0.58;
      const eagleR = isPort ? 74 : 108;
      let eagleX = starTarget.x + Math.cos(eagleAng) * eagleR;
      let eagleY = starTarget.y - 28 + Math.sin(eagleAng) * 38;
      if (shrinkP > 0.35) {
        eagleX += (starTarget.x - eagleX) * shrinkP;
        eagleY += (starTarget.y - eagleY) * shrinkP;
      }
      drawMagicalCreature(eagleX, eagleY, gSc * 0.92, Math.cos(eagleAng) >= 0 ? 1 : -1, t + 0.8, '#223164', { perched: false, flaring: true });
    } else if (currentSecLeft <= 10 && currentSecLeft > 2) {

      const fusionP = easeIO((10 - currentSecLeft) / 8);
      const ang = t * 0.42;
      const r = maxR * (0.30 - fusionP * 0.20);
      const defs = [
        { col: '#AE0001', ang: ang + 0.10, dir: 1 },
        { col: '#EEBA35', ang: ang + 1.67, dir: -1 },
        { col: '#2A623D', ang: ang + 3.24, dir: -1 },
        { col: '#223164', ang: ang + 4.81, dir: 1 }
      ];
      defs.forEach((d, idx) => {
        const gx = starTarget.x + Math.cos(d.ang) * r;
        const gy = starTarget.y + Math.sin(d.ang) * r;
        ctx.save();
        ctx.globalAlpha = 1 - fusionP * 0.62;
        ctx.drawImage(getGlowSprite(d.col), gx - 30, gy - 30, 60, 60);
        ctx.drawImage(getStarSprite(d.col), gx - 10, gy - 10, 20, 20);
        ctx.restore();
      });
    } else if (currentSecLeft <= 2 && currentSecLeft > 0) {

      const mergeP = easeIO((2 - currentSecLeft) / 2);
      const defs = [
        { col: '#AE0001', ang: 0.10 },
        { col: '#EEBA35', ang: 1.67 },
        { col: '#2A623D', ang: 3.24 },
        { col: '#223164', ang: 4.81 }
      ];
      defs.forEach((d, idx) => {
        const startR = maxR * 0.10;
        const sx = starTarget.x + Math.cos(d.ang + t * 0.38) * startR;
        const sy = starTarget.y + Math.sin(d.ang + t * 0.38) * startR;
        const gx = sx + (starTarget.x - sx) * mergeP;
        const gy = sy + (starTarget.y - sy) * mergeP;
        ctx.save();
        ctx.globalAlpha = 1 - mergeP * 0.78;
        ctx.drawImage(getGlowSprite(d.col), gx - (34 - mergeP * 18), gy - (34 - mergeP * 18), 68 - mergeP * 36, 68 - mergeP * 36);
        ctx.drawImage(getStarSprite(d.col), gx - 10, gy - 10, 20, 20);
        ctx.restore();
      });
    }
    }

    const elapsed = finaleTimer > 0 ? (getFinaleDuration() - finaleTimer) : -1;

    if (currentSecLeft <= 60 && currentSecLeft > 0 && finaleTimer <= 0 && wishList.length > 0) {
      const chP = Math.min(1, Math.max(0, (60 - currentSecLeft) / 60));
      ctx.save();
      wishList.forEach((w, idx) => {
        if (!w.hitBox) return;
        const pulse = 0.25 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(t * (2.5 + chP * 6) + idx), 2);
        ctx.globalAlpha = pulse * (0.25 + chP * 0.55);
        ctx.strokeStyle = w.sealCol || '#fde68a';
        ctx.lineWidth = 1.4 + chP * 1.6;
        ctx.beginPath(); ctx.moveTo(w.hitBox.x + w.hitBox.w * 0.5, w.hitBox.y + w.hitBox.h * 0.5); ctx.lineTo(starTarget.x, starTarget.y); ctx.stroke();
      });
      ctx.restore();
    }

    if (elapsed >= 0 && elapsed < 3.1) {
      if (wishList.length === 0) return;
      const conv = elapsed < 0.5 ? 0 : Math.min(1, (elapsed - 0.5) / 2.4);
      wishList.forEach((w) => {
        const normY = Math.max(0.15, Math.min(0.95, (w.yOffset + treeH * 0.5) / treeH));
        const rx = shapeIdx === 3 ? 135 : (normY * maxR + 24);
        const ang = -t * (38 / rx) + w.phase + conv * 5.0;
        const pFrom = projRaw(Math.cos(ang) * rx * (1 - conv * 0.85), w.yOffset, Math.sin(ang) * rx * (1 - conv * 0.85), cosR, sinR);
        const easeC = Math.pow(conv, 1.6);
        const gx = pFrom.x + (starTarget.x - pFrom.x) * easeC;
        const gy = pFrom.y + (starTarget.y - pFrom.y) * easeC;
        ctx.drawImage(getStarSprite(w.sealCol || '#fde68a'), gx - 18, gy - 18, 36, 36);
      });
      wishList.forEach(w => { w.hitBox = null; });
      return;
    }
    if (elapsed >= 3.1) { wishList.forEach(w => { w.hitBox = null; }); return; }
    if (wishList.length === 0) return;

    const items = wishList.filter(w => !String(w?.id || '').startsWith('ny2027-')).map(w => {
      const isDragged = (draggedWish === w);
      const normY = Math.max(0.15, Math.min(0.95, (w.yOffset + treeH * 0.5) / treeH));
      const isLpDiorama = (shapeIdx === 11);
      const rx = shapeIdx === 3 ? 135 : (isLpDiorama ? 196 : (normY * maxR + 36));
      const rz = shapeIdx === 3 ? 68 : rx;
      if (isDragged) w.phase += (34 / rx) * (1 / 60);
      const ang = -t * (34 / rx) + w.phase;
      w.currentAng = ang;
      const baseWaveY = isLpDiorama ? (-treeH * 0.42 + (Math.sin(w.phase * 2.1) * 28)) : w.yOffset;
      const waveY = isDragged ? w.yOffset : (baseWaveY + (reduceMotion ? 0 : Math.sin(t * 1.9 + w.phase) * 4));
      const p = projRaw(Math.cos(ang) * rx, waveY, Math.sin(ang) * rz, cosR, sinR);
      return { ref: w, rx, rz, ang, waveY, ...p };
    }).filter(it => !it.ref.delivering && it.sc > 0 && it.z <= 28).sort((a, b) => b.z - a.z);

    const prevHitMap = new Map(wishList.map(w => [w, w.hitBox]));
    wishList.forEach(w => { w.hitBox = null; });
    items.forEach(it => {
      const w = it.ref, col = normSealCol(w.sealCol);
      const prevHit = prevHitMap.get(w);
      const meta = sealMeta[col] || sealMeta['#AE0001'];
      const alpha = it.z > -18 ? Math.max(0.28, (28 - it.z) / 46) : 0.96;
      const age = (typeof w.arrivedAt === 'number') ? Math.max(0, t - w.arrivedAt) : 999;
      const isHovered = (draggedWish === w) || (hasMouse && prevHit && mouseX >= prevHit.x && mouseX <= prevHit.x + prevHit.w && mouseY >= prevHit.y && mouseY <= prevHit.y + prevHit.h);
      const showLabel = isHovered || age < 2.6;

      const arrivalBoost = age < 3.5 ? (1 + (1 - age / 3.5) * 0.42) : 1.0;
      const starR = Math.max(9.0, Math.min(13.5, 10.8 * it.sc)) * (isHovered ? 1.28 : 1.0) * arrivalBoost;
      const hitHalf = Math.max(20, starR + 10);
      w.hitBox = { x: it.x - hitHalf, y: it.y - hitHalf, w: hitHalf * 2, h: hitHalf * 2 };
      const pulse = reduceMotion ? 1 : (0.92 + Math.sin(t * 3.1 + w.phase * 1.4) * 0.14);

      ctx.save();
      ctx.globalAlpha = Math.min(1, alpha * pulse);

      const auraSz = starR * (age < 3.5 ? 6.4 : 5.4);
      ctx.drawImage(getGlowSprite(col), it.x - auraSz * 0.5, it.y - auraSz * 0.5, auraSz, auraSz);
      const innerAura = starR * 3.2;
      ctx.globalAlpha = Math.min(1, alpha * (age < 3.5 ? 0.92 : 0.62));
      ctx.drawImage(getGlowSprite('#fef3c7'), it.x - innerAura * 0.5, it.y - innerAura * 0.5, innerAura, innerAura);
      ctx.globalAlpha = Math.min(1, alpha * pulse);

      ctx.translate(it.x, it.y);
      ctx.rotate(reduceMotion ? 0 : Math.sin(t * 1.3 + w.phase) * 0.08);
      const outer = starR, inner = starR * 0.34;
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4 - Math.PI / 2;
        const rr = k % 2 === 0 ? outer : inner;
        if (k === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
      const sg = ctx.createRadialGradient(0, 0, inner * 0.2, 0, 0, outer);
      sg.addColorStop(0, '#fffef6');
      sg.addColorStop(0.45, meta.accent);
      sg.addColorStop(1, col);
      ctx.fillStyle = sg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 251, 235, 0.85)';
      ctx.lineWidth = Math.max(0.8, 1.0 * it.sc);
      ctx.stroke();

      ctx.fillStyle = '#fffdf7';
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(1.5, starR * 0.22), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (showLabel && w.text) {
        ctx.save();
        const tipAlpha = isHovered ? 1 : Math.min(1, Math.max(0, (2.6 - age) / 0.65));
        ctx.globalAlpha = tipAlpha;
        const fs = Math.max(11.5, Math.min(13, Math.round(12 * it.sc)));
        ctx.font = `600 ${fs}px -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif`;
        const maxTipW = Math.min(240, W - 40);
        let tipText = w.text;
        while (tipText.length > 6 && ctx.measureText(tipText).width > maxTipW - 22) tipText = tipText.slice(0, -1);
        if (tipText !== w.text) tipText = tipText.trim() + '…';
        const tw = ctx.measureText(tipText).width + 20;
        const th = fs + 13;
        const tx = Math.max(12 + tw * 0.5, Math.min(W - 12 - tw * 0.5, it.x));
        const ty = Math.max(th + 14, it.y - starR - 14);
        ctx.fillStyle = isWhiteMode ? 'rgba(255, 253, 246, 0.94)' : 'rgba(10, 17, 32, 0.88)';
        ctx.strokeStyle = meta.accent;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(tx - tw * 0.5, ty - th, tw, th, 9);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isWhiteMode ? '#1e293b' : '#fef9ec';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tipText, tx, ty - th * 0.5);
        ctx.restore();
      }
    });
}

  function drawCarouselGoldenHalo(cosR, sinR, t) {
    if (shapeIdx !== CAROUSEL_SHAPE_IDX) return;
    const baseY = treeH / 2 + 52;
    const cp = projRaw(0, baseY, 0, cosR, sinR);
    if (cp.sc <= 0) return;
    const inFin = finaleTimer > 0;
    const elFin = inFin ? (getFinaleDuration() - finaleTimer) : -1;
    const intensity = inFin ? (elFin >= 292 ? 1.18 : 1.04) : 0.72;
    const rx = Math.max(85, 158 * cp.sc);
    const ry = rx * 0.28;

    ctx.save();

    ctx.save();
    ctx.translate(cp.x, cp.y);
    ctx.scale(1, ry / Math.max(1, rx));
    const poolG = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx * 1.18);
    poolG.addColorStop(0, `rgba(253, 224, 71, ${(0.24 * intensity).toFixed(3)})`);
    poolG.addColorStop(0.36, `rgba(217, 159, 62, ${(0.16 * intensity).toFixed(3)})`);
    poolG.addColorStop(0.68, `rgba(120, 82, 34, ${(0.07 * intensity).toFixed(3)})`);
    poolG.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = poolG;
    ctx.beginPath();
    ctx.arc(0, 0, rx * 1.18, 0, Math.PI * 2);
    ctx.fill();

    const rayCount = 8;
    const spin = reduceMotion ? 0 : t * 0.26;
    for (let i = 0; i < rayCount; i++) {
      const a = spin + (i / rayCount) * Math.PI * 2;
      const hueCol = i % 2 === 0 ? 'rgba(254, 243, 199,' : (inFin && i % 4 === 1 ? 'rgba(186, 230, 253,' : 'rgba(251, 191, 36,');
      const alphaR = (0.065 + Math.sin(t * 1.8 + i) * 0.025) * intensity;
      ctx.fillStyle = `${hueCol}${alphaR.toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, rx * 1.05, a - 0.14, a + 0.14);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    const ringSpecs = [
      { r: 0.96, lw: 1.8, a: 0.52 * intensity, dash: [] },
      { r: 0.80, lw: 1.1, a: 0.36 * intensity, dash: [6, 8] },
      { r: 1.12, lw: 0.9, a: 0.24 * intensity, dash: [] }
    ];
    ringSpecs.forEach((sp, ri) => {
      ctx.save();
      ctx.strokeStyle = `rgba(253, 230, 138, ${Math.min(0.82, sp.a).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.8, sp.lw * cp.sc);
      if (sp.dash.length) {
        ctx.setLineDash(sp.dash.map(v => v * cp.sc));
        if (!reduceMotion) ctx.lineDashOffset = -t * 8 * (ri % 2 === 0 ? 1 : -1);
      }
      ctx.beginPath();
      ctx.ellipse(cp.x, cp.y, rx * sp.r, ry * sp.r, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    });

    const glintN = 12;
    for (let i = 0; i < glintN; i++) {
      const a = (i / glintN) * Math.PI * 2 + (reduceMotion ? 0 : t * 0.22);
      const gx = cp.x + Math.cos(a) * rx * 0.92;
      const gy = cp.y + Math.sin(a) * ry * 0.92;
      const tw = 0.35 + Math.max(0, Math.sin(t * 2.4 + i * 1.1)) * 0.65;
      ctx.globalAlpha = tw * 0.58 * intensity;
      ctx.drawImage(getStarSprite(i % 3 === 0 ? '#fffbeb' : '#fde68a'), gx - 6 * cp.sc, gy - 6 * cp.sc, 12 * cp.sc, 12 * cp.sc);
    }
    ctx.restore();
  }

  function drawGroundSnowAccum(t) {
    if (snowAccum <= 0.02 || isSnowGlobe) return;
    const isDioramaHidden = shapeIdx === 4 || shapeIdx === 11 || shapeIdx === 12;
    const isFloatHidden = shapeIdx >= 8 && !isDioramaHidden;
    const heightScale = isDioramaHidden ? 0.46 : (isFloatHidden ? 0.72 : 1.0);
    const alphaScale = isDioramaHidden ? 0.56 : (isFloatHidden ? 0.78 : 1.0);
    const isPortrait = H > W;
    const baseH = H * (0.035 + snowAccum * 0.095) * heightScale;
    const yBase = H - baseH;
    ctx.save();
    ctx.globalAlpha = alphaScale;
    const horizonStep = isPortrait ? 20 : 40;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W + horizonStep; x += horizonStep) {
      const waveScale = isPortrait ? 0.82 : 1;
      const wave = (Math.sin(x * 0.006 + 2.4) * (6 + snowAccum * 12) + Math.cos(x * 0.014 - 0.5) * (3 + snowAccum * 5)) * waveScale * heightScale;
      ctx.lineTo(x, yBase + wave);
    }
    ctx.lineTo(W, H); ctx.closePath();
    const sg = ctx.createLinearGradient(0, yBase - 18, 0, H);
    if (isWhiteMode) {
      sg.addColorStop(0, 'rgba(255, 255, 255, 0.94)');
      sg.addColorStop(1, 'rgba(219, 234, 254, 0.96)');
    } else if (shapeIdx === 4 || shapeIdx === 8) {
      sg.addColorStop(0, 'rgba(255, 251, 240, 0.88)');
      sg.addColorStop(0.5, 'rgba(241, 236, 224, 0.80)');
      sg.addColorStop(1, 'rgba(218, 212, 198, 0.62)');
    } else {
      sg.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
      sg.addColorStop(0.45, 'rgba(241, 245, 249, 0.88)');
      sg.addColorStop(1, 'rgba(226, 232, 240, 0.72)');
    }
    ctx.fillStyle = sg;
    ctx.fill();

    ctx.beginPath();
    for (let x = 0; x <= W + horizonStep; x += horizonStep) {
      const waveScale = isPortrait ? 0.58 : 1;
      const wave = (Math.sin(x * 0.006 + 2.4) * (6 + snowAccum * 12) + Math.cos(x * 0.014 - 0.5) * (3 + snowAccum * 5)) * waveScale * heightScale;
      if (x === 0) ctx.moveTo(x, yBase + wave);
      else ctx.lineTo(x, yBase + wave);
    }
    ctx.strokeStyle = isWhiteMode ? 'rgba(255, 255, 255, 0.95)' : 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = isDioramaHidden ? 1.5 : 2;
    ctx.stroke();

    const glintCnt = Math.floor((6 + snowAccum * 12) * heightScale);
    for (let i = 0; i < glintCnt; i++) {
      const gx = ((i * 197 + 43) % 1000) / 1000 * W;
      const gy = yBase + 10 + ((i * 89) % 100) / 100 * Math.max(8, baseH - 14);
      const ga = Math.max(0, Math.sin(t * 2.2 + i * 1.7)) * 0.55 * snowAccum * alphaScale;
      if (ga > 0.08) {
        ctx.globalAlpha = ga;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(gx, gy, 1.6, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }

  let carouselSpinBoost = 0, carouselLanternPulse = 0;
  let carouselRidePhase = Math.PI * 0.35, carouselGallopPhase = 0;
  const carouselRingBursts = [], carouselFloatNotes = [];
  function spawnCarouselRingBurst(x, y, col = '#fde68a') {
    if (carouselRingBursts.length > 10) carouselRingBursts.shift();
    carouselRingBursts.push({ x, y, col, age: 0, maxAge: 1.05 });
    for (let k = 0; k < 14 && cursorDust.length < 240; k++) {
      const a = (k / 14) * Math.PI * 2;
      const spd = 48 + Math.random() * 62;
      cursorDust.push({ x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd - 12, al: 1, sz: 2.8 + Math.random() * 2, col: k % 2 ? '#fffbeb' : col });
    }
  }
  function spawnCarouselNoteBurst(x, y, count = 6) {
    const glyphs = ['♪', '♫', '♬'];
    const cols = ['#fde68a', '#f9a8d4', '#bae6fd', '#a7f3d0'];
    for (let k = 0; k < count && carouselFloatNotes.length < 36; k++) {
      carouselFloatNotes.push({
        x: x + (Math.random() - 0.5) * 90,
        y: y + (Math.random() - 0.5) * 40,
        vx: (Math.random() - 0.5) * 32,
        vy: -36 - Math.random() * 34,
        ph: Math.random() * 6.28,
        sz: 14 + Math.random() * 8,
        glyph: glyphs[k % glyphs.length],
        col: cols[k % cols.length],
        age: 0,
        maxAge: 2.2 + Math.random() * 0.9
      });
    }
  }
  function drawCarouselViewpointFX(cosR, sinR, t, dt) {
    if (shapeIdx !== CAROUSEL_SHAPE_IDX) return;
    carouselSpinBoost = Math.max(0, carouselSpinBoost - dt * 0.55);
    carouselLanternPulse = Math.max(0, carouselLanternPulse - dt * 0.42);
    const motionK = reduceMotion ? 0.35 : 1.0;

    if (!cam3DActive && finaleTimer <= 0) {
      ctx.save();
      ctx.strokeStyle = isWhiteMode ? 'rgba(180, 130, 40, 0.24)' : 'rgba(253, 230, 138, 0.26)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let i = 0; i <= 36; i++) {
        const a = (i / 36) * Math.PI * 2 + t * 0.25;
        const p = projRaw(Math.cos(a) * 144, -22 + Math.sin(a * 3 + t * 1.4) * 3 * motionK, Math.sin(a) * 144, cosR, sinR);
        if (p.sc <= 0) continue;
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    if (cam3DActive && camViewIdx === 1) {
      const lCols = ['#fb7185', '#fbbf24', '#34d399', '#38bdf8', '#c084fc'];
      const nLan = 12;
      ctx.save();
      ctx.strokeStyle = 'rgba(253, 230, 138, 0.52)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        const sag = Math.abs(Math.sin(a * nLan * 0.5)) * 12;
        const p = projRaw(Math.cos(a) * 136, -8 + sag, Math.sin(a) * 136, cosR, sinR);
        if (p.sc <= 0) continue;
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      for (let i = 0; i < nLan; i++) {
        const a = (i / nLan) * Math.PI * 2;
        const sway = Math.sin(t * 2.1 + i * 0.8) * 3 * motionK;
        const p = projRaw(Math.cos(a) * 136, 4 + sway * 0.4, Math.sin(a) * 136, cosR, sinR);
        if (p.sc <= 0) continue;
        const chase = carouselLanternPulse > 0 ? Math.max(0, Math.sin(t * 14 - i * 0.9)) : 0;
        const r = Math.max(3.5, (7.5 + chase * 3.5) * p.sc);
        const col = lCols[i % lCols.length];
        ctx.globalAlpha = 0.28 + chase * 0.45 + carouselLanternPulse * 0.18;
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(p.x, p.y, r * 2.1, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 0.96;
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.ellipse(p.x, p.y, r * 0.82, r, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fffbeb';
        ctx.beginPath(); ctx.arc(p.x, p.y - r * 0.1, r * 0.34, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    if (cam3DActive && camViewIdx === 2) {
      ctx.save();
      for (let rIdx = 0; rIdx < 2; rIdx++) {
        const gradCol = rIdx === 0 ? '#fde68a' : '#f9a8d4';
        ctx.strokeStyle = gradCol;
        ctx.globalAlpha = 0.62;
        ctx.lineWidth = rIdx === 0 ? 2.6 : 1.9;
        ctx.beginPath();
        let started = false;
        for (let s = 0; s <= 56; s++) {
          const frac = s / 56;
          const a = frac * Math.PI * 4 + t * (0.9 + rIdx * 0.35) + rIdx * Math.PI;
          const rad = 148 + Math.sin(frac * Math.PI * 2 + t) * 26 * motionK;
          const yy = -125 + frac * 225 + Math.cos(a * 0.5) * 14 * motionK;
          const p = projRaw(Math.cos(a) * rad, yy, Math.sin(a) * rad, cosR, sinR);
          if (p.sc <= 0) continue;
          if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }
      ctx.restore();
      if (Math.random() < (reduceMotion ? 0.015 : 0.045) && carouselFloatNotes.length < 18) {
        spawnCarouselNoteBurst(W * (0.28 + Math.random() * 0.44), H * (0.38 + Math.random() * 0.22), 1);
      }
    }

    if (cam3DActive && camViewIdx === 3) {
      ctx.save();
      const nBells = 6;
      for (let i = 0; i < nBells; i++) {
        const a = (i / nBells) * Math.PI * 2 + t * 0.35;
        const p = projRaw(Math.cos(a) * 124, -44, Math.sin(a) * 124, cosR, sinR);
        if (p.sc <= 0) continue;
        const swing = Math.sin(carouselGallopPhase * 1.1 + i * 1.1) * 0.28 * motionK;
        const sz = Math.max(5, Math.min(20, 12 * p.sc));
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(swing);
        ctx.globalAlpha = 0.25 + carouselSpinBoost * 0.22;
        ctx.drawImage(goldSprite, -sz * 2.2, -sz * 1.4, sz * 4.4, sz * 4.4);
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(-sz * 0.72, sz * 0.65);
        ctx.quadraticCurveTo(-sz * 0.55, -sz * 0.65, 0, -sz * 0.78);
        ctx.quadraticCurveTo(sz * 0.55, -sz * 0.65, sz * 0.72, sz * 0.65);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#fef3c7';
        ctx.beginPath(); ctx.arc(0, sz * 0.74, sz * 0.24, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      ctx.restore();
      if (Math.random() < (reduceMotion ? 0.02 : 0.06 + carouselSpinBoost * 0.05) && carouselFloatNotes.length < 24) {
        spawnCarouselNoteBurst(W * (0.2 + Math.random() * 0.6), H * (0.34 + Math.random() * 0.34), 1);
      }
    }

    for (let i = carouselRingBursts.length - 1; i >= 0; i--) {
      const rb = carouselRingBursts[i];
      rb.age += dt;
      if (rb.age >= rb.maxAge) { carouselRingBursts.splice(i, 1); continue; }
      const p = rb.age / rb.maxAge;
      const ease = 1 - Math.pow(1 - p, 2.2);
      const rad = 16 + ease * (W < H ? 92 : 126);
      ctx.save();
      ctx.globalAlpha = (1 - p) * 0.92;
      ctx.strokeStyle = rb.col;
      ctx.lineWidth = Math.max(1.2, 4.2 * (1 - p));
      ctx.beginPath(); ctx.ellipse(rb.x, rb.y, rad, rad * 0.36, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#fffbeb';
      ctx.lineWidth = Math.max(0.8, 1.8 * (1 - p));
      ctx.beginPath(); ctx.ellipse(rb.x, rb.y, rad * 0.72, rad * 0.26, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    for (let i = carouselFloatNotes.length - 1; i >= 0; i--) {
      const fn = carouselFloatNotes[i];
      fn.age += dt;
      if (fn.age >= fn.maxAge) { carouselFloatNotes.splice(i, 1); continue; }
      fn.x += (fn.vx + Math.sin(t * 2.6 + fn.ph) * 18) * dt;
      fn.y += fn.vy * dt;
      const p = fn.age / fn.maxAge;
      ctx.save();
      ctx.globalAlpha = Math.sin(p * Math.PI) * 0.92;
      ctx.font = `700 ${Math.round(fn.sz)}px Georgia, serif`;
      ctx.fillStyle = fn.col;
      if (!isMobileDevice && getQuality() !== 'low') {
        ctx.shadowColor = fn.col;
        ctx.shadowBlur = 10;
      }
      ctx.textAlign = 'center';
      ctx.fillText(fn.glyph, fn.x, fn.y);
      ctx.restore();
    }
  }

  function getSnowGlobeGeom() {
    const cx = W * 0.5;
    const isPort = W < H;
    const R = Math.min(W * (isPort ? 0.43 : 0.41), H * 0.37);
    const cy = H * 0.46;
    const floorY = cy + R * 0.78;
    const baseTop = cy + R * 0.90;
    const baseH = R * 0.28;
    return { cx, cy, R, floorY, baseTop, baseH, isPort };
  }
  function drawSnowGlobeOverlay(dt) {
    if (!isSnowGlobe) return;
    const { cx, cy, R, floorY } = getSnowGlobeGeom();
    ctx.save();
    ctx.fillStyle = isWhiteMode ? 'rgba(170, 198, 226, 0.48)' : 'rgba(2, 6, 15, 0.64)';
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.arc(cx, cy, R, 0, Math.PI * 2, true); ctx.fill();

    const glassRim = ctx.createRadialGradient(cx, cy, R * 0.7, cx, cy, R);
    glassRim.addColorStop(0, 'rgba(255, 255, 255, 0)');
    glassRim.addColorStop(0.76, 'rgba(186, 230, 253, 0.1)');
    glassRim.addColorStop(0.93, 'rgba(224, 242, 254, 0.32)');
    glassRim.addColorStop(1, 'rgba(255, 255, 255, 0.62)');
    ctx.fillStyle = glassRim; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();

    const floorGrad = ctx.createRadialGradient(cx, floorY, 5, cx, floorY, R * 0.64);
    floorGrad.addColorStop(0, 'rgba(255, 255, 255, 0.55)'); floorGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = floorGrad; ctx.beginPath(); ctx.ellipse(cx, floorY, R * 0.64, R * 0.15, 0, 0, Math.PI * 2); ctx.fill();

    [-0.42, -0.26, 0.27, 0.43].forEach((ox, idx) => {
      const scaleH = (idx === 1 || idx === 2) ? 1.12 : 0.94;
      const hx = cx + R * ox, hy = floorY - R * 0.032;
      const hw = R * 0.088 * scaleH, hh = R * 0.068 * scaleH;
      const roofPeakY = hy - hh * 1.78;

      ctx.fillStyle = isWhiteMode ? 'rgba(71,85,105,0.22)' : 'rgba(2,6,23,0.45)';
      ctx.beginPath(); ctx.ellipse(hx, hy + 1, hw * 0.68, hh * 0.16, 0, 0, Math.PI * 2); ctx.fill();

      const wallG = ctx.createLinearGradient(hx - hw * 0.5, hy, hx + hw * 0.5, hy);
      if (isWhiteMode) { wallG.addColorStop(0, '#cbd5e1'); wallG.addColorStop(0.6, '#f1f5f9'); wallG.addColorStop(1, '#94a3b8'); }
      else { wallG.addColorStop(0, '#3b2416'); wallG.addColorStop(0.55, '#5b3922'); wallG.addColorStop(1, '#2b180d'); }
      ctx.fillStyle = wallG;
      ctx.fillRect(hx - hw * 0.5, hy - hh, hw, hh);

      const chX = hx + (idx % 2 === 0 ? 1 : -1) * hw * 0.26;
      ctx.fillStyle = isWhiteMode ? '#64748b' : '#475569';
      ctx.fillRect(chX - hw * 0.1, roofPeakY + hh * 0.15, hw * 0.2, hh * 0.55);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(chX - hw * 0.12, roofPeakY + hh * 0.12, hw * 0.24, hh * 0.09);
      for (let s = 0; s < 2; s++) {
        const st = (t * 0.5 + idx * 0.7 + s * 0.5) % 1;
        ctx.fillStyle = `rgba(241, 245, 249, ${(1 - st) * 0.42})`;
        ctx.beginPath(); ctx.arc(chX + Math.sin(t * 1.8 + idx + s * 2) * hw * 0.1, roofPeakY + hh * 0.05 - st * hh * 0.7, hw * (0.08 + st * 0.1), 0, Math.PI * 2); ctx.fill();
      }

      ctx.strokeStyle = isWhiteMode ? '#64748b' : '#26140a'; ctx.lineWidth = Math.max(0.8, hw * 0.045);
      ctx.strokeRect(hx - hw * 0.5, hy - hh, hw, hh);

      ctx.fillStyle = isWhiteMode ? '#475569' : '#7f1d1d';
      ctx.beginPath(); ctx.moveTo(hx - hw * 0.66, hy - hh + 1); ctx.lineTo(hx, roofPeakY); ctx.lineTo(hx + hw * 0.66, hy - hh + 1); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(2.0, hw * 0.14); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(hx - hw * 0.64, hy - hh + 0.5); ctx.lineTo(hx, roofPeakY); ctx.lineTo(hx + hw * 0.64, hy - hh + 0.5); ctx.stroke();

      ctx.fillStyle = isWhiteMode ? '#92400e' : '#3d2212';
      const dw = hw * 0.24, dh = hh * 0.42;
      ctx.beginPath(); ctx.roundRect(hx - dw * 0.5, hy - dh, dw, dh, [dw * 0.5, dw * 0.5, 0, 0]); ctx.fill();

      const glow = 0.85 + Math.sin(t * 2.2 + idx * 1.3) * 0.12;
      const winCol = `rgba(254, 240, 138, ${glow})`;
      const drawWin = (wx, wy, ww, wh) => {
        ctx.fillStyle = winCol; ctx.fillRect(wx - ww * 0.5, wy - wh * 0.5, ww, wh);
        ctx.strokeStyle = '#451a03'; ctx.lineWidth = Math.max(0.6, hw * 0.032);
        ctx.beginPath(); ctx.moveTo(wx, wy - wh * 0.5); ctx.lineTo(wx, wy + wh * 0.5); ctx.moveTo(wx - ww * 0.5, wy); ctx.lineTo(wx + ww * 0.5, wy); ctx.stroke();
      };
      drawWin(hx - hw * 0.29, hy - hh * 0.56, hw * 0.2, hh * 0.24);
      drawWin(hx + hw * 0.29, hy - hh * 0.56, hw * 0.2, hh * 0.24);
      drawWin(hx, hy - hh * 1.24, hw * 0.16, hh * 0.18);
    });

    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R - 2, 0, Math.PI * 2); ctx.clip();
    const gBound = 0.94;
    const dampAir = Math.exp(-dt * 1.45);
    const dampRad = Math.exp(-dt * 2.2);
    globeGlitter.forEach(g => {
      if (!g.settled) {
        g.vyNorm += 0.62 * dt;
        g.vyNorm *= Math.exp(-dt * 0.95);
        g.yNorm += g.vyNorm * dt;
        g.a += g.omega * dt;
        g.omega *= dampAir;
        g.rNorm = Math.max(0.06, Math.min(0.86, g.rNorm + g.vrNorm * dt));
        g.vrNorm *= dampRad;

        const dxNorm = Math.cos(g.a) * g.rNorm;
        const maxYNorm = Math.sqrt(Math.max(0.02, gBound * gBound - dxNorm * dxNorm));
        if (g.yNorm < -maxYNorm) { g.yNorm = -maxYNorm; g.vyNorm = Math.abs(g.vyNorm) * 0.2; }
        if (g.yNorm >= maxYNorm) {
          g.yNorm = maxYNorm;
          g.vyNorm = 0;
          g.vrNorm *= 0.25;
          if (Math.abs(dxNorm) > 0.60) {
            g.rNorm = Math.max(0.06, g.rNorm - dt * 0.32);
          }
          g.omega *= Math.exp(-dt * 7.5);
          const curDx = Math.cos(g.a) * g.rNorm;
          if (Math.abs(g.omega) < 0.04 && Math.abs(curDx) <= 0.60) { g.omega = 0; g.vrNorm = 0; g.settled = true; }
        }
      }
      const dxNorm = Math.cos(g.a) * g.rNorm;
      const maxYNorm = Math.sqrt(Math.max(0.02, gBound * gBound - dxNorm * dxNorm));
      const drawYNorm = g.settled ? maxYNorm : Math.min(maxYNorm, g.yNorm);
      const gx = cx + dxNorm * R;
      const gy = cy + drawYNorm * R;
      ctx.drawImage(goldSprite, gx - g.sz * 2, gy - g.sz * 2, g.sz * 4, g.sz * 4);
    });
    ctx.restore();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)'; ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();

    const baseTop = cy + R * 0.90, baseW = R * 1.24, baseH = R * 0.28;

    ctx.fillStyle = isWhiteMode ? 'rgba(30, 58, 95, 0.18)' : 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath(); ctx.ellipse(cx, baseTop + baseH + 3, baseW * 0.54, baseH * 0.18, 0, 0, Math.PI * 2); ctx.fill();

    const baseGrad = ctx.createLinearGradient(cx - baseW * 0.5, baseTop, cx + baseW * 0.5, baseTop);
    if (isWhiteMode) {
      baseGrad.addColorStop(0, '#64748b'); baseGrad.addColorStop(0.22, '#f8fafc'); baseGrad.addColorStop(0.5, '#ffffff'); baseGrad.addColorStop(0.78, '#cbd5e1'); baseGrad.addColorStop(1, '#64748b');
    } else {
      baseGrad.addColorStop(0, '#1f0e05'); baseGrad.addColorStop(0.22, '#783f1d'); baseGrad.addColorStop(0.5, '#5c2d12'); baseGrad.addColorStop(0.78, '#3f1e0b'); baseGrad.addColorStop(1, '#1a0c04');
    }
    ctx.fillStyle = baseGrad;
    ctx.beginPath();
    ctx.moveTo(cx - baseW * 0.45, baseTop);
    ctx.lineTo(cx + baseW * 0.45, baseTop);
    ctx.quadraticCurveTo(cx + baseW * 0.52, baseTop + baseH * 0.55, cx + baseW * 0.48, baseTop + baseH);
    ctx.quadraticCurveTo(cx, baseTop + baseH + R * 0.055, cx - baseW * 0.48, baseTop + baseH);
    ctx.quadraticCurveTo(cx - baseW * 0.52, baseTop + baseH * 0.55, cx - baseW * 0.45, baseTop);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = isWhiteMode ? '#94a3b8' : '#b45309'; ctx.lineWidth = 1.8; ctx.stroke();

    const collarGrad = ctx.createLinearGradient(cx - baseW * 0.45, baseTop, cx + baseW * 0.45, baseTop);
    if (isWhiteMode) { collarGrad.addColorStop(0, '#94a3b8'); collarGrad.addColorStop(0.5, '#e2e8f0'); collarGrad.addColorStop(1, '#94a3b8'); }
    else { collarGrad.addColorStop(0, '#2e1608'); collarGrad.addColorStop(0.32, '#a16207'); collarGrad.addColorStop(0.5, '#fde68a'); collarGrad.addColorStop(0.68, '#a16207'); collarGrad.addColorStop(1, '#2e1608'); }
    ctx.fillStyle = collarGrad;
    ctx.beginPath(); ctx.ellipse(cx, baseTop + 1, baseW * 0.45, baseH * 0.16, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = isWhiteMode ? 'rgba(15, 23, 42, 0.24)' : 'rgba(0, 0, 0, 0.58)';
    ctx.beginPath(); ctx.ellipse(cx, baseTop + 0.5, baseW * 0.34, baseH * 0.11, 0, 0, Math.PI * 2); ctx.fill();

    const pW = baseW * 0.66, pH = baseH * 0.54, pX = cx - pW * 0.5, pY = baseTop + baseH * 0.30;

    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath(); ctx.roundRect(pX, pY + 3.2, pW, pH, 7); ctx.fill();

    const rimGrad = ctx.createLinearGradient(pX, pY, pX, pY + pH);
    if (isWhiteMode) { rimGrad.addColorStop(0, '#ffffff'); rimGrad.addColorStop(0.5, '#94a3b8'); rimGrad.addColorStop(1, '#334155'); }
    else { rimGrad.addColorStop(0, '#fef08a'); rimGrad.addColorStop(0.5, '#d97706'); rimGrad.addColorStop(1, '#78350f'); }
    ctx.fillStyle = rimGrad;
    ctx.beginPath(); ctx.roundRect(pX, pY, pW, pH, 7); ctx.fill();

    const inPad = 2.8;
    const plateGrad = ctx.createLinearGradient(pX, pY, pX + pW, pY + pH);
    if (isWhiteMode) { plateGrad.addColorStop(0, '#e2e8f0'); plateGrad.addColorStop(0.45, '#f8fafc'); plateGrad.addColorStop(1, '#cbd5e1'); }
    else { plateGrad.addColorStop(0, '#5c2d12'); plateGrad.addColorStop(0.28, '#92400e'); plateGrad.addColorStop(0.52, '#b45309'); plateGrad.addColorStop(0.8, '#78350f'); plateGrad.addColorStop(1, '#451a03'); }
    ctx.fillStyle = plateGrad;
    ctx.beginPath(); ctx.roundRect(pX + inPad, pY + inPad, pW - inPad * 2, pH - inPad * 2, 5); ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)'; ctx.lineWidth = 1.0;
    ctx.beginPath(); ctx.moveTo(pX + 9, pY + inPad + 1.2); ctx.lineTo(pX + pW - 9, pY + inPad + 1.2); ctx.stroke();

    const rvOff = 7;
    [[pX + rvOff, pY + pH * 0.5], [pX + pW - rvOff, pY + pH * 0.5]].forEach(([rx, ry]) => {
      ctx.fillStyle = isWhiteMode ? '#475569' : '#451a03'; ctx.beginPath(); ctx.arc(rx, ry + 0.6, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = isWhiteMode ? '#f1f5f9' : '#fde68a'; ctx.beginPath(); ctx.arc(rx, ry, 1.8, 0, Math.PI * 2); ctx.fill();
    });

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isWhiteMode ? 'rgba(28, 12, 3, 0.42)' : 'rgba(28, 12, 3, 0.72)';
    ctx.font = `bold ${Math.max(8.5, Math.round(R * 0.032))}px Georgia, serif`;
    const globeYr = String(new Date(Date.now() + virtualOffsetMs).getFullYear());
    ctx.fillText(globeYr, cx, pY + pH * 0.31 + 0.8);
    ctx.font = `bold ${Math.max(8.5, Math.round(R * 0.034))}px Georgia, serif`;
    ctx.fillText('MERRY CHRISTMAS', cx, pY + pH * 0.69 + 0.8);
    ctx.fillStyle = isWhiteMode ? '#1e293b' : '#fef3c7';
    ctx.font = `bold ${Math.max(8.5, Math.round(R * 0.032))}px Georgia, serif`;
    ctx.fillText(globeYr, cx, pY + pH * 0.31);
    ctx.font = `bold ${Math.max(8.5, Math.round(R * 0.034))}px Georgia, serif`;
    ctx.fillText('MERRY CHRISTMAS', cx, pY + pH * 0.69);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.44)'; ctx.lineWidth = 9; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.91, Math.PI * 1.12, Math.PI * 1.38); ctx.stroke();
    ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(cx, cy, R * 0.91, Math.PI * 1.43, Math.PI * 1.48); ctx.stroke();
    ctx.restore();
  }

  function drawUserOrnaments(cosR, sinR, t) {
    for (let i = 0; i < userOrnaments.length; i++) { userOrnaments[i].sr = 0; }
    if (hideOrnaments || shapeIdx === CAROUSEL_SHAPE_IDX) return;
    for (let i = 0; i < userOrnaments.length; i++) {
      const uo = userOrnaments[i]; uo.scalePop = Math.min(1, uo.scalePop + 0.08);
      const p = projRaw(uo.anchor.x * 1.04, uo.anchor.y, uo.anchor.z * 1.04, cosR, sinR);
      if (p.sc <= 0 || p.z > treeCenterZ + 25) continue;
      const cdPulse = (currentSecLeft <= 10 && currentSecLeft >= 3 && finaleTimer <= 0) ? (1.0 + Math.abs(Math.sin(t * Math.PI * 2)) * 0.16) : 1.0;
      const _shB = getHiddenShift();
      const finBeat = (finaleTimer > 0 && (getFinaleDuration() - finaleTimer) >= (255 + _shB) && (getFinaleDuration() - finaleTimer) < (290 + _shB)) ? (1.0 + Math.abs(Math.sin(t * 4.5 + i)) * 0.12) : 1.0;
      const s = p.sc * uo.scalePop * cdPulse * finBeat * (0.94 + Math.sin(t * 3 + (uo.phase || 0)) * 0.08);
      const r = 11.5 * s;
      uo.sx = p.x; uo.sy = p.y; uo.sr = Math.max(24, r * 1.65);
      ctx.globalAlpha = p.z > treeCenterZ ? Math.max(0.25, 1 - (p.z - treeCenterZ) / 25) : 1.0;
      drawVectorOrnament(p.x, p.y, r, uo.kind, uo.col);
      if (draggedOrnament === uo) {
        ctx.save();
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.x, p.y, r * 1.38, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1.0;
  }
  function drawCafeLPInterior(t) {

    const w = W, h = H, cx = w * 0.5;
    const isFin = finaleTimer > 0;
    const isNarrow = w < 620;
    const isShort = h < 500;
    const wScale = w < h ? 0.86 : 1.0;
    const cosR = Math.cos(rotY), sinR = Math.sin(rotY);
    const pCenter = projRaw(0, 0, 0, cosR, sinR);
    const pTableBack = projRaw(0, -102 * wScale, 0, cosR, sinR);
    const pTableMid = projRaw(0, 82 * wScale, 0, cosR, sinR);
    const pTableFront = projRaw(0, 152 * wScale, 0, cosR, sinR);
    const tableBackY = Math.max(h * 0.44, Math.min(h * 0.64, pTableBack.sc > 0 ? pTableBack.y : h * 0.50));
    const tableFrontY = Math.max(tableBackY + 90, Math.min(h * 0.90, pTableFront.sc > 0 ? pTableFront.y : h * 0.78));
    const wallBotY = tableBackY + 8;

    ctx.save();
    if (isFin) ctx.globalAlpha = 0.34;

    const wallG = ctx.createLinearGradient(0, 0, 0, wallBotY);
    if (isWhiteMode) {
      wallG.addColorStop(0, '#f3e7d5');
      wallG.addColorStop(0.65, '#e8d5bb');
      wallG.addColorStop(1, '#d7be9e');
    } else {
      wallG.addColorStop(0, '#18100c');
      wallG.addColorStop(0.55, '#2b1b13');
      wallG.addColorStop(1, '#3b2418');
    }
    ctx.fillStyle = wallG;
    ctx.fillRect(0, 0, w, wallBotY);

    const slatW = Math.max(22, Math.min(34, w / 34));
    for (let x = 0; x < w; x += slatW) {
      const distCenter = Math.abs(x + slatW * 0.5 - cx) / (w * 0.5);
      const a = isWhiteMode ? 0.08 + distCenter * 0.05 : 0.22 + distCenter * 0.14;
      ctx.fillStyle = isWhiteMode ? `rgba(128, 90, 56, ${a.toFixed(3)})` : `rgba(10, 6, 4, ${a.toFixed(3)})`;
      ctx.fillRect(x, 0, 2, wallBotY);
      ctx.fillStyle = isWhiteMode ? 'rgba(255, 250, 240, 0.09)' : 'rgba(196, 138, 86, 0.035)';
      ctx.fillRect(x + 2, 0, slatW * 0.25, wallBotY);
    }

    const winW = Math.min(isNarrow ? w * 0.56 : w * 0.28, 290);
    const winTop = Math.max(h * 0.07, isShort ? 24 : 52);
    const winBot = Math.max(winTop + 95, wallBotY - 12);
    const winCx = cx;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(winCx - winW * 0.5, winBot);
    ctx.lineTo(winCx - winW * 0.5, winTop + winW * 0.48);
    ctx.arc(winCx, winTop + winW * 0.48, winW * 0.5, Math.PI, 0, false);
    ctx.lineTo(winCx + winW * 0.5, winBot);
    ctx.closePath();
    const skyG = ctx.createLinearGradient(winCx, winTop, winCx, winBot);
    if (isWhiteMode) {
      skyG.addColorStop(0, '#c8dff4');
      skyG.addColorStop(0.6, '#e5f0fb');
      skyG.addColorStop(1, '#fff6e3');
    } else {
      skyG.addColorStop(0, '#0a1430');
      skyG.addColorStop(0.62, '#182b57');
      skyG.addColorStop(1, '#364d7d');
    }
    ctx.fillStyle = skyG;
    ctx.fill();
    ctx.clip();

    const orbX = winCx + winW * 0.20, orbY = winTop + winW * 0.36;
    const orbG = ctx.createRadialGradient(orbX, orbY, 2, orbX, orbY, isWhiteMode ? 48 : 30);
    orbG.addColorStop(0, isWhiteMode ? 'rgba(255, 250, 224, 0.92)' : 'rgba(254, 243, 199, 0.85)');
    orbG.addColorStop(1, 'rgba(254, 243, 199, 0)');
    ctx.fillStyle = orbG;
    ctx.beginPath(); ctx.arc(orbX, orbY, isWhiteMode ? 48 : 30, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = isWhiteMode ? 'rgba(255, 255, 255, 0.82)' : 'rgba(232, 244, 255, 0.72)';
    const flakeCount = getQuality() === 'low' ? 12 : 22;
    const winH = Math.max(80, winBot - winTop);
    for (let i = 0; i < flakeCount; i++) {
      const fx = winCx - winW * 0.46 + ((i * 53 + Math.sin(t * 0.7 + i) * 14) % (winW * 0.92) + winW * 0.92) % (winW * 0.92);
      const fy = winTop + ((t * (14 + (i % 5) * 3) + i * 31) % winH);
      const r = 1.0 + (i % 3) * 0.65;
      ctx.beginPath(); ctx.arc(fx, fy, r, 0, Math.PI * 2); ctx.fill();
    }

    ctx.fillStyle = isWhiteMode ? '#9eb4c9' : '#0b1429';
    for (let p = -2; p <= 2; p++) {
      const px = winCx + p * (winW * 0.20);
      const ph = 26 + ((p * 7 + 13) % 18);
      ctx.beginPath();
      ctx.moveTo(px - 18, winBot + 4);
      ctx.lineTo(px, winBot - ph);
      ctx.lineTo(px + 18, winBot + 4);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    ctx.strokeStyle = isWhiteMode ? '#8a6240' : '#24150c';
    ctx.lineWidth = Math.max(6, w * 0.005);
    ctx.beginPath();
    ctx.moveTo(winCx - winW * 0.5, winBot);
    ctx.lineTo(winCx - winW * 0.5, winTop + winW * 0.48);
    ctx.arc(winCx, winTop + winW * 0.48, winW * 0.5, Math.PI, 0, false);
    ctx.lineTo(winCx + winW * 0.5, winBot);
    ctx.stroke();
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(winCx, winTop + 2); ctx.lineTo(winCx, winBot);
    ctx.moveTo(winCx - winW * 0.5, winTop + (winBot - winTop) * 0.54);
    ctx.lineTo(winCx + winW * 0.5, winTop + (winBot - winTop) * 0.54);
    ctx.stroke();

    if (!isNarrow && w >= 660) {
      const shelfX = Math.max(28, cx - winW * 0.5 - 195);
      const shelfW = Math.min(148, cx - winW * 0.5 - shelfX - 24);
      if (shelfW > 64) {
        const shelfY = Math.max(h * 0.28, winTop + 86);
        const spineCols = ['#c2593f', '#e7d5b4', '#4d6f5f', '#d9a441', '#3b5678', '#b86f52', '#dcd1bd', '#5e4434'];
        for (let i = 0; i < 8; i++) {
          const sx = shelfX + 6 + i * ((shelfW - 12) / 8);
          const sh = 42 + (i % 3) * 6;
          ctx.fillStyle = spineCols[i];
          ctx.fillRect(sx, shelfY - sh, Math.max(6, (shelfW - 18) / 8 - 1.5), sh);
        }
        ctx.fillStyle = isWhiteMode ? '#7c5332' : '#4a2d18';
        ctx.fillRect(shelfX - 4, shelfY, shelfW + 8, 7);
        ctx.fillStyle = isWhiteMode ? 'rgba(60,36,18,0.18)' : 'rgba(0,0,0,0.42)';
        ctx.fillRect(shelfX, shelfY + 7, shelfW + 2, 5);
      }

      const artX = cx + winW * 0.5 + 36;
      const artW = Math.min(92, w - artX - 32);
      if (artW > 54) {
        const artH = artW * 1.24;
        const artY = Math.max(h * 0.20, winTop + 34);
        ctx.fillStyle = isWhiteMode ? '#7c5332' : '#3a2213';
        ctx.fillRect(artX - 5, artY - 5, artW + 10, artH + 10);
        ctx.fillStyle = isWhiteMode ? '#f7eedd' : '#1f1612';
        ctx.fillRect(artX, artY, artW, artH);

        ctx.fillStyle = '#c2593f';
        ctx.beginPath(); ctx.arc(artX + artW * 0.5, artY + artH * 0.44, artW * 0.26, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = isWhiteMode ? '#3d2817' : '#e8d7b9';
        ctx.fillRect(artX + artW * 0.22, artY + artH * 0.78, artW * 0.56, 3);
        ctx.fillRect(artX + artW * 0.30, artY + artH * 0.84, artW * 0.40, 2);
      }
    }

    if (!isWhiteMode) {
      cafeBokehDots.forEach(b => {
        const bx = b.x * w + Math.sin(t * 0.3 + b.ph) * 12;
        const by = b.y * (wallBotY * 0.92) + Math.cos(t * 0.35 + b.ph) * 8;
        const bg = ctx.createRadialGradient(bx, by, 2, bx, by, b.r * 0.9);
        bg.addColorStop(0, 'rgba(255, 198, 120, 0.085)');
        bg.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(bx, by, b.r * 0.9, 0, Math.PI * 2); ctx.fill();
      });
    }

    const lampY = Math.max(24, winTop - 4);
    const coneBotY = tableFrontY - 12;
    const coneG = ctx.createLinearGradient(cx, lampY, cx, coneBotY);
    coneG.addColorStop(0, isWhiteMode ? 'rgba(255, 240, 200, 0.24)' : 'rgba(255, 196, 108, 0.26)');
    coneG.addColorStop(0.55, isWhiteMode ? 'rgba(255, 232, 180, 0.08)' : 'rgba(245, 168, 76, 0.09)');
    coneG.addColorStop(1, 'rgba(245, 168, 76, 0)');
    ctx.fillStyle = coneG;
    ctx.beginPath();
    ctx.moveTo(cx - 18, lampY + 12);
    ctx.lineTo(cx + 18, lampY + 12);
    ctx.lineTo(cx + (isNarrow ? w * 0.56 : 310), coneBotY);
    ctx.lineTo(cx - (isNarrow ? w * 0.56 : 310), coneBotY);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = isWhiteMode ? '#4a3525' : '#120b07';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, lampY); ctx.stroke();
    ctx.fillStyle = isWhiteMode ? '#4a3525' : '#2c1a10';
    ctx.beginPath();
    ctx.arc(cx, lampY + 12, 22, Math.PI, 0, false);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffe2a4';
    ctx.beginPath(); ctx.ellipse(cx, lampY + 13, 18, 4, 0, 0, Math.PI * 2); ctx.fill();

    const tableG = ctx.createLinearGradient(0, tableBackY, 0, tableFrontY);
    if (isWhiteMode) {
      tableG.addColorStop(0, '#c89b6e');
      tableG.addColorStop(0.55, '#b28154');
      tableG.addColorStop(1, '#986940');
    } else {
      tableG.addColorStop(0, '#3a2214');
      tableG.addColorStop(0.45, '#59361f');
      tableG.addColorStop(1, '#442816');
    }
    ctx.fillStyle = tableG;
    ctx.beginPath();
    ctx.moveTo(0, tableBackY);
    ctx.lineTo(w, tableBackY);
    ctx.lineTo(w, tableFrontY);
    ctx.lineTo(0, tableFrontY);
    ctx.closePath();
    ctx.fill();

    const poolG = ctx.createRadialGradient(cx, (tableBackY + tableFrontY) * 0.52, 20, cx, (tableBackY + tableFrontY) * 0.52, Math.min(w * 0.45, 360));
    poolG.addColorStop(0, isWhiteMode ? 'rgba(255, 246, 224, 0.24)' : 'rgba(255, 198, 118, 0.16)');
    poolG.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = poolG;
    ctx.fillRect(0, tableBackY, w, tableFrontY - tableBackY);

    ctx.strokeStyle = isWhiteMode ? 'rgba(72, 42, 18, 0.14)' : 'rgba(18, 9, 4, 0.28)';
    ctx.lineWidth = 1;
    for (let g = 1; g <= 6; g++) {
      const gy = tableBackY + Math.pow(g / 6.5, 1.3) * (tableFrontY - tableBackY);
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
    }

    const apronH = Math.max(18, Math.min(28, h * 0.036));
    const apronG = ctx.createLinearGradient(0, tableFrontY, 0, tableFrontY + apronH);
    apronG.addColorStop(0, isWhiteMode ? '#8a5d36' : '#351e10');
    apronG.addColorStop(1, isWhiteMode ? '#5f3c20' : '#1b0e07');
    ctx.fillStyle = apronG;
    ctx.fillRect(0, tableFrontY, w, apronH);
    const floorG = ctx.createLinearGradient(0, tableFrontY + apronH, 0, h);
    floorG.addColorStop(0, isWhiteMode ? '#d4c3aa' : '#110a06');
    floorG.addColorStop(1, isWhiteMode ? '#baa68b' : '#050302');
    ctx.fillStyle = floorG;
    ctx.fillRect(0, tableFrontY + apronH, w, h - (tableFrontY + apronH));

    if (pTableMid.sc > 0 && pCenter.sc > 0) {
      const shW = Math.min(w * 0.42, 228 * wScale * pTableMid.sc);
      const shH = Math.max(22, 44 * wScale * pTableMid.sc);
      const shY = Math.min(tableFrontY - 12, Math.max(tableBackY + 18, pTableMid.y - 12 * wScale));
      const shG = ctx.createRadialGradient(pCenter.x, shY, shW * 0.12, pCenter.x, shY, shW);
      shG.addColorStop(0, 'rgba(8, 4, 2, 0.56)');
      shG.addColorStop(0.65, 'rgba(8, 4, 2, 0.24)');
      shG.addColorStop(1, 'rgba(8, 4, 2, 0)');
      ctx.fillStyle = shG;
      ctx.beginPath(); ctx.ellipse(pCenter.x, shY, shW, shH, 0, 0, Math.PI * 2); ctx.fill();
    }

    if (!isNarrow && w >= 680) {
      const propScale = Math.min(1.0, Math.max(0.72, w / 1180));
      const propY = tableBackY + (tableFrontY - tableBackY) * 0.56;

      const slX = Math.max(46, cx - Math.min(w * 0.34, 345));
      const slS = 72 * propScale;
      ctx.save();
      ctx.translate(slX, propY - slS * 0.38);
      ctx.rotate(-0.11);

      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.beginPath(); ctx.ellipse(6, slS * 0.52, slS * 0.62, 7, 0, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = '#120f0d';
      ctx.beginPath(); ctx.arc(slS * 0.34, 0, slS * 0.44, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#c2593f';
      ctx.beginPath(); ctx.arc(slS * 0.34, 0, slS * 0.14, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = '#f4e6cc';
      ctx.fillRect(-slS * 0.5, -slS * 0.5, slS, slS);
      ctx.fillStyle = '#c2593f';
      ctx.beginPath(); ctx.arc(0, -slS * 0.06, slS * 0.25, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#472d1c';
      ctx.fillRect(-slS * 0.36, slS * 0.26, slS * 0.72, 3);
      ctx.fillRect(-slS * 0.28, slS * 0.34, slS * 0.56, 2);
      ctx.restore();

      const mgX = Math.min(w - 58, cx + Math.min(w * 0.34, 340));
      const mgY = propY + 8;
      const ms = propScale;
      ctx.save();
      ctx.translate(mgX, mgY);

      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.beginPath(); ctx.ellipse(4, 14 * ms, 30 * ms, 9 * ms, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#e6d8c3';
      ctx.beginPath(); ctx.ellipse(0, 10 * ms, 28 * ms, 8 * ms, 0, 0, Math.PI * 2); ctx.fill();

      ctx.strokeStyle = '#efe3cf';
      ctx.lineWidth = 4.5 * ms;
      ctx.beginPath(); ctx.arc(17 * ms, -6 * ms, 8 * ms, -Math.PI * 0.5, Math.PI * 0.5); ctx.stroke();

      const mugG = ctx.createLinearGradient(-18 * ms, -20 * ms, 18 * ms, 10 * ms);
      mugG.addColorStop(0, '#fffaf0');
      mugG.addColorStop(0.65, '#e8dac4');
      mugG.addColorStop(1, '#c7b398');
      ctx.fillStyle = mugG;
      ctx.beginPath();
      ctx.roundRect(-18 * ms, -24 * ms, 36 * ms, 34 * ms, [3 * ms, 3 * ms, 11 * ms, 11 * ms]);
      ctx.fill();

      ctx.fillStyle = '#8b5732';
      ctx.beginPath(); ctx.ellipse(0, -23 * ms, 15.5 * ms, 4.6 * ms, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#f2e0c4';
      ctx.beginPath(); ctx.ellipse(-2 * ms, -23 * ms, 6 * ms, 2.1 * ms, -0.1, 0, Math.PI * 2); ctx.fill();

      for (let s = 0; s < 3; s++) {
        const sp = ((t * 0.42 + s * 0.33) % 1);
        const sx = (s - 1) * 7 * ms;
        const alpha = Math.sin(sp * Math.PI) * (isWhiteMode ? 0.34 : 0.24);
        ctx.strokeStyle = isWhiteMode ? `rgba(255, 255, 255, ${alpha.toFixed(3)})` : `rgba(255, 240, 214, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 2.0 * ms;
        ctx.lineCap = 'round';
        ctx.beginPath();
        const y0 = -28 * ms - sp * 12 * ms;
        ctx.moveTo(sx + Math.sin(t * 2 + s) * 3, y0);
        ctx.bezierCurveTo(
          sx - 7 * ms, y0 - 16 * ms,
          sx + 8 * ms, y0 - 30 * ms,
          sx + Math.sin(t * 1.6 + s * 2) * 5 * ms, y0 - 44 * ms
        );
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.restore();
  }
  function drawGreatHallInterior(t) {

    const w = W, h = H, cx = w * 0.5;
    const isFin = finaleTimer > 0;
    const winW = Math.min(w * 0.27, 260);
    const winTop = h * 0.15, winBot = h * 0.60;
    const horizonY = h * 0.64;
    ctx.save();
    if (isFin) ctx.globalAlpha = 0.36;

    const wallG = ctx.createLinearGradient(0, 0, 0, horizonY);
    wallG.addColorStop(0, isWhiteMode ? '#cfc3b2' : '#121014');
    wallG.addColorStop(0.50, isWhiteMode ? '#c2b29d' : '#1f1918');
    wallG.addColorStop(1, isWhiteMode ? '#af9e87' : '#2b201b');
    ctx.fillStyle = wallG;
    ctx.fillRect(0, 0, w, horizonY);

    ctx.strokeStyle = isWhiteMode ? 'rgba(92, 74, 56, 0.14)' : 'rgba(8, 6, 8, 0.42)';
    ctx.lineWidth = 1;
    const blockH = Math.max(18, h * 0.045);
    for (let ry = 0, row = 0; ry < horizonY; ry += blockH, row++) {
      ctx.beginPath(); ctx.moveTo(0, ry); ctx.lineTo(w, ry); ctx.stroke();
      const offset = (row % 2) * 34;
      for (let rx = offset; rx < w; rx += 68) {
        ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(rx, ry + blockH); ctx.stroke();
      }
    }

    ctx.fillStyle = isWhiteMode ? 'rgba(94, 68, 46, 0.32)' : 'rgba(18, 12, 10, 0.78)';
    ctx.fillRect(0, horizonY - h * 0.115, w, h * 0.115);
    ctx.strokeStyle = isWhiteMode ? 'rgba(110, 82, 54, 0.35)' : 'rgba(118, 86, 52, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, horizonY - h * 0.115); ctx.lineTo(w, horizonY - h * 0.115); ctx.stroke();

    [-1, 1].forEach(side => {
      const tapX = cx + side * w * 0.32;
      const archTop = h * 0.22, archBot = horizonY - h * 0.12, aw = Math.min(w * 0.13, 126);
      ctx.fillStyle = isWhiteMode ? 'rgba(120, 102, 82, 0.20)' : 'rgba(12, 10, 12, 0.55)';
      ctx.beginPath();
      ctx.moveTo(tapX - aw * 0.5, archBot);
      ctx.lineTo(tapX - aw * 0.5, archTop + 36);
      ctx.quadraticCurveTo(tapX, archTop - 16, tapX + aw * 0.5, archTop + 36);
      ctx.lineTo(tapX + aw * 0.5, archBot);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = isWhiteMode ? 'rgba(90, 72, 56, 0.35)' : 'rgba(92, 74, 58, 0.32)';
      ctx.lineWidth = 3; ctx.stroke();

      if (w >= 480) {
        const bw = aw * 0.54, bh = (archBot - archTop) * 0.62;
        ctx.fillStyle = isWhiteMode ? 'rgba(127, 29, 29, 0.65)' : 'rgba(78, 22, 22, 0.72)';
        ctx.beginPath();
        ctx.moveTo(tapX - bw * 0.5, archTop + 34);
        ctx.lineTo(tapX + bw * 0.5, archTop + 34);
        ctx.lineTo(tapX + bw * 0.5, archTop + 34 + bh * 0.82);
        ctx.lineTo(tapX, archTop + 34 + bh);
        ctx.lineTo(tapX - bw * 0.5, archTop + 34 + bh * 0.82);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(196, 154, 82, 0.42)';
        ctx.lineWidth = 1.4; ctx.stroke();
      }
    });

    const winG = ctx.createLinearGradient(cx, winTop, cx, winBot);
    winG.addColorStop(0, '#0f1d45');
    winG.addColorStop(0.55, '#1d3a7a');
    winG.addColorStop(1, '#4b73b8');
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx - winW * 0.5, winBot);
    ctx.lineTo(cx - winW * 0.45, winTop + (winBot - winTop) * 0.42);
    ctx.quadraticCurveTo(cx - winW * 0.36, winTop + 22, cx, winTop);
    ctx.quadraticCurveTo(cx + winW * 0.36, winTop + 22, cx + winW * 0.45, winTop + (winBot - winTop) * 0.42);
    ctx.lineTo(cx + winW * 0.5, winBot);
    ctx.closePath();
    ctx.fillStyle = winG; ctx.fill(); ctx.clip();

    ctx.fillStyle = 'rgba(226, 238, 255, 0.48)';
    for (let s = 0; s < 14; s++) {
      const sx = cx + Math.sin(s * 3.9) * winW * 0.40;
      const sy = winTop + 24 + ((s * 31) % Math.max(40, winBot - winTop - 36));
      ctx.beginPath(); ctx.arc(sx, sy, 1.0 + (s % 2) * 0.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(15, 13, 18, 0.80)';
    ctx.lineWidth = Math.max(1.2, w * 0.002);
    for (let m = -3; m <= 3; m++) {
      ctx.beginPath();
      ctx.moveTo(cx + m * (winW * 0.13), winTop);
      ctx.lineTo(cx + m * (winW * 0.15), winBot);
      ctx.stroke();
    }
    for (let r = 1; r <= 5; r++) {
      const ry = winTop + ((winBot - winTop) * r) / 6;
      ctx.beginPath(); ctx.moveTo(cx - winW * 0.55, ry); ctx.lineTo(cx + winW * 0.55, ry); ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = isWhiteMode ? '#7c6b58' : '#120f12';
    ctx.lineWidth = Math.max(5, w * 0.006);
    ctx.beginPath();
    ctx.moveTo(cx - winW * 0.5, winBot);
    ctx.lineTo(cx - winW * 0.45, winTop + (winBot - winTop) * 0.42);
    ctx.quadraticCurveTo(cx - winW * 0.36, winTop + 22, cx, winTop);
    ctx.quadraticCurveTo(cx + winW * 0.36, winTop + 22, cx + winW * 0.45, winTop + (winBot - winTop) * 0.42);
    ctx.lineTo(cx + winW * 0.5, winBot);
    ctx.stroke();

    const beamG = ctx.createLinearGradient(cx, winTop, cx, h * 0.88);
    beamG.addColorStop(0, 'rgba(147, 197, 253, 0.12)');
    beamG.addColorStop(1, 'rgba(147, 197, 253, 0)');
    ctx.fillStyle = beamG;
    ctx.beginPath();
    ctx.moveTo(cx - winW * 0.30, winTop + 50);
    ctx.lineTo(cx + winW * 0.30, winTop + 50);
    ctx.lineTo(cx + winW * 0.90, h * 0.88);
    ctx.lineTo(cx - winW * 0.90, h * 0.88);
    ctx.closePath(); ctx.fill();

    const floorG = ctx.createLinearGradient(0, horizonY, 0, h);
    floorG.addColorStop(0, isWhiteMode ? '#d4c6b0' : '#322720');
    floorG.addColorStop(0.55, isWhiteMode ? '#bfae94' : '#241b17');
    floorG.addColorStop(1, isWhiteMode ? '#a8957b' : '#16100f');
    ctx.fillStyle = floorG;
    ctx.fillRect(0, horizonY, w, h - horizonY);
    ctx.strokeStyle = isWhiteMode ? 'rgba(92, 74, 56, 0.18)' : 'rgba(10, 7, 6, 0.48)';
    ctx.lineWidth = 1.2;
    for (let k = -5; k <= 5; k++) {
      ctx.beginPath();
      ctx.moveTo(cx + k * (w * 0.055), horizonY);
      ctx.lineTo(cx + k * (w * 0.24), h);
      ctx.stroke();
    }
    for (let r = 1; r <= 5; r++) {
      const f = Math.pow(r / 5, 1.5);
      const ry = horizonY + (h - horizonY) * f;
      ctx.beginPath(); ctx.moveTo(0, ry); ctx.lineTo(w, ry); ctx.stroke();
    }

    if (w >= 400) {
      [-1, 1].forEach(side => {

        const farInX = cx + side * w * 0.20, farOutX = cx + side * w * 0.30;
        const nearInX = cx + side * w * 0.31, nearOutX = cx + side * w * 0.52;
        const ty0 = horizonY + (h - horizonY) * 0.06;
        const ty1 = h * 0.90;

        ctx.fillStyle = 'rgba(0,0,0,0.38)';
        ctx.beginPath();
        ctx.moveTo(farInX, ty0 + 10); ctx.lineTo(farOutX, ty0 + 10);
        ctx.lineTo(nearOutX, ty1 + 16); ctx.lineTo(nearInX - side * 12, ty1 + 16);
        ctx.closePath(); ctx.fill();

        ctx.fillStyle = isWhiteMode ? '#523420' : '#26160d';
        ctx.beginPath();
        ctx.moveTo(farInX, ty0); ctx.lineTo(nearInX, ty1);
        ctx.lineTo(nearInX, ty1 + 18); ctx.lineTo(farInX, ty0 + 10);
        ctx.closePath(); ctx.fill();

        ctx.fillStyle = isWhiteMode ? '#7a5234' : '#3d2417';
        ctx.beginPath();
        ctx.moveTo(farInX, ty0); ctx.lineTo(farOutX, ty0);
        ctx.lineTo(nearOutX, ty1); ctx.lineTo(nearInX, ty1);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = isWhiteMode ? 'rgba(60, 36, 22, 0.5)' : 'rgba(156, 114, 62, 0.32)';
        ctx.lineWidth = 1.4; ctx.stroke();

        const rfIn0 = farInX + (farOutX - farInX) * 0.25, rfOut0 = farInX + (farOutX - farInX) * 0.75;
        const rfIn1 = nearInX + (nearOutX - nearInX) * 0.25, rfOut1 = nearInX + (nearOutX - nearInX) * 0.75;
        ctx.fillStyle = isWhiteMode ? 'rgba(248, 240, 224, 0.72)' : 'rgba(218, 200, 174, 0.24)';
        ctx.beginPath();
        ctx.moveTo(rfIn0, ty0 + 2); ctx.lineTo(rfOut0, ty0 + 2);
        ctx.lineTo(rfOut1, ty1 - 2); ctx.lineTo(rfIn1, ty1 - 2);
        ctx.closePath(); ctx.fill();

        const bfIn0 = farInX - side * w * 0.032, bfOut0 = farInX - side * w * 0.008;
        const bfIn1 = nearInX - side * w * 0.068, bfOut1 = nearInX - side * w * 0.022;
        ctx.fillStyle = isWhiteMode ? '#634027' : '#2c1910';
        ctx.beginPath();
        ctx.moveTo(bfIn0, ty0 + 10); ctx.lineTo(bfOut0, ty0 + 10);
        ctx.lineTo(bfOut1, ty1 + 6); ctx.lineTo(bfIn1, ty1 + 6);
        ctx.closePath(); ctx.fill();

        for (let c = 0; c < 4; c++) {
          const cf = 0.16 + c * 0.23;
          const gx = (rfIn0 + rfOut0) * 0.5 + ((rfIn1 + rfOut1) * 0.5 - (rfIn0 + rfOut0) * 0.5) * cf;
          const gy = ty0 + (ty1 - ty0) * cf;
          const sz = 1 + cf * 0.9;
          ctx.fillStyle = 'rgba(212, 175, 95, 0.52)';
          ctx.beginPath(); ctx.ellipse(gx - side * 12 * sz, gy, 4 * sz, 2 * sz, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = 'rgba(255, 244, 214, 0.72)';
          ctx.fillRect(gx - 1.2 * sz, gy - 7 * sz, 2.4 * sz, 7 * sz);
          ctx.save();
          ctx.globalAlpha = 0.24;
          ctx.drawImage(goldSprite, gx - 10 * sz, gy - 17 * sz, 20 * sz, 20 * sz);
          ctx.restore();
        }
      });
    }

    const torchYs = [horizonY - h * 0.17, horizonY - h * 0.13];
    [-1, 1].forEach(side => {
      [0.39, 0.47].forEach((xf, ti) => {
        const px = cx + side * w * xf;
        ctx.fillStyle = isWhiteMode ? 'rgba(130,116,100,0.45)' : 'rgba(16, 13, 15, 0.72)';
        ctx.fillRect(px - 7, h * 0.10, 14, horizonY - h * 0.10);
        const ty = torchYs[ti];
        const flick = 0.90 + Math.sin(t * 7.5 + ti * 2.1 + side) * 0.10;
        const glowR = (ti === 0 ? 24 : 30) * flick;
        ctx.save();
        ctx.globalAlpha = 0.28;
        ctx.drawImage(goldSprite, px - glowR, ty - glowR, glowR * 2, glowR * 2);
        ctx.restore();
        ctx.fillStyle = '#c2692b';
        ctx.beginPath(); ctx.ellipse(px, ty - 2, 2.6, 5.2 * flick, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fde68a';
        ctx.beginPath(); ctx.ellipse(px, ty - 1, 1.2, 2.8 * flick, 0, 0, Math.PI * 2); ctx.fill();
      });
    });

    ctx.strokeStyle = isWhiteMode ? '#5c4636' : '#150f0d';
    for (let a = 0; a < 3; a++) {
      const archY = h * (0.04 + a * 0.08);
      const spread = w * (0.56 - a * 0.06);
      ctx.lineWidth = Math.max(7, (15 - a * 2.5) * (w / 1200));
      ctx.beginPath();
      ctx.moveTo(cx - spread, h * 0.46 - a * 20);
      ctx.quadraticCurveTo(cx - spread * 0.45, archY, cx, archY - 12);
      ctx.quadraticCurveTo(cx + spread * 0.45, archY, cx + spread, h * 0.46 - a * 20);
      ctx.stroke();
    }

    hallAmbMotes.forEach(m => {
      const mx = ((m.x + Math.sin(t * 0.3 + m.ph) * 0.02 + 1) % 1) * w;
      const my = ((m.y - t * m.sp) % 1 + 1) % 1 * (horizonY * 1.1);
      const ma = 0.14 + Math.abs(Math.sin(t * 1.7 + m.ph)) * 0.24;
      ctx.fillStyle = `rgba(245, 208, 118, ${ma.toFixed(2)})`;
      ctx.beginPath(); ctx.arc(mx, my, 1.4, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
  }

  let secretPropHit = { x: -999, y: -999, r: 0, mode: -1 }, secretPropHits = [], bellWave = 0;
  function drawSecretTreeProps(cosR, sinR, t) {
    secretPropHit.r = 0; secretPropHits.length = 0;
    castleTourT = Math.max(0, castleTourT - 0.012);
    snowOwlFlutterT = Math.max(0, snowOwlFlutterT - 0.014);
    spiritGlowT = Math.max(0, spiritGlowT - 0.012);
    knightBurstT = Math.max(0, knightBurstT - 0.016);
    ukeStrumT = Math.max(0, ukeStrumT - 0.020);
    beeHopT = Math.max(0, beeHopT - 0.024);
    coffeeSwirlT = Math.max(0, coffeeSwirlT - 0.022);

    const targetLpSpd = lpPlaying ? 1.0 : 0.0;
    lpSpeed += (targetLpSpd - lpSpeed) * 0.05;
    lpAngle += lpSpeed * 0.032;
    const targetArm = lpPlaying ? 0.0 : -0.44;
    lpArmAngle += (targetArm - lpArmAngle) * 0.08;

    if (shapeIdx === 4) {

      const hallHouses = [
        { name: '붉은 사자', sealCol: '#AE0001', bg: '#7f1d1d', trim: '#d4a359', worldX: -222, topY: -95, botY: 50, dir: 1 },
        { name: '황금 오소리', sealCol: '#EEBA35', bg: '#926d12', trim: '#fde68a', worldX: -158, topY: -182, botY: -40, dir: 1 },
        { name: '푸른 독수리', sealCol: '#223164', bg: '#172554', trim: '#cbd5e1', worldX: 158, topY: -182, botY: -40, dir: -1 },
        { name: '초록 뱀', sealCol: '#2A623D', bg: '#14532d', trim: '#cbd5e1', worldX: 222, topY: -95, botY: 50, dir: -1 }
      ];
      hallHouses.forEach((h, idx) => {
        const rx = h.worldX * cosR, rz = -h.worldX * sinR;
        const topP = projRaw(rx, h.topY, rz, cosR, sinR);
        const botP = projRaw(rx, h.botY, rz, cosR, sinR);
        if (topP.sc <= 0 || botP.sc <= 0) return;
        const isFocused = (castleTourT > 0 && (castleActiveHouse === -1 || castleActiveHouse === idx));
        const bw = 30 * topP.sc * (isFocused ? 1.08 : 1.0);
        const bh = Math.max(70, botP.y - topP.y);
        const sway = Math.sin(t * 1.5 + idx * 1.1) * 3 * topP.sc;
        ctx.save();
        ctx.globalAlpha = isFocused ? 0.90 : 0.70;
        ctx.fillStyle = h.bg;
        ctx.beginPath();
        ctx.moveTo(topP.x - bw * 0.5, topP.y);
        ctx.lineTo(topP.x + bw * 0.5, topP.y);
        ctx.lineTo(topP.x + bw * 0.48 + sway, topP.y + bh - bw * 0.45);
        ctx.lineTo(topP.x + sway, topP.y + bh);
        ctx.lineTo(topP.x - bw * 0.48 + sway, topP.y + bh - bw * 0.45);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = isFocused ? '#FEF08A' : h.trim;
        ctx.lineWidth = (isFocused ? 2.0 : 1.2) * topP.sc; ctx.stroke();
        ctx.restore();
        const hopY = isFocused ? Math.sin(castleTourT * Math.PI * 2) * 10 * topP.sc : 0;
        drawMagicalCreature(topP.x + sway * 0.4, topP.y + bh * 0.44 - Math.abs(hopY), topP.sc * 0.58, h.dir, t * 0.8 + idx, h.sealCol);
        secretPropHits.push({ x: topP.x, y: topP.y + bh * 0.45, r: Math.max(36, bw * 1.05), mode: 4, houseIdx: idx, houseName: h.name });
      });

      for (let k = 0; k < 16; k++) {
        const side = k % 2 === 0 ? -1 : 1, row = Math.floor(k / 2);
        const wx = side * (162 + (row % 3) * 62), wy = -235 + row * 22 + Math.sin(t * 1.45 + k) * 5, wz = ((row % 3) - 1) * 44;
        const rx = wx * cosR + wz * sinR, rz = -wx * sinR + wz * cosR;
        const cp = projRaw(rx, wy, rz, cosR, sinR);
        if (cp.sc <= 0) continue;
        const flick = 0.90 + Math.sin(t * 9 + k * 1.7) * 0.10;
        const ch = (11 + (k % 3) * 3.5) * cp.sc;
        ctx.save();
        ctx.globalAlpha = 0.72;
        ctx.translate(cp.x, cp.y);
        ctx.fillStyle = '#ede0be';
        ctx.fillRect(-1.6 * cp.sc, 0, 3.2 * cp.sc, ch);
        ctx.globalAlpha = 0.24;
        ctx.drawImage(goldSprite, -9 * cp.sc * flick, -10 * cp.sc * flick, 18 * cp.sc * flick, 18 * cp.sc * flick);
        ctx.globalAlpha = 0.82;
        ctx.fillStyle = '#d97706';
        ctx.beginPath(); ctx.ellipse(0, -2.5 * cp.sc, 1.4 * cp.sc, 3.0 * cp.sc * flick, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fef3c7';
        ctx.beginPath(); ctx.ellipse(0, -1.8 * cp.sc, 0.7 * cp.sc, 1.6 * cp.sc * flick, 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }

      const tipP = projRaw(0, -treeH * 0.61, 0, cosR, sinR);
      if (tipP.sc > 0) {
        const fs = 48 * tipP.sc;
        ctx.save();
        ctx.globalAlpha = 0.92;
        ctx.drawImage(getStarSprite('#fffbeb'), tipP.x - fs * 0.55, tipP.y - fs * 0.55, fs * 1.1, fs * 1.1);
        ctx.drawImage(goldSprite, tipP.x - fs * 0.85, tipP.y - fs * 0.85, fs * 1.7, fs * 1.7);
        ctx.restore();
      }

      const owlP = projRaw(112 * cosR + 28 * sinR, -138 - Math.sin(t * 2.6) * 5, -112 * sinR + 28 * cosR, cosR, sinR);
      if (owlP.sc > 0) {
        const wingFlap = Math.sin(t * (snowOwlFlutterT > 0 ? 16 : 6)) * 11 * owlP.sc;
        ctx.save(); ctx.translate(owlP.x, owlP.y); ctx.scale(owlP.sc * 0.96, owlP.sc * 0.96);
        ctx.fillStyle = '#f8fafc'; ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(-4, -2); ctx.quadraticCurveTo(-24, -18 - wingFlap, -32, -4 - wingFlap * 0.6); ctx.quadraticCurveTo(-18, 6, -4, 4); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(4, -2); ctx.quadraticCurveTo(24, -18 - wingFlap, 32, -4 - wingFlap * 0.6); ctx.quadraticCurveTo(18, 6, 4, 4); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(0, 2, 7, 10, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -9, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.arc(-2.2, -9.5, 1.2, 0, Math.PI * 2); ctx.arc(2.2, -9.5, 1.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#475569'; ctx.beginPath(); ctx.moveTo(-1.2, -8); ctx.lineTo(1.2, -8); ctx.lineTo(0, -5.5); ctx.closePath(); ctx.fill();
        ctx.restore();
        secretPropHits.push({ x: owlP.x, y: owlP.y, r: Math.max(36, 28 * owlP.sc), mode: 4, isOwl: true });
      }
      const cp = projRaw(0, -25, 0, cosR, sinR);
      secretPropHit = { x: cp.x, y: cp.y, r: 58, mode: 4 };
    } else if (shapeIdx === 5) {

      const headC = projRaw(0, -18, 0, cosR, sinR);
      secretPropHit = { x: headC.x, y: headC.y, r: 85, mode: 5 };
      if (bellWave > 0) {
        bellWave = Math.max(0, bellWave - 0.014);
        ctx.save(); ctx.strokeStyle = isWhiteMode ? `rgba(71, 85, 105, ${bellWave})` : `rgba(253, 224, 155, ${bellWave})`; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(headC.x, headC.y, Math.max(0.5, (1 - bellWave) * 215), 0, Math.PI * 2); ctx.stroke(); ctx.restore();
      }
    } else if (shapeIdx === 6) {

      const mp = projRaw(0, -16, 20, cosR, sinR);
      if (mp.sc > 0) {
        const mr = 160 * (W < H ? 0.86 : 1.0) * mp.sc;
        ctx.save();
        ctx.globalAlpha = 0.22;
        const mh = ctx.createRadialGradient(mp.x, mp.y, mr * 0.72, mp.x, mp.y, mr * 1.48);
        mh.addColorStop(0, 'rgba(224, 242, 254, 0.36)');
        mh.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = mh; ctx.beginPath(); ctx.arc(mp.x, mp.y, mr * 1.48, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        secretPropHit = { x: mp.x, y: mp.y, r: Math.max(76, mr * 0.75), mode: 6 };
      }
    } else if (shapeIdx === 7) {

      const bodyP = projRaw(0, 10, 0, cosR, sinR);
      if (spiritGlowT > 0 && bodyP.sc > 0) {
        ctx.save();
        ctx.strokeStyle = `rgba(253, 230, 138, ${spiritGlowT * 0.90})`; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(bodyP.x, bodyP.y, Math.max(0.5, (1 - spiritGlowT) * 225), 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = `rgba(186, 230, 253, ${spiritGlowT * 0.65})`; ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.arc(bodyP.x, bodyP.y, Math.max(0.5, (1 - spiritGlowT) * 155), 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
      if (bodyP.sc > 0) secretPropHit = { x: bodyP.x, y: bodyP.y, r: 90, mode: 7 };
    } else if (shapeIdx === 8) {

      const bp = projRaw(0, 6, 0, cosR, sinR);
      if (bp.sc > 0) {
        const s = (W < H ? 0.90 : 1.08) * bp.sc;
        ctx.save();
        ctx.globalAlpha = 0.14;
        ctx.drawImage(getGlowSprite('#fbbf24'), bp.x - 150 * s, bp.y - 140 * s, 300 * s, 280 * s);
        ctx.restore();
        secretPropHit = { x: bp.x, y: bp.y, r: Math.max(76, 90 * s), mode: 8 };
      }
    } else if (shapeIdx === 9) {

      const cp = projRaw(0, 6, 0, cosR, sinR);
      if (cp.sc > 0) {
        const s = (W < H ? 0.90 : 1.08) * cp.sc;
        ctx.save();
        ctx.globalAlpha = 0.14;
        ctx.drawImage(getGlowSprite('#f59e0b'), cp.x - 145 * s, cp.y - 145 * s, 290 * s, 290 * s);
        ctx.restore();
        secretPropHit = { x: cp.x, y: cp.y, r: Math.max(76, 90 * s), mode: 9 };
      }
    } else if (shapeIdx === 10) {

      const jp = projRaw(0, -4, 0, cosR, sinR);
      if (jp.sc > 0) secretPropHit = { x: jp.x, y: jp.y, r: Math.max(72, 88 * jp.sc), mode: 10 };
      if (knightBurstT > 0 && jp.sc > 0) {
        ctx.save();
        for (let st = 0; st < 7; st++) {
          const sa = (st / 7) * Math.PI * 2 + t * 1.6, dist = (1 - knightBurstT) * 200 * jp.sc;
          ctx.drawImage(getStarSprite(st % 2 === 0 ? '#fde047' : '#38bdf8'), jp.x + Math.cos(sa) * dist - 14, jp.y + Math.sin(sa) * dist - 14, 28, 28);
        }
        ctx.restore();
      }
    } else if (shapeIdx === 11) {

      const dp = projRaw(0, 0, 0, cosR, sinR);
      if (dp.sc > 0) {
        const s = (W < H ? 0.80 : 1.02) * dp.sc;
        if (lpPlaying && lpSpeed > 0.35) {
          lpNoteTimer -= 0.016;
          if (lpNoteTimer <= 0 && musicNotesFx.length < 18) {
            lpNoteTimer = 1.05;
            musicNotesFx.push({ x: dp.x - 30 * s + (Math.random() - 0.5) * 92 * s, y: dp.y - 36 * s, vx: (Math.random() - 0.5) * 20, vy: -34 - Math.random() * 18, al: 0.94, sym: Math.random() < 0.5 ? '♪' : '♫', col: Math.random() < 0.5 ? '#fde68a' : '#fed7aa' });
          }
        }
        ctx.save();
        ctx.globalAlpha = lpPlaying ? (0.17 + Math.sin(t * 2.4) * 0.03) : 0.09;
        ctx.drawImage(getGlowSprite('#f59e0b'), dp.x - 190 * s, dp.y - 145 * s, 380 * s, 290 * s);
        ctx.restore();
        secretPropHit = { x: dp.x, y: dp.y, r: Math.max(96, 130 * s), mode: 11 };
      }
    } else if (shapeIdx === CAROUSEL_SHAPE_IDX) {

      const cp = projRaw(0, 146, 0, cosR, sinR);
      if (cp.sc > 0) {
        const s = (W < H ? 0.90 : 1.08) * cp.sc;
        ctx.save();
        ctx.globalAlpha = 0.24;
        ctx.drawImage(getGlowSprite('#fbbf24'), cp.x - 190 * s, cp.y - 68 * s, 380 * s, 136 * s);
        ctx.restore();
        secretPropHit = { x: -999, y: -999, r: 0, mode: 12 };
      }
    }
  }

  let _hiddenBgCache = null;
  let _hiddenBgKey = '';
  function _hRand(seed) { const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123; return s - Math.floor(s); }
  function _drawPineSilhouette(c, x, baseY, h, w, fill, snowCol, lights) {
    const tiers = 5;
    c.save();

    c.fillStyle = fill;
    c.fillRect(x - w * 0.07, baseY - h * 0.16, w * 0.14, h * 0.18);

    for (let i = 0; i < tiers; i++) {
      const p = i / tiers;
      const ty = baseY - h * (0.14 + p * 0.72);
      const th = h * (0.34 - p * 0.03);
      const tw = w * (1.0 - p * 0.68);
      c.fillStyle = fill;
      c.beginPath();
      c.moveTo(x, ty - th);
      c.quadraticCurveTo(x + tw * 0.34, ty - th * 0.25, x + tw * 0.56, ty);
      c.quadraticCurveTo(x, ty + th * 0.12, x - tw * 0.56, ty);
      c.quadraticCurveTo(x - tw * 0.34, ty - th * 0.25, x, ty - th);
      c.closePath();
      c.fill();
      if (snowCol) {
        c.fillStyle = snowCol;
        c.beginPath();
        c.moveTo(x, ty - th + 1);
        c.quadraticCurveTo(x + tw * 0.26, ty - th * 0.42, x + tw * 0.44, ty - th * 0.18);
        c.quadraticCurveTo(x + tw * 0.16, ty - th * 0.34, x, ty - th * 0.26);
        c.quadraticCurveTo(x - tw * 0.18, ty - th * 0.36, x - tw * 0.44, ty - th * 0.18);
        c.quadraticCurveTo(x - tw * 0.26, ty - th * 0.42, x, ty - th + 1);
        c.closePath();
        c.fill();
      }
      if (lights && i < tiers - 1) {
        const dots = 4 + (tiers - i);
        for (let d = 0; d < dots; d++) {
          const u = (d + 0.5) / dots;
          const lx = x - tw * 0.40 + u * tw * 0.80;
          const ly = ty - th * 0.14 + Math.sin(u * Math.PI) * (th * 0.18);
          const lg = c.createRadialGradient(lx, ly, 0.5, lx, ly, 9);
          lg.addColorStop(0, 'rgba(255, 244, 198, 0.92)');
          lg.addColorStop(0.4, 'rgba(253, 211, 108, 0.38)');
          lg.addColorStop(1, 'rgba(253, 211, 108, 0)');
          c.fillStyle = lg;
          c.beginPath(); c.arc(lx, ly, 9, 0, Math.PI * 2); c.fill();
        }
      }
    }
    c.restore();
  }
  function _drawMapleLeaf(c, x, y, sz, rot, col, edgeCol) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.scale(sz, sz * 0.54);

    c.fillStyle = 'rgba(30, 58, 95, 0.22)';
    c.beginPath(); c.ellipse(0.12, 0.25, 0.95, 0.52, 0, 0, Math.PI * 2); c.fill();

    c.fillStyle = col;
    c.beginPath();
    c.moveTo(0, -1.0);
    c.lineTo(0.24, -0.45);
    c.lineTo(0.86, -0.58);
    c.lineTo(0.54, -0.08);
    c.lineTo(1.02, 0.22);
    c.lineTo(0.42, 0.36);
    c.lineTo(0.52, 0.78);
    c.lineTo(0.06, 0.54);
    c.lineTo(0, 1.05);
    c.lineTo(-0.06, 0.54);
    c.lineTo(-0.52, 0.78);
    c.lineTo(-0.42, 0.36);
    c.lineTo(-1.02, 0.22);
    c.lineTo(-0.54, -0.08);
    c.lineTo(-0.86, -0.58);
    c.lineTo(-0.24, -0.45);
    c.closePath();
    c.fill();
    c.strokeStyle = edgeCol;
    c.lineWidth = 0.08;
    c.stroke();
    c.restore();
  }
  function _buildHiddenBgCanvas(idx, w, h, white) {
    const oc = document.createElement('canvas');
    oc.width = w; oc.height = h;
    const c = oc.getContext('2d');
    const horY = h * 0.66;

    if (idx === 5) {

      const sky = c.createLinearGradient(0, 0, 0, horY + h * 0.08);
      if (white) {
        sky.addColorStop(0, '#adc4dc'); sky.addColorStop(0.55, '#cfe0f0'); sky.addColorStop(1, '#eef5fb');
      } else {
        sky.addColorStop(0, '#0d1a30'); sky.addColorStop(0.45, '#1d3659'); sky.addColorStop(0.85, '#35567e'); sky.addColorStop(1, '#6483a8');
      }
      c.fillStyle = sky; c.fillRect(0, 0, w, h);

      const farCol = white ? 'rgba(130, 158, 186, 0.45)' : 'rgba(22, 42, 68, 0.72)';
      const farCnt = Math.max(12, Math.floor(w / 62));
      for (let i = 0; i < farCnt; i++) {
        const px = (i / (farCnt - 1)) * w + (_hRand(i + 1) - 0.5) * 44;
        const ph = h * (0.20 + _hRand(i + 11) * 0.24);
        _drawPineSilhouette(c, px, horY + h * 0.04, ph, ph * 0.46, farCol, null, false);
      }

      const mist = c.createLinearGradient(0, horY - h * 0.10, 0, horY + h * 0.10);
      mist.addColorStop(0, 'rgba(200, 222, 245, 0)');
      mist.addColorStop(0.5, white ? 'rgba(244, 249, 255, 0.55)' : 'rgba(148, 184, 224, 0.22)');
      mist.addColorStop(1, 'rgba(200, 222, 245, 0)');
      c.fillStyle = mist; c.fillRect(0, horY - h * 0.10, w, h * 0.20);

      const sideFill = white ? '#4f6d7f' : '#102438';
      const snowCap = white ? '#f8fbff' : '#cbdceb';
      _drawPineSilhouette(c, w * 0.05, horY + h * 0.07, h * 0.62, Math.min(w * 0.26, 260), sideFill, snowCap, true);
      _drawPineSilhouette(c, w * 0.16, horY + h * 0.03, h * 0.42, Math.min(w * 0.18, 180), white ? '#5d7c8f' : '#16304b', snowCap, true);
      _drawPineSilhouette(c, w * 0.95, horY + h * 0.07, h * 0.60, Math.min(w * 0.26, 260), sideFill, snowCap, true);
      _drawPineSilhouette(c, w * 0.84, horY + h * 0.03, h * 0.40, Math.min(w * 0.18, 175), white ? '#5d7c8f' : '#16304b', snowCap, true);

      const snowBack = c.createLinearGradient(0, horY - 10, 0, h);
      snowBack.addColorStop(0, white ? '#ddeaf6' : '#89a7c7');
      snowBack.addColorStop(0.55, white ? '#f3f8fd' : '#c6d8ec');
      snowBack.addColorStop(1, white ? '#ffffff' : '#dce8f6');
      c.fillStyle = snowBack;
      c.beginPath();
      c.moveTo(0, horY + h * 0.03);
      c.bezierCurveTo(w * 0.24, horY - h * 0.05, w * 0.46, horY + h * 0.05, w * 0.72, horY - h * 0.03);
      c.bezierCurveTo(w * 0.86, horY - h * 0.06, w * 0.95, horY + h * 0.01, w, horY + h * 0.02);
      c.lineTo(w, h); c.lineTo(0, h); c.closePath(); c.fill();

      const bank = c.createRadialGradient(w * 0.5, horY + h * 0.14, 16, w * 0.5, horY + h * 0.14, w * 0.38);
      bank.addColorStop(0, white ? 'rgba(255, 255, 255, 0.92)' : 'rgba(241, 247, 255, 0.62)');
      bank.addColorStop(1, 'rgba(255, 255, 255, 0)');
      c.fillStyle = bank; c.fillRect(0, horY - h * 0.06, w, h * 0.38);

      const leafPalette = [['#9e2a2b', '#661818'], ['#c85a17', '#7f330d'], ['#d9822b', '#92400e'], ['#e09f3e', '#9a6418']];
      const leafSpots = [
        [0.09, 0.89, 20, -0.35, 0], [0.17, 0.93, 14, 0.42, 3], [0.22, 0.84, 12, -0.22, 1],
        [0.27, 0.95, 16, 0.18, 2], [0.13, 0.80, 10, 0.60, 0], [0.34, 0.87, 9, -0.48, 3],
        [0.86, 0.88, 21, 0.28, 1], [0.78, 0.94, 14, -0.32, 0], [0.91, 0.81, 13, 0.52, 2],
        [0.72, 0.85, 11, -0.26, 3], [0.82, 0.78, 9, 0.15, 0]
      ];
      leafSpots.forEach(([lx, ly, sz, rot, pi]) => {
        _drawMapleLeaf(c, w * lx, h * ly, sz * (w < 600 ? 0.78 : 1.0), rot, leafPalette[pi][0], leafPalette[pi][1]);
      });

    } else if (idx === 6) {

      const sky = c.createLinearGradient(0, 0, 0, h * 0.78);
      if (white) {
        sky.addColorStop(0, '#9db9da'); sky.addColorStop(0.55, '#c6daf0'); sky.addColorStop(1, '#eaf2fb');
      } else {
        sky.addColorStop(0, '#071428'); sky.addColorStop(0.45, '#122c52'); sky.addColorStop(0.85, '#254a78'); sky.addColorStop(1, '#4c75a6');
      }
      c.fillStyle = sky; c.fillRect(0, 0, w, h);

      const mx = w * 0.5, my = h * 0.36;
      const mR = Math.min(w, h) * 0.23;
      const halo = c.createRadialGradient(mx, my, mR * 0.72, mx, my, mR * 2.55);
      halo.addColorStop(0, white ? 'rgba(255, 255, 255, 0.72)' : 'rgba(219, 236, 255, 0.36)');
      halo.addColorStop(0.45, white ? 'rgba(226, 238, 252, 0.32)' : 'rgba(147, 197, 253, 0.14)');
      halo.addColorStop(1, 'rgba(147, 197, 253, 0)');
      c.fillStyle = halo; c.beginPath(); c.arc(mx, my, mR * 2.55, 0, Math.PI * 2); c.fill();

      c.save();
      c.strokeStyle = white ? 'rgba(255, 255, 255, 0.35)' : 'rgba(219, 234, 254, 0.14)';
      c.lineWidth = 1.6;
      c.beginPath(); c.arc(mx, my, mR * 1.24, 0, Math.PI * 2); c.stroke();
      c.lineWidth = 1.0;
      c.beginPath(); c.arc(mx, my, mR * 1.48, 0, Math.PI * 2); c.stroke();
      c.restore();

      c.save();
      c.beginPath(); c.arc(mx, my, mR, 0, Math.PI * 2); c.clip();
      const mSurf = c.createRadialGradient(mx - mR * 0.24, my - mR * 0.22, mR * 0.08, mx, my, mR * 1.05);
      mSurf.addColorStop(0, white ? 'rgba(255,255,255,0.92)' : 'rgba(241,248,255,0.88)');
      mSurf.addColorStop(0.65, white ? 'rgba(226,238,252,0.84)' : 'rgba(196,218,244,0.72)');
      mSurf.addColorStop(1, white ? 'rgba(196,216,240,0.72)' : 'rgba(138,172,212,0.55)');
      c.fillStyle = mSurf; c.fillRect(mx - mR, my - mR, mR * 2, mR * 2);
      const maria = [[-0.25, -0.18, 0.28], [0.22, -0.10, 0.22], [-0.08, 0.26, 0.24], [0.34, 0.24, 0.16], [-0.42, 0.14, 0.18]];
      maria.forEach(([ox, oy, rr]) => {
        const mg = c.createRadialGradient(mx + ox * mR, my + oy * mR, 2, mx + ox * mR, my + oy * mR, rr * mR);
        mg.addColorStop(0, 'rgba(90, 122, 162, 0.22)');
        mg.addColorStop(1, 'rgba(90, 122, 162, 0)');
        c.fillStyle = mg; c.beginPath(); c.arc(mx + ox * mR, my + oy * mR, rr * mR, 0, Math.PI * 2); c.fill();
      });
      c.restore();

      const farPine = white ? 'rgba(116, 146, 178, 0.56)' : 'rgba(16, 38, 66, 0.85)';
      const cnt = Math.max(16, Math.floor(w / 54));
      for (let i = 0; i < cnt; i++) {
        const u = i / (cnt - 1);
        const edgeBoost = Math.pow(Math.abs(u - 0.5) * 2, 1.45);
        const px = u * w;
        const ph = h * (0.14 + edgeBoost * 0.30 + _hRand(i + 23) * 0.08);
        _drawPineSilhouette(c, px, horY + h * 0.06, ph, ph * 0.44, farPine, white ? '#eef5fc' : 'rgba(186, 214, 244, 0.55)', false);
      }

      c.save();
      c.strokeStyle = 'rgba(253, 230, 138, 0.24)';
      c.lineWidth = 1.0;
      c.beginPath();
      c.moveTo(0, horY - h * 0.14);
      c.quadraticCurveTo(w * 0.5, horY + h * 0.01, w, horY - h * 0.14);
      c.stroke();
      for (let g = 0; g <= 22; g++) {
        const u = g / 22;
        const lx = u * w;
        const ly = (1 - u) * (1 - u) * (horY - h * 0.14) + 2 * (1 - u) * u * (horY + h * 0.01) + u * u * (horY - h * 0.14);
        const lg = c.createRadialGradient(lx, ly, 0.5, lx, ly, 8);
        lg.addColorStop(0, 'rgba(255, 247, 210, 0.92)');
        lg.addColorStop(1, 'rgba(253, 211, 108, 0)');
        c.fillStyle = lg; c.beginPath(); c.arc(lx, ly, 8, 0, Math.PI * 2); c.fill();
      }
      c.restore();

      const fgFill = white ? '#486882' : '#0f273c';
      const fgSnow = white ? '#f8fbff' : '#d2e4f5';
      _drawPineSilhouette(c, w * 0.04, horY + h * 0.14, h * 0.58, Math.min(w * 0.24, 230), fgFill, fgSnow, true);
      _drawPineSilhouette(c, w * 0.96, horY + h * 0.14, h * 0.56, Math.min(w * 0.24, 230), fgFill, fgSnow, true);

      const hill = c.createLinearGradient(0, horY - 4, 0, h);
      hill.addColorStop(0, white ? '#ddebf8' : '#8aaad0');
      hill.addColorStop(0.5, white ? '#f2f7fd' : '#c6daf0');
      hill.addColorStop(1, white ? '#ffffff' : '#e2edf9');
      c.fillStyle = hill;
      c.beginPath();
      c.moveTo(0, horY + h * 0.04);
      c.quadraticCurveTo(w * 0.25, horY - h * 0.04, w * 0.50, horY + h * 0.03);
      c.quadraticCurveTo(w * 0.78, horY - h * 0.05, w, horY + h * 0.04);
      c.lineTo(w, h); c.lineTo(0, h); c.closePath(); c.fill();

    } else if (idx === 7) {

      const sky = c.createLinearGradient(0, 0, 0, horY);
      if (white) {
        sky.addColorStop(0, '#c0d1e2'); sky.addColorStop(0.60, '#d8e4ef'); sky.addColorStop(1, '#eef3f8');
      } else {
        sky.addColorStop(0, '#2a3d5a'); sky.addColorStop(0.50, '#445c7d'); sky.addColorStop(1, '#7c93ae');
      }
      c.fillStyle = sky; c.fillRect(0, 0, w, h);

      c.fillStyle = white ? 'rgba(176, 194, 212, 0.55)' : 'rgba(66, 86, 114, 0.58)';
      c.beginPath();
      c.moveTo(0, horY - h * 0.02);
      c.quadraticCurveTo(w * 0.26, horY - h * 0.14, w * 0.52, horY - h * 0.05);
      c.quadraticCurveTo(w * 0.76, horY - h * 0.13, w, horY - h * 0.06);
      c.lineTo(w, h); c.lineTo(0, h); c.closePath(); c.fill();

      const dTreeCol = white ? 'rgba(154, 174, 194, 0.45)' : 'rgba(42, 60, 84, 0.52)';
      const cnt = Math.max(18, Math.floor(w / 46));
      for (let i = 0; i < cnt; i++) {
        const px = (i / (cnt - 1)) * w + (_hRand(i + 41) - 0.5) * 28;
        const ph = h * (0.09 + _hRand(i + 61) * 0.12);
        _drawPineSilhouette(c, px, horY - h * 0.01, ph, ph * 0.42, dTreeCol, null, false);
      }

      const farSnow = c.createLinearGradient(0, horY - h * 0.05, 0, h);
      farSnow.addColorStop(0, white ? '#dfe9f3' : '#9fb2c9');
      farSnow.addColorStop(0.55, white ? '#f1f5fa' : '#cbd7e6');
      farSnow.addColorStop(1, white ? '#ffffff' : '#dce5f0');
      c.fillStyle = farSnow;
      c.beginPath();
      c.moveTo(0, horY - h * 0.01);
      c.bezierCurveTo(w * 0.28, horY - h * 0.07, w * 0.62, horY + h * 0.04, w, horY - h * 0.08);
      c.lineTo(w, h); c.lineTo(0, h); c.closePath(); c.fill();

      const midSnow = c.createLinearGradient(0, horY + h * 0.06, 0, h);
      midSnow.addColorStop(0, white ? '#e8f0f7' : '#bccbdd');
      midSnow.addColorStop(1, white ? '#ffffff' : '#e4ecf5');
      c.fillStyle = midSnow;
      c.beginPath();
      c.moveTo(0, horY + h * 0.06);
      c.quadraticCurveTo(w * 0.36, horY - h * 0.01, w * 0.68, horY + h * 0.09);
      c.quadraticCurveTo(w * 0.88, horY + h * 0.13, w, horY + h * 0.07);
      c.lineTo(w, h); c.lineTo(0, h); c.closePath(); c.fill();

      const lx = w * (w < 600 ? 0.78 : 0.74);
      const ly = horY - h * 0.005;
      const lh = Math.min(h * 0.34, 260);

      c.fillStyle = 'rgba(30, 48, 74, 0.18)';
      c.beginPath(); c.ellipse(lx, ly + 4, lh * 0.28, lh * 0.045, 0, 0, Math.PI * 2); c.fill();
      _drawPineSilhouette(c, lx, ly, lh, lh * 0.56, white ? '#4e697d' : '#2a4154', white ? '#f7fafd' : '#dce8f4', true);
    } else if (idx === 8) {

      const sky = c.createLinearGradient(0, 0, 0, h);
      if (white) {
        sky.addColorStop(0.00, '#b9d2eb');
        sky.addColorStop(0.34, '#dce5f2');
        sky.addColorStop(0.62, '#f6e2d6');
        sky.addColorStop(0.82, '#fdebd0');
        sky.addColorStop(1.00, '#fff6de');
      } else {
        sky.addColorStop(0.00, '#0b122b');
        sky.addColorStop(0.30, '#1f2454');
        sky.addColorStop(0.56, '#4e3361');
        sky.addColorStop(0.76, '#a45b4e');
        sky.addColorStop(0.90, '#e69c52');
        sky.addColorStop(1.00, '#f6c978');
      }
      c.fillStyle = sky; c.fillRect(0, 0, w, h);

      const glow = c.createRadialGradient(w * 0.5, h * 0.80, 10, w * 0.5, h * 0.78, Math.max(w, h) * 0.56);
      if (white) {
        glow.addColorStop(0, 'rgba(255, 246, 212, 0.90)');
        glow.addColorStop(0.5, 'rgba(254, 215, 170, 0.38)');
        glow.addColorStop(1, 'rgba(254, 215, 170, 0)');
      } else {
        glow.addColorStop(0, 'rgba(253, 224, 128, 0.42)');
        glow.addColorStop(0.45, 'rgba(245, 158, 11, 0.22)');
        glow.addColorStop(1, 'rgba(245, 158, 11, 0)');
      }
      c.fillStyle = glow; c.fillRect(0, 0, w, h);

      const starCnt = white ? 28 : 68;
      for (let i = 0; i < starCnt; i++) {
        const sx = _hRand(i * 11.3 + 2.1) * w;
        const sy = _hRand(i * 7.9 + 1.4) * h * 0.56;
        const sr = 0.7 + _hRand(i * 3.7) * (i % 9 === 0 ? 1.7 : 1.0);
        const sa = white ? (0.32 + _hRand(i * 5.3) * 0.42) : (0.35 + _hRand(i * 5.3) * 0.60);
        c.fillStyle = white ? `rgba(255, 253, 245, ${sa.toFixed(2)})` : `rgba(255, 244, 214, ${sa.toFixed(2)})`;
        c.beginPath(); c.arc(sx, sy, sr, 0, Math.PI * 2); c.fill();
      }
      const sparkleCoords = [[0.14, 0.14, 6], [0.28, 0.22, 4.5], [0.74, 0.17, 5.5], [0.87, 0.12, 6.2], [0.42, 0.11, 4], [0.63, 0.26, 4.2]];
      sparkleCoords.forEach(([fx, fy, r]) => {
        const sx = w * fx, sy = h * fy;
        c.save();
        c.fillStyle = white ? 'rgba(255, 252, 240, 0.78)' : 'rgba(254, 243, 199, 0.85)';
        c.beginPath();
        c.moveTo(sx, sy - r);
        c.quadraticCurveTo(sx, sy, sx + r * 0.85, sy);
        c.quadraticCurveTo(sx, sy, sx, sy + r);
        c.quadraticCurveTo(sx, sy, sx - r * 0.85, sy);
        c.quadraticCurveTo(sx, sy, sx, sy - r);
        c.fill();
        c.restore();
      });

      const drawCloudCluster = (cx, cy, cw, ch, alpha, topCol, bodyCol) => {
        c.save();
        c.globalAlpha = alpha;
        const puffs = [
          [-0.36, 0.12, 0.24, 0.56],
          [-0.18, -0.06, 0.28, 0.74],
          [0.04, -0.18, 0.30, 0.86],
          [0.24, -0.04, 0.26, 0.68],
          [0.40, 0.14, 0.20, 0.52]
        ];

        c.fillStyle = topCol;
        puffs.forEach(([ox, oy, rx, ry]) => {
          c.beginPath(); c.ellipse(cx + cw * ox, cy + ch * oy - ch * 0.10, cw * rx, ch * ry * 0.86, 0, 0, Math.PI * 2); c.fill();
        });

        c.fillStyle = bodyCol;
        puffs.forEach(([ox, oy, rx, ry]) => {
          c.beginPath(); c.ellipse(cx + cw * ox, cy + ch * oy + ch * 0.04, cw * rx, ch * ry * 0.80, 0, 0, Math.PI * 2); c.fill();
        });
        c.restore();
      };

      const cloudTop = white ? '#fffaf0' : '#fcd89d';
      const cloudMid = white ? '#f7dfd0' : '#a9686f';
      const cloudDeep = white ? '#dfe4f2' : '#4a3a66';
      const cloudFarTop = white ? '#fffdf8' : '#f4ba7c';
      const cloudFarBody = white ? '#e8dfeb' : '#6c4972';

      drawCloudCluster(w * 0.11, h * 0.29, Math.min(w * 0.26, 220), Math.min(h * 0.06, 42), white ? 0.55 : 0.34, cloudFarTop, cloudFarBody);
      drawCloudCluster(w * 0.89, h * 0.25, Math.min(w * 0.28, 240), Math.min(h * 0.065, 44), white ? 0.52 : 0.32, cloudFarTop, cloudFarBody);
      drawCloudCluster(w * 0.15, h * 0.56, Math.min(w * 0.30, 260), Math.min(h * 0.075, 52), white ? 0.72 : 0.46, cloudTop, cloudMid);
      drawCloudCluster(w * 0.86, h * 0.52, Math.min(w * 0.30, 260), Math.min(h * 0.075, 50), white ? 0.68 : 0.44, cloudTop, cloudMid);

      c.fillStyle = white ? 'rgba(181, 193, 214, 0.58)' : 'rgba(54, 42, 79, 0.72)';
      c.beginPath();
      c.moveTo(0, h * 0.84);
      c.bezierCurveTo(w * 0.22, h * 0.79, w * 0.42, h * 0.85, w * 0.64, h * 0.81);
      c.bezierCurveTo(w * 0.82, h * 0.78, w * 0.92, h * 0.83, w, h * 0.82);
      c.lineTo(w, h); c.lineTo(0, h); c.closePath(); c.fill();

      const tinyTreeFarCol = white ? '#8da6be' : '#2e2b4d';
      const tinyTreeNearCol = white ? '#6f8da6' : '#1f213d';
      const tinySnow = white ? '#f8fbff' : 'rgba(246, 212, 166, 0.42)';
      const tinyTrees = [
        [0.05, 0.845, 0.044], [0.09, 0.850, 0.052], [0.13, 0.848, 0.036], [0.17, 0.852, 0.046],
        [0.22, 0.856, 0.034], [0.27, 0.860, 0.030],
        [0.73, 0.858, 0.032], [0.78, 0.854, 0.042], [0.83, 0.849, 0.036], [0.87, 0.846, 0.050],
        [0.92, 0.848, 0.040], [0.96, 0.852, 0.045]
      ];
      tinyTrees.forEach(([fx, fy, fh], ti) => {
        const th = Math.max(16, h * fh);
        _drawPineSilhouette(c, w * fx, h * fy, th, th * 0.56, ti % 2 === 0 ? tinyTreeFarCol : tinyTreeNearCol, tinySnow, false);
      });

      const seaBack = [
        [0.06, 0.88, 0.24, 0.08], [0.26, 0.89, 0.28, 0.085], [0.50, 0.90, 0.30, 0.08],
        [0.74, 0.89, 0.28, 0.085], [0.94, 0.88, 0.24, 0.08]
      ];
      seaBack.forEach(([fx, fy, fw, fh]) => {
        drawCloudCluster(w * fx, h * fy, Math.max(130, w * fw), Math.max(38, h * fh), white ? 0.82 : 0.72, cloudTop, cloudMid);
      });
      const seaFront = [
        [0.00, 0.96, 0.32, 0.10], [0.24, 0.97, 0.34, 0.10], [0.52, 0.98, 0.36, 0.105],
        [0.78, 0.97, 0.32, 0.10], [1.00, 0.96, 0.30, 0.10]
      ];
      seaFront.forEach(([fx, fy, fw, fh]) => {
        drawCloudCluster(w * fx, h * fy, Math.max(150, w * fw), Math.max(46, h * fh), white ? 0.94 : 0.88, cloudTop, cloudDeep);
      });

      const drawSkyBalloon = (bx, by, br, alpha) => {
        c.save();
        c.globalAlpha = alpha;

        const halo = c.createRadialGradient(bx, by, 1, bx, by, br * 3.8);
        halo.addColorStop(0, white ? 'rgba(255, 226, 150, 0.55)' : 'rgba(253, 211, 108, 0.52)');
        halo.addColorStop(1, 'rgba(251, 191, 36, 0)');
        c.fillStyle = halo; c.beginPath(); c.arc(bx, by, br * 3.8, 0, Math.PI * 2); c.fill();

        const lg = c.createLinearGradient(bx, by - br, bx, by + br);
        lg.addColorStop(0, '#fff9db'); lg.addColorStop(0.55, '#fcd34d'); lg.addColorStop(1, '#ea580c');
        c.fillStyle = lg;
        c.beginPath();
        c.moveTo(bx - br * 0.55, by + br * 0.92);
        c.bezierCurveTo(bx - br * 0.95, by + br * 0.25, bx - br * 0.82, by - br * 0.95, bx, by - br * 1.05);
        c.bezierCurveTo(bx + br * 0.82, by - br * 0.95, bx + br * 0.95, by + br * 0.25, bx + br * 0.55, by + br * 0.92);
        c.closePath(); c.fill();

        c.fillStyle = '#fffef0';
        c.beginPath(); c.arc(bx, by + br * 0.52, Math.max(1.1, br * 0.22), 0, Math.PI * 2); c.fill();
        c.restore();
      };
      const balloonBase = Math.min(w, h);
      const balloons = [
        [0.09, 0.42, 0.015, 0.86], [0.19, 0.24, 0.010, 0.66], [0.24, 0.51, 0.009, 0.58],
        [0.77, 0.30, 0.011, 0.68], [0.85, 0.47, 0.016, 0.84], [0.92, 0.33, 0.009, 0.60],
        [0.14, 0.66, 0.008, 0.50]
      ];
      balloons.forEach(([fx, fy, fr, fa]) => {
        drawSkyBalloon(w * fx, h * fy, Math.max(4.5, Math.min(11, balloonBase * fr)), white ? fa * 0.78 : fa);
      });
    } else if (idx === 9) {

      const tableY = h * 0.72;
      const winX = w * 0.08, winY = h * 0.04, winW = w * 0.84, winH = tableY - winY;

      c.fillStyle = white ? '#f2e8da' : '#231b16';
      c.fillRect(0, 0, w, h);

      c.save();
      c.beginPath(); c.rect(winX, winY, winW, winH); c.clip();
      const outSky = c.createLinearGradient(0, winY, 0, tableY);
      if (white) { outSky.addColorStop(0, '#dae8f3'); outSky.addColorStop(0.55, '#eef5fa'); outSky.addColorStop(1, '#f9fcff'); }
      else { outSky.addColorStop(0, '#0f1c30'); outSky.addColorStop(0.6, '#1f3654'); outSky.addColorStop(1, '#365273'); }
      c.fillStyle = outSky; c.fillRect(winX, winY, winW, winH);

      c.fillStyle = white ? '#edf3f8' : '#2d415c';
      c.beginPath(); c.moveTo(winX, tableY);
      c.lineTo(winX, tableY - winH * 0.24);
      c.quadraticCurveTo(w * 0.5, tableY - winH * 0.14, winX + winW, tableY - winH * 0.26);
      c.lineTo(winX + winW, tableY); c.closePath(); c.fill();

      const drawTownHouse = (hx, hy, hw, hh, wallCol, roofCol) => {
        c.fillStyle = wallCol; c.fillRect(hx, hy - hh, hw, hh);
        c.fillStyle = roofCol;
        c.beginPath(); c.moveTo(hx - 6, hy - hh); c.lineTo(hx + hw * 0.5, hy - hh - hw * 0.34); c.lineTo(hx + hw + 6, hy - hh); c.closePath(); c.fill();
        c.strokeStyle = white ? '#ffffff' : '#dce8f5'; c.lineWidth = 4;
        c.beginPath(); c.moveTo(hx - 5, hy - hh); c.lineTo(hx + hw * 0.5, hy - hh - hw * 0.34); c.lineTo(hx + hw + 5, hy - hh); c.stroke();

        const wCol = white ? 'rgba(255, 240, 200, 0.85)' : 'rgba(254, 215, 110, 0.82)';
        c.fillStyle = wCol;
        c.fillRect(hx + hw * 0.16, hy - hh * 0.36, hw * 0.26, hh * 0.24);
        c.fillRect(hx + hw * 0.56, hy - hh * 0.36, hw * 0.26, hh * 0.24);
        c.fillRect(hx + hw * 0.20, hy - hh * 0.78, hw * 0.20, hh * 0.20);
        c.fillRect(hx + hw * 0.60, hy - hh * 0.78, hw * 0.20, hh * 0.20);
      };
      const rCol = white ? '#a9bcc9' : '#334155';
      drawTownHouse(winX + winW * 0.03, tableY - winH * 0.14, winW * 0.18, winH * 0.42, white ? '#e3d8c9' : '#2d2926', rCol);
      drawTownHouse(winX + winW * 0.20, tableY - winH * 0.18, winW * 0.14, winH * 0.34, white ? '#d6c9ba' : '#262422', rCol);
      drawTownHouse(winX + winW * 0.66, tableY - winH * 0.18, winW * 0.14, winH * 0.34, white ? '#d8e0de' : '#222b2e', rCol);
      drawTownHouse(winX + winW * 0.79, tableY - winH * 0.14, winW * 0.18, winH * 0.42, white ? '#e6dacb' : '#312924', rCol);

      [0.37, 0.63].forEach(fx => {
        const lx = winX + winW * fx, ly = tableY - winH * 0.16;
        c.strokeStyle = white ? '#5b6770' : '#475569'; c.lineWidth = 2.6;
        c.beginPath(); c.moveTo(lx, ly); c.lineTo(lx, ly - winH * 0.22); c.stroke();
        const lg = c.createRadialGradient(lx, ly - winH * 0.23, 2, lx, ly - winH * 0.23, 24);
        lg.addColorStop(0, 'rgba(254, 240, 138, 0.92)'); lg.addColorStop(1, 'rgba(254, 240, 138, 0)');
        c.fillStyle = lg; c.beginPath(); c.arc(lx, ly - winH * 0.23, 24, 0, Math.PI * 2); c.fill();
      });
      c.restore();

      const mCol = white ? '#dfd3c3' : '#3d2c20';
      const mEdge = white ? '#bfa992' : '#1f150e';
      c.strokeStyle = mEdge; c.lineWidth = 10; c.strokeRect(winX, winY, winW, winH);
      c.strokeStyle = mCol; c.lineWidth = 7; c.strokeRect(winX, winY, winW, winH);
      [0.25, 0.5, 0.75].forEach(fx => {
        const mx = winX + winW * fx;
        c.fillStyle = mEdge; c.fillRect(mx - 5, winY, 10, winH);
        c.fillStyle = mCol; c.fillRect(mx - 3, winY, 6, winH);
      });
      const midY = winY + winH * 0.48;
      c.fillStyle = mEdge; c.fillRect(winX, midY - 6, winW, 12);
      c.fillStyle = mCol; c.fillRect(winX, midY - 4, winW, 8);

      c.save();
      c.strokeStyle = white ? '#6f8f78' : '#244734'; c.lineWidth = 12; c.lineCap = 'round';
      c.beginPath(); c.moveTo(winX - 18, winY + winH * 0.14); c.quadraticCurveTo(w * 0.28, winY + winH * 0.03, w * 0.5, winY + winH * 0.01);
      c.quadraticCurveTo(w * 0.72, winY + winH * 0.03, winX + winW + 18, winY + winH * 0.14); c.stroke();
      [0.14, 0.26, 0.38, 0.62, 0.74, 0.86].forEach((fx, i) => {
        const gx = winX + winW * fx;
        const gy = winY + winH * (0.04 + Math.abs(fx - 0.5) * 0.18);
        c.fillStyle = '#fef08a';
        c.beginPath(); c.arc(gx, gy + 8, 3.6, 0, Math.PI * 2); c.fill();
        if (i % 2 === 0) {
          c.fillStyle = i % 4 === 0 ? '#d9534f' : '#e0a94f';
          c.beginPath(); c.arc(gx + 10, gy + 24, 7.5, 0, Math.PI * 2); c.fill();
        }
      });
      c.restore();

      const tblG = c.createLinearGradient(0, tableY, 0, h);
      if (white) { tblG.addColorStop(0, '#ebd3b3'); tblG.addColorStop(0.55, '#dfc099'); tblG.addColorStop(1, '#c89f72'); }
      else { tblG.addColorStop(0, '#4f3524'); tblG.addColorStop(0.55, '#3b2618'); tblG.addColorStop(1, '#26170d'); }
      c.fillStyle = tblG; c.fillRect(0, tableY, w, h - tableY);

      c.strokeStyle = white ? 'rgba(138, 98, 56, 0.16)' : 'rgba(255, 224, 178, 0.08)'; c.lineWidth = 1.4;
      for (let g = 0; g < 6; g++) {
        const gy = tableY + ((h - tableY) / 6) * (g + 0.5);
        c.beginPath(); c.moveTo(0, gy); c.bezierCurveTo(w * 0.3, gy + 4, w * 0.7, gy - 4, w, gy + 2); c.stroke();
      }

      c.fillStyle = white ? 'rgba(255, 252, 238, 0.28)' : 'rgba(191, 219, 254, 0.07)';
      [0.14, 0.42, 0.68].forEach(fx => {
        c.beginPath(); c.moveTo(w * fx, tableY); c.lineTo(w * (fx + 0.14), tableY);
        c.lineTo(w * (fx + 0.06), h); c.lineTo(w * (fx - 0.08), h); c.closePath(); c.fill();
      });

      c.fillStyle = white ? '#f8f4ed' : '#c9bfa8';
      c.beginPath(); c.roundRect(w * 0.85, tableY + (h - tableY) * 0.34, Math.min(92, w * 0.12), Math.min(34, (h - tableY) * 0.28), 6); c.fill();
    } else if (idx === 10) {

      const pitchY = h * 0.61;
      const sky = c.createLinearGradient(0, 0, 0, pitchY);
      if (white) {
        sky.addColorStop(0, '#d8e7ef'); sky.addColorStop(0.55, '#edf2f0'); sky.addColorStop(1, '#fff3e4');
      } else {
        sky.addColorStop(0, '#071124'); sky.addColorStop(0.58, '#13284a'); sky.addColorStop(1, '#26436e');
      }
      c.fillStyle = sky; c.fillRect(0, 0, w, h);

      [[0.12, h * 0.25], [0.62, h * 0.30], [0.88, h * 0.24]].forEach(([fx, fy]) => {
        const tx = w * fx, tw = Math.min(w * 0.12, 92), th = tw * 0.56;
        const glow = c.createRadialGradient(tx, fy, 4, tx, fy, tw * 1.9);
        glow.addColorStop(0, white ? 'rgba(255, 238, 178, 0.72)' : 'rgba(254, 243, 199, 0.45)');
        glow.addColorStop(1, 'rgba(254, 243, 199, 0)');
        c.fillStyle = glow; c.beginPath(); c.arc(tx, fy, tw * 1.9, 0, Math.PI * 2); c.fill();
        c.fillStyle = white ? '#b5b8bc' : '#334155';
        c.fillRect(tx - tw * 0.5, fy - th * 0.5, tw, th);
        c.fillStyle = '#fef9c3';
        for (let r = 0; r < 2; r++) {
          for (let col = 0; col < 5; col++) {
            c.beginPath();
            c.arc(tx - tw * 0.36 + col * (tw * 0.18), fy - th * 0.18 + r * (th * 0.36), Math.max(2.4, tw * 0.055), 0, Math.PI * 2);
            c.fill();
          }
        }
      });

      const standTop = h * 0.33;
      const bowlMid = (standTop + pitchY) * 0.52;
      c.fillStyle = white ? '#cfd5d9' : '#1b2738';
      c.beginPath(); c.moveTo(0, standTop - 16);
      c.quadraticCurveTo(w * 0.5, standTop + 34, w, standTop - 16);
      c.lineTo(w, pitchY + 6); c.lineTo(0, pitchY + 6); c.closePath(); c.fill();

      c.fillStyle = white ? '#e6e9ec' : '#25354a';
      c.beginPath(); c.moveTo(0, standTop + 14);
      c.quadraticCurveTo(w * 0.5, standTop + 56, w, standTop + 14);
      c.lineTo(w, pitchY); c.lineTo(0, pitchY); c.closePath(); c.fill();
      c.strokeStyle = white ? '#adb5bd' : '#3b4f6b'; c.lineWidth = 2;
      [0.25, 0.50, 0.75].forEach(frac => {
        const y0 = standTop + 14 + (pitchY - standTop - 14) * frac;
        c.beginPath(); c.moveTo(0, y0); c.quadraticCurveTo(w * 0.5, y0 + 24 * (1 - frac * 0.4), w, y0); c.stroke();
      });

      [standTop + 4, bowlMid].forEach((gy0, ti) => {
        c.save();
        c.strokeStyle = white ? '#6b8e70' : '#1e5237'; c.lineWidth = 7;
        c.beginPath();
        for (let i = 0; i <= 24; i++) {
          const u = i / 24;
          const x = u * w;
          const curve = Math.sin(u * Math.PI) * (ti === 0 ? 40 : 20);
          const sag = Math.abs(Math.sin(u * Math.PI * 8)) * 10;
          const y = gy0 + curve + sag;
          if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
        }
        c.stroke();
        for (let i = 1; i < 16; i++) {
          const u = i / 16;
          const x = u * w;
          const y = gy0 + Math.sin(u * Math.PI) * (ti === 0 ? 40 : 20) + 9;
          c.fillStyle = i % 2 === 0 ? '#e0635a' : '#f4c55b';
          c.beginPath(); c.arc(x, y, 4.2, 0, Math.PI * 2); c.fill();
        }
        c.restore();
      });

      const pitchG = c.createLinearGradient(0, pitchY, 0, h);
      if (white) { pitchG.addColorStop(0, '#c8dfb8'); pitchG.addColorStop(0.55, '#9fc48d'); pitchG.addColorStop(1, '#8cb47a'); }
      else { pitchG.addColorStop(0, '#1f4f38'); pitchG.addColorStop(0.55, '#17402c'); pitchG.addColorStop(1, '#0e2a1d'); }
      c.fillStyle = pitchG; c.fillRect(0, pitchY, w, h - pitchY);

      c.fillStyle = white ? 'rgba(255, 255, 255, 0.45)' : 'rgba(219, 234, 254, 0.16)';
      [[0.18, 0.78, 90, 22], [0.76, 0.74, 110, 24], [0.46, 0.88, 120, 26]].forEach(([px, py, rx, ry]) => {
        c.beginPath(); c.ellipse(w * px, h * py, rx, ry, 0, 0, Math.PI * 2); c.fill();
      });

      c.strokeStyle = white ? 'rgba(255, 255, 255, 0.88)' : 'rgba(241, 245, 249, 0.45)';
      c.lineWidth = 2.6;
      c.beginPath(); c.ellipse(w * 0.5, pitchY + (h - pitchY) * 0.24, Math.min(w * 0.14, 115), (h - pitchY) * 0.08, 0, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.moveTo(0, pitchY + (h - pitchY) * 0.58); c.lineTo(w * 0.34, h); c.moveTo(w, pitchY + (h - pitchY) * 0.58); c.lineTo(w * 0.66, h); c.stroke();
      c.beginPath(); c.moveTo(w * 0.12, h); c.lineTo(w * 0.5, pitchY + (h - pitchY) * 0.76); c.lineTo(w * 0.88, h); c.stroke();

      const gx = w * 0.18, gw = Math.min(w * 0.11, 86), gh = Math.min(h * 0.055, 36);
      c.strokeStyle = white ? '#f8fafc' : 'rgba(226, 232, 240, 0.75)'; c.lineWidth = 2.5;
      c.strokeRect(gx, pitchY - gh + 2, gw, gh);
    } else if (idx === 12) {

      const hy = h * 0.61;
      const lineCol = 'rgba(138, 120, 108, 0.42)';

      const sky = c.createLinearGradient(0, 0, 0, hy + h * 0.08);
      sky.addColorStop(0.00, '#dbe7ee');
      sky.addColorStop(0.38, '#edf1ef');
      sky.addColorStop(0.72, '#f8ebe0');
      sky.addColorStop(1.00, '#fff5e6');
      c.fillStyle = sky; c.fillRect(0, 0, w, h);

      const sunWash = c.createRadialGradient(w * 0.50, hy * 0.88, 16, w * 0.50, hy * 0.85, Math.max(w, h) * 0.48);
      sunWash.addColorStop(0, 'rgba(255, 248, 230, 0.90)');
      sunWash.addColorStop(0.55, 'rgba(249, 229, 207, 0.35)');
      sunWash.addColorStop(1, 'rgba(249, 229, 207, 0)');
      c.fillStyle = sunWash; c.fillRect(0, 0, w, h);

      const drawFarPine = (px, py, ph, col) => {
        _drawPineSilhouette(c, px, py, ph, ph * 0.54, col, 'rgba(255, 253, 248, 0.85)', false);
      };
      [[0.44, 0.14], [0.47, 0.10], [0.53, 0.09], [0.56, 0.13]].forEach(([fx, fh]) => {
        drawFarPine(w * fx, hy + 2, h * fh, 'rgba(182, 198, 204, 0.42)');
      });

      const fwX = w * 0.36, fwY = h * 0.38, fwR = Math.min(w * 0.145, h * 0.195);
      c.save();

      c.strokeStyle = 'rgba(196, 166, 152, 0.72)';
      c.lineWidth = Math.max(2.6, fwR * 0.045);
      c.beginPath();
      c.moveTo(fwX - fwR * 0.42, hy + 4); c.lineTo(fwX, fwY); c.lineTo(fwX + fwR * 0.42, hy + 4);
      c.stroke();

      c.strokeStyle = 'rgba(210, 178, 138, 0.85)'; c.lineWidth = Math.max(2, fwR * 0.03);
      c.beginPath(); c.arc(fwX, fwY, fwR, 0, Math.PI * 2); c.stroke();
      c.strokeStyle = 'rgba(232, 204, 162, 0.72)'; c.lineWidth = Math.max(1.2, fwR * 0.018);
      c.beginPath(); c.arc(fwX, fwY, fwR * 0.86, 0, Math.PI * 2); c.stroke();

      const spokes = 16;
      for (let i = 0; i < spokes; i++) {
        const a = (i / spokes) * Math.PI * 2;
        const rx = fwX + Math.cos(a) * fwR, ry = fwY + Math.sin(a) * fwR;
        c.strokeStyle = 'rgba(205, 180, 152, 0.58)'; c.lineWidth = 1.1;
        c.beginPath(); c.moveTo(fwX, fwY); c.lineTo(rx, ry); c.stroke();

        c.fillStyle = i % 2 === 0 ? 'rgba(218, 186, 176, 0.78)' : 'rgba(192, 206, 214, 0.78)';
        c.strokeStyle = lineCol; c.lineWidth = 0.8;
        c.beginPath(); c.arc(rx, ry + 5, Math.max(3, fwR * 0.055), 0, Math.PI); c.closePath(); c.fill(); c.stroke();
        c.fillStyle = 'rgba(255, 240, 185, 0.90)';
        c.beginPath(); c.arc(rx, ry, Math.max(1.3, fwR * 0.018), 0, Math.PI * 2); c.fill();
      }

      c.fillStyle = '#e7ccb0'; c.strokeStyle = '#c49d74'; c.lineWidth = 1.8;
      c.beginPath(); c.arc(fwX, fwY, Math.max(5, fwR * 0.11), 0, Math.PI * 2); c.fill(); c.stroke();
      c.restore();

      const drawTower = (tx, baseY, tw, th, roofH, flagCol) => {
        c.save();
        c.fillStyle = '#efe3d5'; c.strokeStyle = lineCol; c.lineWidth = 1.1;
        c.fillRect(tx - tw * 0.5, baseY - th, tw, th);
        c.strokeRect(tx - tw * 0.5, baseY - th, tw, th);

        c.fillStyle = '#e2d2c0';
        c.fillRect(tx - tw * 0.62, baseY - th - 5, tw * 1.24, 6);

        const rg = c.createLinearGradient(tx - tw * 0.6, baseY - th, tx + tw * 0.6, baseY - th - roofH);
        rg.addColorStop(0, '#adc0cf'); rg.addColorStop(0.55, '#c8d6e0'); rg.addColorStop(1, '#dce6ec');
        c.fillStyle = rg;
        c.beginPath();
        c.moveTo(tx - tw * 0.62, baseY - th - 5);
        c.lineTo(tx, baseY - th - roofH);
        c.lineTo(tx + tw * 0.62, baseY - th - 5);
        c.closePath(); c.fill(); c.stroke();

        c.fillStyle = '#d3b8a2';
        c.beginPath(); c.arc(tx, baseY - th * 0.52, tw * 0.18, Math.PI, 0); c.lineTo(tx + tw * 0.18, baseY - th * 0.32); c.lineTo(tx - tw * 0.18, baseY - th * 0.32); c.closePath(); c.fill();

        c.strokeStyle = '#a89280'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(tx, baseY - th - roofH); c.lineTo(tx, baseY - th - roofH - 16); c.stroke();
        c.fillStyle = flagCol;
        c.beginPath(); c.moveTo(tx, baseY - th - roofH - 16); c.lineTo(tx + 12, baseY - th - roofH - 12); c.lineTo(tx, baseY - th - roofH - 8); c.closePath(); c.fill();
        c.restore();
      };

      drawTower(w * 0.18, hy + 4, Math.min(w * 0.042, 34), h * 0.24, h * 0.11, '#d89b94');

      c.fillStyle = '#f1e5d6'; c.strokeStyle = lineCol; c.lineWidth = 1.1;
      c.fillRect(w * 0.64, hy - h * 0.14, w * 0.16, h * 0.14 + 4);
      c.strokeRect(w * 0.64, hy - h * 0.14, w * 0.16, h * 0.14 + 4);
      drawTower(w * 0.65, hy + 4, Math.min(w * 0.042, 34), h * 0.22, h * 0.095, '#b6c9d6');
      drawTower(w * 0.72, hy + 4, Math.min(w * 0.052, 42), h * 0.27, h * 0.12, '#d89b94');
      drawTower(w * 0.76, hy + 4, Math.min(w * 0.056, 46), h * 0.34, h * 0.14, '#c77c75');
      drawTower(w * 0.81, hy + 4, Math.min(w * 0.040, 32), h * 0.21, h * 0.09, '#c6b8aa');

      const drawBunting = (x1, y1, x2, y2, dip, flagCount) => {
        const colors = ['#d99b93', '#a6bfb0', '#f0dbb0', '#b3c5d3'];
        c.save();
        c.strokeStyle = 'rgba(150, 128, 112, 0.50)'; c.lineWidth = 1.1;
        c.beginPath(); c.moveTo(x1, y1); c.quadraticCurveTo((x1 + x2) * 0.5, (y1 + y2) * 0.5 + dip, x2, y2); c.stroke();
        for (let i = 1; i < flagCount; i++) {
          const u = i / flagCount;
          const bx = (1 - u) * (1 - u) * x1 + 2 * (1 - u) * u * ((x1 + x2) * 0.5) + u * u * x2;
          const by = (1 - u) * (1 - u) * y1 + 2 * (1 - u) * u * ((y1 + y2) * 0.5 + dip) + u * u * y2;
          c.fillStyle = colors[i % colors.length];
          c.beginPath(); c.moveTo(bx - 4.5, by); c.lineTo(bx + 4.5, by); c.lineTo(bx, by + 9.5); c.closePath(); c.fill();
        }
        c.restore();
      };
      drawBunting(w * 0.42, hy - h * 0.15, w * 0.62, hy - h * 0.16, 26, 12);
      drawBunting(w * 0.44, hy - h * 0.08, w * 0.59, hy - h * 0.085, 16, 9);

      const floorG = c.createLinearGradient(0, hy - 8, 0, h);
      floorG.addColorStop(0.00, '#fbf8f3');
      floorG.addColorStop(0.32, '#f2e8dc');
      floorG.addColorStop(1.00, '#e0d2c2');
      c.fillStyle = floorG; c.fillRect(0, hy - 4, w, h - hy + 4);

      const pCx = w * 0.50, pCy = h * 0.80, pRx = w * 0.56, pRy = h * 0.24;

      const pGlow = c.createRadialGradient(pCx, pCy - h * 0.06, 10, pCx, pCy - h * 0.02, pRx * 0.72);
      pGlow.addColorStop(0, 'rgba(255, 252, 247, 0.96)');
      pGlow.addColorStop(0.65, 'rgba(246, 236, 224, 0.42)');
      pGlow.addColorStop(1, 'rgba(246, 236, 224, 0)');
      c.fillStyle = pGlow; c.fillRect(0, hy - 4, w, h - hy + 4);

      c.save();
      const rings = 5;
      for (let r = 1; r <= rings; r++) {
        const f = 0.28 + (r / rings) * 0.66;
        const rx = pRx * f, ry = pRy * f;
        c.strokeStyle = `rgba(164, 146, 130, ${(0.18 + r * 0.035).toFixed(2)})`;
        c.lineWidth = 1.1;
        c.beginPath(); c.ellipse(pCx, pCy, rx, ry, 0, 0, Math.PI * 2); c.stroke();
        const stones = 18 + r * 8;
        for (let s = 0; s < stones; s++) {
          const sa = (s / stones) * Math.PI * 2 + (r % 2) * 0.09;
          const sx = pCx + Math.cos(sa) * rx, sy = pCy + Math.sin(sa) * ry;
          if (sy < hy + 6) continue;
          const nx = pCx + Math.cos(sa) * (rx * 0.87), ny = pCy + Math.sin(sa) * (ry * 0.87);
          c.strokeStyle = `rgba(154, 138, 124, ${(0.14 + r * 0.03).toFixed(2)})`;
          c.beginPath(); c.moveTo(nx, ny); c.lineTo(sx, sy); c.stroke();
        }
      }
      c.restore();

      c.fillStyle = '#fcfaf7';
      [[0.08, 0.90, 0.22, 0.14], [0.92, 0.90, 0.22, 0.14], [0.02, 0.72, 0.16, 0.09], [0.98, 0.72, 0.16, 0.09]].forEach(([fx, fy, rx, ry]) => {
        c.beginPath(); c.ellipse(w * fx, h * fy, w * rx, h * ry, 0, 0, Math.PI * 2); c.fill();
      });

      const drawBooth = (bx, by, bw, bh, striped, bowOnGable) => {
        c.save();

        c.fillStyle = '#e8d4bc'; c.strokeStyle = lineCol; c.lineWidth = 1.2;
        c.fillRect(bx - bw * 0.5, by - bh, bw, bh);
        c.strokeRect(bx - bw * 0.5, by - bh, bw, bh);

        const wg = c.createLinearGradient(0, by - bh * 0.86, 0, by - bh * 0.34);
        wg.addColorStop(0, '#fff4cf'); wg.addColorStop(1, '#f3d49b');
        c.fillStyle = wg;
        c.fillRect(bx - bw * 0.38, by - bh * 0.82, bw * 0.76, bh * 0.44);

        const awTop = by - bh * 0.98, awBot = by - bh * 0.72;
        const stripes = 6;
        for (let i = 0; i < stripes; i++) {
          const sx = bx - bw * 0.56 + (i / stripes) * bw * 1.12;
          const sw = (bw * 1.12) / stripes;
          c.fillStyle = (striped && i % 2 === 0) ? '#cf7e76' : '#f7f0e6';
          c.fillRect(sx, awTop, sw, awBot - awTop);
        }
        c.strokeStyle = lineCol; c.lineWidth = 1.0;
        c.strokeRect(bx - bw * 0.56, awTop, bw * 1.12, awBot - awTop);

        c.fillStyle = '#f8f6f2';
        c.beginPath(); c.moveTo(bx - bw * 0.60, awTop); c.lineTo(bx, awTop - bh * 0.24); c.lineTo(bx + bw * 0.60, awTop); c.closePath(); c.fill(); c.stroke();

        c.strokeStyle = '#7ea38c'; c.lineWidth = 3.2; c.lineCap = 'round';
        c.beginPath(); c.moveTo(bx - bw * 0.44, by - bh * 0.34); c.quadraticCurveTo(bx, by - bh * 0.20, bx + bw * 0.44, by - bh * 0.34); c.stroke();
        c.fillStyle = '#cf6d65';
        const rbY = bowOnGable ? (awTop - bh * 0.08) : (by - bh * 0.26);
        c.beginPath(); c.arc(bx - 4, rbY, 3.2, 0, Math.PI * 2); c.arc(bx + 4, rbY, 3.2, 0, Math.PI * 2); c.fill();
        c.restore();
      };
      drawBooth(w * 0.14, hy + h * 0.04, Math.min(w * 0.10, 82), h * 0.14, true, false);
      drawBooth(w * 0.24, hy + h * 0.02, Math.min(w * 0.11, 90), h * 0.13, true, false);
      drawBooth(w * 0.38, hy + h * 0.005, Math.min(w * 0.08, 66), h * 0.095, false, false);
      drawBooth(w * 0.62, hy + h * 0.005, Math.min(w * 0.08, 66), h * 0.095, false, false);
      drawBooth(w * 0.75, hy + h * 0.02, Math.min(w * 0.11, 90), h * 0.13, true, false);
      drawBooth(w * 0.85, hy + h * 0.045, Math.min(w * 0.12, 98), h * 0.15, true, true);

      drawFarPine(w * 0.03, hy + h * 0.05, h * 0.34, '#8faea6');
      drawFarPine(w * 0.97, hy + h * 0.05, h * 0.34, '#8faea6');
      drawFarPine(w * 0.21, hy + h * 0.01, h * 0.19, '#a5bdb7');
      drawFarPine(w * 0.89, hy + h * 0.01, h * 0.19, '#a5bdb7');

      const drawLamp = (lx, ly, lh, hasBow) => {
        c.save();

        const halo = c.createRadialGradient(lx, ly - lh, 2, lx, ly - lh, lh * 0.42);
        halo.addColorStop(0, 'rgba(255, 232, 160, 0.58)');
        halo.addColorStop(1, 'rgba(255, 232, 160, 0)');
        c.fillStyle = halo; c.beginPath(); c.arc(lx, ly - lh, lh * 0.42, 0, Math.PI * 2); c.fill();

        c.strokeStyle = '#6f777c'; c.lineWidth = Math.max(2.4, lh * 0.032); c.lineCap = 'round';
        c.beginPath(); c.moveTo(lx, ly); c.lineTo(lx, ly - lh * 0.88); c.stroke();

        c.fillStyle = '#fff3be'; c.strokeStyle = '#5c6469'; c.lineWidth = 1.1;
        c.beginPath();
        c.moveTo(lx - lh * 0.06, ly - lh * 0.88); c.lineTo(lx + lh * 0.06, ly - lh * 0.88);
        c.lineTo(lx + lh * 0.08, ly - lh * 1.04); c.lineTo(lx - lh * 0.08, ly - lh * 1.04);
        c.closePath(); c.fill(); c.stroke();

        c.fillStyle = '#5c6469';
        c.beginPath(); c.moveTo(lx - lh * 0.10, ly - lh * 1.04); c.lineTo(lx, ly - lh * 1.12); c.lineTo(lx + lh * 0.10, ly - lh * 1.04); c.closePath(); c.fill();
        if (hasBow) {
          c.fillStyle = '#cf6d65';
          const by = ly - lh * 0.78;
          c.beginPath(); c.ellipse(lx - 6, by, 5.5, 3.6, -0.3, 0, Math.PI * 2); c.ellipse(lx + 6, by, 5.5, 3.6, 0.3, 0, Math.PI * 2); c.fill();
          c.beginPath(); c.moveTo(lx - 2, by + 2); c.lineTo(lx - 5, by + 12); c.moveTo(lx + 2, by + 2); c.lineTo(lx + 5, by + 12);
          c.strokeStyle = '#cf6d65'; c.lineWidth = 2; c.stroke();
        }
        c.restore();
      };
      drawLamp(w * 0.075, hy + h * 0.09, h * 0.28, true);
      drawLamp(w * 0.925, hy + h * 0.09, h * 0.28, true);
      drawLamp(w * 0.33, hy + h * 0.025, h * 0.17, true);
      drawLamp(w * 0.67, hy + h * 0.025, h * 0.17, true);
    }
    return oc;
  }
  function drawPaintedHiddenBg(idx, t) {
    const key = `${idx}:${W}x${H}:${isWhiteMode ? 'W' : 'D'}`;
    if (key !== _hiddenBgKey || !_hiddenBgCache) {
      _hiddenBgKey = key;
      _hiddenBgCache = _buildHiddenBgCanvas(idx, W, H, isWhiteMode);
    }
    ctx.save();
    if (finaleTimer > 0) ctx.globalAlpha = 0.42;
    ctx.drawImage(_hiddenBgCache, 0, 0, W, H);

    if (!reduceMotion && finaleTimer <= 0) {
      const dotCol = idx === 8 ? 'rgba(255, 232, 163, ' : ((idx === 5 || idx === 9) ? 'rgba(253, 211, 108, ' : (idx === 6 ? 'rgba(224, 242, 254, ' : 'rgba(241, 245, 249, '));
      const dotCnt = (idx === 7 || idx === 10) ? 12 : (idx === 8 ? 14 : 10);
      for (let i = 0; i < dotCnt; i++) {
        const bx = (_hRand(i * 3.1 + idx) * W) + Math.sin(t * (idx === 8 ? 0.32 : 0.4) + i) * (idx === 8 ? 10 : 14);
        const by = idx === 8
          ? ((_hRand(i * 5.7 + idx) * H * 0.72) - ((t * 6 + i * 29) % (H * 0.14)) + H * 0.04)
          : (_hRand(i * 5.7 + idx) * H * 0.62) + Math.cos(t * 0.35 + i) * 9;
        const br = idx === 8 ? (1.4 + (i % 3) * 1.1) : (3 + (i % 3) * 2.5);
        const ba = idx === 8
          ? (0.14 + (Math.sin(t * 1.8 + i * 2.1) * 0.5 + 0.5) * 0.28)
          : (0.10 + (Math.sin(t * 1.4 + i * 1.9) * 0.5 + 0.5) * 0.18);
        ctx.fillStyle = dotCol + ba.toFixed(3) + ')';
        ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }

   let t = 0, sleighAngle = 0, fwCooldown = 0, lastTime = performance.now();
   let renderLoopId = 0;
  let slowFrameStreak = 0, lowPerfMode = false;
  let lastPaintAt = 0;
  const SECRET_ORN_PALETTES = {
    4: ['#f5d076', '#fffbeb', '#c89b54', '#b91c1c', '#fde68a'],
    5: ['#FEF4AF', '#fde68a', '#e2e8f0', '#cbd5e1', '#ffffff'],
    6: ['#f8fafc', '#e2e8f0', '#94a3b8', '#cbd5e1', '#67e8f9'],
    7: ['#f3eadb', '#c4b19d', '#fde68a', '#a8927c', '#ffffff'],
    8: ['#fde047', '#fbbf24', '#fef9c3', '#4a2c16', '#f59e0b'],
    9: ['#fde68a', '#f59e0b', '#92400e', '#10b981', '#ffffff'],
    10: ['#ffffff', '#e2e8f0', '#1e3a8a', '#38bdf8', '#fde047'],
    11: ['#e5e7eb', '#94a3b8', '#fde68a', '#475569', '#ffffff']
  };
  const sparkleSnowPool = [];
  let lastSortCos = 999, lastSortSin = 999, lastSortShape = -1, lastSortCam = -1;

  function loop(now) {
    let frameWorkStart = 0;
    try {

      if (document.body?.dataset?.season === 'ny2027') { _r9Panel.setVisible(false); lastTime = now; return; }
      const minFrameMs = getQuality() === 'low' ? 33 : 0;
      if (minFrameMs && now - lastPaintAt < minFrameMs) return;
      frameWorkStart = performance.now();
      lastPaintAt = now;
     const gpu = ensureGpuFx();
     const gpuActive = Boolean(gpu && gpu.isActive);
     const parseCol = gpuActive ? window.__XMAS_GPU_FX__.parseCssColor : null;
     syncFinaleTimerFromEpoch();
    updateClock();
    const rawDt = Math.max(0, (now - lastTime) * 0.001);
    lastTime = now;
    if (rawDt > 0.042 && rawDt < 0.25) {
      if (++slowFrameStreak >= 8) lowPerfMode = true;
    } else {
      slowFrameStreak = 0;
      if (lowPerfMode && rawDt < 0.025) lowPerfMode = false;
    }
    const dt = Math.min(rawDt, 0.05);
    const _r9Now = _r9Active() && finaleTimer <= 0;
    if (_r9Now !== _r9Prev) {
      _r9Prev = _r9Now;
      setBtnVal('btn-bg', _r9Now ? getR9ModeShort(_r9St.bgMode || 0) : (isWhiteMode ? '화이트' : '겨울밤'));
    }
    if (_r9Now) {
      t += dt;
      _r9St.catPurrT = Math.max(0, _r9St.catPurrT - dt * 0.85);
      _r9St.mugBurstL = Math.max(0, _r9St.mugBurstL - dt * 0.9);
      _r9St.mugBurstR = Math.max(0, _r9St.mugBurstR - dt * 0.9);
      _r9St.bookPulse = Math.max(0, _r9St.bookPulse - dt * 1.4);
      _r9Panel.setVisible(true);
      _r9Hits = drawR9Room(ctx, W, H, t, _r9St);
      return;
    }
    _r9Panel.setVisible(false);
    sleighHit.r = 0; trainHit.r = 0; trainCarHits.length = 0;
    if (cam3DActive && camViewIdx === 1) { snowman.sx = -999; snowman.sy = -999; snowman.sr = 0; }
    const lerpSpd = Math.min(1, dt * 1.5);
    if (!isWhiteMode) {
      const tgt = (shapeIdx === CAROUSEL_SHAPE_IDX && CAROUSEL_SKY_MODES[carouselSkyModeIdx])
        ? CAROUSEL_SKY_MODES[carouselSkyModeIdx].bg
        : (secretBgTargets[shapeIdx] || [15, 28, 51, 5, 9, 20]);
      ambBg.r1 += (tgt[0] - ambBg.r1) * lerpSpd; ambBg.g1 += (tgt[1] - ambBg.g1) * lerpSpd; ambBg.b1 += (tgt[2] - ambBg.b1) * lerpSpd;
      ambBg.r2 += (tgt[3] - ambBg.r2) * lerpSpd; ambBg.g2 += (tgt[4] - ambBg.g2) * lerpSpd; ambBg.b2 += (tgt[5] - ambBg.b2) * lerpSpd;
      const skyKey = `D:${W}x${H}:${Math.round(ambBg.r1)},${Math.round(ambBg.g1)},${Math.round(ambBg.b1)},${Math.round(ambBg.r2)},${Math.round(ambBg.g2)},${Math.round(ambBg.b2)}`;
      if (skyKey !== cachedSkyKey) {
        cachedSkyKey = skyKey;
        const g = ctx.createRadialGradient(W * 0.5, H * 0.42, 10, W * 0.5, H * 0.42, Math.max(W, H) * 0.75);
        g.addColorStop(0, `rgb(${Math.round(ambBg.r1)}, ${Math.round(ambBg.g1)}, ${Math.round(ambBg.b1)})`);
        g.addColorStop(0.62, `rgb(${Math.round(ambBg.r2)}, ${Math.round(ambBg.g2)}, ${Math.round(ambBg.b2)})`);
        g.addColorStop(1, '#010205');
        cachedSkyGrad = g;
      }
      ctx.fillStyle = cachedSkyGrad;
    } else {
      const wt = secretWhiteTargets[shapeIdx] || [244, 247, 251, 219, 231, 243];
      ambBg.wr1 += (wt[0] - ambBg.wr1) * lerpSpd; ambBg.wg1 += (wt[1] - ambBg.wg1) * lerpSpd; ambBg.wb1 += (wt[2] - ambBg.wb1) * lerpSpd;
      ambBg.wr2 += (wt[3] - ambBg.wr2) * lerpSpd; ambBg.wg2 += (wt[4] - ambBg.wg2) * lerpSpd; ambBg.wb2 += (wt[5] - ambBg.wb2) * lerpSpd;
      const skyKey = `W:${W}x${H}:${Math.round(ambBg.wr1)},${Math.round(ambBg.wg1)},${Math.round(ambBg.wb1)},${Math.round(ambBg.wr2)},${Math.round(ambBg.wg2)},${Math.round(ambBg.wb2)}`;
      if (skyKey !== cachedSkyKey) {
        cachedSkyKey = skyKey;
        const g = ctx.createRadialGradient(W * 0.5, H * 0.42, 10, W * 0.5, H * 0.42, Math.max(W, H) * 0.75);
        g.addColorStop(0, `rgb(${Math.round(ambBg.wr1)}, ${Math.round(ambBg.wg1)}, ${Math.round(ambBg.wb1)})`);
        g.addColorStop(0.6, `rgb(${Math.round(ambBg.wr2)}, ${Math.round(ambBg.wg2)}, ${Math.round(ambBg.wb2)})`);
        g.addColorStop(1, '#b8cbe0');
        cachedSkyGrad = g;
      }
      ctx.fillStyle = cachedSkyGrad;
    }
    ctx.fillRect(0, 0, W, H);

    if (shapeIdx === 4) {
      drawGreatHallInterior(t);
    } else if ((shapeIdx >= 5 && shapeIdx <= 10)) {
      drawPaintedHiddenBg(shapeIdx, t);
    } else if (shapeIdx === 11) {
      drawCafeLPInterior(t);
    } else if (isWhiteMode && shapeIdx === CAROUSEL_SHAPE_IDX) {
      drawPaintedHiddenBg(CAROUSEL_SHAPE_IDX, t);
    } else {
      drawGroundSnowAccum(t);
    }

    if (!isWhiteMode) {
      if (shapeIdx === 8 || shapeIdx === 9) {

        cafeBokehDots.forEach(b => {
          const bx = b.x * W + Math.sin(t * 0.35 + b.ph) * 14;
          const by = b.y * H + Math.cos(t * 0.4 + b.ph) * 10;
          const br = shapeIdx === 8 ? b.r * 0.45 : b.r;
          const col = shapeIdx === 8 ? 'rgba(253, 211, 108, 0.055)' : 'rgba(245, 158, 11, 0.09)';
          const bg = ctx.createRadialGradient(bx, by, 1.5, bx, by, br);
          bg.addColorStop(0, col); bg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fill();
        });
      } else if (shapeIdx === 10) {

        [-1, 1].forEach(side => {
          const bGrad = ctx.createLinearGradient(W * (0.5 + side * 0.38), 0, W * 0.5, H * 0.72);
          bGrad.addColorStop(0, 'rgba(224, 242, 254, 0.20)'); bGrad.addColorStop(1, 'rgba(224, 242, 254, 0)');
          ctx.fillStyle = bGrad; ctx.beginPath();
          ctx.moveTo(W * (0.5 + side * 0.38) - 42, 0); ctx.lineTo(W * (0.5 + side * 0.38) + 42, 0);
          ctx.lineTo(W * 0.5 + 125, H * 0.75); ctx.lineTo(W * 0.5 - 125, H * 0.75); ctx.closePath(); ctx.fill();
        });
      } else if (shapeIdx === 11 && lpPlaying) {

        ctx.save();
        for (let rw = 0; rw < 3; rw++) {
          const ph = ((t * 0.38 + rw * 0.333) % 1);
          ctx.strokeStyle = `rgba(255, 208, 128, ${(1 - ph) * 0.17})`;
          ctx.lineWidth = 1.8;
          ctx.beginPath(); ctx.arc(W * 0.5, H * 0.44, 110 + ph * Math.min(W, H) * 0.36, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.restore();
      }
    }
    if (!isWhiteMode && shapeIdx === CAROUSEL_SHAPE_IDX && finaleTimer <= 0) {
      drawCarouselNightSky(t, dt);
      shootingStar = null;
    } else if (!isWhiteMode && !(shapeIdx === 4 && finaleTimer <= 0)) {
      ctx.save();
      const auroraMult = (shapeIdx === 7 ? 1.85 : (shapeIdx >= 8 ? 0.28 : 1.0)) * (finaleTimer > 0 ? (1.45 + finaleRimAlpha * 0.65) : 1.0);
      for (let band = 0; band < 2; band++) {
        const grad = ctx.createLinearGradient(0, H * 0.05, 0, H * 0.38);
        grad.addColorStop(0, 'rgba(16, 185, 129, 0)');
        grad.addColorStop(0.5, band === 0 ? `rgba(52, 211, 153, ${0.12 * auroraMult})` : `rgba(167, 139, 250, ${0.10 * auroraMult})`);
        grad.addColorStop(1, 'rgba(16, 185, 129, 0)');
        ctx.fillStyle = grad; ctx.beginPath(); ctx.moveTo(0, H * 0.38);
        for (let x = 0; x <= W; x += 60) ctx.lineTo(x, H * (0.14 + band * 0.05) + Math.sin(x * 0.004 + t * 0.6 + band * 2) * 28);
        ctx.lineTo(W, H * 0.38); ctx.closePath(); ctx.fill();
      }
      ctx.restore();

      starSpawnTimer -= dt;
      if (!shootingStar && starSpawnTimer <= 0) {
        starSpawnTimer = 7.0 + Math.random() * 8.0;
        const fromLeft = Math.random() < 0.5;
        shootingStar = { x: fromLeft ? W * 0.12 : W * 0.88, y: H * (0.08 + Math.random() * 0.14), vx: (fromLeft ? 1 : -1) * 290, vy: 110, life: 2.2 };
      }
      if (shootingStar) {
        shootingStar.x += shootingStar.vx * dt; shootingStar.y += shootingStar.vy * dt; shootingStar.life -= dt;
        if (shootingStar.life <= 0) shootingStar = null;
        else {
          ctx.save(); ctx.globalAlpha = Math.min(1, shootingStar.life * 1.5);
          ctx.strokeStyle = '#ffd700'; ctx.lineWidth = 3; ctx.beginPath();
          ctx.moveTo(shootingStar.x, shootingStar.y); ctx.lineTo(shootingStar.x - shootingStar.vx * 0.22, shootingStar.y - shootingStar.vy * 0.22); ctx.stroke();
          ctx.drawImage(goldSprite, shootingStar.x - 16, shootingStar.y - 16, 32, 32); ctx.restore();
        }
      }
    } else shootingStar = null;
    friends.forEach(fr => { fr.hopT = Math.max(0, fr.hopT - dt * 1.4); });

    const elapsed = finaleTimer > 0 ? (getFinaleDuration() - finaleTimer) : -1;

    cam3DActive = (!isSnowGlobe && camViewIdx >= 1);
    document.body.classList.toggle('snowman-pov', cam3DActive && camViewIdx === 1);
    let tgtCamY = -30, tgtCamScale = 1.0, tgtCamPitch = 0, tgtCamZ = 0;
    if (isSnowGlobe) {

      const sg = getSnowGlobeGeom();
      const targetFloorY = sg.floorY - sg.R * (shapeIdx === CAROUSEL_SHAPE_IDX ? 0.05 : 0.03);
      const isCarSG = (shapeIdx === CAROUSEL_SHAPE_IDX);
      const worldTopY = isCarSG ? -148 : (getTreeTopY() - 22);
      const worldBotY = isCarSG ? 175 : (treeH / 2 + 45);
      const span = Math.max(300, worldBotY - worldTopY);
      const fitFrac = isCarSG ? 0.86 : 1.24;
      const scNeeded = (sg.R * fitFrac) / span;
      const basePersp = zoom / (zoom + 330);
      tgtCamScale = scNeeded / Math.max(0.1, basePersp);
      tgtCamY = Math.round(targetFloorY - H * 0.5 - worldBotY * scNeeded);
      const _carRoot = $('c3d-carousel-root');
      if (isCarSG && _carRoot) {
        _carRoot.style.setProperty('--sg-top', `${Math.round(sg.cy - sg.R * 0.80)}px`);
        _carRoot.style.setProperty('--sg-h', `${Math.round(sg.R * 0.60)}px`);
        _carRoot.style.setProperty('--sg-w', `${Math.round(sg.R * 1.38)}px`);
      }
    } else if (!cam3DActive && finaleTimer <= 0 && shapeIdx === CAROUSEL_SHAPE_IDX) {

      if (W >= H) {
        tgtCamY = Math.round(H * (H <= 560 ? 0.155 : 0.115));
        tgtCamScale = H <= 460 ? 0.56 : (H <= 620 ? 0.68 : 0.78);
      } else {
        tgtCamY = Math.round(H * 0.085);
        tgtCamScale = 0.80;
      }
    } else if (!cam3DActive && finaleTimer > 0) {

      const isPort = H > W;
      const _shCam = getHiddenShift();
      if (isHiddenFinaleActive() && elapsed >= (292.0 + _shCam)) {

        tgtCamY = Math.round(H * (isPort ? 0.25 : 0.23));
        tgtCamScale = isPort ? 0.45 : 0.43;
      } else if (elapsed >= (255.0 + _shCam) && elapsed < (290.0 + _shCam)) {

        tgtCamY = Math.round(H * (isPort ? 0.22 : 0.20));
        tgtCamScale = isPort ? 0.49 : 0.47;
      } else if (shapeIdx === CAROUSEL_SHAPE_IDX && isCarouselAllowedInCurrentState()) {

        tgtCamY = Math.round(H * (isPort ? 0.23 : 0.22));
        tgtCamScale = isPort ? 0.52 : 0.48;
      } else {

        tgtCamY = Math.round(H * (isPort ? 0.21 : 0.195));
        tgtCamScale = isPort ? 0.53 : 0.51;
      }
    }
    camYOffset += (tgtCamY - camYOffset) * Math.min(1, dt * 2.4);
    camScaleMult += (tgtCamScale - camScaleMult) * Math.min(1, dt * 2.4);
    camPitch += (tgtCamPitch - camPitch) * Math.min(1, dt * 2.4);
    camZOffset += (tgtCamZ - camZOffset) * Math.min(1, dt * 2.2);
    document.body.classList.toggle('theater-idle', cam3DActive && (now - lastUserActivityT) > 4500 && !document.body.classList.contains('modal-open') && !document.querySelector('.parchment-modal.open'));
    if (!cam3DActive && camViewIdx !== 1) { olafHop = 0; olafHopVel = 0; }

    if (cam3DActive) {
      let cx = 0, cy = 0, cz = -500, lx = 0, ly = 0, lz = 0;
      const spNow = getStageSpread();
      if (olafHop > 0 || olafHopVel !== 0) {
        olafHop += olafHopVel * dt;
        olafHopVel -= 260 * dt;
        if (olafHop <= 0) { olafHop = 0; olafHopVel = 0; }
      }
      if (camViewIdx === 1) {

        const baseSmA = Math.PI * 0.5;
        const smA = baseSmA + Math.sin(t * 0.24) * 0.14;
        const smD = W < H ? 540 : 435;
        const showUp = finaleTimer > 0 ? -42 : 0;
        cx = Math.cos(smA) * smD; cy = (treeH / 2 - 25) + Math.sin(t * 1.6) * 2.5 - olafHop; cz = Math.sin(smA) * smD;
        lx = Math.sin(t * 0.35) * 24; ly = -32 + Math.sin(t * 0.42) * 34 + showUp; lz = 0;
      } else if (camViewIdx === 2) {

        const seatA = sleighAngle - 0.09, seatR = 262;
        const showLift = finaleTimer > 0 ? -18 : 0;
        const slY = -148 + Math.sin(sleighAngle * 1.5) * 44 + Math.cos(sleighAngle * 3) * 14 + showLift + Math.sin(t * 14) * sleighWobble * 10;
        cx = Math.cos(seatA) * seatR; cy = slY - 16; cz = Math.sin(seatA) * seatR;
        lx = Math.cos(sleighAngle + 0.35) * 45; ly = 36 + (slY + 148) * 0.28; lz = Math.sin(sleighAngle + 0.35) * 45;
      } else if (camViewIdx === 3) {
        if (shapeIdx === CAROUSEL_SHAPE_IDX) {

          carouselRidePhase += dt * (0.28 + carouselSpinBoost * 0.55);
          carouselGallopPhase += dt * (2.8 + carouselSpinBoost * 1.8);
          const horseA = carouselRidePhase;
          const gallop = Math.sin(carouselGallopPhase) * (reduceMotion ? 5 : 14);
          const seatR = W < H ? 235 : 210;
          cx = Math.cos(horseA) * seatR; cy = 12 + gallop; cz = Math.sin(horseA) * seatR;
          lx = Math.cos(horseA + 0.85) * 42; ly = -28 + gallop * 0.25; lz = Math.sin(horseA + 0.85) * 42;
        } else {

          const showBoost = finaleTimer > 0 ? 1.2 : 0;
          const railR = 132 * spNow, chug = Math.sin(t * 9.5) * (2.5 + (trainBoost + showBoost) * 3.0);
          const cabA = trainAngle - 0.45, lookA = cabA - 0.72;
          cx = Math.cos(cabA) * (railR + 4); cy = treeH / 2 + 12 + chug; cz = Math.sin(cabA) * (railR + 4);
          lx = Math.cos(lookA) * (railR * 0.78); ly = treeH / 2 - 36; lz = Math.sin(lookA) * (railR * 0.78);
        }
      }
      const cSpd = Math.min(1, dt * 5.2);
      cam3D.x += (cx - cam3D.x) * cSpd; cam3D.y += (cy - cam3D.y) * cSpd; cam3D.z += (cz - cam3D.z) * cSpd;
      const minOrbitR = 205, curOrbitR = Math.hypot(cam3D.x, cam3D.z);
      if (curOrbitR > 0.001 && curOrbitR < minOrbitR) { const rs = minOrbitR / curOrbitR; cam3D.x *= rs; cam3D.z *= rs; }
      cam3D.lx += (lx - cam3D.lx) * cSpd; cam3D.ly += (ly - cam3D.ly) * cSpd; cam3D.lz += (lz - cam3D.lz) * cSpd;
      const vx = cam3D.lx - cam3D.x, vy = cam3D.ly - cam3D.y, vz = cam3D.lz - cam3D.z;
      cam3D.yaw = Math.atan2(vx, vz);
      cam3D.pitch = Math.atan2(vy, Math.max(1, Math.hypot(vx, vz)));
    }
    finaleBloomFlash = Math.max(0, finaleBloomFlash - dt * 2.4);
    finaleRimAlpha = Math.max(0, finaleRimAlpha - dt * 1.6);

    if (finaleTimer > 0) {
      finaleTimer = Math.max(0, finaleTimer - dt);
      const fp = getFwProfile();
      const rxRand = () => fp.xMin + Math.random() * (fp.xMax - fp.xMin);
      const ryRand = (bias = 0) => H * (Math.max(0.11, fp.yMin + Math.random() * (fp.yMax - fp.yMin) + bias));

      if (elapsed >= 0.0 && !finaleHanabiLaunched) {
        finaleHanabiLaunched = true;
        finaleShowStep = 0;
        const _rx = W * 0.5, _ry0 = H * 0.80, _ry1 = H * (fp.isPortrait ? 0.20 : 0.22), _dur = 3.2;
        rockets.push({
          x: _rx, y: _ry0, vx: 0, vy: (_ry1 - _ry0) / _dur,
          t: 0, dur: _dur, shellType: 'chrys', col: '#fde68a', silent: true
        });
      }
      if (elapsed >= 3.6 && !finaleOpeningDone) {
        finaleOpeningDone = true;
        finaleShowStep = 1;
        finaleBloomFlash = 0.85;
        triggerHaptic(32);

        snowman.hatPop = 1.0; snowman.waveT = 1.0;
        friends.forEach(fr => { fr.wobble = 1.0; fr.hopT = 0.7; });
        showToast('🎆 1막 점등 — 하나비 대형 불꽃이 밤하늘을 엽니다.');
        triggerPhotoFinaleShow('act1');
        if (fp.isPortrait) {
              launchMine(W * 0.22, 13, '#f43f5e');
              launchMine(W * 0.78, 13, '#3b82f6');
              launchMine(W * 0.5, 16, '#fde68a');
        } else {
          launchMine(W * 0.24, 12);
          launchMine(W * 0.76, 12);
        }

        const openPool = ['chrys', 'brocade', 'palm', 'saturn', 'crossette', 'half_and_half', 'ring', 'willow', 'pistil'];
        const pickO = idx => openPool[idx % openPool.length];
        const pushR = (at, sxF, txF, tyF, type, col = null) => finaleQueue.push({ at, kind: 'rocket', sx: W * sxF, tx: W * txF, ty: H * tyF, type, col });
        const pushM = (at, cxF, cnt, col = '#fde68a') => finaleQueue.push({ at, kind: 'mine', cx: W * cxF, cnt, col });
        if (fp.isPortrait) {
          pushR(3.65, 0.35, 0.24, 0.28, 'palm', '#fde68a');
          pushR(3.90, 0.65, 0.76, 0.26, 'palm', '#fbbf24');
          pushR(4.25, 0.5, 0.5, 0.16, 'saturn');
          pushR(5.6, 0.25, 0.28, 0.36, 'crossette');
          pushR(5.9, 0.75, 0.72, 0.19, 'half_and_half');
          pushR(6.25, 0.5, 0.5, 0.28, 'brocade', '#fde68a');
          pushM(7.4, 0.5, 12, '#fb7185');
          pushR(7.6, 0.5, 0.5, 0.17, 'brocade', '#fde68a');
          pushR(9.2, 0.22, 0.24, 0.24, 'pistil', '#fb7185');
          pushR(9.55, 0.78, 0.76, 0.30, 'ring');
          pushR(10.0, 0.5, 0.5, 0.15, 'chrys');
          pushR(12.0, 0.3, 0.26, 0.18, 'crossette');
          pushR(12.28, 0.5, 0.5, 0.26, 'pistil');
          pushR(12.56, 0.7, 0.74, 0.35, 'saturn');
        } else {
          pushR(3.65, 0.26, 0.20, 0.26, 'palm', '#fde68a');
          pushR(3.88, 0.74, 0.80, 0.26, 'palm', '#fbbf24');
          pushR(4.18, 0.5, 0.5, 0.17, 'saturn');
          pushM(5.3, 0.5, 14, '#fde68a');
          pushR(5.55, 0.3, 0.22, 0.28, 'crossette');
          pushR(5.78, 0.42, 0.38, 0.19, 'half_and_half');
          pushR(6.02, 0.58, 0.62, 0.19, 'brocade', '#fde68a');
          pushR(6.28, 0.7, 0.78, 0.28, 'crossette');
          pushR(7.8, 0.5, 0.5, 0.16, 'brocade', '#fde68a');
          pushR(8.05, 0.22, 0.18, 0.24, 'saturn', '#fb7185');
          pushR(8.3, 0.78, 0.82, 0.24, 'saturn', '#fb7185');
          pushM(9.8, 0.18, 10, '#fde68a');
          pushM(9.8, 0.82, 10, '#fde68a');
          [0.16, 0.33, 0.5, 0.67, 0.84].forEach((xp, i) => pushR(10.0 + i * 0.18, 0.5, xp, 0.26 - Math.abs(i - 2) * 0.04, pickO(i)));
        }
        finaleNextBurstAt = 13.8;
      }

      const _shF = getHiddenShift();
      const _hiddenAct = isHiddenFinaleActive();
      const wishWindowEnd = _hiddenAct ? (160.0 + _shF) : 185.0;
      const constellSolo = _hiddenAct && elapsed >= (160.0 + _shF) && elapsed < (214.0 + _shF);
      const act2ClearSky = elapsed >= 118.0 && elapsed < 120.0;
      if (_hiddenAct && elapsed >= (160.0 + _shF) && elapsed < (214.0 + _shF) && finaleShowStep < 3.5) {
        finaleShowStep = 3.5;
        showFinaleBanner('🌌 히든 · 열두 별', 2100);
      }
      if (_hiddenAct && elapsed >= (214.0 + _shF) && !finaleAudioResetDone) {
        finaleAudioResetDone = true;
        finaleShowStep = 4;
        finaleBloomFlash = Math.max(finaleBloomFlash, 0.55);
        playPhaseTransitionCue(4);
        if (typeof playTrainWhistle === 'function') playTrainWhistle();
        triggerHaptic(30);
        trainBoost = 2.4;
        snowman.waveT = 1.0; snowman.hatPop = 0.75;
        friends.forEach(fr => { fr.hopT = 1.0; fr.wobble = 0.9; });

        [0.32, 0.50, 0.68].forEach((xf, gi) => {
          HANABI_TIMERS.push(setTimeout(() => {
            if (finaleTimer > 0) parachutes.push({ x: W * xf, y: H * 0.14, vy: 50 + gi * 4, phase: gi * 1.1 });
          }, gi * 220));
        });
        finaleNextBurstAt = Math.min(finaleNextBurstAt, elapsed + 0.05);
        if (typeof updateAsmrVolumes === 'function') updateAsmrVolumes();
        showFinaleBanner('4막 · 환호 — 오리지널 피날레', 1900);
      }

      finaleBreathPause = (elapsed >= (253.8 + _shF) && elapsed < (255.0 + _shF));
      if (finaleBreathPause && finaleQueue.length > 0) {

        finaleQueue = finaleQueue.filter(ev => ev.at >= (255.0 + _shF));
      }

      const wishComingSoon = (finaleWishCursor < finaleWishQueue.length && elapsed >= 120.0 && elapsed < wishWindowEnd && textFwPts.length === 0 && (finaleNextWishAt - elapsed) <= 1.25 && (finaleNextWishAt - elapsed) > 0);
      const wishDucking = textFwPts.length > 0 || wishComingSoon || constellSolo || act2ClearSky || finaleBreathPause;

      if (!finaleBreathPause && finaleCueTasks.length > 0) {
        for (let i = finaleCueTasks.length - 1; i >= 0; i--) {
          if (elapsed >= finaleCueTasks[i].at) {
            const task = finaleCueTasks.splice(i, 1)[0];
            try { task.fn(); } catch (_) {}
          }
        }
      }

      if (!wishComingSoon && !finaleBreathPause) {
        for (let i = finaleQueue.length - 1; i >= 0; i--) {
          const ev = finaleQueue[i];
          if (elapsed >= ev.at) {
            finaleQueue.splice(i, 1);
            if (textFwPts.length > 0) {
              if (ev.kind === 'rocket' && Math.random() < 0.35) {
                const side = Math.random() < 0.5 ? (fp.isPortrait ? 0.12 : 0.11) : (fp.isPortrait ? 0.88 : 0.89);
                launchRocket(W * side, W * side, H * (fp.isPortrait ? 0.49 : 0.46), 'falling_leaves', '#fde68a');
              }
            } else if (ev.kind === 'mine') {
              launchMine(ev.cx, ev.cnt, ev.col);
            } else {
              launchRocket(ev.sx, ev.tx, ev.ty, ev.type, ev.col);
            }
          }
        }
      }

      if (!wishDucking && elapsed >= 5.0 && elapsed < (289.5 + _shF)) {
        const palNow = getActPalette(elapsed);
        const tripleNow = [palNow[0] || '#fde68a', palNow[1] || '#f43f5e', palNow[2] || '#38bdf8'];
        const fireCue = (id, fn) => {
          if (finaleCueFired.has(id)) return false;
          finaleCueFired.add(id);
          fn();
          return true;
        };
        const stagger = (ms, fn) => scheduleFinaleTask(elapsed, ms, fn);
        const emitPipeOrgan = (usePhotoShow = false) => {

          if (usePhotoShow) {
            triggerPhotoFinaleShow('act1', stagger, Math.min(6.4, Math.max(3.2, 30.0 - elapsed)));
            return;
          }
          const cDur = elapsed >= 110.0 && elapsed < 120.0 ? Math.max(2.6, Math.min(6.2, 118.0 - elapsed)) : 6.2;
          spawnWideNiagaraCurtain(cDur);
          stagger(320, () => emitFestivalPyro(
            FestivalPyrotechnics.spawnDoubleVFanSweep(fp.isPortrait ? 6.0 : 9.2, 2.0, -3.8, fp.isMobile ? 5 : 7, palNow, { isMobile: fp.isMobile }),
            W * 0.5, H * (fp.isPortrait ? 0.62 : 0.60), fp.isMobile ? 24 : 34, 0.44, 0.78, 0.24
          ));
          stagger(650, () => {
            addFirework(W * (fp.isPortrait ? 0.24 : 0.20), H * 0.32, 'crossette', palNow[1] || '#fde68a', true);
            addFirework(W * (fp.isPortrait ? 0.76 : 0.80), H * 0.32, 'crossette', palNow[2] || '#38bdf8', true);
          });
        };
        const emitMirrorWaltz = () => {
          emitFestivalPyro(
            FestivalPyrotechnics.spawnSeoulDecalcomania(fp.isPortrait ? 5.4 : 7.8, 12.2, -4.0, tripleNow),
            W * 0.5, H * (fp.isPortrait ? 0.29 : 0.27), fp.isMobile ? 28 : 38, 0.42, 0.82, 0.26
          );
          stagger(320, () => {
            addFirework(W * (fp.isPortrait ? 0.22 : 0.18), H * 0.24, 'saturn', palNow[0] || '#fb7185', true);
            addFirework(W * (fp.isPortrait ? 0.78 : 0.82), H * 0.24, 'saturn', palNow[2] || '#38bdf8', true);
          });
        };
        const emitCrownCombo = () => {
          const cx = W * (0.34 + Math.random() * 0.32), cy = H * (fp.isPortrait ? 0.22 : 0.20);
          addFirework(cx, cy, 'chrys', palNow[0] || '#fde68a', true);
          stagger(200, () => addFirework(cx, cy, 'pistil', palNow[1] || '#f43f5e', true));
          stagger(440, () => emitFestivalPyro(
            FestivalPyrotechnics.spawnNishikiKamuro({ x: 0, y: 12.0, z: -4.0 }, 5.0, fp.isMobile ? 120 : 200),
            cx, cy, fp.isMobile ? 28 : 38, 0.32, 0.84, 0.28
          ));
        };
        const emitPhoenixCombo = () => {
          emitFestivalPyro(
            FestivalPyrotechnics.spawnNagaokaPhoenixPanorama(fp.isPortrait ? 12.0 : 18.0, 13.5, -6.0),
            W * 0.5, H * (fp.isPortrait ? 0.30 : 0.28), fp.isMobile ? 28 : 38, 0.38, 0.72, 0.25
          );
          stagger(320, () => {
            addFirework(W * (fp.isPortrait ? 0.20 : 0.15), H * 0.30, 'palm', '#fde68a', true);
            addFirework(W * (fp.isPortrait ? 0.80 : 0.85), H * 0.30, 'palm', '#fde68a', true);
          });
          stagger(620, () => addFirework(W * 0.5, H * 0.22, 'brocade', '#fffbeb', true));
        };
        const emitClimaxFourTier = () => {

          const cDur = Math.max(3.6, (290.0 + _shF) - elapsed);
          triggerPhotoFinaleShow('act5', stagger, cDur);
        };

        const act4Begin = isHiddenFinaleActive() ? (214.0 + _shF) : 185.0;
        if (elapsed < 30.0) {
          if (elapsed >= 8.6) fireCue('a1_pipe1', () => emitPipeOrgan(false));
          if (elapsed >= 12.8) fireCue('a1_mirror1', emitMirrorWaltz);
          if (elapsed >= 19.5) fireCue('a1_crown1', emitCrownCombo);
          if (elapsed >= 25.8) fireCue('a1_pipe2', () => emitPipeOrgan(true));
        } else if (elapsed < 118.0) {
          const slot = Math.floor((elapsed - 30.0) / 6.5);
          fireCue(`a2_${slot}`, () => {
            if (slot % 4 === 0) emitFestivalPyro(
              FestivalPyrotechnics.spawnOmagariTripleShell({ x: 0, y: 12.0, z: -4.0 }, 4.2, tripleNow),
              W * (0.28 + Math.random() * 0.44), H * (fp.isPortrait ? 0.28 : 0.25), fp.isMobile ? 30 : 40, 0.40, 0.72, 0.20
            );
            else if (slot % 4 === 1) emitPipeOrgan(false);
            else if (slot % 4 === 2) emitMirrorWaltz();
            else emitCrownCombo();
          });
        } else if (elapsed >= act4Begin && elapsed < (253.8 + _shF)) {
          const slot = Math.floor((elapsed - act4Begin) / 5.8);
          fireCue(`a4_${slot}`, () => {
            if (slot % 2 === 0) emitMirrorWaltz();
            else emitPipeOrgan(false);
          });

          if (elapsed >= (232.0 + _shF)) {
            fireCue('a4_parade', () => {
              sleighWobble = 0.65;
              trainBoost = Math.max(trainBoost, 2.0);
              const px = sleighHit.r > 0 ? sleighHit.x : W * 0.5;
              const py = sleighHit.r > 0 ? sleighHit.y : H * 0.18;
              parachutes.push({ x: px, y: py + 12, vy: 48, phase: 0.4 });
              for (let k = 0; k < 12 && cursorDust.length < 180; k++) {
                cursorDust.push({ x: px + (Math.random() - 0.5) * 44, y: py + (Math.random() - 0.5) * 18, vx: (Math.random() - 0.5) * 65, vy: 18 + Math.random() * 42, al: 0.95, sz: 3.4, col: '#fde68a' });
              }
              playChime(1046.5, 0.35, 0.055);
            });
          }
        } else if (elapsed >= (255.0 + _shF) && elapsed < (282.0 + _shF)) {
          fireCue('a5_open', () => {
            if (fp.isPortrait) launchMine(W * 0.5, 13, '#fde68a', true);
            else { launchMine(W * 0.22, 12, '#fde68a', true); launchMine(W * 0.78, 12, '#fde68a', true); }
          });
          if (elapsed >= (255.0 + _shF)) fireCue('a5_phx1', emitPhoenixCombo);
          if (elapsed >= (264.0 + _shF)) fireCue('a5_mir1', emitMirrorWaltz);
          if (elapsed >= (273.0 + _shF)) fireCue('a5_phx2', emitPhoenixCombo);
        } else if (elapsed >= (282.0 + _shF) && elapsed < (289.5 + _shF)) {
          fireCue('a5_climax1', emitClimaxFourTier);
          if (elapsed >= (286.2 + _shF)) fireCue('a5_climax2', emitClimaxFourTier);
        }
      }

      if (!wishDucking && elapsed >= 13.5 && elapsed < (289.0 + _shF) && elapsed >= finaleNextBurstAt && finaleQueue.length < 10) {
        if (elapsed < 30.0) {

          const types = ['brocade', 'palm', 'saturn', 'crossette', 'half_and_half', 'ring', 'willow', 'chrys', 'pistil'];
          const pat = Math.random();
          if (pat < 0.42) {

            const n = fp.isMobile ? 3 : 5;
            const leftToRight = Math.random() < 0.5;
            for (let k = 0; k < n; k++) {
              const frac = n > 1 ? k / (n - 1) : 0.5;
              const xf = fp.xMin + (leftToRight ? frac : 1 - frac) * (fp.xMax - fp.xMin);
              const yf = fp.yMin + (k % 2) * (fp.yMax - fp.yMin) * 0.65;
              finaleQueue.push({ at: elapsed + k * (0.16 + Math.random() * 0.12), kind: 'rocket', sx: W * (0.35 + frac * 0.3), tx: W * xf, ty: H * yf, type: types[Math.floor(Math.random() * types.length)] });
            }
            if (Math.random() < 0.55) finaleQueue.push({ at: elapsed + 0.1, kind: 'mine', cx: W * (fp.isPortrait ? 0.5 : (Math.random() < 0.5 ? 0.28 : 0.72)), cnt: 11, col: '#fde68a' });
            finaleNextBurstAt = elapsed + 0.92 + Math.random() * 0.82;
          } else {

            const t1 = types[Math.floor(Math.random() * types.length)];
            const t2 = types[Math.floor(Math.random() * types.length)];
            finaleQueue.push({ at: elapsed, kind: 'rocket', sx: W * 0.36, tx: W * (fp.xMin + 0.08), ty: ryRand(-0.02), type: t1 });
            finaleQueue.push({ at: elapsed + 0.18 + Math.random() * 0.22, kind: 'rocket', sx: W * 0.64, tx: W * (fp.xMax - 0.08), ty: ryRand(0.02), type: t2 });
            finaleNextBurstAt = elapsed + 0.78 + Math.random() * 0.72;
          }
        } else if (elapsed < 120.0) {

          const types = isHiddenFinaleActive() ? ['ring', 'ghost_ring', 'saturn', 'pistil', 'chrys', 'brocade', 'ring', 'saturn', 'palm'] : ['peony', 'chrys', 'ghost_ring', 'crossette', 'ring', 'saturn', 'half_and_half', 'palm', 'pistil', 'brocade'];
          const r = Math.random();
          if (r < 0.34) {

            launchRocket(W * (0.35 + Math.random() * 0.3), W * rxRand(), ryRand(), types[Math.floor(Math.random() * types.length)]);
            finaleNextBurstAt = elapsed + 2.3 + Math.random() * 2.1;
          } else if (r < 0.72) {

            const n = fp.isMobile ? 2 : (Math.random() < 0.5 ? 2 : 3);
            for (let k = 0; k < n; k++) {
              finaleQueue.push({ at: elapsed + k * (0.2 + Math.random() * 0.2), kind: 'rocket', sx: W * (0.3 + Math.random() * 0.4), tx: W * rxRand(), ty: ryRand(), type: types[Math.floor(Math.random() * types.length)] });
            }
            finaleNextBurstAt = elapsed + 2.4 + Math.random() * 2.2;
          } else {

            const n = fp.isMobile ? 3 : 5;
            for (let k = 0; k < n; k++) {
              const frac = n > 1 ? k / (n - 1) : 0.5;
              const xf = fp.xMin + frac * (fp.xMax - fp.xMin);
              finaleQueue.push({ at: elapsed + Math.abs(frac - 0.5) * 0.48, kind: 'rocket', sx: W * 0.5, tx: W * xf, ty: H * (fp.yMin + (fp.yMax - fp.yMin) * 0.35), type: k % 2 === 0 ? 'half_and_half' : 'ring' });
            }
            finaleNextBurstAt = elapsed + 3.4 + Math.random() * 2.2;
          }
        } else if (elapsed < (isHiddenFinaleActive() ? (160.0 + _shF) : 185.0)) {

          const emoTypes = ['willow', 'brocade', 'horsetail', 'falling_leaves', 'strobe', 'pistil', 'ring'];
          const r = Math.random();
          if (r < 0.55) {
            launchRocket(W * (0.4 + Math.random() * 0.2), W * (0.26 + Math.random() * 0.48), ryRand(-0.02), emoTypes[Math.floor(Math.random() * 5)]);
            finaleNextBurstAt = elapsed + 3.0 + Math.random() * 2.4;
          } else {
            const sym = emoTypes[Math.random() < 0.6 ? 5 : 6];
            finaleQueue.push({ at: elapsed, kind: 'rocket', sx: W * 0.45, tx: W * (fp.xMin + 0.14), ty: ryRand(), type: sym });
            finaleQueue.push({ at: elapsed + 0.32 + Math.random() * 0.25, kind: 'rocket', sx: W * 0.55, tx: W * (fp.xMax - 0.14), ty: ryRand(), type: 'horsetail', col: '#fde68a' });
            finaleNextBurstAt = elapsed + 3.4 + Math.random() * 2.1;
          }
        } else if (elapsed < (255.0 + _shF)) {

          const clTypes = ['brocade', 'chrys', 'palm', 'saturn', 'crossette', 'pistil', 'ring', 'half_and_half'];
          const r = Math.random();
          if (r < 0.45) {
            const n = fp.isMobile ? 2 : 3;
            for (let k = 0; k < n; k++) {
              finaleQueue.push({ at: elapsed + k * (0.16 + Math.random() * 0.16), kind: 'rocket', sx: W * (0.25 + Math.random() * 0.5), tx: W * rxRand(), ty: ryRand(), type: clTypes[Math.floor(Math.random() * clTypes.length)] });
            }
            finaleNextBurstAt = elapsed + 1.65 + Math.random() * 1.45;
          } else {
            if (Math.random() < 0.45) finaleQueue.push({ at: elapsed, kind: 'mine', cx: W * (fp.isPortrait ? 0.5 : (Math.random() < 0.5 ? 0.22 : 0.78)), cnt: 12, col: '#fde68a' });
            const n = fp.isMobile ? 3 : 4;
            for (let k = 0; k < n; k++) {
              const frac = n > 1 ? k / (n - 1) : 0.5;
              const xf = fp.xMin + frac * (fp.xMax - fp.xMin);
              finaleQueue.push({ at: elapsed + k * 0.18, kind: 'rocket', sx: W * (0.35 + frac * 0.3), tx: W * xf, ty: ryRand(), type: clTypes[Math.floor(Math.random() * clTypes.length)] });
            }
            finaleNextBurstAt = elapsed + 2.3 + Math.random() * 1.6;
          }
        } else {

          const finTypes = ['brocade', 'willow', 'chrys', 'palm', 'pistil', 'crossette'];
          const cnt = fp.isMobile ? 2 : 3;
          for (let k = 0; k < cnt; k++) {
            finaleQueue.push({ at: elapsed + k * (0.12 + Math.random() * 0.14), kind: 'rocket', sx: W * (0.2 + Math.random() * 0.6), tx: W * rxRand(), ty: ryRand(-0.02), type: finTypes[Math.floor(Math.random() * finTypes.length)] });
          }
          if (Math.random() < 0.42) finaleQueue.push({ at: elapsed + 0.08, kind: 'mine', cx: W * (fp.isPortrait ? 0.5 : (Math.random() < 0.5 ? 0.2 : 0.8)), cnt: 13, col: '#fde68a' });
          finaleNextBurstAt = elapsed + 0.95 + Math.random() * 0.75;
        }
      }

      if (elapsed >= (290.0 + _shF) && elapsed < (299.6 + _shF) && ashPts.length < 52 && Math.random() < 0.48) {
        ashPts.push({ x: Math.random() * W, y: H * (0.14 + Math.random() * 0.34), vy: 26 + Math.random() * 24, ph: Math.random() * 6.28, life: 4.8, age: 0 });
      }

      if (elapsed >= 120.0 && elapsed >= finaleNextWishAt && elapsed < wishWindowEnd && textFwPts.length === 0 && !activeFwMsg) {
        if (finaleWishCursor < finaleWishQueue.length) {
          const w = finaleWishQueue[finaleWishCursor];
          finaleWishCursor++;
          finaleWishEchoDone = false;
          scheduleNextFinaleWish(elapsed);
          if (!(shapeIdx === CAROUSEL_SHAPE_IDX && isCarouselAllowedInCurrentState() && carouselInstance)) {
            const qLen = finaleWishQueue.length;
            const dispDur = qLen >= 14 ? 2.65 : (qLen >= 10 ? 3.0 : 3.6);
            const holdDur = qLen >= 14 ? 4.30 : (qLen >= 10 ? 4.75 : 5.45);
            spawnTextFirework(w.text, w.sealCol, dispDur, holdDur);
          }
          addFirework(W * 0.5, H * (fp.isPortrait ? 0.23 : 0.26), 'ghost_ring', w.sealCol || '#fde68a');
        } else {
          finaleNextWishAt = 9999;
        }
      }

      if (!finaleWishEchoDone && ((activeFwMsg && activeFwMsg.age >= Math.max(1.8, activeFwMsg.holdEnd)) || (textFwPts.length > 0 && textFwPts[0].age >= (textFwPts[0].holdEnd || 3.6)))) {
        finaleWishEchoDone = true;
        const sideL = fp.isPortrait ? 0.14 : 0.13, sideR = fp.isPortrait ? 0.86 : 0.87;
        addFirework(W * sideL, H * (fp.isPortrait ? 0.40 : 0.34), 'willow', '#fde68a');
        addFirework(W * sideR, H * (fp.isPortrait ? 0.40 : 0.34), 'half_and_half', '#fde68a');
      }

      if (elapsed >= (290.0 + _shF) && finaleShowStep < 6) {
        finaleShowStep = 6; playPhaseTransitionCue(6);
        finaleAct6ToastDone = true;
        showFinaleBanner(isHiddenFinaleActive() ? '6막 · 온기 — 열두 별 커튼콜' : '6막 · 온기', 1900);
      } else if (elapsed >= (255.0 + _shF) && finaleShowStep < 5) {
        finaleShowStep = 5; finaleBloomFlash = Math.max(finaleBloomFlash, 0.65);
        playPhaseTransitionCue(5); triggerHaptic(40);
        showFinaleBanner('5막 · 절정', 1800);
      } else if (!isHiddenFinaleActive() && elapsed >= 185.0 && finaleShowStep < 4) {
        finaleShowStep = 4; finaleBloomFlash = Math.max(finaleBloomFlash, 0.45);
        playPhaseTransitionCue(4);
        showFinaleBanner('4막 · 환호');
      } else if (elapsed >= 120.0 && finaleShowStep < 3) {
        finaleShowStep = 3; playPhaseTransitionCue(3);
        showFinaleBanner(isHiddenFinaleActive() ? '3막 · 소원 (60초)' : '3막 · 소원');
      } else if (elapsed >= 30.0 && finaleShowStep < 2) {
        finaleShowStep = 2; playPhaseTransitionCue(2);
        showFinaleBanner('2막 · 불꽃');
      }
      if (isHiddenFinaleActive() && elapsed >= (292.0 + _shF) && !curtainCtaShownThisRun) {
        curtainCtaShownThisRun = true;
        if (typeof markCurtainCallReached === 'function') markCurtainCallReached();
        const _ctaCur = $('postcard-cta-btn');
        if (_ctaCur) {
          _ctaCur.classList.add('show');
          if (curtainCtaHideTimer) clearTimeout(curtainCtaHideTimer);
          curtainCtaHideTimer = setTimeout(() => { _ctaCur.classList.remove('show'); curtainCtaHideTimer = null; }, 28000);
        }
      }
      if (isHiddenFinaleActive() && elapsed >= (300.4 + _shF) && !finaleHiddenEndingDone) {
        finaleHiddenEndingDone = true;
        showFinaleBanner('히든 에필로그 · All was well.', 2400);
        spawnTextFirework('All was well.', '#fde68a', 5.2, 7.1, fp.isPortrait ? 0.36 : 0.34, true);
      }
      if (elapsed >= (255.0 + _shF) && elapsed < (289.0 + _shF) && Math.random() < 0.015) {
        finaleBloomFlash = Math.max(finaleBloomFlash, 0.24 + Math.random() * 0.16);
      }

      const pctRaw = Math.min(100, Math.max(0, (elapsed / getFinaleDuration()) * 100));
      const pctRounded = Math.round(pctRaw * 2) / 2;
      if (pctRounded !== lastLogoPct) {
        lastLogoPct = pctRounded;
        merryEl.style.setProperty('--fp', `${pctRounded.toFixed(1)}%`);
        merryEl.classList.toggle('is-done', pctRounded >= 98);
        if (fhProgFillEl) fhProgFillEl.style.width = `${pctRounded.toFixed(1)}%`;
      }
      if (!document.body.classList.contains('finale-active')) {
        document.body.classList.add('finale-active');
        syncSoundHudButton();
      }
      if (isCarouselAllowedInCurrentState() !== lastCarouselAllowed) {
        syncCarouselMount();
      }
      document.body.classList.toggle('rtp-unlocked', isHiddenFinaleActive());
      if (merryEl.textContent !== 'MERRY CHRISTMAS') merryEl.textContent = 'MERRY CHRISTMAS';
      if (!merryEl.classList.contains('finale-logo')) merryEl.classList.add('finale-logo');

      const remSec = Math.ceil(finaleTimer);
      const pInfo = getFinalePhaseInfo(elapsed);
      if (remSec !== lastHudSec) {
        lastHudSec = remSec;
        const mm = Math.floor(remSec / 60), ss = remSec % 60;
        if (fhTimeEl) fhTimeEl.textContent = `${pad2(mm)}:${pad2(ss)}`;
      }
      if (pInfo.key !== lastHudPhase) {
        lastHudPhase = pInfo.key;
        if (fhPhaseLabelEl) fhPhaseLabelEl.textContent = pInfo.label;
        let activeChipEl = null;
        fhChips.forEach(c => {
          const isActive = Number(c.getAttribute('data-jump')) === pInfo.jump;
          c.classList.toggle('active', isActive);
          if (isActive) activeChipEl = c;
        });
        if (activeChipEl && finaleHudEl && finaleHudEl.classList.contains('open')) {
          try { activeChipEl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (_) {}
        }
      }
    } else {
      finaleShowStep = -1; finalePyroBucket = -1;
      if (document.body.classList.contains('finale-active')) {
        if (finaleHudFoldTimer) { clearTimeout(finaleHudFoldTimer); finaleHudFoldTimer = null; }
        document.body.classList.remove('finale-active');
        setFinaleHudOpen(false);
        syncCarouselMount();
      } else if (isCarouselAllowedInCurrentState() !== lastCarouselAllowed) {
        syncCarouselMount();
      }
      if (merryEl.classList.contains('finale-logo')) {
        merryEl.classList.remove('finale-logo', 'is-done');
        merryEl.style.removeProperty('--fp');
      }
      if (merryEl.textContent !== 'MERRY CHRISTMAS') merryEl.textContent = 'MERRY CHRISTMAS';
    }

    t += dt * 1.8;
    sleighAngle += dt * (0.9 + windBoost * 1.5);
    const _fElSpd = finaleTimer > 0 ? (getFinaleDuration() - finaleTimer) : -1;
    const _shSpd = getHiddenShift();
    const trainPace = (_fElSpd >= (290.0 + _shSpd)) ? Math.max(0.18, 0.75 - (_fElSpd - (290.0 + _shSpd)) * 0.06)
      : (isHiddenFinaleActive() && _fElSpd >= (160.0 + _shSpd) && _fElSpd < (214.0 + _shSpd)) ? 0.25
      : (_fElSpd >= 30.0 && _fElSpd < 118.0) ? 1.05
      : (_fElSpd >= (isHiddenFinaleActive() ? (214.0 + _shSpd) : 185.0) && _fElSpd < (254.0 + _shSpd)) ? 1.2
      : 0.75;
    trainAngle += dt * (trainPace + trainBoost);
    windBoost = Math.max(0, windBoost - dt * 0.65); trainBoost = Math.max(0, trainBoost - dt * 0.8);
    globeShake = Math.max(0, globeShake - dt * 0.6); sleighWobble = Math.max(0, sleighWobble - dt * 1.2);
    goldenOrb.glowBoost = Math.max(0, goldenOrb.glowBoost - dt);

    const isPreShowSnowCap = currentSecLeft <= 300 && currentSecLeft > 0 && finaleTimer <= 0;
    const passiveSnowCap = isPreShowSnowCap ? (userShookSnowInPreShow ? 0.16 : 0.42) : 1.0;
    const passiveSnowRate = isPreShowSnowCap ? (userShookSnowInPreShow ? 0.004 : 0.008) : 0.016;
    if (!isDraggingCanvas && targetSnowAccum < passiveSnowCap) {
      targetSnowAccum = Math.min(passiveSnowCap, targetSnowAccum + dt * (passiveSnowRate + windBoost * 0.025));
    }
    snowAccum += (targetSnowAccum - snowAccum) * Math.min(1, dt * 1.8);
    const pct = Math.round(snowAccum * 100);
    if (pct !== lastBadgePct) { lastBadgePct = pct; setBtnVal('btn-snow', pct > 8 ? `${pct}% (털기)` : `${pct}%`); }
    zoom += (targetZoom - zoom) * Math.min(1, dt * 10);
    if (!isDraggingCanvas && !draggedOrnament && !draggedWish) {
      if (!isSnowGlobe && camViewIdx >= 1) {
        let tgtRot = rotY;
        if (camViewIdx === 1) {
          const smA = Math.PI * 0.5;
          tgtRot = -smA + Math.PI * 0.5 + Math.sin(t * 0.65) * 0.14;
        } else if (camViewIdx === 2) {
          tgtRot = -sleighAngle + Math.PI * 0.5 - 0.18;
        } else if (camViewIdx === 3) {
          tgtRot = shapeIdx === CAROUSEL_SHAPE_IDX ? rotY : (-trainAngle + Math.PI * 0.5 - 0.32);
        }

        const diff = Math.atan2(Math.sin(tgtRot - rotY), Math.cos(tgtRot - rotY));
        rotY += diff * Math.min(1, dt * 3.6);
        velY = 0;
      } else {
        const baseV = reduceMotion ? 0.1 : (finaleTimer > 0 ? 0.25 : (shapeIdx === CAROUSEL_SHAPE_IDX ? (0.26 + carouselSpinBoost * 0.95) : 0.35));
        velY += (baseV - velY) * Math.min(1, dt * 2.5);
        rotY += velY * dt;
      }
    }

    const cosR = Math.cos(rotY), sinR = Math.sin(rotY), th = themes[themeIdx % themes.length];
    treeCenterZ = cam3DActive ? projRaw(0, 0, 0, cosR, sinR).z : 0;

    if (isSnowGlobe && finaleTimer <= 0) {
      magicCandles.forEach(c => {
        const hoverY = c.baseY + Math.sin(t * 1.4 + c.phase) * 9;
        const p = projRaw(Math.cos(c.angle) * c.radius, hoverY, Math.sin(c.angle) * c.radius, cosR, sinR);
        if (p.sc <= 0) return;
        const cw = 5 * p.sc, ch = c.h * p.sc, flicker = 0.85 + Math.sin(t * 12 + c.phase) * 0.15;
        ctx.fillStyle = 'rgba(255, 250, 235, 0.92)'; ctx.fillRect(p.x - cw * 0.5, p.y, cw, ch);
        ctx.drawImage(goldSprite, p.x - 13 * p.sc * flicker, p.y - 15 * p.sc * flicker, 26 * p.sc * flicker, 26 * p.sc * flicker);
        ctx.fillStyle = '#fb923c'; ctx.beginPath(); ctx.ellipse(p.x, p.y - 3 * p.sc, 2.2 * p.sc, 4 * p.sc * flicker, 0, 0, Math.PI * 2); ctx.fill();
      });
    }
    const base = projRaw(0, treeH / 2 + 45, 0, cosR, sinR);
    if (base.sc > 0) {
      const secretFloorGlows = {
        4: 'rgba(245, 208, 118, 0.28)', 5: 'rgba(254, 240, 138, 0.22)', 6: 'rgba(103, 232, 249, 0.18)',
        7: 'rgba(222, 198, 166, 0.24)', 8: 'rgba(251, 191, 36, 0.24)', 9: 'rgba(217, 119, 6, 0.22)',
        10: 'rgba(59, 130, 246, 0.22)', 11: 'rgba(203, 213, 225, 0.18)'
      };
      const baseGlowCol = (shapeIdx >= 4 && !isWhiteMode && secretFloorGlows[shapeIdx]) ? secretFloorGlows[shapeIdx] : (isWhiteMode ? th.wGlow : th.glow);
      const fg = ctx.createRadialGradient(base.x, base.y, 5, base.x, base.y, 240 * base.sc);
      fg.addColorStop(0, baseGlowCol); fg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fg; ctx.beginPath(); ctx.ellipse(base.x, base.y, 230 * base.sc, 65 * base.sc, 0, 0, Math.PI * 2); ctx.fill();
      if (snowAccum > 0.03 && shapeIdx !== 3) {
        const mR = (85 + snowAccum * 135) * base.sc, mH = (16 + snowAccum * 34) * base.sc;
        const mg = ctx.createRadialGradient(base.x, base.y, 4, base.x, base.y, mR);
        mg.addColorStop(0, !isWhiteMode && snowAccum >= 0.5 ? 'rgba(167, 243, 208, 0.36)' : `rgba(255, 255, 255, ${0.30 + snowAccum * 0.32})`);
        mg.addColorStop(0.72, `rgba(224, 242, 254, ${0.18 + snowAccum * 0.24})`); mg.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = mg; ctx.beginPath(); ctx.ellipse(base.x, base.y, mR, mH, 0, 0, Math.PI * 2); ctx.fill();
      }
    }

korokPartyTimer = Math.max(0, korokPartyTimer - dt);
    if (snowAccum >= 0.72 || korokPartyTimer > 0 || (currentSecLeft <= 300 && currentSecLeft > 0 && finaleTimer <= 0)) {
      snowSprites.forEach((sp, idx) => {
        sp.hideT = korokPartyTimer > 0 ? 0 : Math.max(0, sp.hideT - dt);
        if (sp.hideT > 0) { sp.sx = -999; return; }
        let ang = sp.baseAngle, dist = sp.dist, yOff = 8;
        if (korokPartyTimer > 0) {
          ang = -rotY + t * 2.5 + (idx * Math.PI * 0.5);
          dist = 72;
          yOff = Math.abs(Math.sin(t * 7.5 + sp.phase)) * 18;
        } else if (idx === 0) {

          const u = t * 2.1;
          ang = sp.baseAngle + Math.cos(u) * 0.22;
          dist = sp.dist + Math.sin(u) * 26;
          yOff = 22 + Math.sin(u) * 14;
        } else if (idx === 1) {

          const u = (t * 1.35) % (Math.PI * 2);
          const hx = 16 * Math.pow(Math.sin(u), 3);
          const hy = 13 * Math.cos(u) - 5 * Math.cos(2 * u) - 2 * Math.cos(3 * u) - Math.cos(4 * u);
          ang = sp.baseAngle + hx * 0.015;
          dist = sp.dist;
          yOff = 24 + hy * 1.45;
        } else if (idx === 2) {

          const u = t * 1.9;
          ang = sp.baseAngle + Math.sin(u) * 0.26;
          dist = sp.dist + Math.sin(u * 2) * 24;
          yOff = 18 + Math.cos(u * 2) * 11;
        } else {

          const u = t * 2.5;
          ang = sp.baseAngle + Math.sin(u * 0.5) * 0.32;
          dist = sp.dist - 10 + Math.cos(u) * 18;
          yOff = Math.abs(Math.sin(u * 1.5)) * 26;
        }
        const p = projRaw(Math.cos(ang) * dist, treeH / 2 + 38 - yOff, Math.sin(ang) * dist, cosR, sinR);
        if (p.sc > 0 && Math.random() < 0.18 && cursorDust.length < 180) {
          cursorDust.push({ x: p.x, y: p.y, vx: (Math.random() - 0.5) * 8, vy: 6, al: 0.72, sz: 2.8, col: sp.col });
        }
        if (p.sc > 0) {
          sp.sx = p.x; sp.sy = p.y;
          ctx.drawImage(getGlowSprite(sp.col), p.x - 18 * p.sc, p.y - 18 * p.sc, 36 * p.sc, 36 * p.sc);
          ctx.save(); ctx.translate(p.x, p.y); ctx.scale(p.sc, p.sc); ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.arc(0, 0, 5.5, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.moveTo(-4, -3); ctx.lineTo(-2, -10); ctx.lineTo(0, -4); ctx.moveTo(4, -3); ctx.lineTo(2, -10); ctx.lineTo(0, -4); ctx.fill();
          ctx.beginPath(); ctx.ellipse(-7, 2, 5, 2.5, -0.4, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        }
      });
    }

    const isFinalTenDim = (currentSecLeft <= 10 && currentSecLeft > 0 && finaleTimer <= 0);
    const targetLamp = (isWhiteMode || finaleTimer > 0 || isFinalTenDim) ? 0.0 : 1.0;
    const targetCabin = isWhiteMode ? 0.0 : (isFinalTenDim ? 0.65 : 1.0);
    lampLightLevel += (targetLamp - lampLightLevel) * Math.min(1, dt * 2.4);
    cabinLightLevel += (targetCabin - cabinLightLevel) * Math.min(1, dt * 2.4);
    drawCarouselGoldenHalo(cosR, sinR, t);
    drawNiagaraCurtains(dt, t);
    drawStageWings(cosR, sinR, t, false); drawTrainTrack(cosR, sinR); drawGiftBoxes(cosR, sinR, dt, t); drawChristmasTrain(cosR, sinR, false); drawForestFriendsAndSnowman(cosR, sinR, t, dt, false);

    const isGoldSnow = (shapeIdx === 4 && finaleTimer <= 0) || (shapeIdx === 8 && finaleTimer <= 0) || (finaleTimer > 0 && elapsed >= 120 && elapsed < (isHiddenFinaleActive() ? (160 + getHiddenShift()) : 185));
    const chargeSnowP = (currentSecLeft <= 60 && currentSecLeft > 0 && finaleTimer <= 0) ? Math.min(1, Math.max(0, (60 - currentSecLeft) / 60)) : 0;
    const globalGust = Math.sin(t * 0.25) * 16 + windBoost * 170;
    const useFullScreenSnow = (finaleTimer > 0 || camScaleMult < 0.88);
    sparkleSnowPool.length = 0;
    const qualSnow = getQuality();
    if (gpuActive) {
      gpu.beginFrame();
      const sCol = parseCol(isGoldSnow ? '#fde68a' : (isWhiteMode ? 'rgba(130, 175, 220, 0.78)' : '#ffffff'));
      const spCol = parseCol(isGoldSnow ? '#fde68a' : '#ffffff');
      const sAlphaBase = isGoldSnow ? 0.9 : (isWhiteMode ? 0.78 : 0.85);
      for (let i = 0; i < snow.length; i++) {
        const s = snow[i];
        const layer = s.layer;
        if ((qualSnow === 'low' && i % 3 !== 0) || (qualSnow === 'balanced' && i % 2 !== 0)) continue;
        const lAlpha = layer === 0 ? 0.38 : (layer === 1 ? 0.68 : 0.84);
        if (useFullScreenSnow) {
          if (s.sx === undefined) { s.sx = Math.random() * W; s.sy = Math.random() * H; }
          s.sy += (s.sp * (0.48 + layer * 0.22)) * (1 + windBoost * 1.4) * dt;
          s.sx += (Math.sin(t * s.driftFreq + s.driftPhase) * (layer === 2 ? 24 : 14) + globalGust * 0.55) * dt;
          if (s.sy > H + 12) { s.sy = -12; s.sx = Math.random() * W; }
          if (s.sx < -16) s.sx = W + 12;
          else if (s.sx > W + 16) s.sx = -12;
          const r = Math.max(0.8, s.sz * (0.58 + layer * 0.22) * (isGoldSnow ? 1.25 : 1.0));
          if (layer === 2 && i % 6 === 0) gpu.batch.push(s.sx, s.sy, r * 4.4, spCol.r, spCol.g, spCol.b, 0.86, 2);
          else gpu.batch.push(s.sx, s.sy, r * 2.0, sCol.r, sCol.g, sCol.b, sAlphaBase * lAlpha, 0);
        } else {
          if (chargeSnowP > 0.02) {
            const toX = -s.x, toY = (-treeH * 0.45 - 18) - s.y;
            const dS = Math.hypot(toX, toY) + 1;
            s.x += (toX / dS) * 42 * chargeSnowP * dt;
            s.y += (s.sp * (1 - chargeSnowP * 0.55) + (toY / dS) * 32 * chargeSnowP) * dt;
          } else {
            s.y += s.sp * (1 + windBoost * 1.8) * dt;
            s.x += (Math.sin(t * s.driftFreq + s.driftPhase) * (layer === 2 ? 32 : 18) + globalGust) * dt;
          }
          if (s.y > 375) { s.y = -375; s.x = (Math.random() - 0.5) * 980; }
          const p = projRaw(s.x, s.y, s.z, cosR, sinR);
          if (p.sc > 0) {
            if (hasMouse) { const dxM = p.x - mouseX, dyM = p.y - mouseY, distM = Math.hypot(dxM, dyM); if (distM < 85 && distM > 1) { const push = (1 - distM / 85) * 140 * dt; s.x += (dxM / distM) * push; s.y += (dyM / distM) * push; } }
            const fade = s.y > 250 ? Math.max(0, (375 - s.y) / 125) : 1.0;
            const r = s.sz * p.sc * (isGoldSnow ? 1.25 : 1.0) * fade;
            if (r > 0.3) {
              if (layer === 2 && i % 5 === 0) gpu.batch.push(p.x, p.y, r * 4.4, spCol.r, spCol.g, spCol.b, 0.86, 2);
              else gpu.batch.push(p.x, p.y, r * 2.0, sCol.r, sCol.g, sCol.b, sAlphaBase * lAlpha, 0);
            }
          }
        }
      }
      gpu.clearAndDraw(ctx, W, H, false);
    } else {
      for (let layer = 0; layer < 3; layer++) {
        ctx.save();
        ctx.fillStyle = isGoldSnow ? 'rgba(253, 230, 138, 0.9)' : (isWhiteMode ? 'rgba(130, 175, 220, 0.78)' : 'rgba(255, 255, 255, 0.85)');
        ctx.globalAlpha = layer === 0 ? 0.38 : (layer === 1 ? 0.68 : 0.84);
        ctx.beginPath();
        for (let i = 0; i < snow.length; i++) {
          const s = snow[i];
          if (s.layer !== layer || (qualSnow === 'low' && i % 3 !== 0) || (qualSnow === 'balanced' && i % 2 !== 0)) continue;
          if (useFullScreenSnow) {
            if (s.sx === undefined) { s.sx = Math.random() * W; s.sy = Math.random() * H; }
            s.sy += (s.sp * (0.48 + layer * 0.22)) * (1 + windBoost * 1.4) * dt;
            s.sx += (Math.sin(t * s.driftFreq + s.driftPhase) * (layer === 2 ? 24 : 14) + globalGust * 0.55) * dt;
            if (s.sy > H + 12) { s.sy = -12; s.sx = Math.random() * W; }
            if (s.sx < -16) s.sx = W + 12;
            else if (s.sx > W + 16) s.sx = -12;
            const r = Math.max(0.8, s.sz * (0.58 + layer * 0.22) * (isGoldSnow ? 1.25 : 1.0));
            if (layer === 2 && i % 6 === 0) sparkleSnowPool.push({ x: s.sx, y: s.sy, r });
            else { ctx.moveTo(s.sx + r, s.sy); ctx.arc(s.sx, s.sy, r, 0, Math.PI * 2); }
          } else {
            if (chargeSnowP > 0.02) {
              const toX = -s.x, toY = (-treeH * 0.45 - 18) - s.y;
              const dS = Math.hypot(toX, toY) + 1;
              s.x += (toX / dS) * 42 * chargeSnowP * dt;
              s.y += (s.sp * (1 - chargeSnowP * 0.55) + (toY / dS) * 32 * chargeSnowP) * dt;
            } else {
              s.y += s.sp * (1 + windBoost * 1.8) * dt;
              s.x += (Math.sin(t * s.driftFreq + s.driftPhase) * (layer === 2 ? 32 : 18) + globalGust) * dt;
            }
            if (s.y > 375) { s.y = -375; s.x = (Math.random() - 0.5) * 980; }
            const p = projRaw(s.x, s.y, s.z, cosR, sinR);
            if (p.sc > 0) {
              if (hasMouse) { const dxM = p.x - mouseX, dyM = p.y - mouseY, distM = Math.hypot(dxM, dyM); if (distM < 85 && distM > 1) { const push = (1 - distM / 85) * 140 * dt; s.x += (dxM / distM) * push; s.y += (dyM / distM) * push; } }
              const fade = s.y > 250 ? Math.max(0, (375 - s.y) / 125) : 1.0;
              const r = s.sz * p.sc * (isGoldSnow ? 1.25 : 1.0) * fade;
              if (r > 0.3) {
                if (layer === 2 && i % 5 === 0) sparkleSnowPool.push({ x: p.x, y: p.y, r });
                else { ctx.moveTo(p.x + r, p.y); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); }
              }
            }
          }
        }
        ctx.fill();
        ctx.restore();
      }
      if (sparkleSnowPool.length > 0) {
        const spImg = getStarSprite(isGoldSnow ? '#fde68a' : '#ffffff');
        ctx.save(); ctx.globalAlpha = 0.86;
        for (let i = 0; i < sparkleSnowPool.length; i++) {
          const sp = sparkleSnowPool[i];
          ctx.drawImage(spImg, sp.x - sp.r * 2.2, sp.y - sp.r * 2.2, sp.r * 4.4, sp.r * 4.4);
        }
        ctx.restore();
      }
    }

    const sleighDisabled = (shapeIdx === CAROUSEL_SHAPE_IDX);
    const orbitR = 260, sx = Math.cos(sleighAngle) * orbitR, sz = Math.sin(sleighAngle) * orbitR, sy = -150 + Math.sin(sleighAngle * 2) * 35 + Math.sin(t * 14) * sleighWobble * 12;
    const spNow = projRaw(sx, sy, sz, cosR, sinR), sleighDir = projRaw(Math.cos(sleighAngle + 0.05) * orbitR, sy, Math.sin(sleighAngle + 0.05) * orbitR, cosR, sinR).x >= spNow.x ? 1 : -1;
    if (sleighDisabled) {
      trail.length = 0;
    } else {
      if (spNow.sc > 0) sleighHit = { x: spNow.x, y: spNow.y, r: 36 * spNow.sc };
      if (Math.random() < (cam3DActive && camViewIdx === 2 ? 0.95 : 0.75) && trail.length < 160) {
        trail.push({ x: sx + (Math.random() - 0.5) * 18, y: sy + (Math.random() - 0.5) * 12, z: sz + (Math.random() - 0.5) * 18, al: 1, sz: 4 + Math.random() * 4 });
        if (cam3DActive && camViewIdx === 2 && trail.length < 160) {
          const aheadA = sleighAngle + 0.08 + Math.random() * 0.25;
          const aheadR = 140 + Math.random() * 110;
          trail.push({ x: Math.cos(aheadA) * aheadR, y: sy + 18 + Math.random() * 45, z: Math.sin(aheadA) * aheadR, al: 0.95, sz: 3.5 + Math.random() * 4.5 });
        }
      }
      const tSp = sleighIdx === 2 ? cyanSprite : goldSprite;
      for (let i = trail.length - 1; i >= 0; i--) {
        const tr = trail[i]; tr.y += 20 * dt; tr.al -= 1.3 * dt; if (tr.al <= 0) { trail.splice(i, 1); continue; }
        const p = projRaw(tr.x, tr.y, tr.z, cosR, sinR);
        if (p.sc > 0) { ctx.globalAlpha = tr.al; const d = tr.sz * p.sc * 2; ctx.drawImage(tSp, p.x - d * 0.5, p.y - d * 0.5, d, d); }
      }
      ctx.globalAlpha = 1;
      if (!(cam3DActive && camViewIdx === 2) && spNow.z > treeCenterZ && spNow.sc > 0) drawSantaSleigh(spNow.x, spNow.y, spNow.sc * 0.95, sleighDir, t, sleighIdx);
    }

    const _shSpot = getHiddenShift();
    const _wEnd = isHiddenFinaleActive() ? (160.0 + _shSpot) : 185.0;
    const isHiddenEpilogue = isHiddenFinaleActive() && finaleTimer > 0 && elapsed >= (292.0 + _shSpot);
    const isWishSpot = finaleTimer > 0 && !(isHiddenFinaleActive() && elapsed >= (214.0 + _shSpot) && !isHiddenEpilogue) && (isHiddenEpilogue || textFwPts.length > 0 || (finaleWishQueue.length > 0 && elapsed >= 120.0 && elapsed < _wEnd && (finaleNextWishAt - elapsed) <= 1.25 && (finaleNextWishAt - elapsed) > 0));
    const targetTreeDim = isWishSpot ? 0.44 : (preShowBreath === 2 ? 0.50 : Math.min(1.0, 0.78 + (finaleTimer > 0 ? finaleRimAlpha * 0.22 : 0)));
    treeDimCur += (targetTreeDim - treeDimCur) * Math.min(1, dt * 4.2);
    const treeDim = treeDimCur;
    const morphLerp = Math.min(1, dt * 5.5);
    const lpCos = Math.cos(lpAngle), lpSin = Math.sin(lpAngle);
    const armCos = Math.cos(lpArmAngle + (lpPlaying ? Math.sin(t * 2.2) * 0.01 : 0));
    const armSin = Math.sin(lpArmAngle + (lpPlaying ? Math.sin(t * 2.2) * 0.01 : 0));
    const deerBreath = shapeIdx === 7 ? Math.sin(t * 2.1) * 3.0 : 0;
    const deerNodY = shapeIdx === 7 ? (Math.sin(t * 2.1 - 0.4) * 3.6 + Math.sin(t * 1.15) * 1.8) : 0;
    const deerHopY = (shapeIdx === 7 && spiritGlowT > 0) ? -Math.abs(Math.sin(spiritGlowT * Math.PI * 2.0)) * Math.pow(spiritGlowT, 0.55) * 34 : 0;
    const deerEarPulse = shapeIdx === 7 ? (Math.pow(Math.max(0, Math.sin(t * 1.45)), 8) * Math.sin(t * 26) * 5.2) : 0;
    const beeHoverOff = shapeIdx === 8 ? (Math.sin(t * 2.6) * 8 - Math.sin(beeHopT * Math.PI) * 22) : 0;
    const cofSwirl = (shapeIdx === 9 && coffeeSwirlT > 0) ? Math.sin(coffeeSwirlT * Math.PI * 5) * 0.07 : 0;
    const cofCs = Math.cos(cofSwirl), cofSn = Math.sin(cofSwirl);
    let anyMorphing = false;
    for (let pi = 0; pi < pts.length; pi++) {
      const pt = pts[pi];
      const dxm = pt.tx - pt.x, dym = pt.ty - pt.y, dzm = pt.tz - pt.z;
      if (Math.abs(dxm) + Math.abs(dym) + Math.abs(dzm) > 0.25) anyMorphing = true;
      pt.x += dxm * morphLerp; pt.y += dym * morphLerp; pt.z += dzm * morphLerp;
      let rx3 = pt.x, ry3 = pt.y, rz3 = pt.z;
      if (pt.spinKind === 'lp' && shapeIdx === 11) {
        const dx = pt.lpCX + (pt.lpLX * lpCos - pt.lpLY * lpSin);
        const dy = pt.lpCY + (pt.lpLX * lpSin + pt.lpLY * lpCos);
        const dz = pt.lpLZ;
        const tx3 = dx, ty3 = dy * pt.lpCD - dz * pt.lpSD, tz3 = dy * pt.lpSD + dz * pt.lpCD;
        const mF = Math.max(0, 1 - (Math.abs(pt.tx - pt.x) + Math.abs(pt.ty - pt.y) + Math.abs(pt.tz - pt.z)) / 140);
        rx3 = pt.x + (tx3 - pt.x) * mF; ry3 = pt.y + (ty3 - pt.y) * mF; rz3 = pt.z + (tz3 - pt.z) * mF;
      } else if (pt.spinKind === 'lpArm' && shapeIdx === 11) {
        const dx = pt.lpCX + (pt.lpLX * armCos - pt.lpLY * armSin);
        const dy = pt.lpCY + (pt.lpLX * armSin + pt.lpLY * armCos);
        const dz = pt.lpLZ;
        const tx3 = dx, ty3 = dy * pt.lpCD - dz * pt.lpSD, tz3 = dy * pt.lpSD + dz * pt.lpCD;
        const mF = Math.max(0, 1 - (Math.abs(pt.tx - pt.x) + Math.abs(pt.ty - pt.y) + Math.abs(pt.tz - pt.z)) / 140);
        rx3 = pt.x + (tx3 - pt.x) * mF; ry3 = pt.y + (ty3 - pt.y) * mF; rz3 = pt.z + (tz3 - pt.z) * mF;
      } else if (pt.spinKind === 'beeWing' && shapeIdx === 8) {
        const flap = Math.sin(t * (beeHopT > 0 ? 30 : 15)) * 0.24 * (pt.wingSide || 1);
        const wingDist = Math.max(0, (Math.abs(pt.x) - 38) * 0.015);
        ry3 += flap * 28 * wingDist;
        rz3 += Math.abs(flap) * 24 * wingDist;
      } else if (pt.spinKind === 'ukeHand' && shapeIdx === 6) {
        ry3 += Math.sin(t * (ukeStrumT > 0 ? 18 : 4.2)) * (ukeStrumT > 0 ? 8 : 3.2);
      } else if (shapeIdx === 7) {
        if (pt.spinKind === 'deerBody') {
          ry3 += deerBreath + deerHopY;
        } else if (pt.spinKind === 'deerNeck') {
          const nf = pt.earFrac || 0;
          ry3 += (deerBreath * (1 - nf) + deerNodY * nf) + deerHopY;
        } else if (pt.spinKind === 'deerHead') {
          ry3 += deerNodY + deerHopY;
        } else if (pt.spinKind === 'deerEar') {
          const ef = pt.earFrac || 0;
          ry3 += deerNodY + deerHopY;
          rx3 += deerEarPulse * ef * (pt.wingSide || 1) * 0.55;
          rz3 += deerEarPulse * ef * 0.72;
        } else if (pt.spinKind === 'deerLeg') {
          const lf = pt.earFrac || 0;
          ry3 += deerBreath * (1 - lf) + deerHopY * (0.35 + (1 - lf) * 0.65);
        }
      } else if (pt.spinKind === 'carouselHorse' && shapeIdx === CAROUSEL_SHAPE_IDX) {
        ry3 += Math.sin(t * 2.3 + (pt.horsePhase || 0)) * 11;
      } else if (pt.spinKind === 'carouselBulb' && shapeIdx === CAROUSEL_SHAPE_IDX) {
        const tw = 0.85 + Math.sin(t * 4.5 + (pt.horsePhase || 0)) * 0.25;
        pt.szMult = Math.max(1.1, Math.min(1.68, 1.48 * tw));
      }
      if (shapeIdx === 8) {
        ry3 += beeHoverOff;
      } else if (cofSwirl !== 0) {
        const nx = rx3 * cofCs - ry3 * cofSn, ny = rx3 * cofSn + ry3 * cofCs;
        rx3 = nx; ry3 = ny;
      }
      const p = projRaw(rx3, ry3, rz3, cosR, sinR); pt.px = p.x; pt.py = p.y; pt.pz = p.z; pt.sc = p.sc;
    }
    const camKey = cam3DActive ? camViewIdx : -1;
    if (anyMorphing || Math.abs(cosR - lastSortCos) > 0.002 || Math.abs(sinR - lastSortSin) > 0.002 || lastSortShape !== shapeIdx || lastSortCam !== camKey) {
      pts.sort((a, b) => b.pz - a.pz);
      lastSortCos = cosR; lastSortSin = sinR; lastSortShape = shapeIdx; lastSortCam = camKey;
    }
    let coreDrawn = false;
    const qualNow = getQuality();
    const pointStride = shapeIdx >= 4 ? (qualNow === 'low' ? 2 : 1) : (qualNow === 'low' ? 3 : qualNow === 'balanced' ? 2 : 1);
    const wavePos = (t * 0.25) % 1;
    if (gpuActive) {
      gpu.beginFrame();
      const whiteRgb = parseCol('#ffffff');
      const icyRgb = parseCol('#dce8f5');
      const trunkFrontRgb = parseCol('#6b4226');
      const trunkBackRgb = parseCol('#422815');
      const goldRgb = parseCol('#ffd700');
      const ribSparkRgb = parseCol('#fffbeb');
      const leafSpecRgb = parseCol('rgba(220, 252, 231, 0.16)');
      const palNow = SECRET_ORN_PALETTES[shapeIdx] || th.colors;
      for (let pi = 0; pi < pts.length; pi++) {
        const pt = pts[pi];
        if (pt.sc <= 0 || !Number.isFinite(pt.px) || !Number.isFinite(pt.py)) continue;
        if (pointStride > 1 && pt.type === 'leaf' && pt.idx % pointStride !== 0) continue;
        if (!coreDrawn && pt.pz < treeCenterZ) {
          gpu.clearAndDraw(ctx, W, H, false);
          try { drawTreeCoreSilhouette(cosR, sinR); } catch (err) { if (now - lastShapeGuardWarnAt > 5000) { lastShapeGuardWarnAt = now; console.warn('[treeCore guard]', err); } }
          coreDrawn = true;
        }
        if (shapeIdx >= 5 && pt.type !== 'trunk' && pt.c3d) {
          const depthT = Math.max(0, Math.min(1, (pt.pz - (treeCenterZ - 150)) / 300));
          const depthScale = 0.96 + depthT * 0.24;
          const r = Math.max(1.85, 2.35 * pt.sc * (pt.szMult || 1.0) * depthScale * (qualNow === 'low' ? 1.18 : 1.0));
          const c = parseCol(pt.c3d);
          gpu.batch.push(pt.px, pt.py, r * 2, c.r, c.g, c.b, treeDim * (depthT > 0.78 ? 0.88 : 0.98), 0);
          const baseTh = typeof pt.snowThreshold === 'number' ? pt.snowThreshold : (0.14 + (((pt.idx || pi) * 0.37) % 0.72));
          const allowFrost = snowAccum > baseTh && (
            (shapeIdx === 12 ? (pt.ty < 22 && pt.spinKind !== 'carouselBulb') :
            (shapeIdx === 11 ? (pt.spinKind !== 'lp' && pt.spinKind !== 'lpArm') :
            (shapeIdx === 8 ? pt.spinKind !== 'beeWing' : true)))
          );
          if (allowFrost) {
            const snowFrac = Math.min(1, Math.max(0, (snowAccum - baseTh) * 2.2));
            const frostR = Math.max(1.25, Math.min(r * 0.92, (1.35 + snowFrac * 0.65) * pt.sc));
            const frostOffY = Math.max(1.0, r * 0.56);
            const warm = shapeIdx === 8;
            const fc = depthT < 0.5
              ? (warm ? { r: 1, g: 0.976, b: 0.902 } : whiteRgb)
              : (warm ? { r: 0.914, g: 0.859, b: 0.722 } : icyRgb);
            gpu.batch.push(pt.px, pt.py - frostOffY, frostR * 2, fc.r, fc.g, fc.b, treeDim * 0.84 * snowFrac, 0);
          }
        } else if (pt.type === 'orn') {
          pt.ripple = Math.max(0, (pt.ripple || 0) - dt * 1.4);
          let alpha = shapeIdx >= 4 ? Math.min(0.95, treeDim * 1.12) : treeDim;
          const col = (goldenOrb.glowBoost > 0 || pt.ripple > 0.3) ? '#ffd700' : (pt.c3d || palNow[pt.cIdx % palNow.length]);
          const glowScale = (shapeIdx === 4 ? 3.8 : 4.6) * (1 + pt.ripple * 0.75);
          const d = pt.size * pt.sc * (0.75 + (Math.sin(t * 3.2 + pt.phase) + 1) * 0.35) * glowScale;
          const nearDim = cam3DActive && pt.sc > 0.85 ? Math.max(0.28, 0.85 / pt.sc) : 1.0;
          alpha *= nearDim;
          const d2 = d * Math.sqrt(nearDim);
          const c = parseCol(col);
          if (pt.idx % 7 === 0 || pt.ripple > 0.25) gpu.batch.push(pt.px, pt.py, d2 * 1.3, c.r, c.g, c.b, alpha, 2);
          else gpu.batch.push(pt.px, pt.py, d2, c.r, c.g, c.b, alpha, 1);
          if (shapeIdx >= 4 || (cam3DActive && pt.sc > 1.05)) {
            const cr = Math.max(1.4, pt.size * pt.sc * 0.50);
            gpu.batch.push(pt.px, pt.py, cr * 2, c.r, c.g, c.b, Math.min(1, treeDim), 0);
            const hr = Math.max(0.65, pt.size * pt.sc * 0.15);
            gpu.batch.push(pt.px - pt.size * pt.sc * 0.14, pt.py - pt.size * pt.sc * 0.14, hr * 2, 1, 1, 1, Math.min(1, treeDim) * 0.68, 0);
          }
        } else if (pt.type === 'rib') {
          const waveBoost = Math.max(0, 1 - Math.abs(pt.p - wavePos) * 7.5);
          const nearDim = cam3DActive && pt.sc > 1.05 ? Math.max(0.45, 1.15 / pt.sc) : 1.0;
          const rAlpha = Math.min(1, treeDim * 0.85 + waveBoost * 0.4) * nearDim;
          const d = pt.size * pt.sc * (shapeIdx === 4 ? 3.2 : 2.8 + (Math.sin(t * 4 - pt.phase) + 1) * 0.9 + waveBoost * 2.4) * Math.sqrt(nearDim);
          const rc = waveBoost > 0.4 ? ribSparkRgb : goldRgb;
          gpu.batch.push(pt.px, pt.py, d, rc.r, rc.g, rc.b, rAlpha, waveBoost > 0.4 ? 2 : 1);
        } else {
          const isFront = pt.pz < treeCenterZ;
          let c;
          if (pt.type === 'trunk') c = isFront ? trunkFrontRgb : trunkBackRgb;
          else c = parseCol(pt.c3d || (isFront ? pt.leafFront : pt.leafBack));
          const depthT = Math.max(0, Math.min(1, (pt.pz - (treeCenterZ - 135)) / 270));
          const depthBoost = pt.type === 'trunk' ? 1.0 : (0.98 + depthT * 0.34);
          const rawR = pt.size * pt.sc * (pt.szMult || 1.0) * depthBoost * (pt.type === 'leaf' && pt.jitterR > 0.65 ? 1.15 : 0.96);
          const leafR = Math.max(pt.type === 'leaf' ? 2.1 : 1.7, rawR);
          gpu.batch.push(pt.px, pt.py, leafR * 2, c.r, c.g, c.b, 1, 0);
          if (pt.type === 'leaf' && depthT < 0.38 && pt.jitterR > 0.78 && shapeIdx < 4) {
            gpu.batch.push(pt.px - leafR * 0.22, pt.py - leafR * 0.22, leafR * 0.80, leafSpecRgb.r, leafSpecRgb.g, leafSpecRgb.b, 0.16, 0);
          }
          if (pt.type === 'leaf' && snowAccum > pt.snowThreshold) {
            const snowFrac = Math.min(1, Math.max(0, (snowAccum - pt.snowThreshold) * 2.4));
            const snowR = Math.max(1.45, (1.55 + snowFrac * 0.55) * pt.sc);
            const snowOffY = Math.max(1.15, 1.38 * pt.sc);
            const sc = shapeIdx === 4
              ? (isFront ? { r: 1, g: 0.976, b: 0.902 } : { r: 0.914, g: 0.859, b: 0.722 })
              : (isFront ? whiteRgb : icyRgb);
            gpu.batch.push(pt.px, pt.py - snowOffY, snowR * 2, sc.r, sc.g, sc.b, (shapeIdx === 4 ? 0.82 : 0.86) * snowFrac, 0);
          }
        }
      }
      gpu.clearAndDraw(ctx, W, H, false);
    } else {
      const palNow = SECRET_ORN_PALETTES[shapeIdx] || th.colors;
      for (let pi = 0; pi < pts.length; pi++) {
        const pt = pts[pi];
        if (pt.sc <= 0 || !Number.isFinite(pt.px) || !Number.isFinite(pt.py)) continue;
        if (pointStride > 1 && pt.type === 'leaf' && pt.idx % pointStride !== 0) continue;
        if (!coreDrawn && pt.pz < treeCenterZ) {
          try { drawTreeCoreSilhouette(cosR, sinR); } catch (err) { if (now - lastShapeGuardWarnAt > 5000) { lastShapeGuardWarnAt = now; console.warn('[treeCore guard]', err); } }
          coreDrawn = true;
        }
        if (shapeIdx >= 5 && pt.type !== 'trunk' && pt.c3d) {
          const depthT = Math.max(0, Math.min(1, (pt.pz - (treeCenterZ - 150)) / 300));
          const depthScale = 0.96 + depthT * 0.24;
          const r = Math.max(1.85, 2.35 * pt.sc * (pt.szMult || 1.0) * depthScale * (qualNow === 'low' ? 1.18 : 1.0));
          ctx.fillStyle = pt.c3d;
          ctx.globalAlpha = treeDim * (depthT > 0.78 ? 0.88 : 0.98);
          ctx.beginPath(); ctx.arc(pt.px, pt.py, r, 0, Math.PI * 2); ctx.fill();
          const baseTh = typeof pt.snowThreshold === 'number' ? pt.snowThreshold : (0.14 + (((pt.idx || pi) * 0.37) % 0.72));
          const allowFrost = snowAccum > baseTh && (
            (shapeIdx === 12 ? (pt.ty < 22 && pt.spinKind !== 'carouselBulb') :
            (shapeIdx === 11 ? (pt.spinKind !== 'lp' && pt.spinKind !== 'lpArm') :
            (shapeIdx === 8 ? pt.spinKind !== 'beeWing' : true)))
          );
          if (allowFrost) {
            const snowFrac = Math.min(1, Math.max(0, (snowAccum - baseTh) * 2.2));
            const frostR = Math.max(1.25, Math.min(r * 0.92, (1.35 + snowFrac * 0.65) * pt.sc));
            const frostOffY = Math.max(1.0, r * 0.56);
            const warm = shapeIdx === 8;
            ctx.globalAlpha = treeDim * 0.84 * snowFrac;
            ctx.fillStyle = depthT < 0.5 ? (warm ? '#fff9e6' : '#ffffff') : (warm ? '#e9dbb8' : '#dce8f5');
            ctx.beginPath(); ctx.arc(pt.px, pt.py - frostOffY, frostR, 0, Math.PI * 2); ctx.fill();
          }
          ctx.globalAlpha = 1;
        } else if (pt.type === 'orn') {
          pt.ripple = Math.max(0, (pt.ripple || 0) - dt * 1.4);
          ctx.globalAlpha = shapeIdx >= 4 ? Math.min(0.95, treeDim * 1.12) : treeDim;
          const col = (goldenOrb.glowBoost > 0 || pt.ripple > 0.3) ? '#ffd700' : (pt.c3d || palNow[pt.cIdx % palNow.length]);
          const glowScale = (shapeIdx === 4 ? 3.8 : 4.6) * (1 + pt.ripple * 0.75);
          const d = pt.size * pt.sc * (0.75 + (Math.sin(t * 3.2 + pt.phase) + 1) * 0.35) * glowScale;
          const nearDim = cam3DActive && pt.sc > 0.85 ? Math.max(0.28, 0.85 / pt.sc) : 1.0;
          ctx.globalAlpha *= nearDim;
          const d2 = d * Math.sqrt(nearDim);
          if (pt.idx % 7 === 0 || pt.ripple > 0.25) ctx.drawImage(getStarSprite(col), pt.px - d2 * 0.65, pt.py - d2 * 0.65, d2 * 1.3, d2 * 1.3);
          else ctx.drawImage(getGlowSprite(col), pt.px - d2 * 0.5, pt.py - d2 * 0.5, d2, d2);
          if (shapeIdx >= 4 || (cam3DActive && pt.sc > 1.05)) {
            ctx.globalAlpha = Math.min(1, treeDim);
            ctx.fillStyle = col; ctx.beginPath(); ctx.arc(pt.px, pt.py, Math.max(1.4, pt.size * pt.sc * 0.50), 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = 'rgba(255,255,255,0.68)'; ctx.beginPath(); ctx.arc(pt.px - pt.size * pt.sc * 0.14, pt.py - pt.size * pt.sc * 0.14, Math.max(0.65, pt.size * pt.sc * 0.15), 0, Math.PI * 2); ctx.fill();
          }
          ctx.globalAlpha = 1;
        } else if (pt.type === 'rib') {
          const waveBoost = Math.max(0, 1 - Math.abs(pt.p - wavePos) * 7.5);
          const nearDim = cam3DActive && pt.sc > 1.05 ? Math.max(0.45, 1.15 / pt.sc) : 1.0;
          ctx.globalAlpha = Math.min(1, treeDim * 0.85 + waveBoost * 0.4) * nearDim;
          const d = pt.size * pt.sc * (shapeIdx === 4 ? 3.2 : 2.8 + (Math.sin(t * 4 - pt.phase) + 1) * 0.9 + waveBoost * 2.4) * Math.sqrt(nearDim);
          ctx.drawImage(waveBoost > 0.4 ? getStarSprite('#fffbeb') : goldSprite, pt.px - d * 0.5, pt.py - d * 0.5, d, d);
          ctx.globalAlpha = 1;
        } else {
          const isFront = pt.pz < treeCenterZ;
          let leafCol = pt.c3d || (isFront ? pt.leafFront : pt.leafBack);
          if (pt.type === 'trunk') leafCol = isFront ? '#6b4226' : '#422815';
          const depthT = Math.max(0, Math.min(1, (pt.pz - (treeCenterZ - 135)) / 270));
          const depthBoost = pt.type === 'trunk' ? 1.0 : (0.98 + depthT * 0.34);
          const rawR = pt.size * pt.sc * (pt.szMult || 1.0) * depthBoost * (pt.type === 'leaf' && pt.jitterR > 0.65 ? 1.15 : 0.96);
          const leafR = Math.max(pt.type === 'leaf' ? 2.1 : 1.7, rawR);
          ctx.fillStyle = leafCol;
          ctx.beginPath(); ctx.arc(pt.px, pt.py, leafR, 0, Math.PI * 2); ctx.fill();
          if (pt.type === 'leaf' && depthT < 0.38 && pt.jitterR > 0.78 && shapeIdx < 4) {
            ctx.fillStyle = 'rgba(220, 252, 231, 0.16)';
            ctx.beginPath(); ctx.arc(pt.px - leafR * 0.22, pt.py - leafR * 0.22, leafR * 0.40, 0, Math.PI * 2); ctx.fill();
          }
          if (pt.type === 'leaf' && snowAccum > pt.snowThreshold) {
            const snowFrac = Math.min(1, Math.max(0, (snowAccum - pt.snowThreshold) * 2.4));
            const snowR = Math.max(1.45, (1.55 + snowFrac * 0.55) * pt.sc);
            const snowOffY = Math.max(1.15, 1.38 * pt.sc);
            ctx.globalAlpha = (shapeIdx === 4 ? 0.82 : 0.86) * snowFrac;
            ctx.fillStyle = shapeIdx === 4
              ? (isFront ? '#fff9e6' : '#e9dbb8')
              : (isFront ? '#ffffff' : '#dce8f5');
            ctx.beginPath(); ctx.arc(pt.px, pt.py - snowOffY, snowR, 0, Math.PI * 2); ctx.fill();
            ctx.globalAlpha = 1;
          }
        }
      }
    }

    drawUserOrnaments(cosR, sinR, t);
    try {
      ctx.save();
      if (shapeIdx >= 4 && isWishSpot) ctx.globalAlpha = Math.min(0.48, treeDim + 0.08);
      drawSecretTreeProps(cosR, sinR, t);
      ctx.restore();
    } catch (err) {
      if (now - lastShapeGuardWarnAt > 5000) { lastShapeGuardWarnAt = now; console.warn('[secretProps guard]', err); }
    }
    drawStageWings(cosR, sinR, t, true); drawChristmasTrain(cosR, sinR, true); drawForestFriendsAndSnowman(cosR, sinR, t, dt, true);
    if (shapeIdx === CAROUSEL_SHAPE_IDX) {
      drawCarouselViewpointFX(cosR, sinR, t, dt);
    } else {
      drawWishRibbonsAndAscension(cosR, sinR, t);
      drawPublicLetters(cosR, sinR, t);
    }

    for (let i = flyingLetters.length - 1; i >= 0; i--) {
      const fl = flyingLetters[i];
      const fCol = normSealCol(fl.col);
      if (shapeIdx === CAROUSEL_SHAPE_IDX) {

        fl.progress += dt * 0.24;
        if (fl.progress >= 1) {
          if (fl.targetWish && fl.targetWish.delivering) {
            fl.targetWish.delivering = false;
            fl.targetWish.arrivedAt = t;
          }
          flyingLetters.splice(i, 1);
          continue;
        }
        const pVal = fl.progress;
        const moveP = Math.min(1, pVal / 0.78);
        const easeIO = p => { const c = Math.max(0, Math.min(1, p)); return c * c * (3 - 2 * c); };
        const isPort = W < H;
        const pSpire = projRaw(0, -142, 0, cosR, sinR);
        const tx = pSpire.sc > 0 ? pSpire.x : W * 0.5;
        const ty = pSpire.sc > 0 ? Math.max(H * 0.26, pSpire.y - 10) : H * 0.42;
        const baseScale = isPort ? 0.90 : 1.02;
        const groundY = Math.min(H * 0.88, ty + (isPort ? 185 : 145));
        const perched = moveP >= 1;
        let fx = tx, fy = ty, fDir = 1, fScale = baseScale, fState = { perched }, extraAlpha = 1.0;

        if (fCol === '#AE0001') {

          if (!perched) {
            const e = easeIO(moveP);
            fx = -W * 0.12 + (tx + W * 0.12) * e;
            const arcH = Math.max(70, Math.abs(groundY - ty) * 0.52);
            fy = groundY + (ty - groundY) * e - Math.sin(e * Math.PI) * arcH;
            fScale = baseScale * (1.06 - 0.14 * e);
            fState = { perched: false, tilt: -Math.cos(e * Math.PI) * 0.28 };
          }
          fDir = 1;
        } else if (fCol === '#EEBA35') {

          if (!perched) {
            const e = easeIO(moveP);
            fx = W * 1.12 + (tx - W * 1.12) * e;
            fy = groundY + (ty - groundY) * e - Math.sin(e * Math.PI) * 64;
            fScale = baseScale * (1.02 - 0.12 * e);
            fState = { perched: false, tilt: Math.cos(e * Math.PI) * 0.22 };
          }
          fDir = -1;
        } else if (fCol === '#2A623D') {

          if (!perched) {
            const e = easeIO(moveP);
            const ang = e * Math.PI * 3 - Math.PI * 0.4;
            const rad = (1 - e * 0.85) * Math.min(W * 0.34, 155);
            const fxNext = tx + Math.cos(ang + 0.08) * rad;
            fx = tx + Math.cos(ang) * rad;
            fy = groundY + (ty - groundY) * e + Math.sin(ang) * 14 * (1 - e);
            fDir = fxNext >= fx ? 1 : -1;
            const behind = Math.sin(ang) < 0;
            extraAlpha = behind ? 0.58 : 1.0;
            fScale = baseScale * (behind ? 0.84 : 1.0);
            fState = { perched: false, tilt: -0.22 * (1 - e * 0.5) };
          }
        } else {

          const flaring = !perched && moveP > 0.72;
          if (!perched) {
            const e = easeIO(moveP);
            const x0 = -W * 0.12, y0 = H * 0.22;
            const cx1 = W * 0.28, cy1 = H * 0.12;
            const cx2 = W * 0.74, cy2 = H * 0.32;
            const inv = 1 - e;
            fx = inv*inv*inv*x0 + 3*inv*inv*e*cx1 + 3*inv*e*e*cx2 + e*e*e*tx;
            fy = inv*inv*inv*y0 + 3*inv*inv*e*cy1 + 3*inv*e*e*cy2 + e*e*e*ty;
            const eN = easeIO(Math.min(1, moveP + 0.02));
            const invN = 1 - eN;
            const fxN = invN*invN*invN*x0 + 3*invN*invN*eN*cx1 + 3*invN*eN*eN*cx2 + eN*eN*eN*tx;
            const fyN = invN*invN*invN*y0 + 3*invN*invN*eN*cy1 + 3*invN*eN*eN*cy2 + eN*eN*eN*ty;
            fDir = fxN >= fx ? 1 : -1;
            fScale = baseScale * (1.12 - 0.16 * e);
            fState = { perched: false, flaring, tilt: flaring ? -0.18 : Math.max(-0.32, Math.min(0.32, Math.atan2(fyN - fy, Math.abs(fxN - fx) + 0.001) * 0.5)) };
          } else {
            fState = { perched: true, flaring: true };
          }
        }

        if (pVal >= 0.78 && fl.targetWish && fl.targetWish.delivering) {
          fl.targetWish.delivering = false;
          fl.targetWish.arrivedAt = t;
          carouselArrivalRings.push({ x: tx, y: ty, col: fCol, life: 0, maxLife: 1.45, maxR: isPort ? 105 : 138 });
          for (let sp = 0; sp < 16 && cursorDust.length < 220; sp++) {
            const ang = (sp / 16) * Math.PI * 2 + Math.random() * 0.3;
            const spd = 40 + Math.random() * 80;
            cursorDust.push({ x: tx, y: ty, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 16, al: 1.0, sz: 2.6 + Math.random() * 2.4, col: sp % 2 === 0 ? '#fde68a' : fCol });
          }
          playChime(1046.5, 0.45, 0.075);
          if (carouselInstance && typeof carouselInstance.focusLetterById === 'function') {
            carouselInstance.focusLetterById(fl.targetWish.id, true);
          }
        }

        if (!perched) {
          fl.trailPts.push({ x: fx, y: fy, al: 1.0 });
          if (fl.trailPts.length > 22) fl.trailPts.shift();
          if (fl.trailPts.length > 1) {
            ctx.save();
            ctx.globalAlpha = 0.55;
            ctx.strokeStyle = '#fde68a';
            ctx.lineWidth = 2.4 * Math.max(0.75, fScale);
            ctx.beginPath();
            fl.trailPts.forEach((tp, idx) => { tp.al -= dt * 1.4; idx === 0 ? ctx.moveTo(tp.x, tp.y) : ctx.lineTo(tp.x, tp.y); });
            ctx.stroke();
            ctx.restore();
          }
          if (Math.random() < 0.72 && cursorDust.length < 220) {
            cursorDust.push({ x: fx, y: fy, vx: (Math.random() - 0.5) * 28, vy: 8 + Math.random() * 20, al: 0.92, sz: 3.4, col: Math.random() < 0.5 ? '#fde68a' : fCol });
          }
        }
        const fadeOut = pVal > 0.86 ? Math.max(0, 1 - (pVal - 0.86) / 0.14) : 1;
        ctx.save();
        ctx.globalAlpha = fadeOut * extraAlpha;
        drawMagicalCreature(fx, fy, fScale, fDir, t, fCol, fState);
        ctx.restore();
        continue;
      }
      fl.progress += dt * 0.14;
      if (fl.progress >= 1) {
        if (fl.targetWish.delivering) {
          fl.targetWish.delivering = false;
          fl.targetWish.arrivedAt = t;
        }
        flyingLetters.splice(i, 1);
        continue;
      }

      const pVal = fl.progress;
      const moveP = Math.min(1, pVal / 0.82);
      const isPort = W < H;
      const gSc = isPort ? 0.86 : 1.02;
      const groundY = H * (isPort ? 0.77 : 0.79);
      const easeOut = p => 1 - Math.pow(1 - Math.max(0, Math.min(1, p)), 3);
      const easeIO = p => { const c = Math.max(0, Math.min(1, p)); return c * c * (3 - 2 * c); };

      const normY = Math.max(0.15, Math.min(0.95, (fl.targetWish.yOffset + treeH * 0.5) / treeH));
      const targetR = shapeIdx === 3 ? 135 : (normY * maxR + 24);
      const targetAng = -t * (38 / targetR) + fl.targetWish.phase;
      const pTarget = projRaw(Math.cos(targetAng) * targetR, fl.targetWish.yOffset, Math.sin(targetAng) * targetR, cosR, sinR);
      const tx = pTarget.sc > 0 ? pTarget.x : W * 0.5;
      const ty = pTarget.sc > 0 ? pTarget.y : H * 0.45;
      const tSc = pTarget.sc > 0 ? Math.max(0.76, pTarget.sc * 0.96) : 0.92;

      if (pVal >= 0.82 && fl.targetWish.delivering) {
        fl.targetWish.delivering = false;
        fl.targetWish.arrivedAt = t;
        carouselArrivalRings.push({ x: tx, y: ty, col: fCol, life: 0, maxLife: 1.55, maxR: isPort ? 112 : 148 });
        for (let sp = 0; sp < 22 && cursorDust.length < 240; sp++) {
          const ang = (sp / 22) * Math.PI * 2 + Math.random() * 0.25;
          const spd = 46 + Math.random() * 96;
          cursorDust.push({ x: tx, y: ty, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 18, al: 1.0, sz: 3.0 + Math.random() * 2.8, col: sp % 2 === 0 ? '#fef3c7' : fCol });
        }
        addFirework(tx, ty, 'ghost_ring', fCol);
        playChime(987.77, 0.55, 0.095);
      }

      const perched = moveP >= 1;
      let fx = tx, fy = ty, fDir = 1, fScale = tSc, fState = { perched }, extraAlpha = 1.0;

      if (fCol === '#AE0001') {

        if (!perched) {
          const launchX = tx - (isPort ? 85 : 145);
          if (moveP < 0.60) {
            const u = easeIO(moveP / 0.60);
            fx = -W * 0.12 + (launchX + W * 0.12) * u;
            fy = groundY;
            fScale = gSc * 1.02;
          } else {
            const u = easeIO((moveP - 0.60) / 0.40);
            const arcH = Math.max(55, Math.abs(groundY - ty) * 0.46);
            fx = launchX + (tx - launchX) * u;
            fy = groundY + (ty - groundY) * u - Math.sin(u * Math.PI) * arcH;
            fScale = gSc * (1.02 + (tSc - 1.02) * u);
            fState = { perched: false, tilt: -Math.sin(u * Math.PI) * 0.38 };
          }
        }
        fDir = 1;
      } else if (fCol === '#EEBA35') {

        if (!perched) {
          const launchX = tx + (isPort ? 75 : 120);
          if (moveP < 0.62) {
            const u = easeIO(moveP / 0.62);
            fx = W * 1.12 + (launchX - W * 1.12) * u;
            fy = groundY + 4;
            fScale = gSc * 0.96;
          } else {
            const u = easeIO((moveP - 0.62) / 0.38);
            fx = launchX + (tx - launchX) * u + Math.sin(u * Math.PI) * 22;
            fy = groundY + 4 + (ty - (groundY + 4)) * u;
            fScale = gSc * (0.96 + (tSc * 0.92 - 0.96) * u);
            fState = { perched: false, tilt: -0.26 * Math.sin(u * Math.PI) };
          }
        }
        fDir = -1;
      } else if (fCol === '#2A623D') {

        if (!perched) {
          const baseYWorld = treeH * 0.44;
          const startAng = targetAng - Math.PI * 4;
          const baseNormY = Math.max(0.15, Math.min(0.95, (baseYWorld + treeH * 0.5) / treeH));
          const baseR = shapeIdx === 3 ? 135 : (baseNormY * maxR + 14);
          const pBase = projRaw(Math.cos(startAng) * baseR, baseYWorld, Math.sin(startAng) * baseR, cosR, sinR);
          const bx = pBase.sc > 0 ? pBase.x : W * 0.5;
          const by = pBase.sc > 0 ? pBase.y : groundY;
          if (moveP < 0.28) {
            const u = easeIO(moveP / 0.28);
            fx = W * 1.10 + (bx - W * 1.10) * u;
            fy = groundY + (by - groundY) * u + Math.sin(u * Math.PI * 5) * 4.5;
            fDir = -1;
            fScale = gSc * 0.94;
            fState = { perched: false };
          } else {
            const u = easeIO((moveP - 0.28) / 0.72);
            const curYWorld = baseYWorld + (fl.targetWish.yOffset - baseYWorld) * u;
            const curNormY = Math.max(0.15, Math.min(0.95, (curYWorld + treeH * 0.5) / treeH));
            const curR = shapeIdx === 3 ? 135 : (curNormY * maxR + 14);
            const curAng = startAng + (targetAng - startAng) * u;
            const pNow = projRaw(Math.cos(curAng) * curR, curYWorld, Math.sin(curAng) * curR, cosR, sinR);
            const uN = Math.min(1, u + 0.02);
            const nYWorld = baseYWorld + (fl.targetWish.yOffset - baseYWorld) * uN;
            const nNormY = Math.max(0.15, Math.min(0.95, (nYWorld + treeH * 0.5) / treeH));
            const nR = shapeIdx === 3 ? 135 : (nNormY * maxR + 14);
            const nAng = startAng + (targetAng - startAng) * uN;
            const pNext = projRaw(Math.cos(nAng) * nR, nYWorld, Math.sin(nAng) * nR, cosR, sinR);
            fx = pNow.sc > 0 ? pNow.x : tx;
            fy = pNow.sc > 0 ? pNow.y : ty;
            const dx = pNext.x - pNow.x, dy = pNext.y - pNow.y;
            fDir = dx >= 0 ? 1 : -1;
            const climbTilt = Math.max(-0.55, Math.min(0.55, Math.atan2(dy, Math.abs(dx) + 0.001) * 0.65));
            const behind = pNow.z > treeCenterZ;
            fScale = (pNow.sc > 0 ? Math.max(0.62, pNow.sc * 0.92) : gSc * 0.88) * (behind ? 0.86 : 1.0);
            extraAlpha = behind ? 0.52 : 1.0;
            fState = { perched: false, tilt: climbTilt };
          }
        } else {
          fDir = -1;
        }
      } else {

        const flaring = !perched && moveP > 0.74;
        fState = { perched, flaring };
        if (!perched) {
          const e = easeIO(moveP);
          const x0 = -W * 0.14, y0 = H * (isPort ? 0.14 : 0.16);
          const cx1 = W * 0.62, cy1 = H * 0.08;
          const cx2 = W * 0.80, cy2 = H * 0.24;
          const inv = 1 - e;
          fx = inv*inv*inv*x0 + 3*inv*inv*e*cx1 + 3*inv*e*e*cx2 + e*e*e*tx;
          fy = inv*inv*inv*y0 + 3*inv*inv*e*cy1 + 3*inv*e*e*cy2 + e*e*e*ty;
          const eN = easeIO(Math.min(1, moveP + 0.02));
          const invN = 1 - eN;
          const fxN = invN*invN*invN*x0 + 3*invN*invN*eN*cx1 + 3*invN*eN*eN*cx2 + eN*eN*eN*tx;
          const fyN = invN*invN*invN*y0 + 3*invN*invN*eN*cy1 + 3*invN*eN*eN*cy2 + eN*eN*eN*ty;
          fDir = fxN >= fx ? 1 : -1;
          const bank = Math.max(-0.35, Math.min(0.35, Math.atan2(fyN - fy, Math.abs(fxN - fx) + 0.001) * 0.55));
          fState = { perched: false, flaring, tilt: flaring ? -0.18 : bank };
          fScale = gSc * (1.16 - 0.16 * e);
        } else {
          fDir = 1;
        }
      }

      if (!perched) {
        fl.trailPts.push({ x: fx, y: fy, al: 1.0 });
        if (fl.trailPts.length > ((fCol === '#223164' || fCol === '#2A623D') ? 28 : 20)) fl.trailPts.shift();
        if (fl.trailPts.length > 1) {
          ctx.save();
          ctx.lineCap = 'round';
          ctx.globalAlpha = 0.48;
          ctx.strokeStyle = '#fde68a';
          ctx.lineWidth = 5.4 * Math.max(0.75, fScale);
          ctx.beginPath();
          fl.trailPts.forEach((tp, idx) => { tp.al -= dt * 1.3; idx === 0 ? ctx.moveTo(tp.x, tp.y) : ctx.lineTo(tp.x, tp.y); });
          ctx.stroke();
          ctx.globalAlpha = 0.85;
          ctx.strokeStyle = fCol;
          ctx.lineWidth = 2.6 * Math.max(0.75, fScale);
          ctx.stroke();
          ctx.restore();
        }
        if (Math.random() < 0.72 && cursorDust.length < 220) {
          cursorDust.push({ x: fx, y: fy, vx: (Math.random() - 0.5) * 34, vy: 10 + Math.random() * 22, al: 0.96, sz: 4.0, col: Math.random() < 0.5 ? '#fef3c7' : fCol });
        }
      }
      const fadeOut = pVal > 0.90 ? Math.max(0, 1 - (pVal - 0.90) / 0.10) : 1;
      ctx.save();
      ctx.globalAlpha = fadeOut * extraAlpha;
      const spiritAura = 96 * Math.max(0.8, fScale);
      ctx.drawImage(getGlowSprite(fCol), fx - spiritAura * 0.5, fy - spiritAura * 0.5, spiritAura, spiritAura);
      ctx.drawImage(getGlowSprite('#fef3c7'), fx - spiritAura * 0.34, fy - spiritAura * 0.34, spiritAura * 0.68, spiritAura * 0.68);
      drawMagicalCreature(fx, fy, fScale * 1.12, fDir, t, fCol, fState);
      ctx.restore();
    }

    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';

    for (let i = trainSteam.length - 1; i >= 0; i--) {
      const st = trainSteam[i]; st.y += st.vy * dt; st.sz += 4 * dt; st.al -= 0.7 * dt; if (st.al <= 0) { trainSteam.splice(i, 1); continue; }
      const p = projRaw(st.x, st.y, st.z, cosR, sinR); if (p.sc > 0) { ctx.globalAlpha = st.al; ctx.beginPath(); ctx.arc(p.x, p.y, st.sz * p.sc, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.globalAlpha = 1;

    const top = projRaw(0, getTreeTopY(), 0, cosR, sinR);
    if (shapeIdx !== CAROUSEL_SHAPE_IDX) {
      if (elapsed >= 0.5 && elapsed < 3.0) {
        const ascP = (elapsed - 0.5) / 2.5, ease = 1 - Math.pow(1 - ascP, 2.2);
        const tgtY = H * (W < H ? 0.22 : 0.24);
        const sx = top.x + (W * 0.5 - top.x) * ease, sy = top.y + (tgtY - top.y) * ease;
        ctx.save();
        const pilG = ctx.createLinearGradient(sx, top.y, sx, sy);
        pilG.addColorStop(0, 'rgba(253, 224, 71, 0)'); pilG.addColorStop(0.6, 'rgba(253, 224, 71, 0.34)'); pilG.addColorStop(1, 'rgba(255, 255, 255, 0.72)');
        ctx.strokeStyle = pilG; ctx.lineWidth = 7 * (1 - ascP * 0.35);
        ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(sx, sy); ctx.stroke();
        ctx.restore();
        drawStar(sx, sy, (24 + ascP * 16) * Math.max(0.7, top.sc), (11 + ascP * 7) * Math.max(0.7, top.sc));
      } else if (elapsed >= (290.0 + getHiddenShift()) && elapsed < (294.0 + getHiddenShift())) {
        const retP = (elapsed - (290.0 + getHiddenShift())) / 4.0;
        const easeR = retP * retP * (3 - 2 * retP);
        const startY = H * (W < H ? 0.22 : 0.24);
        const sx = W * 0.5 + (top.x - W * 0.5) * easeR, sy = startY + (top.y - startY) * easeR;
        drawStar(sx, sy, 22 * Math.max(0.65, top.sc), 10 * Math.max(0.65, top.sc));
      } else if (elapsed >= (294.0 + getHiddenShift())) {
        drawStar(top.x, top.y, 22 * top.sc, 10 * top.sc);
      } else if (elapsed < 0.5) {
        const chStar = (currentSecLeft <= 60 && currentSecLeft > 0 && finaleTimer <= 0) ? Math.min(1, Math.max(0, (60 - currentSecLeft) / 60)) : 0;
        if (chStar > 0.01) {
          const ringR = Math.max(16, (95 - chStar * 64) + Math.sin(t * (3.2 + chStar * 9)) * 7) * Math.max(0.65, top.sc);
          ctx.save();
          ctx.globalAlpha = 0.22 + chStar * 0.52;
          ctx.strokeStyle = '#fde68a';
          ctx.lineWidth = 1.6 + chStar * 2.2;
          ctx.beginPath(); ctx.arc(top.x, top.y, ringR, 0, Math.PI * 2); ctx.stroke();
          ctx.globalAlpha = 0.14 + chStar * 0.3;
          ctx.beginPath(); ctx.arc(top.x, top.y, ringR * 0.62, 0, Math.PI * 2); ctx.stroke();
          ctx.restore();
          const starMul = 1 + chStar * 0.42 + Math.sin(t * (3.5 + chStar * 10)) * 0.12 * chStar;
          drawStar(top.x, top.y, 22 * top.sc * starMul, 10 * top.sc * starMul);
        } else {
          drawStar(top.x, top.y, 22 * top.sc, 10 * top.sc);
        }
      }
    }
    if (!sleighDisabled && !(cam3DActive && camViewIdx === 2) && spNow.z <= treeCenterZ && spNow.sc > 0) drawSantaSleigh(spNow.x, spNow.y, spNow.sc * 0.95, sleighDir, t, sleighIdx);

    goldenOrb.active = false; goldenOrb.sx = -999; goldenOrb.sy = -999;

    for (let i = parachutes.length - 1; i >= 0; i--) {
      const pc = parachutes[i]; pc.y += pc.vy * dt; pc.phase += dt * 4;
      if (pc.y > H * 0.78) { addFirework(pc.x, pc.y); frostMandala.push({ x: pc.x, y: pc.y, r: 8, maxR: 52, al: 0.95 }); landedGifts.push({ x: pc.x, y: H * 0.79, life: 6.5, col: ['#ef4444','#22c55e','#eab308','#3b82f6'][i % 4] }); parachutes.splice(i, 1); continue; }
      const px = pc.x + Math.sin(pc.phase) * 14;
      ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.arc(px, pc.y - 14, 13, Math.PI, 0); ctx.fill();
      ctx.strokeStyle = '#ffd700'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px - 12, pc.y - 14); ctx.lineTo(px, pc.y); ctx.moveTo(px + 12, pc.y - 14); ctx.lineTo(px, pc.y); ctx.stroke();
      ctx.fillStyle = '#e11d48'; ctx.fillRect(px - 7, pc.y, 14, 12); ctx.fillStyle = '#ffd700'; ctx.fillRect(px - 2, pc.y, 4, 12);
    }
    for (let i = musicNotesFx.length - 1; i >= 0; i--) {
      const mn = musicNotesFx[i]; mn.x += mn.vx * dt; mn.y += mn.vy * dt; mn.al -= 0.75 * dt;
      if (mn.al <= 0) { musicNotesFx.splice(i, 1); continue; }
      ctx.save(); ctx.globalAlpha = Math.min(1, mn.al); ctx.fillStyle = mn.col;
      ctx.font = 'bold 20px Georgia, serif'; ctx.textAlign = 'center';
      ctx.fillText(mn.sym, mn.x, mn.y); ctx.restore();
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const pop = popups[i]; pop.y += pop.vy * dt; pop.al -= 0.75 * dt; if (pop.al <= 0) { popups.splice(i, 1); continue; }
      ctx.globalAlpha = Math.min(1, pop.al); drawVectorOrnament(pop.x, pop.y, 16, pop.kind % 4, '#ffd700');
    }
    ctx.globalAlpha = 1;
    for (let i = lumosOrbs.length - 1; i >= 0; i--) {
      const lo = lumosOrbs[i]; lo.al -= dt * 0.9; lo.r += dt * 28; if (lo.al <= 0) { lumosOrbs.splice(i, 1); continue; }
      ctx.globalAlpha = lo.al; ctx.drawImage(goldSprite, lo.x - lo.r, lo.y - lo.r, lo.r * 2, lo.r * 2);
    }
    ctx.globalAlpha = 1;
    for (let i = frostMandala.length - 1; i >= 0; i--) {
      const fm = frostMandala[i]; fm.r = Math.min(fm.maxR, fm.r + dt * 55); fm.al -= dt * 0.65; if (fm.al <= 0) { frostMandala.splice(i, 1); continue; }
      drawSnowflakePattern(fm.x, fm.y, fm.r, fm.al);
    }
    for (let i = cursorDust.length - 1; i >= 0; i--) {
      const cd = cursorDust[i]; cd.x += cd.vx * dt; cd.y += cd.vy * dt; cd.al -= 1.6 * dt; if (cd.al <= 0) { cursorDust.splice(i, 1); continue; }
      ctx.globalAlpha = cd.al; ctx.drawImage(getGlowSprite(cd.col), cd.x - 7, cd.y - 7, 14, 14);
    }
    ctx.globalAlpha = 1;
    for (let i = rockets.length - 1; i >= 0; i--) {
      const rk = rockets[i]; rk.t += dt;
      rk.px = rk.x; rk.py = rk.y;
      rk.x += rk.vx * dt; rk.y += rk.vy * dt;
      ctx.save();
      ctx.strokeStyle = rk.col; ctx.lineWidth = 2.0; ctx.globalAlpha = 0.65;
      ctx.beginPath(); ctx.moveTo(rk.px - rk.vx * 0.04, rk.py - rk.vy * 0.04); ctx.lineTo(rk.x, rk.y); ctx.stroke();
      ctx.restore();
      ctx.drawImage(getStarSprite(rk.col), rk.x - 10, rk.y - 10, 20, 20);
      if (Math.random() < 0.72 && cursorDust.length < 180) cursorDust.push({ x: rk.x, y: rk.y, vx: (Math.random() - 0.5) * 20, vy: 22, al: 0.72, sz: 3, col: rk.col });
      if (rk.t >= rk.dur) { addFirework(rk.x, rk.y, rk.shellType, rk.col); rockets.splice(i, 1); }
    }
    for (let i = smokePuffs.length - 1; i >= 0; i--) {
      const sm = smokePuffs[i];
      sm.r += 24 * dt; sm.al -= 0.032 * dt;
      if (sm.al <= 0) { smokePuffs[i] = smokePuffs[smokePuffs.length - 1]; smokePuffs.pop(); continue; }
      const spr = getSmokeSprite(sm.col);
      ctx.save(); ctx.globalAlpha = sm.al;
      ctx.drawImage(spr, sm.x - sm.r, sm.y - sm.r, sm.r * 2, sm.r * 2);
      ctx.restore();
    }
    for (let i = burstFlashes.length - 1; i >= 0; i--) {
      const bf = burstFlashes[i];
      bf.r += 140 * dt; bf.al -= 2.6 * dt;
      if (bf.al <= 0) { burstFlashes[i] = burstFlashes[burstFlashes.length - 1]; burstFlashes.pop(); continue; }
      ctx.save(); ctx.globalAlpha = bf.al;
      ctx.drawImage(getGlowSprite(bf.col), bf.x - bf.r, bf.y - bf.r, bf.r * 2, bf.r * 2);
      ctx.restore();
    }
    const dragStep = dt * 60;
    const windDrift = Math.sin(t * 0.45) * 9.0;
    const fwProfNow = getFwProfile();
    if (gpuActive) gpu.beginFrame();
    for (let i = fws.length - 1; i >= 0; i--) {
      const f = fws[i];
      if (f.delay && f.delay > 0) { f.delay -= dt; continue; }
      f.px = f.x; f.py = f.y;
      if (f.leaf) {
        f.vx *= Math.pow(0.96, dragStep);
        f.x += (f.vx + Math.sin(t * 4.8 + (f.ph || 0)) * 30 + windDrift * 0.4) * dt;
        f.y += f.vy * dt;
      } else {
        f.x += (f.vx + (f.trail ? windDrift * 0.28 : 0)) * dt; f.y += f.vy * dt;
      }
      f.vy += (f.grav || 175) * dt;

      if (f.drag) {
        const dMul = Math.pow(f.drag, dragStep);
        f.vx *= dMul; f.vy *= dMul;
      } else if (f.trail) {
        f.vx *= Math.pow(0.985, dragStep); f.vy *= Math.pow(0.988, dragStep);
      }
      f.al -= f.dc * dt;
      if (f.shiftCol && f.al < 0.56) { f.col = f.shiftCol; f.shiftCol = null; }
      if (f.split && f.al < 0.45) {
        f.split = false;
        const maxSplitCap = fwProfNow.fwMax;
        for (let k = 0; k < 4 && fws.length < maxSplitCap; k++) {
          const sa = (k * Math.PI * 0.5) + 0.4;
          fws.push({ x: f.x, y: f.y, px: f.x, py: f.y, vx: Math.cos(sa) * 115, vy: Math.sin(sa) * 115, al: 0.85, dc: 1.15, col: '#ffffff', sz: 3.4, grav: 120, trail: true });
        }
      }
      if (f.crackle && f.al < 0.34) {
        f.crackle = false;
        const maxCrkCap = fwProfNow.fwMax + (fwProfNow.isMobile ? 40 : 120);
        for (let k = 0; k < 3 && fws.length < maxCrkCap; k++) {
          const ca = Math.random() * Math.PI * 2;
          const csp = 48 + Math.random() * 68;
          fws.push({ x: f.x, y: f.y, px: f.x, py: f.y, vx: Math.cos(ca) * csp, vy: Math.sin(ca) * csp, al: 0.78, dc: 1.9, col: k === 0 ? '#ffffff' : '#fde68a', sz: 2.3, grav: 90, strobe: true });
        }
      }
      if (f.al <= 0) { fws[i] = fws[fws.length - 1]; fws.pop(); continue; }
      let headAlphaScale = 1.0;
      if (f.ribbon && f.ox !== undefined) {
        f.age = (f.age || 0) + dt;
        const dxO = f.x - f.ox, dyO = f.y - f.oy;
        const distSq = dxO * dxO + dyO * dyO;

        const distO = Math.sqrt(distSq);
        const spreadFade = Math.min(1, distO / (f.arcKind === 'vfan' ? 92 : 76));
        headAlphaScale = 0.22 + 0.78 * spreadFade;
        if (distSq > 16) {

          const tLift = f.arcKind === 'kamuro' ? Math.min(0.62, f.age * 0.56) : (f.arcKind === 'vfan' ? Math.min(0.55, f.age * 0.52) : Math.min(0.38, f.age * 0.42));
          const cx = f.ox + dxO * (f.arcKind === 'kamuro' ? 0.52 : 0.44) + (f.vx0 || 0) * tLift * 0.34;
          const cy = f.oy + dyO * (f.arcKind === 'kamuro' ? 0.20 : 0.34) + (f.vy0 || 0) * tLift * (f.arcKind === 'kamuro' ? 0.44 : 0.30);
          const u = Math.min(0.62, Math.max(0, (f.age - (f.tailSec || 1.4)) / Math.max(0.32, f.age)));
          const q0x = f.ox + (cx - f.ox) * u;
          const q0y = f.oy + (cy - f.oy) * u;
          const q1x = cx + (f.x - cx) * u;
          const q1y = cy + (f.y - cy) * u;
          const tx = q0x + (q1x - q0x) * u;
          const ty = q0y + (q1y - q0y) * u;

          const m0x = (tx + q1x) * 0.5, m0y = (ty + q1y) * 0.5;
          const m1x = (q1x + f.x) * 0.5, m1y = (q1y + f.y) * 0.5;
          const mx = (m0x + m1x) * 0.5, my = (m0y + m1y) * 0.5;

          const prevCompRib = ctx.globalCompositeOperation;
          if (!isWhiteMode) ctx.globalCompositeOperation = 'lighter';
          ctx.lineCap = 'round';
          const baseW = f.ribbonWidth || 1.25;
          const effBloom = (f.bloomAlpha || 0.28) * (0.28 + 0.72 * spreadFade);

          ctx.strokeStyle = f.ribbonColor || f.col;
          ctx.globalAlpha = f.al * effBloom;
          ctx.lineWidth = baseW * 1.45;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.quadraticCurveTo(m0x, m0y, mx, my);
          ctx.stroke();

          ctx.globalAlpha = f.al * effBloom * 1.35;
          ctx.lineWidth = baseW * 1.75;
          ctx.beginPath();
          ctx.moveTo(mx, my);
          ctx.quadraticCurveTo(m1x, m1y, f.x, f.y);
          ctx.stroke();

          ctx.strokeStyle = f.arcKind === 'chrys' ? f.col : '#fff4cc';
          ctx.globalAlpha = f.al * (0.26 + 0.58 * spreadFade);
          ctx.lineWidth = Math.max(0.75, baseW * 0.68);
          ctx.beginPath();
          ctx.moveTo(mx, my);
          ctx.quadraticCurveTo(m1x, m1y, f.x, f.y);
          ctx.stroke();
          ctx.globalCompositeOperation = prevCompRib;
        }
      }
      if (f.strobe && Math.sin(t * 28 + i) < 0) continue;
      if (!f.ribbon && f.trail && !fwProfNow.isMobile && fws.length < 320) {
        const dxT = f.x - f.px, dyT = f.y - f.py;
        if (dxT * dxT + dyT * dyT > 0.3) {
          ctx.globalAlpha = f.al * 0.55;
          ctx.strokeStyle = f.col;
          ctx.lineWidth = Math.max(1.2, f.sz * 0.42);
          ctx.beginPath();
          ctx.moveTo(f.px - dxT * 2.4, f.py - dyT * 2.4);
          ctx.lineTo(f.x, f.y);
          ctx.stroke();
        }
      }
      const d = f.sz * (f.arcKind === 'chrys' ? 3.8 : 4.5);
      const drawAl = f.al * headAlphaScale;
      if (gpuActive) {
        const fc = parseCol(f.col);
        gpu.batch.push(f.x, f.y, d, fc.r, fc.g, fc.b, drawAl, f.trail ? 2 : 1);
      } else {
        ctx.globalAlpha = drawAl;
        ctx.drawImage(f.trail ? getStarSprite(f.col) : getGlowSprite(f.col), f.x - d * 0.5, f.y - d * 0.5, d, d);
      }
    }
    if (gpuActive) gpu.clearAndDraw(ctx, W, H, !isWhiteMode);
    for (let i = ashPts.length - 1; i >= 0; i--) {
      const a = ashPts[i]; a.age += dt;
      if (a.age >= a.life) { ashPts[i] = ashPts[ashPts.length - 1]; ashPts.pop(); continue; }
      a.y += a.vy * dt; a.x += Math.sin(t * 2.2 + a.ph) * 18 * dt;
      ctx.globalAlpha = Math.max(0, 1 - a.age / a.life) * 0.8;
      ctx.drawImage(goldSprite, a.x - 7, a.y - 7, 14, 14);
    }
    if (!isHiddenFinaleActive() && elapsed >= 294.0 && elapsed < 306.8) {
      const epAl = Math.min(1, (elapsed - 294.0) * 0.85) * Math.min(1, (306.8 - elapsed) * 0.72);
      ctx.save(); ctx.globalAlpha = epAl * 0.95;
      ctx.font = '600 ' + Math.round(Math.min(30, Math.max(18, W * 0.048))) + 'px Georgia, "Apple SD Gothic Neo", "Malgun Gothic", serif';
      ctx.textAlign = 'center';
      if (!isMobileDevice && getQuality() !== 'low') {
        ctx.shadowColor = 'rgba(253, 230, 138, 0.45)';
        ctx.shadowBlur = 16;
      } else {
        ctx.fillStyle = 'rgba(253, 230, 138, 0.35)';
        ctx.fillText('Merry Christmas', W * 0.5, H * (W < H ? 0.34 : 0.35) + 1.5);
      }
      ctx.fillStyle = '#fef9ea';
      ctx.fillText('Merry Christmas', W * 0.5, H * (W < H ? 0.34 : 0.35));
      ctx.restore();
    }

    if (activeFwMsg) {
      const m = activeFwMsg;
      m.age += dt;
      if (m.age >= m.life) {
        activeFwMsg = null;
      } else {
        const enterDur = 0.92;
        const enterT = Math.min(1, Math.max(0, m.age / enterDur));
        const easeOutExpo = enterT >= 1 ? 1 : (1 - Math.pow(2, -10 * enterT));
        const exitDur = Math.max(1.5, m.life - m.holdEnd);
        const exitT = m.age > m.holdEnd ? Math.min(1, (m.age - m.holdEnd) / exitDur) : 0;
        const exitEase = 0.5 - 0.5 * Math.cos(Math.PI * exitT);
        const fadeIn = Math.min(1, easeOutExpo * 1.15);
        const tailFade = exitT > 0.78 ? Math.max(0, 1 - (exitT - 0.78) / 0.22) : 1;
        const msgAl = fadeIn * tailFade;
        const glowAl = fadeIn * Math.pow(Math.max(0, 1 - exitEase), 1.4);

        const spanW = Math.max(m.measuredMaxW || (m.cw * 0.6), m.fontSize * 3.2);
        const halfW = spanW * 0.56 + 22;
        const dissolveFeather = Math.max(58, spanW * 0.30);

        const dissolveFrontX = (halfW + dissolveFeather * 0.85) - exitEase * (halfW * 2 + dissolveFeather * 1.95);

        if (exitT > 0.02 && exitT < 0.94 && !reduceMotion) {
          const bucket = Math.floor(exitT * 10);
          if (bucket !== m.exitSparkBucket) {
            m.exitSparkBucket = bucket;
            const sparkCount = isMobileDevice ? 3 : 5;
            for (let k = 0; k < sparkCount && cursorDust.length < 240; k++) {
              cursorDust.push({
                x: m.cx + dissolveFrontX + (Math.random() - 0.5) * 26,
                y: m.cy + (Math.random() - 0.5) * m.ch * 0.58,
                vx: -12 - Math.random() * 24,
                vy: -14 - Math.random() * 26,
                al: 0.86,
                sz: 1.9 + Math.random() * 2.1,
                col: k % 2 === 0 ? '#fffbeb' : m.col
              });
            }
          }
        }

        const breathY = reduceMotion ? 0 : Math.sin(m.age * 1.65) * 1.8 * (1 - exitEase * 0.75);
        const riseY = reduceMotion ? 0 : ((1 - easeOutExpo) * 14 - exitEase * 12 + breathY);
        const scaleP = reduceMotion ? 1 : (0.965 + easeOutExpo * 0.035 + exitEase * 0.015);

        if (msgAl > 0.006 && textFxCtx) {
          ctx.save();

          const atmoRx = Math.min(W * 0.54, spanW * 0.88 + 110) * (1 - exitEase * 0.10);
          const atmoRy = Math.max(76, m.ch * 1.25 + 36) * (1 - exitEase * 0.10);
          ctx.save();
          ctx.translate(m.cx, m.cy + riseY);
          ctx.scale(1, atmoRy / Math.max(1, atmoRx));
          const vg = ctx.createRadialGradient(0, 0, atmoRx * 0.08, 0, 0, atmoRx);
          if (isWhiteMode) {
            vg.addColorStop(0, `rgba(255,253,246,${(0.54 * glowAl).toFixed(3)})`);
            vg.addColorStop(0.45, `rgba(255,253,246,${(0.22 * glowAl).toFixed(3)})`);
            vg.addColorStop(1, 'rgba(255,253,246,0)');
          } else {
            vg.addColorStop(0, `rgba(4,8,22,${(0.46 * glowAl).toFixed(3)})`);
            vg.addColorStop(0.42, `rgba(5,10,26,${(0.24 * glowAl).toFixed(3)})`);
            vg.addColorStop(0.75, `rgba(5,10,26,${(0.08 * glowAl).toFixed(3)})`);
            vg.addColorStop(1, 'rgba(5,10,26,0)');
          }
          ctx.fillStyle = vg;
          ctx.beginPath(); ctx.arc(0, 0, atmoRx, 0, Math.PI * 2); ctx.fill();
          ctx.restore();

          if (!isWhiteMode && glowAl > 0.01) {
            const nebScale = 1 - exitEase * 0.24;
            const nebRx = Math.min(W * 0.44, spanW * 0.72 + 72) * nebScale;
            const nebRy = Math.max(48, m.ch * 0.78 + 20) * nebScale;
            ctx.save();
            ctx.translate(m.cx, m.cy + riseY);
            ctx.scale(1, nebRy / Math.max(1, nebRx));
            ctx.globalAlpha = glowAl * (0.16 + Math.sin(m.age * 2.1) * 0.02);
            const ng = ctx.createRadialGradient(0, 0, 0, 0, 0, nebRx);
            ng.addColorStop(0, m.col);
            ng.addColorStop(0.55, m.col);
            ng.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = ng;
            ctx.beginPath(); ctx.arc(0, 0, nebRx, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
          }

          const padX = 56, padY = 40;
          const fxW = Math.ceil(m.cw + padX * 2);
          const fxH = Math.ceil(m.ch + padY * 2);
          if (textFxCanvas.width !== fxW || textFxCanvas.height !== fxH) {
            textFxCanvas.width = fxW;
            textFxCanvas.height = fxH;
          }
          const fx = textFxCtx;
          fx.setTransform(1, 0, 0, 1, 0, 0);
          fx.globalCompositeOperation = 'source-over';
          fx.globalAlpha = 1;
          fx.clearRect(0, 0, fxW, fxH);
          fx.font = m.fontSpec;
          fx.textAlign = 'center';
          fx.textBaseline = 'middle';

          const coreColTop = isWhiteMode ? m.col : '#fffef8';
          const coreColBot = isWhiteMode ? m.col : (m.singleLine ? '#f8dfa0' : '#f3e6cb');
          const vGrad = fx.createLinearGradient(0, fxH * 0.5 - m.ch * 0.42, 0, fxH * 0.5 + m.ch * 0.42);
          vGrad.addColorStop(0, coreColTop);
          vGrad.addColorStop(0.62, isWhiteMode ? m.col : '#fff8e7');
          vGrad.addColorStop(1, coreColBot);

          if (!isMobileDevice && getQuality() !== 'low') {
            fx.shadowColor = isWhiteMode ? 'rgba(255,255,255,0.92)' : 'rgba(2, 6, 20, 0.85)';
            fx.shadowBlur = isWhiteMode ? 12 : 20;
            fx.shadowOffsetY = 2;
          }
          fx.fillStyle = vGrad;
          m.lines.forEach((ln, li) => {
            fillTrackedLine(fx, ln, fxW * 0.5, padY + m.lineYs[li], m.letterSpacing || 0);
          });
          fx.shadowBlur = 0;
          fx.shadowOffsetY = 0;

          const sweepDur = 0.95;
          const sweepRaw = Math.min(1, m.age / sweepDur);
          const sweepEase = 1 - Math.pow(1 - sweepRaw, 3);
          if (sweepRaw < 0.995) {
            const enterFeather = Math.max(48, spanW * 0.26);
            const enterPos = fxW * 0.5 - halfW - enterFeather + sweepEase * (halfW * 2 + enterFeather * 2.2);
            const em = fx.createLinearGradient(enterPos - enterFeather, 0, enterPos + enterFeather, 0);
            em.addColorStop(0, 'rgba(0,0,0,1)');
            em.addColorStop(1, 'rgba(0,0,0,0)');
            fx.globalCompositeOperation = 'destination-in';
            fx.fillStyle = em;
            fx.fillRect(0, 0, fxW, fxH);
          }

          if (exitT > 0.001) {
            const frontCanvasX = fxW * 0.5 + dissolveFrontX;
            const maskLeft = frontCanvasX - dissolveFeather * 0.58;
            const maskRight = frontCanvasX + dissolveFeather * 0.58;

            if (!isWhiteMode) {
              fx.globalCompositeOperation = 'source-atop';
              const cg = fx.createLinearGradient(maskLeft, 0, maskRight, 0);
              cg.addColorStop(0, 'rgba(255,250,224,0)');
              cg.addColorStop(0.42, 'rgba(255,251,235,0.92)');
              cg.addColorStop(0.68, 'rgba(251,191,36,0.75)');
              cg.addColorStop(1, 'rgba(217,119,6,0)');
              fx.fillStyle = cg;
              fx.fillRect(0, 0, fxW, fxH);
            }

            fx.globalCompositeOperation = 'destination-in';
            const dm = fx.createLinearGradient(maskLeft, 0, maskRight, 0);
            dm.addColorStop(0, 'rgba(0,0,0,1)');
            dm.addColorStop(0.50, 'rgba(0,0,0,0.46)');
            dm.addColorStop(1, 'rgba(0,0,0,0)');
            fx.fillStyle = dm;
            fx.fillRect(0, 0, fxW, fxH);
          }

          ctx.translate(m.cx, m.cy + riseY);
          ctx.scale(scaleP, scaleP);
          ctx.globalAlpha = msgAl;
          if (!isMobileDevice && exitT > 0.05 && getQuality() !== 'low') {
            ctx.filter = `blur(${(exitEase * 1.6).toFixed(2)}px)`;
          }
          ctx.drawImage(textFxCanvas, -fxW * 0.5, -fxH * 0.5);
          ctx.filter = 'none';

          if (!isWhiteMode && exitT > 0.02 && exitT < 0.96) {
            ctx.save();
            ctx.globalCompositeOperation = 'screen';
            const ribbonAl = Math.sin(exitT * Math.PI) * 0.52;
            const ribW = Math.max(46, dissolveFeather * 0.72);
            const rg = ctx.createLinearGradient(dissolveFrontX - ribW, 0, dissolveFrontX + ribW, 0);
            rg.addColorStop(0, 'rgba(255,255,255,0)');
            rg.addColorStop(0.48, `rgba(255,251,235,${ribbonAl.toFixed(3)})`);
            rg.addColorStop(0.68, `rgba(253,224,71,${(ribbonAl * 0.65).toFixed(3)})`);
            rg.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = rg;
            ctx.fillRect(dissolveFrontX - ribW, -m.ch * 0.46, ribW * 2, m.ch * 0.92);
            ctx.restore();
          }
          ctx.restore();
        }
      }
    }
    for (let i = textFwPts.length - 1; i >= 0; i--) {
      const tp = textFwPts[i]; tp.age += dt;
      if (tp.age < 0) continue;
      if (tp.age >= tp.life) { textFwPts.splice(i, 1); continue; }
      const _sStart = tp.scatterStart || tp.holdEnd || 3.6;
      if (tp.age < 0.78) {
        tp.x += (tp.tx - tp.x) * Math.min(1, dt * 7.8);
        tp.y += (tp.ty - tp.y) * Math.min(1, dt * 7.8);
      } else if (tp.age > _sStart) {
        tp.vy -= 18 * dt;
        tp.x += (tp.vx * 0.55 + Math.sin(t * 2.4 + tp.phase) * 14) * dt;
        tp.y += tp.vy * dt;
      }
      const scatterDur = Math.max(0.85, tp.life - _sStart);
      const scatterT = tp.age > _sStart ? Math.min(1, (tp.age - _sStart) / scatterDur) : 0;
      const appearT = Math.min(1, tp.age / 0.28);

      const crestBoost = scatterT > 0 && scatterT < 0.25 ? (1 + (1 - scatterT / 0.25) * 0.85) : 1.0;
      const alpha = (tp.age > _sStart ? Math.pow(1 - scatterT, 1.45) : 1.0) * appearT * 0.52 * crestBoost;
      if (alpha <= 0.008) continue;
      const flicker = 0.62 + Math.sin(t * 15 + tp.phase) * 0.38;
      const s = (tp.sz || 1) * (0.65 + 0.35 * (1 - scatterT)) * (scatterT > 0 && scatterT < 0.22 ? 1.25 : 1.0);
      ctx.globalAlpha = Math.min(1, alpha * flicker * 0.26);
      ctx.drawImage(getStarSprite(tp.col), tp.x - 5.2 * s, tp.y - 5.2 * s, 10.4 * s, 10.4 * s);
      ctx.globalAlpha = Math.min(1, alpha * flicker * 0.78);
      ctx.drawImage(getStarSprite('#fffdf5'), tp.x - 2.1 * s, tp.y - 2.1 * s, 4.2 * s, 4.2 * s);
    }
    ctx.globalAlpha = 1;
    if (finaleTimer > 0) drawPureConstellations(getFinaleDuration() - finaleTimer, t);

    if (finaleRimAlpha > 0.02) {
      ctx.save();

      ctx.globalAlpha = finaleRimAlpha * (reduceMotion ? 0.16 : 0.34);
      const rg = ctx.createLinearGradient(0, H * 0.62, 0, H);
      rg.addColorStop(0, 'rgba(0,0,0,0)');
      rg.addColorStop(0.55, finaleRimCol);
      rg.addColorStop(1, 'rgba(15,23,42,0.35)');
      ctx.fillStyle = rg; ctx.fillRect(0, H * 0.62, W, H * 0.38);

      ctx.globalAlpha = finaleRimAlpha * (reduceMotion ? 0.08 : 0.22);
      const hz = ctx.createLinearGradient(0, H * 0.67, 0, H * 0.72);
      hz.addColorStop(0, 'rgba(0,0,0,0)'); hz.addColorStop(0.5, finaleRimCol); hz.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = hz; ctx.fillRect(0, H * 0.67, W, H * 0.05);
      if (finaleRimAlpha > 0.12 && !isWhiteMode) {
        ctx.globalAlpha = (finaleRimAlpha - 0.12) * 0.19;
        const sg = ctx.createLinearGradient(0, 0, 0, H * 0.56);
        sg.addColorStop(0, finaleRimCol); sg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = sg; ctx.fillRect(0, 0, W, H * 0.56);
      }
      ctx.restore();
    }
    if (finaleBloomFlash > 0.02) {
      const msgDim = activeFwMsg ? 0.45 : 1.0;
      ctx.save(); ctx.globalAlpha = finaleBloomFlash * msgDim * (reduceMotion ? 0.08 : (W < 640 ? 0.16 : 0.24));
      ctx.fillStyle = '#fffbeb'; ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    const pingTargets = [];
    const gIdx = gifts.length > 0 ? (Math.abs(Math.floor(t * 0.35)) % gifts.length) : -1;
    const gRef = gIdx >= 0 ? gifts[gIdx] : null;
    if (shapeIdx !== 3 && gRef && Number.isFinite(gRef.sx) && Number.isFinite(gRef.sy)) pingTargets.push({ x: gRef.sx + 14, y: gRef.sy + 8 });
    if (trainHit.r > 0) pingTargets.push({ x: trainHit.x, y: trainHit.y });
    if (shapeIdx >= 4 && secretPropHit.r > 0) pingTargets.push({ x: secretPropHit.x, y: secretPropHit.y });
    const pingPulse = Math.max(0, Math.sin(t * 2.2) - 0.65) * 2.8;
    if (pingPulse > 0.05 && pingTargets.length > 0 && finaleTimer <= 0) {
      const ptg = pingTargets[Math.floor(t * 0.35) % pingTargets.length];
      if (ptg.x > 0) {
        ctx.save(); ctx.globalAlpha = Math.min(0.85, pingPulse);
        ctx.drawImage(getStarSprite('#fde68a'), ptg.x - 16 * pingPulse, ptg.y - 16 * pingPulse, 32 * pingPulse, 32 * pingPulse);
        ctx.restore();
      }
    }

    for (let i = landedGifts.length - 1; i >= 0; i--) {
      const lg = landedGifts[i]; lg.life -= dt;
      if (lg.life <= 0) { landedGifts.splice(i, 1); continue; }
      const al = Math.min(1, lg.life / 1.5);
      ctx.save(); ctx.globalAlpha = al;
      ctx.drawImage(goldSprite, lg.x - 16, lg.y - 16, 32, 32);
      ctx.fillStyle = lg.col; ctx.fillRect(lg.x - 6, lg.y - 6, 12, 10);
      ctx.fillStyle = '#fde047'; ctx.fillRect(lg.x - 1.5, lg.y - 6, 3, 10); ctx.fillRect(lg.x - 6, lg.y - 2.5, 12, 3);
      ctx.restore();
    }
    if (cam3DActive && camViewIdx === 1) {
      ctx.save();
      for (let i = 0; i < olafHeadSnow.length; i++) {
        const sf = olafHeadSnow[i];
        sf.y += sf.vy * dt; sf.x += (sf.vx + Math.sin(t * 1.4 + sf.ph) * 0.015) * dt;
        if (sf.y > 0.78) { sf.y = -0.04; sf.x = Math.random(); }
        if (sf.x < 0) sf.x += 1; else if (sf.x > 1) sf.x -= 1;
        const sx = sf.x * W, sy = sf.y * H;
        const fade = Math.max(0, (1 - sf.y / 0.82));
        ctx.globalAlpha = fade * 0.24;
        ctx.fillStyle = '#e0f2fe';
        ctx.beginPath(); ctx.arc(sx, sy, sf.r * 1.75, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = fade * 0.62;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(sx, sy, sf.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    } else if (cam3DActive && camViewIdx === 2) {
      ctx.save();
      const dustBoost = finaleTimer > 0 ? 1.4 : 1.0;
      for (let i = 0; i < sleighWindDust.length; i++) {
        const wd = sleighWindDust[i];
        wd.y += wd.spd * dt * dustBoost;
        if (wd.y > 1.05) { wd.y = -0.05; wd.xOff = 0.03 + Math.random() * 0.24; }
        const sx = wd.side < 0 ? wd.xOff * W : (1 - wd.xOff) * W;
        const sy = wd.y * H;
        ctx.globalAlpha = (0.28 + Math.sin(t * 4 + wd.ph) * 0.12) * Math.min(1.2, dustBoost);
        ctx.strokeStyle = i % 3 === 0 ? '#e0f2fe' : '#fde047';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - wd.side * 4, sy - wd.len); ctx.stroke();
      }
      ctx.restore();
    }
    drawSnowGlobeOverlay(dt);
    if (frameWorkStart > 0) {
      lastFrameWorkMs = performance.now() - frameWorkStart;
      if (qualityPreference === 'auto' && !document.hidden) {
        qualityFrameCount++;
        if (lastFrameWorkMs > 18) qualitySlowFrames++;
        else if (lastFrameWorkMs < 8) qualityFastFrames++;
        if (qualityFrameCount >= 120) {
          const previous = autoQuality;
          const decide = window.__XMAS_GPU_FX__?.decideAutoQuality;
          const slowRatio = qualitySlowFrames / qualityFrameCount;
          const fastRatio = qualityFastFrames / qualityFrameCount;
          if (decide) {
            autoQuality = decide(autoQuality, slowRatio, fastRatio, isMobileDevice);
          } else {
            if (slowRatio > 0.42) autoQuality = autoQuality === 'high' ? 'balanced' : 'low';
            else if (fastRatio > 0.80 && autoQuality === 'low') autoQuality = 'balanced';
          }
          if (previous !== autoQuality) resize();
          qualityFrameCount = qualitySlowFrames = qualityFastFrames = 0;
        }
      }
    }
    } finally {
      if (!document.hidden) renderLoopId = requestAnimationFrame(loop);
    }
  }
  worldScope.on(window, 'pointerdown', () => { if (finaleTimer > 0 && (getFinaleDuration() - finaleTimer) <= 5.0) isUserInteractingOpening = true; }, { passive: true });
  worldScope.on(document, 'visibilitychange', () => {
    if (document.hidden) {
      clearHanabiTimers();
      if (renderLoopId) cancelAnimationFrame(renderLoopId);
      renderLoopId = 0;
      if (audioCtx && audioCtx.state === 'running') audioCtx.suspend().catch(() => {});
    } else {
      lastTime = performance.now();
      syncFinaleTimerFromEpoch();
      if (audioUnlocked && audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      updateClock();
      if (!renderLoopId) renderLoopId = requestAnimationFrame(loop);
    }
  });
  worldScope.on(window, 'keydown', e => {
    if (e.key === 'Escape') { _r9Panel.toggleOpen(false); closeAllModals(); closePublicLetter(); const rp = document.getElementById('room-panel'); if (rp?.classList.contains('open')) { rp.classList.remove('open'); const rpill = document.getElementById('room-pill'); rpill?.setAttribute('aria-expanded', 'false'); rpill?.focus(); } }
  });
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) {
      clearHanabiTimers();
      if (renderLoopId) { cancelAnimationFrame(renderLoopId); renderLoopId = 0; }
      worldScope.dispose();
    }
  });

  const devPreviewEnabled = (() => {
    try {
      const h = location.hostname;
      if (h === 'localhost' || h === '127.0.0.1') return true;
      return new URLSearchParams(location.search).get('preview') === '1';
    } catch (_) { return false; }
  })();
  let devPreviewSyncActive = null;
  if (devPreviewEnabled) {
    const wrap = document.createElement('div');
    wrap.className = 'dev-preview-wrap';
    wrap.setAttribute('aria-label', '개발 미리보기 전환기');
    const stopAll = ev => ev.stopPropagation();
    wrap.addEventListener('pointerdown', stopAll);
    wrap.addEventListener('wheel', stopAll, { passive: true });
    wrap.addEventListener('click', stopAll);

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'dev-preview-toggle';
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.textContent = '미리보기';

    const panel = document.createElement('div');
    panel.className = 'dev-preview-panel';
    panel.hidden = true;

    const shapeBtns = [];
    const addSection = (label, items) => {
      const lbl = document.createElement('div');
      lbl.className = 'dev-preview-sec-label';
      lbl.textContent = label;
      const grid = document.createElement('div');
      grid.className = 'dev-preview-grid';
      items.forEach(item => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'dev-preview-btn';
        b.textContent = item.label;
        b.addEventListener('click', item.onClick);
        if (typeof item.shapeIdx === 'number') {
          b.dataset.shapeIdx = String(item.shapeIdx);
          shapeBtns.push(b);
        }
        grid.appendChild(b);
      });
      panel.appendChild(lbl);
      panel.appendChild(grid);
    };

    const jumpShape = idx => {
      shapeIdx = idx;
      applyTreeShape(shapeIdx);
      setBtnVal('btn-tree', getShapeLabel(shapeIdx));
      if (devPreviewSyncActive) devPreviewSyncActive();
    };

    addSection('기본 트리', [
      { label: '전나무', shapeIdx: 0, onClick: () => jumpShape(0) },
      { label: '6단', shapeIdx: 1, onClick: () => jumpShape(1) },
      { label: '은하수', shapeIdx: 2, onClick: () => jumpShape(2) },
      { label: '하트', shapeIdx: 3, onClick: () => jumpShape(3) },
      { label: '회전목마', shapeIdx: CAROUSEL_SHAPE_IDX, onClick: () => jumpShape(CAROUSEL_SHAPE_IDX) }
    ]);

    addSection('비밀 트리', [
      { label: '대연회장', shapeIdx: 4, onClick: () => jumpShape(4) },
      { label: '모아이', shapeIdx: 5, onClick: () => jumpShape(5) },
      { label: '우쿨렐레', shapeIdx: 6, onClick: () => jumpShape(6) },
      { label: '노루', shapeIdx: 7, onClick: () => jumpShape(7) },
      { label: '꿀벌', shapeIdx: 8, onClick: () => jumpShape(8) },
      { label: '아아', shapeIdx: 9, onClick: () => jumpShape(9) },
      { label: '럭키세븐', shapeIdx: 10, onClick: () => jumpShape(10) },
      { label: 'LP', shapeIdx: 11, onClick: () => jumpShape(11) }
    ]);

    const spinBtn = document.createElement('button');
    spinBtn.type = 'button';
    spinBtn.className = 'dev-preview-btn';
    spinBtn.textContent = '회전';

    const themeBtn = document.createElement('button');
    themeBtn.type = 'button';
    themeBtn.className = 'dev-preview-btn';
    themeBtn.textContent = '야간/화이트';

    const frontBtn = document.createElement('button');
    frontBtn.type = 'button';
    frontBtn.className = 'dev-preview-btn';
    frontBtn.textContent = '정면 고정';

    const finaleTestBtn = document.createElement('button');
    finaleTestBtn.type = 'button';
    finaleTestBtn.className = 'dev-preview-btn';
    finaleTestBtn.textContent = '피날레';

    const act3TestBtn = document.createElement('button');
    act3TestBtn.type = 'button';
    act3TestBtn.className = 'dev-preview-btn';
    act3TestBtn.textContent = '3막 소원';

    const curtainTestBtn = document.createElement('button');
    curtainTestBtn.type = 'button';
    curtainTestBtn.className = 'dev-preview-btn';
    curtainTestBtn.textContent = '커튼콜';

    const ctrlLbl = document.createElement('div');
    ctrlLbl.className = 'dev-preview-sec-label';
    ctrlLbl.textContent = '빠른 동작';
    const ctrlGrid = document.createElement('div');
    ctrlGrid.className = 'dev-preview-grid';
    ctrlGrid.append(frontBtn, spinBtn, themeBtn, finaleTestBtn, act3TestBtn, curtainTestBtn);
    panel.append(ctrlLbl, ctrlGrid);

    devPreviewSyncActive = () => {
      shapeBtns.forEach(b => b.classList.toggle('active', Number(b.dataset.shapeIdx) === shapeIdx));
      spinBtn.classList.toggle('active', Math.abs(velY) > 0.05);
      themeBtn.classList.toggle('active', isWhiteMode);
      finaleTestBtn.classList.toggle('active', finaleTimer > 0);
    };

    frontBtn.addEventListener('click', () => {
      rotY = 0; velY = 0;
      devPreviewSyncActive();
    });
    spinBtn.addEventListener('click', () => {
      velY = Math.abs(velY) > 0.05 ? 0 : 0.45;
      devPreviewSyncActive();
    });
    themeBtn.addEventListener('click', () => {
      autoDayNight = false;
      setThemeMode(!isWhiteMode);
      devPreviewSyncActive();
    });
    finaleTestBtn.addEventListener('click', () => {
      if (finaleTimer > 0) stopGrandFinale(true);
      else triggerGrandFinale(false);
      devPreviewSyncActive();
    });
    act3TestBtn.addEventListener('click', () => {
      jumpFinaleTo(120);
      devPreviewSyncActive();
    });
    curtainTestBtn.addEventListener('click', () => {
      jumpFinaleTo(292);
      devPreviewSyncActive();
    });

    const setOpen = open => {
      panel.hidden = !open;
      toggleBtn.setAttribute('aria-expanded', String(open));
      if (open) devPreviewSyncActive();
    };
    toggleBtn.addEventListener('click', () => setOpen(panel.hidden));
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) setOpen(false); });

    wrap.append(toggleBtn, panel);
    document.body.appendChild(wrap);
    devPreviewSyncActive();
  }

  if (window.parent && window.parent !== window) {
    const currentOrigin = (window.location.origin && window.location.origin !== 'null') ? window.location.origin : '';
    const notifyStudioPreviewReady = () => {
      if (!currentOrigin) return;
      try {
        window.parent.postMessage({ type: 'studio-preview-ready' }, currentOrigin);
      } catch (_) {}
    };
    window.addEventListener('message', e => {
      const sameOrigin = Boolean(currentOrigin) && e.origin === currentOrigin && e.source === window.parent;
      if (!sameOrigin || !e.data || typeof e.data !== 'object') return;
      if (e.data.type === 'studio-preview-ping') {
        notifyStudioPreviewReady();
      } else if (e.data.type === 'studio-preview-shape') {
        const idx = Number(e.data.shapeIdx);
        const allPreview = [...baseShapes, ...secretShapes];
        const valid = Number.isInteger(idx) && ((idx >= 0 && idx < allPreview.length) || idx === CAROUSEL_SHAPE_IDX);
        if (!valid) return;
        shapeIdx = idx;
        applyTreeShape(shapeIdx);
        if (e.data.front !== false) { rotY = 0; velY = 0; }
        else if (e.data.spin) { velY = 0.45; }
        setBtnVal('btn-tree', getShapeLabel(shapeIdx));
        if (devPreviewSyncActive) devPreviewSyncActive();
      } else if (e.data.type === 'studio-preview-rotate') {
        if (e.data.front) { rotY = 0; velY = 0; }
        else if (typeof e.data.velY === 'number') { velY = Math.max(-2, Math.min(2, e.data.velY)); }
        if (devPreviewSyncActive) devPreviewSyncActive();
      }
    });
    window.addEventListener('load', notifyStudioPreviewReady, { once: true });
    updateClock();
    if (!document.hidden) renderLoopId = requestAnimationFrame(loop);
    notifyStudioPreviewReady();
  } else {
    updateClock();
    if (!document.hidden) renderLoopId = requestAnimationFrame(loop);
  }
})();