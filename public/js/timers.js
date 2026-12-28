// Cooking timers. Several can run at once, and they keep going (and stay on screen)
// while moving between steps and pages, or after a reload.
import { esc, promptDialog, toast } from './ui.js';
import { icon } from './icons.js';
import { clockTime, spokenTime, stepTimes } from './lib/step-times.js';

const KEY = 'rb-timers';
const RING_SECONDS = 120; // then it goes quiet, but stays on screen
let timers = []; // { id, label, total, end } or, when paused, { ..., left }
let box = null;
let tick = null;
let audio = null;
let nextBeep = 0;
let wakeLock = null;

const now = () => Date.now() / 1000;
const leftOf = (t) => (t.left != null ? t.left : t.end - now());
const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(timers)); } catch { /* private browsing */ } };

// Browsers only allow sound after a tap, so this is called when a timer is started.
function wakeSound() {
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state !== 'running') audio.resume().catch(() => {});
  } catch { /* no sound on this device */ }
}
function beep() {
  navigator.vibrate?.([300, 150, 300]);
  if (!audio) return;
  for (let i = 0; i < 3; i++) {
    const at = audio.currentTime + i * 0.28;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.5, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.22);
  }
}

// A phone that goes to sleep can't ring, so the screen stays on while a timer runs.
let asking = false;
async function keepAwake() {
  const want = timers.some((t) => t.left == null && leftOf(t) > -RING_SECONDS) && document.visibilityState === 'visible';
  if (!want) { wakeLock?.release().catch(() => {}); wakeLock = null; return; }
  if (wakeLock && !wakeLock.released) return;
  if (asking) return;
  asking = true;
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
  asking = false;
}
document.addEventListener('visibilitychange', keepAwake);

function update() {
  let ringing = false;
  for (const t of timers) {
    const el = box?.querySelector(`[data-t="${t.id}"]`);
    if (!el) continue;
    const left = leftOf(t);
    const done = left <= 0;
    if (done && left > -RING_SECONDS) ringing = true;
    const text = done ? 'Time’s up' : clockTime(left);
    const show = el.querySelector('.time');
    if (show.textContent !== text) show.textContent = text;
    if (el.classList.contains('done') !== done) {
      el.classList.toggle('done', done);
      el.querySelector('[data-pause]').hidden = done;
      if (done) box.querySelector('[role=alert]').textContent = `Time's up: ${t.label}`;
    }
  }
  if (ringing && now() >= nextBeep) { nextBeep = now() + 2; beep(); }
}

function draw() {
  save();
  if (!timers.length) {
    box?.remove();
    box = null;
    clearInterval(tick);
    tick = null;
    document.body.classList.remove('has-timers');
    document.documentElement.style.removeProperty('--timers-h');
    keepAwake();
    return;
  }
  if (!box) {
    box = document.createElement('div');
    box.className = 'timers no-print';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Timers');
    document.body.append(box);
  }
  box.innerHTML = `<span class="sr-only" role="alert"></span>${timers.map((t) => `
    <div class="timer" data-t="${t.id}">
      <span class="what"><span class="time"></span><span class="label">${esc(t.label)}</span></span>
      <button type="button" class="btn small" data-more aria-label="Add one minute">+1 min</button>
      <button type="button" class="btn small" data-pause>${t.left != null ? 'Resume' : 'Pause'}</button>
      <button type="button" class="btn small" data-stop aria-label="Stop timer: ${esc(t.label)}">${icon('x')}</button>
    </div>`).join('')}`;
  box.querySelectorAll('.timer').forEach((el) => {
    const t = timers.find((x) => x.id === Number(el.dataset.t));
    el.querySelector('[data-stop]').onclick = () => { timers = timers.filter((x) => x !== t); draw(); };
    el.querySelector('[data-pause]').onclick = () => {
      wakeSound();
      if (t.left != null) { t.end = now() + t.left; delete t.left; } else t.left = Math.max(1, leftOf(t));
      draw();
    };
    el.querySelector('[data-more]').onclick = () => {
      wakeSound();
      if (t.left != null) t.left += 60; else t.end = Math.max(t.end, now()) + 60;
      draw();
    };
  });
  document.body.classList.add('has-timers');
  tick ||= setInterval(update, 250);
  update();
  document.documentElement.style.setProperty('--timers-h', `${box.offsetHeight}px`);
  keepAwake();
}

export function startTimer(seconds, label) {
  if (timers.length >= 8) { toast('You can run 8 timers at a time.', { error: true }); return; }
  wakeSound();
  timers.push({ id: Math.max(0, ...timers.map((t) => t.id)) + 1, label, total: seconds, end: now() + seconds });
  draw();
}

/** Seconds from what someone typed: "10", "1:30", "1 hr 15 min". */
export function readTime(text) {
  const t = text.trim();
  const clock = t.match(/^(?:(\d+):)?(\d+):(\d{2})$/);
  if (clock) return (Number(clock[1] || 0) * 60 + Number(clock[2])) * 60 + Number(clock[3]);
  return stepTimes(/^[\d\s./½¼¾]+$/.test(t) ? `${t} minutes` : t)[0]?.seconds || null;
}

export async function askTimer(label = '') {
  wakeSound();
  const answer = await promptDialog({ title: 'Set a timer', label: 'How long? Minutes, or something like 1 hr 15 min', value: '10', confirm: 'Start' });
  if (answer == null) return;
  const seconds = readTime(answer);
  if (!seconds) { toast('Please type a time, like 10 or 1 hr 15 min.', { error: true }); return; }
  startTimer(seconds, label ? `${label} · ${spokenTime(seconds)}` : `${spokenTime(seconds)} timer`);
}

// Pick up timers that were running before a reload.
try { timers = JSON.parse(sessionStorage.getItem(KEY)) || []; } catch { timers = []; }
if (timers.length) {
  draw();
  document.addEventListener('pointerdown', wakeSound, { once: true });
}
