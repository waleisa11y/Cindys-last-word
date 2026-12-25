// Cindy's Last Word (was Dot Collector): sign-in, password reset (CG-06), word entry (CG-07), Dots collected (CG-08),
// CG-17 (December 15, 2026) renamed what Cindy hears: Enter word is Mix your own (the field is
// still Enter word), Random word is Words on tap, Walei's pick is Top shelf words, Unfinished
// words is Open tab, Dots collected is Word cellar, Rules is House rules and Mute sounds is
// Sounds. Comments below may use the old names.
// CG-34 (December 16, 2026): the 8-cell puzzle was dropped. The game plays the sliding puzzle
// and the top shelf words, its own bank (top-shelf), and there is no Puzzle choice anywhere.
// Random word, Walei's pick and Unfinished words (CG-10), sounds, the Mute sounds button
// and milestones (CG-12), the Rules screen (CG-15), and the home screen and the menu on
// every signed-in screen (CG-25), and the Menu button that stays at the top (CG-21).
// Only the project address and the publishable key belong here. Never a secret key.
'use strict';

const SUPABASE_URL = 'https://jaaznpwocdinavygmmfq.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_98yNjIQzdnynMaxU_sthmg_IyWLvcQS';
const MIN_PASSWORD_LENGTH = 8;

// Read the address before the library tidies it: a reset link arrives with
// type=recovery, and an expired link arrives with an error.
const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
const arrivedFromResetLink = hashParams.get('type') === 'recovery';
const linkErrorCode = hashParams.get('error_code') || hashParams.get('error');

const client = supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,      // stay signed in between visits
    autoRefreshToken: true,
    detectSessionInUrl: true,  // picks up the reset link
    flowType: 'implicit',      // reset links work even if opened in another browser
  },
});

const $ = (id) => document.getElementById(id);
const screens = ['signin-screen', 'reset-screen', 'newpass-screen', 'welcome-screen', 'play-screen',
  'unfinished-screen', 'dots-screen', 'stats-screen', 'rules-screen'];
const GAME_SCREENS = ['welcome-screen', 'play-screen', 'unfinished-screen', 'dots-screen', 'stats-screen', 'rules-screen'];
let currentScreen = null;
let busy = false;

// ---------- Screens and messages ----------

function showScreen(id, { focusHeading = true, focusTarget = null } = {}) {
  $('loading').hidden = true;
  for (const s of screens) $(s).hidden = s !== id;
  currentScreen = id;
  clearAnnouncement();
  // The menu (CG-25) shows on the signed-in screens only. It closes whenever a screen
  // opens, and the item for the screen now showing is marked as current.
  $('site-menu').hidden = $('menu-bar').hidden = !GAME_SCREENS.includes(id);
  setMenuOpen(false);
  closeNewWordDialog();
  dismissWelcomeDialog();
  updateMenuCurrent();
  showFooterLine(); // CG-35: the footer's first line follows the screen showing
  if (focusHeading || focusTarget) {
    // A short wait lets VoiceOver on iPhone catch up with the new screen before
    // focus moves, so it doesn't read a field from the screen that just closed.
    const target = focusTarget || $(id).querySelector('h2');
    setTimeout(() => { if (currentScreen === id) target.focus(); }, 300);
  }
}

// Assertive announcement: focus stays where it is. Clearing first and setting
// the text a moment later makes VoiceOver repeat a message that hasn't changed.
function showError(regionId, message, invalidFieldIds = []) {
  const region = $(regionId);
  region.textContent = '';
  for (const f of invalidFieldIds) $(f).setAttribute('aria-invalid', 'true');
  setTimeout(() => { region.textContent = message; }, 150);
}

function clearError(regionId) {
  $(regionId).textContent = '';
  document.querySelectorAll(`[aria-describedby~="${regionId}"]`)
    .forEach((el) => el.removeAttribute('aria-invalid'));
}

function showNote(id, message) {
  $(id).textContent = message;
  $(id).hidden = !message;
}

function friendlyError(error) {
  const code = error && (error.code || '');
  const msg = (error && error.message || '').toLowerCase();
  if (code === 'invalid_credentials' || msg.includes('invalid login')) {
    return "That email or password isn't right. Check both and try again.";
  }
  if (code === 'email_not_confirmed') {
    return "This account isn't confirmed yet, so it can't sign in. Ask Walei to confirm it.";
  }
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || msg.includes('rate limit')) {
    return 'Too many tries in a short time. Wait a few minutes, then try again.';
  }
  if (code === 'same_password') {
    return 'That is your current password. Choose a different one.';
  }
  if (code === 'weak_password') {
    return `That password is too easy to guess. Use at least ${MIN_PASSWORD_LENGTH} characters with a mix of letters and numbers.`;
  }
  if (msg.includes('fetch') || msg.includes('network') || msg.includes('load failed')) {
    return "Couldn't reach the game. Check your internet connection and try again.";
  }
  return 'Something went wrong. Try again in a moment.';
}

function firstName(user) {
  const name = user && user.user_metadata && user.user_metadata.first_name;
  return typeof name === 'string' && name.trim() ? name.trim() : '';
}

// focusGreeting: after sign-in, focus goes to the greeting, such as "Cheers, Cindy!",
// instead of the Home heading (Walei, December 17, 2026).
function showWelcome(user, note = '', focusHeading = true, focusGreeting = false) {
  // The heading is Home, like the menu item, and the greeting starts the paragraph
  // (Walei, December 10, 2026).
  const name = firstName(user);
  $('home-greeting').textContent = name ? `Cheers, ${name}! What are we pouring today?` : 'Cheers! What are we pouring today?';
  showNote('welcome-note', note);
  resetPlay();
  showScreen('welcome-screen', { focusHeading, focusTarget: focusGreeting ? $('home-intro') : null });
  loadContent().catch(() => {}); // House rules and the top shelf line, ready for later (CG-37)
}

// ---------- The welcome dialog (CG-29, Walei, December 22, 2026) ----------
// Opens on top of Home the first time a player signs in. Its text is welcome_text in
// game.content, so it isn't in these files. It counts as seen when she closes it, saved in
// Supabase for her account, so it doesn't open again on any device.

const welcomeDialog = $('welcome-dialog');
const WELCOME_WAIT_MS = 2000; // how long Home waits to learn whether the welcome is due
let welcomeClosedBy = 'close'; // close (the button or Escape), rules, or game

// True when this player hasn't seen the welcome. If that can't be told in time, Home opens as
// usual and the welcome waits for the next visit, so it never opens over something else.
async function welcomeDue() {
  if (typeof welcomeDialog.showModal !== 'function') return false; // very old browser
  const late = new Promise((resolve) => { setTimeout(() => resolve(null), WELCOME_WAIT_MS); });
  const c = await Promise.race([loadContent().catch(() => null), late]);
  return Boolean(c && c.welcome_text && c.welcome_seen === false);
}

// Home opens without moving focus, so focus moves once, to the dialog's heading.
function showHomeWithWelcome(user, note = '') {
  showWelcome(user, note, false);
  const name = firstName(user);
  $('welcome-dialog-heading').textContent = name ? `Welcome to the bar, ${name}!` : 'Welcome to the bar!';
  $('welcome-dialog-text').textContent = content.welcome_text;
  welcomeClosedBy = 'close';
  welcomeDialog.showModal();
  setTimeout(() => { if (welcomeDialog.open) $('welcome-dialog-heading').focus(); }, 300);
}

// The game closes it itself, such as when she is signed out: that doesn't count as seen.
function dismissWelcomeDialog() {
  if (!welcomeDialog.open) return;
  welcomeClosedBy = 'game';
  welcomeDialog.close();
}

// One more try if saving fails. If that fails too, she hears the welcome again next time.
async function saveWelcomeSeen() {
  if (content) content.welcome_seen = true;
  for (let tries = 0; tries < 2; tries += 1) {
    try {
      const { error } = await client.rpc('mark_welcome_seen');
      if (!error) return;
    } catch { /* no connection */ }
    await new Promise((resolve) => { setTimeout(resolve, 2000); });
  }
}

// When Safari on iPhone is slow to answer a double tap, VoiceOver sends the press again, and the
// second one can land on what is behind the dialog (logged on Walei's iPhone, December 22,
// 2026). So the dialog stays a moment after a press, and the second press lands on it instead.
// After such a doubled press VoiceOver may say "current" and not follow focus to the next
// heading. Longer waits, no wait and other kinds of button didn't change that.
let welcomeClosing = false;
function closeWelcome(by) {
  if (welcomeClosing) return;
  welcomeClosing = true;
  setTimeout(() => {
    welcomeClosing = false;
    if (!welcomeDialog.open) return;
    welcomeClosedBy = by;
    welcomeDialog.close();
  }, 150);
}
$('welcome-dialog-rules').addEventListener('click', () => closeWelcome('rules'));
$('welcome-dialog-close').addEventListener('click', () => closeWelcome('close'));

welcomeDialog.addEventListener('close', () => {
  if (welcomeClosedBy === 'game') return;
  saveWelcomeSeen();
  if (welcomeClosedBy === 'rules') {
    openRules();
    return;
  }
  setTimeout(() => { if (currentScreen === 'welcome-screen') $('home-intro').focus(); }, 300);
});

function showSignIn(note = '', focusHeading = true) {
  resetDots(); // never show one account's dots or hints to the next one
  resetContent(); // House rules show only to a signed-in player (CG-37)
  resetPlay();
  unf.sessions = [];
  clearError('signin-error');
  $('signin-password').value = '';
  showNote('signin-note', note);
  showScreen('signin-screen', { focusHeading });
}

// ---------- Show password buttons ----------

document.querySelectorAll('.toggle').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = $(btn.dataset.toggles);
    const show = btn.getAttribute('aria-pressed') !== 'true';
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(show));
  });
});

function hidePasswords() {
  document.querySelectorAll('.toggle').forEach((btn) => {
    $(btn.dataset.toggles).type = 'password';
    btn.setAttribute('aria-pressed', 'false');
  });
}

// Typing again clears the error.
[['signin-email', 'signin-error'], ['signin-password', 'signin-error'],
 ['reset-email', 'reset-error'], ['newpass-password', 'newpass-error']]
  .forEach(([field, region]) => $(field).addEventListener('input', () => clearError(region)));

// The sign-in forms have no submit button element since CG-39, and a form with two fields and
// no submit button may not send itself. So Done on the keyboard, or Enter, sends the form
// from any of its fields, and so does its button.
for (const id of ['signin-form', 'reset-form', 'newpass-form']) {
  $(id).addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.target.tagName !== 'INPUT') return;
    event.preventDefault();
    $(id).requestSubmit();
  });
}
document.querySelectorAll('[data-submits]').forEach((btn) => {
  btn.addEventListener('click', () => $(btn.dataset.submits).requestSubmit());
});

// ---------- Sign in ----------

$('signin-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  clearError('signin-error');
  const email = $('signin-email').value.trim();
  const password = $('signin-password').value;
  if (!email && !password) return showError('signin-error', 'Enter your email and password.', ['signin-email', 'signin-password']);
  if (!email) return showError('signin-error', 'Enter your email address.', ['signin-email']);
  if (!password) return showError('signin-error', 'Enter your password.', ['signin-password']);

  busy = true;
  try {
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) {
      const both = error.code === 'invalid_credentials' ? ['signin-email', 'signin-password'] : [];
      return showError('signin-error', friendlyError(error), both);
    }
    // VoiceOver on iPhone held its cursor on the password field when the keyboard closed
    // (Walei, December 17, 2026). So, as when the hint word is found: the field lets go of
    // focus, the game waits until the keyboard has finished closing and 2 more seconds,
    // and only then opens Home, which moves focus to the greeting. Signed in is said meanwhile.
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    announce('Signed in.');
    // CG-29: whether the welcome is due is found out during the same wait.
    const [due] = await Promise.all([welcomeDue(), new Promise((resolve) => focusAfterKeyboard(resolve))]);
    // Show the welcome screen first, then tidy the hidden form, so VoiceOver
    // isn't told about the password field after focus has moved.
    if (due) showHomeWithWelcome(data.user);
    else showWelcome(data.user, '', true, true);
    clearError('signin-error');
    hidePasswords();
    $('signin-password').value = '';
  } catch (err) {
    showError('signin-error', friendlyError(err));
  } finally {
    busy = false;
  }
});

// ---------- Forgot password ----------

$('forgot-button').addEventListener('click', () => {
  clearError('reset-error');
  $('reset-status').textContent = '';
  $('reset-email').value = $('signin-email').value.trim();
  showScreen('reset-screen');
});

$('back-button').addEventListener('click', () => showSignIn());

$('reset-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  clearError('reset-error');
  $('reset-status').textContent = '';
  const email = $('reset-email').value.trim();
  if (!email) return showError('reset-error', 'Enter your email address.', ['reset-email']);

  busy = true;
  try {
    const redirectTo = location.origin + location.pathname;
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) {
      const message = error.status >= 500
        ? "The reset email couldn't be sent right now. Try again later, or ask Walei to reset your password."
        : friendlyError(error);
      return showError('reset-error', message);
    }
    $('reset-status').textContent =
      'If that email has an account, a reset link is on its way. Open it on this device to choose a new password.';
  } catch (err) {
    showError('reset-error', friendlyError(err));
  } finally {
    busy = false;
  }
});

// ---------- Choose a new password ----------

$('newpass-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  clearError('newpass-error');
  const password = $('newpass-password').value;
  if (password.length < MIN_PASSWORD_LENGTH) {
    return showError('newpass-error', `Use at least ${MIN_PASSWORD_LENGTH} characters.`, ['newpass-password']);
  }

  busy = true;
  try {
    const { data, error } = await client.auth.updateUser({ password });
    if (error) {
      if (error.code === 'session_not_found' || error.code === 'bad_jwt' || error.status === 401) {
        return showError('newpass-error', 'This reset link has run out. Go back and send a new one.');
      }
      return showError('newpass-error', friendlyError(error), ['newpass-password']);
    }
    hidePasswords();
    $('newpass-password').value = '';
    const savedNote = 'Your new password is saved. Welcome back to the bar.';
    if (await welcomeDue()) {
      // CG-29: as at sign-in, the keyboard closes before focus moves to the dialog. The note
      // on Home is behind the dialog, so it is said first.
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
      announce('Your new password is saved.');
      await new Promise((resolve) => focusAfterKeyboard(resolve));
      showHomeWithWelcome(data.user, savedNote);
    } else {
      showWelcome(data.user, savedNote);
    }
  } catch (err) {
    showError('newpass-error', friendlyError(err));
  } finally {
    busy = false;
  }
});

// ---------- Word entry (CG-07) ----------

// Word results are read through one assertive announcer, as in Word Thread:
// empty it, then set the text on the next tick, so a repeated message is read again.
let announceTimer = null;
function announce(text) {
  const el = $('announcer');
  el.textContent = '';
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => { el.textContent = text; }, ANNOUNCE_DELAY_MS);
}

// An old message left in the announcer was read again by VoiceOver on iPhone each
// time a button changed the page, such as Wrong word after Back to main menu
// (Walei, December 7, 2026). So the announcer is emptied whenever any button is
// pressed or a screen changes. A button that has something to say announces it
// afterwards, as before.
function clearAnnouncement() {
  clearTimeout(announceTimer);
  $('announcer').textContent = '';
}
document.addEventListener('click', (event) => {
  if (event.target.closest && event.target.closest('button, [role="button"]')) {
    clearAnnouncement();
    unlockSoundSoon(); // Safari only lets sound start from a press
  }
}, true);

// The Puzzle choice saved the last puzzle as dotcollector.puzzle. Since CG-34 nothing reads it,
// so a device with the 8-cell puzzle saved opens normally.

function remembered(key, allowed, fallback) {
  try {
    const value = localStorage.getItem(key);
    return allowed.includes(value) ? value : fallback;
  } catch { return fallback; }
}

function remember(key, value) {
  try { localStorage.setItem(key, value); } catch { /* private mode: just don't remember */ }
}

// ---------- Sounds, the Mute sounds button and milestones (CG-12) ----------
// Walei's choices, December 8, 2026. Every sound is extra: the same information is
// always in the text VoiceOver reads. Sounds are made in code, so no files load.
// 1. The iPhone's silent switch silences them. That is Safari's normal behaviour for
//    this kind of sound, so nothing here changes the phone's sound settings.
// 2. A sound starts just before its announcement: it plays when the result arrives,
//    and the text is read 300 milliseconds later, as before. Nothing about when or in
//    what order the text is read has changed.
// 3. Sounds start on. Mute sounds is remembered on this device only.
const STORE_MUTED = 'dotcollector.muted';
const SOUND_VOLUME = 0.5;
let muted = remembered(STORE_MUTED, ['on', 'off'], 'off') === 'on';
let audio = null;    // the sound engine, made on the first button press
let audioOut = null; // one volume control that every sound goes through

// All of the words for sounds and milestones are here, so the copy rewrite (CG-17)
// changes one place.
const SOUND_TEXT = { off: 'Sounds off. Quiet bar tonight.', on: "Sounds on. The music's back." };
const MILESTONE_TEXT = {
  // In the list the word was found in, such as "Raise a glass! 25 percent of the sliding puzzle collected."
  here: (percent, bank) => `Raise a glass! ${percent} percent of ${bank} collected.`,
  // Added when the same find also reaches one in the other list (a word in both, such as dank).
  alsoThere: (percent, bank) => `And a toast to ${percent} percent of ${bank}.`,
  // When the find reaches one only in the other list.
  onlyThere: (percent, bank) => `Raise a glass for ${bank}! ${percent} percent collected.`,
  // The milestones line for each puzzle on Drinking stats (CG-33). It says words found,
  // so it can't be confused with the hint rating next to it (CG-32).
  none: 'No milestones yet. The first toast is at 25 percent of words found.',
  reached: (items) => `Milestones toasted for words found: ${items}.`,
  item: (percent, date) => `${percent} percent, ${date}`,
  // Each milestone brings a level, said on its own (Walei, CG-34, December 16, 2026).
  level: (name) => `Level: ${name}.`,
  noLevel: (first) => `Level: none yet. ${first} at 25 percent.`,
};

// The level each milestone brings, one track per list. These were the hint rating's level
// names until CG-34; the old 8-cell UEB names moved to the top shelf words. If the House
// rules name them, change both together.
const MILESTONE_LEVELS = {
  'sliding': { 25: 'First sip', 50: 'Tasting flight', 75: 'Full pitcher', 100: 'Last call' },
  'top-shelf': { 25: 'Garnish guru', 50: 'Master shaker', 75: 'Brewing expert', 100: 'Mixology pro' },
};
const levelName = (bank, percent) => (MILESTONE_LEVELS[bank] || MILESTONE_LEVELS.sliding)[percent];

// Runs just after every button press (unlockSoundSoon) and inside the Done key. Safari only lets sound start from
// a press, and pauses it whenever she leaves Safari, so each press wakes it again.
function unlockSound() {
  if (muted) return;
  try {
    if (!audio) {
      const Engine = window.AudioContext || window.webkitAudioContext;
      if (!Engine) return;
      audio = new Engine();
      audioOut = audio.createGain();
      audioOut.gain.value = SOUND_VOLUME;
      audioOut.connect(audio.destination);
    }
    if (audio.state !== 'running') audio.resume().catch(() => {});
  } catch { /* no sound; the text still says everything */ }
}

// Starting the sound engine can freeze the page for a third of a second on iPhone. When that
// happened during a press, VoiceOver sent the press again: it landed on the next screen, or
// Safari opened its address field (CG-43, logged on Walei's iPhone 18 Pro, December 24, 2026).
// So a button press is answered first, and the engine wakes a moment later. Safari still counts
// that as part of the press, as long as the wait is under a second.
const SOUND_WAKE_MS = 400;
function unlockSoundSoon() { setTimeout(unlockSound, SOUND_WAKE_MS); }

// One note: a tone that starts quickly and fades out.
function tone(freq, at, length, { gain = 0.6, glideTo = 0 } = {}) {
  const t = audio.currentTime + 0.02 + at;
  const osc = audio.createOscillator();
  const env = audio.createGain();
  osc.frequency.setValueAtTime(freq, t);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t + length);
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  env.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(env).connect(audioOut);
  osc.start(t);
  osc.stop(t + length + 0.05);
}
const bell = (f, at, len, gain = 0.5) => { tone(f, at, len, { gain }); tone(f * 2, at, len * 0.6, { gain: gain * 0.25 }); };
const chord = (freqs, at, len, gain = 0.3) => freqs.forEach((f) => bell(f, at, len, gain));

const [C5, E5, G5, A5, C6, E6, G6] = [523.25, 659.25, 783.99, 880, 1046.5, 1318.5, 1568];
// The sounds Walei chose on the sample page: Found 1, Not new 6, Hint 2, Milestone 1 and the
// 100 percent sound. notNew is one shared sound for already found, not in this
// puzzle and Wrong word.
const SOUNDS = {
  found: () => { bell(E5, 0, 0.22); bell(A5, 0.13, 0.4); },
  notNew: () => { tone(1000, 0, 0.2, { gain: 0.45, glideTo: 500 }); },
  hint: () => { tone(1760, 0, 0.06, { gain: 0.35 }); tone(1760, 0.1, 0.08, { gain: 0.35 }); },
  milestone: () => { [C5, E5, G5, C6].forEach((f, i) => bell(f, i * 0.12, 0.22)); chord([C5, E5, G5, C6], 0.5, 0.8); },
  milestone100: () => {
    [C5, E5, G5, C6, E6, G6].forEach((f, i) => bell(f, i * 0.11, 0.2));
    chord([C5, E5, G5, C6], 0.75, 0.35); chord([C5, E5, G5, C6], 1.1, 0.35); chord([C5, E5, G5, C6, E6], 1.45, 1.0);
  },
};

function playSound(name) {
  if (muted || !audio || !SOUNDS[name]) return;
  try {
    if (audio.state === 'running') { SOUNDS[name](); return; }
    // Not awake yet: play only if it wakes at once. A late sound would land on top of
    // the text being read, and the text already says everything.
    const asked = Date.now();
    audio.resume().then(() => {
      if (!muted && Date.now() - asked < 400) SOUNDS[name]();
    }).catch(() => {});
  } catch { /* no sound; the text still says everything */ }
}

// The sound first, then the same announcement as always.
function announceWithSound(text, sound) {
  playSound(sound);
  announce(text);
}

// Sounds is one button in the menu (CG-25; it was on every game screen) and reads as a
// pressed or not pressed button, like Show password. It was Mute sounds until CG-17, so
// pressed now means sounds are on. Focus stays on it, and on a narrow screen the menu
// stays open.
function showMuteState() {
  document.querySelectorAll('.mute-button')
    .forEach((btn) => btn.setAttribute('aria-pressed', String(!muted)));
}
document.querySelectorAll('.mute-button').forEach((btn) => {
  btn.addEventListener('click', () => {
    muted = !muted;
    remember(STORE_MUTED, muted ? 'on' : 'off');
    showMuteState();
    if (audioOut) audioOut.gain.value = muted ? 0 : SOUND_VOLUME; // also stops a sound that is playing
    if (!muted) unlockSoundSoon();
    announce(muted ? SOUND_TEXT.off : SOUND_TEXT.on);
  });
});
showMuteState();

// The milestones one find reached, the puzzle being played first. Supabase sends
// each one only once, ever. If a find passes two at once, only the higher is told.
function newMilestones(r) {
  const top = new Map();
  for (const m of (r && r.milestones) || []) {
    if (!top.has(m.bank) || m.percent > top.get(m.bank)) top.set(m.bank, m.percent);
  }
  return [...top].map(([bank, percent]) => ({ bank, percent }))
    .sort((a, b) => (b.bank === r.bank) - (a.bank === r.bank));
}

// The celebration goes at the very start of the success message (Walei, December 8, 2026).
function milestonePrefix(r) {
  const list = newMilestones(r);
  if (!list.length) return '';
  const name = (m) => BANK_PHRASES[m.bank] || m.bank;
  const parts = list.map((m, i) => {
    const level = levelName(m.bank, m.percent);
    const tail = level ? ` ${MILESTONE_TEXT.level(level)}` : '';
    if (i > 0) return MILESTONE_TEXT.alsoThere(m.percent, name(m)) + tail;
    return (m.bank === r.bank ? MILESTONE_TEXT.here(m.percent, name(m)) : MILESTONE_TEXT.onlyThere(m.percent, name(m))) + tail;
  });
  return `${parts.join(' ')} `;
}

// One sound for each result. A milestone sound takes the place of the found sound.
function resultSound(r) {
  if (r.result !== 'found') return 'notNew';
  const list = newMilestones(r);
  if (!list.length) return 'found';
  return list.some((m) => m.percent === 100) ? 'milestone100' : 'milestone';
}

const longDate = (value) => new Date(value)
  .toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

// The level line on Drinking stats (CG-34): the level of the highest milestone reached.
function levelText(list, bank) {
  const top = Math.max(0, ...(list || []).map((m) => Number(m.percent)));
  const level = levelName(bank, top);
  return level ? MILESTONE_TEXT.level(level) : MILESTONE_TEXT.noLevel(levelName(bank, 25));
}

// The milestones line on Drinking stats (CG-33).
function milestonesText(list) {
  if (!list || !list.length) return MILESTONE_TEXT.none;
  return MILESTONE_TEXT.reached(list.map((m) => MILESTONE_TEXT.item(m.percent, longDate(m.reached_at))).join('; '));
}

function checkedValue(name) {
  const el = document.querySelector(`input[name="${name}"]:checked`);
  return el ? el.value : '';
}

// Mix your own and Words on tap play the sliding puzzle; Top shelf words plays the top
// shelf bank (CG-34). Mix your own also finds top shelf words: Supabase looks in both.
const PLAY_BANK = 'sliding';
const TOP_SHELF = 'top-shelf';

function setChoice(name, value) {
  const el = document.querySelector(`input[name="${name}"][value="${value}"]`);
  if (el) el.checked = true;
}

function clearResult() {
  $('result').hidden = true;
  $('result-text').textContent = '';
  $('result-hints-list').replaceChildren();
}

const countFormat = new Intl.NumberFormat('en-US');
const plural = (n, one, many) => `${countFormat.format(n)} ${n === 1 ? one : many}`;

// One decimal place, such as 0.1 or 27.4 (Walei, December 5, 2026). A whole number
// reads without the decimal. Words found but under 0.1 percent say so, not 0.
const percentFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
function percentText(found, percent) {
  return found > 0 && Number(percent) < 0.1 ? 'under 0.1 percent' : `${percentFormat.format(Number(percent))} percent`;
}

// ---------- Hint rating wording (CG-11) ----------
// All of the rating's words are here, so the copy rewrite (CG-17) changes one place.
// The percentage is worked out in Supabase: points for fewer hints, out of the
// points possible, counting only words found with at least 1 hint.
// Since CG-34 the rating is only a percentage: the level names go with the milestones
// (Walei, December 16, 2026). See MILESTONE_LEVELS.
const hasRating = (rating) => Boolean(rating && rating.hint_words > 0);
// Such as "75 percent".
const ratingShort = (rating) => `${Number(rating.percent)} percent`;
// What the rating measures, said after it everywhere (CG-32, Walei, December 15, 2026),
// so it can't be mistaken for a count of words found, as the milestones are.
const RATING_MEANING = 'The fewer hints a word takes, the higher it goes.';
// The line on Drinking stats.
function ratingText(rating, bank) {
  if (!hasRating(rating)) {
    return bank === TOP_SHELF ? 'No hint rating yet. Top shelf words build it.'
      : 'No hint rating yet. Words on tap and top shelf words build it.';
  }
  return `Hint rating, ${ratingShort(rating)}. ${RATING_MEANING} Based on ${plural(rating.hint_words, 'word', 'words')} found with hints.`;
}
// Next to each word in the Dots collected list, such as "farm, 2 hints".
const hintCountText = (n) => (n > 0 ? `used ${plural(n, 'hint', 'hints')}` : 'no hints used');

// The count and percentage after a word (CG-34). A word in one list gets that list's, such
// as "62 of 441, 14.1 percent." A word in both, such as dank, names each list.
const countText = (c) => `${countFormat.format(c.found)} of ${countFormat.format(c.total)}, ${percentText(c.found, c.percent)}.`;
function progressPart(r) {
  const lists = r.collections && r.collections.length ? r.collections : [r];
  if (lists.length === 1) return countText(lists[0]);
  return lists.map((c) => `${BANK_NAMES[c.bank] || c.bank}, ${countText(c)}`).join(' ');
}
const onlyTopShelf = (r) => Boolean(r.collections && r.collections.length === 1 && r.collections[0].bank === TOP_SHELF);

// context: "entry" on Enter word, "hint" for a guess at the hint word on screen.
function resultMessage(r, context = 'entry') {
  const progress = progressPart(r);
  // A wrong word gets no count or percentage (Walei, December 6, 2026).
  if (r.result === 'not_in_bank') return `${r.word}, not on the list. Wrong bottle.`;
  // On Random word and Walei's pick, only the hint word counts (Walei, December 7,
  // 2026). Any other word is a wrong word, even a real one, and isn't saved.
  if (r.result === 'wrong_word') {
    const hintsLeft = play.session && play.session.hints_shown < 4;
    return `Wrong word. ${hintsLeft ? 'Try a hint for another taste.' : "No hints left, but the bar's still open."}`;
  }
  if (r.result === 'already_found') return `${r.word}, already in your cellar. ${progress}`;
  const what = onlyTopShelf(r) ? 'new top shelf word!' : 'new word!';
  let message = `${milestonePrefix(r)}${r.word}, ${what} ${progress} Cheers!`;
  if (context === 'entry' && r.hints_used > 0) {
    // Found on Enter word while it had an open hint session (Walei's wording).
    message += ` That one was left unfinished, now found with ${plural(r.hints_used, 'hint', 'hints')}.`;
  }
  // A new word found with hints changes the rating, so the message ends with it (CG-11).
  if (r.hints_used > 0 && hasRating(r.rating)) message += ` Hint rating now ${ratingShort(r.rating)}. ${RATING_MEANING}`;
  return message;
}

// Names for headings and lists (CG-34), and the same names inside a sentence.
const BANK_NAMES = { 'sliding': 'Sliding puzzle', 'top-shelf': 'Top shelf words' };
const BANK_PHRASES = { 'sliding': 'the sliding puzzle', 'top-shelf': 'the top shelf words' };
// ---------- Text that shows only after sign-in (CG-37) ----------
// House rules and the top shelf line live in Supabase, in game.content, so they aren't in the
// public site files (Walei, December 17, 2026). get_content answers only a signed-in player.
// They load once after sign-in and are kept until sign-out.
let content = null;
let contentRequest = null;

function loadContent() {
  if (content) return Promise.resolve(content);
  if (!contentRequest) {
    const request = client.rpc('get_content').then(({ data, error }) => {
      const current = contentRequest === request; // false if she signed out meanwhile
      if (current) contentRequest = null;
      if (error) throw error;
      if (!current) return data || {};
      content = data || {};
      showFooterLine();
      return content;
    });
    contentRequest = request;
  }
  return contentRequest;
}

function resetContent() {
  content = null;
  contentRequest = null;
  $('rules-body').replaceChildren();
  $('rules-error').textContent = '';
  showFooterLine();
}

// CG-35: the footer's first line, from footer_line in game.content, shows only while signed in.
// The copyright line under it is in index.html and always shows.
function showFooterLine() {
  const line = (content && GAME_SCREENS.includes(currentScreen) && content.footer_line) || '';
  $('footer-line').textContent = line;
  $('footer-line').hidden = !line;
}

// The line shown with a found top shelf word. Empty until the text has loaded.
const topShelfLine = () => (content && content.top_shelf_line) || '';

async function openRules() {
  showScreen('rules-screen');
  $('rules-error').textContent = '';
  if (!content) {
    const loading = document.createElement('p');
    loading.textContent = 'Loading…';
    $('rules-body').replaceChildren(loading);
  }
  try {
    const c = await loadContent();
    // The text comes only from game.content, which only the project's own database files write.
    if (currentScreen === 'rules-screen') $('rules-body').innerHTML = c.house_rules || '';
  } catch (error) {
    if (currentScreen !== 'rules-screen') return;
    if (isSignedOutError(error)) return showSignIn('You were signed out. Sign in again to get back to the bar.');
    $('rules-body').replaceChildren();
    showError('rules-error', "Couldn't load the house rules. Try again in a moment.");
  }
}

function fillHints(listId, noneId, hints) {
  $(listId).replaceChildren(...hints.map((h) => {
    const li = document.createElement('li');
    li.textContent = h;
    return li;
  }));
  $(listId).hidden = !hints.length;
  $(noneId).hidden = hints.length > 0;
}

function showResult(r, bank, typed, context = 'entry', { speak = true } = {}) {
  // The database sends a word that isn't in the bank in capitals, which VoiceOver
  // may spell out. Use what she typed instead, in lowercase.
  if (r.result === 'not_in_bank' || r.result === 'wrong_word') r.word = typed.toLowerCase();
  const message = resultMessage(r, context);
  const known = r.result === 'found' || r.result === 'already_found';

  // The Also in line went with the 8-cell puzzle (CG-34). A top shelf word says so instead.
  const banksText = known && (r.banks || []).some((b) => b.id === TOP_SHELF) ? topShelfLine() : '';
  const hintsUsed = r.hints_used || 0;
  const countsText = hintsUsed
    ? `${plural(hintsUsed, 'hint', 'hints')}, ${plural(r.guesses || 0, 'guess', 'guesses')}.`
    : 'No hints used.';
  const hints = known ? (r.hints || []) : [];

  // The same result stays on the page below the field, to swipe back to later.
  $('result-text').textContent = message;
  $('result-banks').textContent = banksText;
  $('result-banks').hidden = !banksText;
  $('result-counts').textContent = countsText;
  $('result-counts').hidden = !known;
  $('result-hints-heading').textContent = `Hints for ${r.word}`;
  fillHints('result-hints-list', 'result-hints-none', hints);
  $('result-hints').hidden = !known;
  $('result').hidden = false;

  // Results are read out and focus stays where it was, so after Done she stays in
  // Enter word with the keyboard open, ready for the next word. The one exception is
  // finding the hint word, where focus moves to this message instead.
  // The sound plays either way, just before the message is read (CG-12).
  playSound(resultSound(r));
  if (speak) announce(message);
  keepWordEntryInView(); // the result changed the page (CG-26)
}

function isSignedOutError(error) {
  const msg = (error && error.message || '').toLowerCase();
  return (error && (error.code === '42501' || error.status === 401)) ||
    msg.includes('not signed in') || msg.includes('jwt');
}

// VoiceOver on iPhone speaks the typed word when Done is pressed, and that speech
// cancels an announcement made at the same moment. So the announcement waits until
// the word has been spoken. 300 milliseconds was read in full and felt best on
// iPhone 14 Pro (round 15, December 4, 2026); no delay was cut off.
const ANNOUNCE_DELAY_MS = 300;

// After the hint word is found, wait for the keyboard to finish closing, then this
// long, before moving focus to the success message. From the CG-07 version that
// worked on iPhone 14 Pro, December 4, 2026. A fixed 1, 1.5 or 2 seconds from Done,
// without waiting for the keyboard, did not work (December 6, 2026).
const FOCUS_SETTLE_MS = 2000;

// The page is shorter than the window while the keyboard is open; when it grows
// back, the keyboard is gone. If that can't be told, or takes too long, the wait
// starts after 1.2 seconds anyway.
function focusAfterKeyboard(run) {
  const vv = window.visualViewport;
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    if (vv) vv.removeEventListener('resize', onResize);
    setTimeout(run, FOCUS_SETTLE_MS);
  };
  const keyboardOpen = () => vv && window.innerHeight - vv.height > 100;
  const onResize = () => { if (!keyboardOpen()) go(); };
  if (keyboardOpen()) {
    vv.addEventListener('resize', onResize);
    setTimeout(go, 1200);
  } else {
    go();
  }
}

// Done on the keyboard sends the word and leaves the keyboard open. Moving focus or
// closing the keyboard made VoiceOver on iPhone jump back to the field and read it
// (rounds 2 to 12, December 4, 2026), so neither happens.
$('word-input').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  unlockSound(); // Done is a press too, so sound can start from it
  $('word-form').requestSubmit();
});

let checking = false;

$('word-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $('word-input');
  // Focus isn't moved here. Calling focus() on the field after Done pulled VoiceOver
  // on iPhone back to the field (the Word Thread pattern), so focus stays where she was.
  const word = input.value.trim();
  if (!word) return announce('Type a word first.');
  if (checking) return; // one check at a time: each check counts as a guess

  checking = true;
  const bank = play.mode === 'hint' ? play.bank : PLAY_BANK;
  // A guess counts only for the hint word on screen, while it's unfinished.
  const sessionId = play.mode === 'hint' && play.state === 'hinting' && play.session
    ? play.session.session_id : null;
  try {
    const { data, error } = await client.rpc('check_word', { p_bank: bank, p_word: word, p_session_id: sessionId });
    if (error) {
      if (isSignedOutError(error)) {
        return showSignIn('You were signed out. Sign in again to get back to the bar.');
      }
      throw error;
    }
    // Only empty the field once the word is saved, so a failed word can be sent again.
    if (input.value.trim() === word) input.value = '';
    const foundHintWord = Boolean(sessionId && data.session_found);
    showResult(data, bank, word, sessionId ? 'hint' : 'entry', { speak: !foundHintWord });
    if (foundHintWord) {
      // She found the hint word (Walei, December 6, 2026): the keyboard closes, the
      // field and Submit are hidden, and focus moves to the success message, which
      // VoiceOver reads. Next word follows the result.
      // VoiceOver on iPhone forces its cursor to the field when the keyboard closes.
      // So, as in the CG-07 version that worked (backups/CG-07-working-2026-12-04):
      // wait until the keyboard has finished closing, wait 2 more seconds, then move
      // focus to the message. The field is hidden only after focus has left it.
      play.state = 'found';
      const shownSession = play.session;
      $('announcer').textContent = '';
      input.blur();
      focusAfterKeyboard(() => {
        if (currentScreen !== 'play-screen' || play.session !== shownSession) return;
        $('result-text').focus();
        setTimeout(() => {
          if (currentScreen === 'play-screen' && play.session === shownSession) renderPlay();
        }, 300);
      });
    }
  } catch {
    announce('Not saved, try again.');
    $('result-text').textContent = 'Not saved, try again.';
    ['result-banks', 'result-counts', 'result-hints'].forEach((id) => { $(id).hidden = true; });
    $('result').hidden = false;
  } finally {
    checking = false;
  }
});

// ---------- The menu on every signed-in screen (CG-25) ----------
// Walei's choices, December 10, 2026: a plain list of buttons, not a nav element; on a
// narrow screen a Menu button shows and hides it and focus stays on that button; the
// current screen's item is marked with aria-current; no Back to main menu anywhere.

function setMenuOpen(open) {
  $('site-menu').classList.toggle('open', open);
  $('menu-toggle').setAttribute('aria-expanded', String(open));
  updateMenuCover();
}

// ---------- The Menu button stays at the top on a narrow screen (CG-21) ----------
// Walei's choices, December 10, 2026: on a narrow screen the Menu button alone stays
// at the top while the page scrolls, and the open list covers the screen until it is
// closed. Nothing stays at the top on a wide screen. The code order is unchanged.
const narrowScreen = window.matchMedia('(max-width: 767.98px)');
const menuBar = $('menu-bar');

// While the list covers the screen, the page behind it can't be reached or pressed
// (inert). The announcer is outside main, so announcements are still read.
function updateMenuCover() {
  const cover = narrowScreen.matches && $('site-menu').classList.contains('open');
  // If focus is in the page that is about to be covered, such as the Enter word field,
  // it goes to the Menu button first, so focus is never left on something unreachable.
  const focused = document.activeElement;
  if (cover && focused && focused !== document.body && !focused.closest('#menu-bar, #menu-list, dialog')) {
    focusMenuButton();
  }
  for (const el of document.querySelector('main').children) {
    if (el === menuBar || el.id === 'site-menu' || el.tagName === 'DIALOG') continue;
    el.inert = cover;
  }
  placeMenuList();
}

// The open list starts right under the Menu button, wherever the button is.
function placeMenuList() {
  if (!narrowScreen.matches || !$('site-menu').classList.contains('open')) return;
  const top = Math.max(0, Math.round(menuBar.getBoundingClientRect().bottom));
  document.documentElement.style.setProperty('--menu-top', `${top}px`);
}
window.addEventListener('scroll', placeMenuList, { passive: true });
window.addEventListener('resize', placeMenuList);
narrowScreen.addEventListener('change', updateMenuCover);

// The bar's height, for the space the page leaves above whatever has focus. It is
// measured, so it grows with the text size.
function measureMenuBar() {
  document.documentElement.style.setProperty('--bar-h', `${menuBar.offsetHeight}px`);
  placeMenuList();
}
if (window.ResizeObserver) new ResizeObserver(measureMenuBar).observe(menuBar);
window.addEventListener('resize', measureMenuBar);

// A last check whenever focus moves: if what has focus is under the bar, scroll just
// enough to show all of it. Things inside the bar and the open list are left alone.
document.addEventListener('focusin', (event) => {
  const el = event.target;
  if (!narrowScreen.matches || menuBar.hidden || !el.getBoundingClientRect) return;
  if (el.closest('#menu-bar, #menu-list, dialog')) return;
  if (el.closest('#word-form')) return; // word entry has its own check below (CG-26)
  requestAnimationFrame(() => {
    const bar = menuBar.getBoundingClientRect();
    if (bar.top > 0.5) return; // the bar is still in its place in the page
    const gap = el.getBoundingClientRect().top - bar.bottom;
    if (gap < 4) window.scrollBy(0, gap - 8);
  });
});
const menuIsOpen = () => $('site-menu').classList.contains('open');
// The Menu button is always in view on a narrow screen, so putting focus back on it
// must not scroll the page: she stays where she was reading (CG-21).
const focusMenuButton = () => focusButton($('menu-toggle'), { preventScroll: true });
// On a touch screen the custom buttons can't take focus (CG-28, CG-39), so when the game
// itself puts focus on one, it is made focusable just for that, until focus leaves it.
function focusButton(button, options) {
  if (button.tagName !== 'BUTTON' && !button.hasAttribute('tabindex')) {
    const undo = () => { if (button.getAttribute('tabindex') === '-1') button.removeAttribute('tabindex'); };
    button.setAttribute('tabindex', '-1');
    button.focus(options);
    if (document.activeElement === button) button.addEventListener('blur', undo, { once: true });
    else undo();
    return;
  }
  button.focus(options);
}

// ---------- Word entry stays in view with the keyboard open (CG-26) ----------
// On iPhone, Safari sometimes leaves the Enter word field partly behind the keyboard,
// and sometimes scrolls it almost off the top (debug log, December 10, 2026). So the
// page checks for itself: the label, the field, Submit and Get hint must all be in the
// part of the screen that can be seen, and if not, the page scrolls just enough.
// Walei's choice, December 11, 2026: the buttons are kept in view with the field; when
// they can't all fit, the label and the field win.
// It checks when focus lands in word entry, when the visible part changes size (the
// keyboard), and after a hint or a result changes the page. Scrolling alone never
// starts a check, so VoiceOver can scroll to a result without being pulled back.
// Focus never moves, the keyboard is left alone, and nothing is announced.
const wordForm = $('word-form');
const KEEP_MARGIN = 8;      // pixels left free around word entry
const KEEP_QUIET_MS = 150;  // Safari must have been still this long before measuring
const KEEP_CAP_MS = 700;    // but never wait longer than this
const KEEP_MAX_MOVES = 3;   // corrections for one check, so it can't loop
const keep = { timer: null, since: 0, movesLeft: 0, before: null };

function keepWanted() {
  const focused = document.activeElement;
  return currentScreen === 'play-screen' && !wordForm.hidden && focused && wordForm.contains(focused) &&
    !newWordDialog.open && !(narrowScreen.matches && menuIsOpen());
}

// How far to scroll so word entry is in view: 0 when it already is. Positions are
// measured from the top of the page area, and the part that can be seen starts at the
// visual viewport's offset, which is not 0 while the keyboard is open.
function keepDistance() {
  const vv = window.visualViewport;
  let top = vv ? vv.offsetTop : 0;
  const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  if (narrowScreen.matches && !menuBar.hidden) {
    const bar = menuBar.getBoundingClientRect(); // the Menu bar covers what is under it
    if (bar.bottom > top && bar.top < bottom) top = bar.bottom;
  }
  top += KEEP_MARGIN;
  const low = bottom - KEEP_MARGIN;
  const blockTop = wordForm.querySelector('.field').getBoundingClientRect().top;
  let blockBottom = wordForm.querySelector('.actions').getBoundingClientRect().bottom;
  if (blockBottom - blockTop > low - top) blockBottom = $('word-input').getBoundingClientRect().bottom;
  if (blockTop < top) return blockTop - top;                                   // too high: scroll up
  if (blockBottom > low) return Math.min(blockBottom - low, blockTop - top);   // too low: scroll down
  return 0;
}

function keepCheck() {
  keep.timer = null;
  if (!keepWanted()) return;
  const vv = window.visualViewport;
  const now = { y: window.scrollY, top: vv ? vv.offsetTop : 0 };
  const distance = keepDistance();
  if (Math.abs(distance) < 1) return;
  // The last correction moved nothing: the page can't scroll any further, so stop.
  if (keep.before && keep.before.y === now.y && keep.before.top === now.top) return;
  if (keep.movesLeft <= 0) return;
  keep.movesLeft -= 1;
  keep.before = now;
  window.scrollBy(0, distance);
  keepWait();
}

function keepWait() {
  clearTimeout(keep.timer);
  keep.since = Date.now();
  keep.timer = setTimeout(keepCheck, KEEP_QUIET_MS);
}

function keepWordEntryInView() {
  if (!keepWanted()) return;
  keep.movesLeft = KEEP_MAX_MOVES;
  keep.before = null;
  keepWait();
}

// While a check is waiting, any movement restarts the short wait, up to the cap.
function keepMoved() {
  if (keep.timer === null) return;
  clearTimeout(keep.timer);
  const waited = Date.now() - keep.since;
  keep.timer = setTimeout(keepCheck, Math.max(0, Math.min(KEEP_QUIET_MS, KEEP_CAP_MS - waited)));
}

wordForm.addEventListener('focusin', keepWordEntryInView);

// The keyboard stays open on Submit and Get hint (CG-26, Walei, December 11, 2026).
// On iPhone the keyboard closes when the field loses focus, and
// VoiceOver landing on anything that can take focus, such as a button, takes it. So
// Submit and Get hint are plain elements with the button role, and while the on-screen
// keyboard is open they can't take focus: VoiceOver can still land on them and press
// them, and focus stays in the field. With the keyboard closed they take focus as
// usual, so Tab on a hardware keyboard reaches them.
const entryButtons = [$('word-submit'), $('get-hint')];
function onScreenKeyboardOpen() {
  const vv = window.visualViewport;
  // Zooming in also makes the visible part smaller, so its height is taken at the
  // zoom it has: a zoomed page on a Mac or an iPad is not mistaken for a keyboard.
  return Boolean(vv) && document.documentElement.clientHeight - vv.height * vv.scale > 100;
}
function updateEntryButtons() {
  const open = onScreenKeyboardOpen() && document.activeElement === $('word-input');
  for (const b of entryButtons) {
    if (open) b.removeAttribute('tabindex'); else b.setAttribute('tabindex', '0');
  }
  // Get hint stayed after the last hint only because the keyboard was open (CG-39).
  if (!open && play.lastHintHeld) {
    play.lastHintHeld = null;
    $('get-hint').hidden = true;
  }
}
if (window.visualViewport) window.visualViewport.addEventListener('resize', updateEntryButtons);
$('word-input').addEventListener('blur', () => setTimeout(updateEntryButtons, 0));
$('word-submit').addEventListener('click', () => wordForm.requestSubmit());
for (const b of entryButtons) {
  b.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    b.click();
  });
}
window.addEventListener('scroll', keepMoved, { passive: true });
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', () => {
    if (keep.timer === null) keepWordEntryInView(); else keepMoved();
  });
  window.visualViewport.addEventListener('scroll', keepMoved);
}

// Menu pressed while the iPhone keyboard is open (CG-39, Walei, December 21, 2026): VoiceOver
// goes back to the field whenever the keyboard closes, and got lost because the open menu had
// already put the field out of reach. So, as after sign-in, the field lets go of focus, the
// game waits until the keyboard has closed and 2 more seconds, and only then moves focus to
// the Menu button and opens the menu. Opening menu is said meanwhile.
let menuOpening = false;
$('menu-toggle').addEventListener('click', () => {
  if (menuOpening) return;
  const field = document.activeElement;
  if (menuIsOpen() || !narrowScreen.matches || !onScreenKeyboardOpen() || !field || field.tagName !== 'INPUT') {
    return setMenuOpen(!menuIsOpen());
  }
  menuOpening = true;
  const screen = currentScreen;
  field.blur();
  announce('Opening menu.');
  focusAfterKeyboard(() => {
    menuOpening = false;
    // Another screen opened, or she went back to typing: leave everything as it is.
    if (currentScreen !== screen || newWordDialog.open || menuIsOpen() || onScreenKeyboardOpen()) return;
    clearAnnouncement();
    focusMenuButton(); // before the page behind is out of reach, never after
    setMenuOpen(true);
  });
});

// With the keyboard open, Safari slides the part of the page that can be seen down, and the
// Menu bar was left above it, where touch couldn't find it (CG-39). So the bar stays at the
// top of the part that can be seen. Only for the keyboard, never for a zoomed page.
function placeMenuBar() {
  const top = narrowScreen.matches && onScreenKeyboardOpen() ? Math.max(0, Math.round(window.visualViewport.offsetTop)) : 0;
  document.documentElement.style.setProperty('--vv-top', `${top}px`);
  placeMenuList();
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', placeMenuBar);
  window.visualViewport.addEventListener('scroll', placeMenuBar);
}
window.addEventListener('scroll', placeMenuBar, { passive: true });

// Close menu, the last item on a narrow screen, closes the list and puts focus back on
// the Menu button (Walei, December 10, 2026). Pressing Menu again still closes it too.
$('menu-close').addEventListener('click', () => {
  setMenuOpen(false);
  focusMenuButton();
});

// Escape closes the open menu and puts focus back on the Menu button.
// The whole page listens (CG-39): on a touch screen the Menu button doesn't take focus when
// pressed, so an Escape key press may not come from inside the menu. The Start a new word?
// dialog has its own Escape.
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !menuIsOpen() || !narrowScreen.matches || newWordDialog.open) return;
  setMenuOpen(false);
  focusMenuButton();
});

// Which menu item is the screen now showing. Enter word, Random word and Walei's pick
// share the play screen, so there it goes by the kind of word on screen, including a
// word opened from Unfinished words.
function currentNavKey() {
  if (currentScreen === 'welcome-screen') return 'home';
  if (currentScreen === 'rules-screen') return 'rules';
  if (currentScreen === 'dots-screen') return 'dots';
  if (currentScreen === 'stats-screen') return 'stats';
  if (currentScreen === 'unfinished-screen') return 'unfinished';
  if (currentScreen !== 'play-screen') return '';
  if (play.mode !== 'hint') return 'entry';
  return play.kind === 'pick' ? 'pick' : 'random';
}

function updateMenuCurrent() {
  const key = currentNavKey();
  document.querySelectorAll('#menu-list [data-nav]').forEach((btn) => {
    if (btn.dataset.nav === key) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
}

// ---------- Home, Random word and Walei's pick (CG-10) ----------

// One play screen does Enter word (mode "entry") and the hint words (mode "hint").
// A hint word's state is "hinting" until she finds it, then "found" (Next word is
// offered), or "no-picks" after the last Walei's pick (Random word and Close).
const play = { mode: 'entry', kind: 'random', bank: 'sliding', session: null, state: 'none' };
let fetchingHint = false;

function resetPlay() {
  Object.assign(play, { mode: 'entry', kind: 'random', session: null, state: 'none' });
  clearResult();
  $('word-input').value = '';
  $('hint-list').replaceChildren();
}

// Opening a screen moves focus to the Enter word field after 300 milliseconds
// (Walei, December 7, 2026; it was the heading before). The hint is read after that.
const AFTER_HEADING_MS = 1200;
function announceAfterHeading(text, sound = '') {
  const screen = currentScreen;
  const session = play.session;
  setTimeout(() => {
    // With the menu (CG-25) she can go from one play screen to another, so the word
    // on screen must still be the same one too.
    if (currentScreen !== screen || play.session !== session) return;
    if (sound) announceWithSound(text, sound); else announce(text);
  }, AFTER_HEADING_MS - ANNOUNCE_DELAY_MS);
}

const kindName = (kind) => (kind === 'pick' ? 'Top shelf word' : 'Word on tap');
const latestHint = (s) => `Hint ${s.hints_shown} of 4. ${s.hints[s.hints.length - 1] || ''}`;
const NO_WORDS_TEXT = 'Nothing left on tap right now.';
const NO_PICKS_TEXT = 'No more top shelf words for now.';

function renderPlay() {
  const hint = play.mode === 'hint';
  // No puzzle name since CG-34: there is one puzzle.
  $('play-heading').textContent = hint ? kindName(play.kind) : 'Mix your own';
  $('hint-section').hidden = !hint;
  $('hint-list').replaceChildren(...(hint && play.session ? play.session.hints : []).map((h) => {
    const li = document.createElement('li');
    li.textContent = h;
    return li;
  }));
  const solved = hint && (play.state === 'found' || play.state === 'no-picks');
  $('word-form').hidden = solved;
  $('get-hint').hidden = !(hint && play.state === 'hinting' &&
    (play.session.hints_shown < 4 || play.lastHintHeld === play.session));
  $('after-actions').hidden = !solved;
  $('next-word').hidden = $('next-unfinished').hidden = !(hint && play.state === 'found');
  $('play-random').hidden = $('play-close').hidden = !(hint && play.state === 'no-picks');
  updateMenuCurrent(); // the kind of word can change without the screen changing
  keepWordEntryInView(); // a new hint moves word entry down the page (CG-26)
}

function openPlay({ mode, session = null, announceText = '' }) {
  Object.assign(play, {
    mode, session,
    kind: session ? session.kind : 'random',
    bank: session ? session.bank : PLAY_BANK,
    state: session ? 'hinting' : 'none',
  });
  clearResult();
  $('word-input').value = '';
  renderPlay();
  // Enter word, Random word and Walei's pick all open with focus in the field.
  showScreen('play-screen', { focusHeading: false, focusTarget: $('word-input') });
  // What is read when a play screen opens is always a hint, so it gets the hint sound.
  if (announceText) announceAfterHeading(announceText, 'hint');
}

// Home in the menu, and Close after the last pick. Focus goes to the Home heading.
function goHome() {
  showScreen('welcome-screen');
}

// Ask the database for a new random word's first hint. Returns null when there's none.
async function newRandomSession(bank) {
  const { data, error } = await client.rpc('get_hint', { p_bank: bank });
  if (error) throw error;
  return data.result === 'no_words_left' ? null : data;
}

function handleRpcFailure(error, message) {
  if (isSignedOutError(error)) return showSignIn('You were signed out. Sign in again to get back to the bar.');
  announce(message);
}

// Open a new random sliding word. When there are none, say so and
// stay where she is: focus doesn't move, and on a narrow screen the menu stays open.
async function startRandom() {
  if (fetchingHint) return;
  fetchingHint = true;
  try {
    const session = await newRandomSession(PLAY_BANK);
    if (!session) return announce(NO_WORDS_TEXT);
    openPlay({ mode: 'hint', session, announceText: latestHint(session) });
  } catch (error) {
    handleRpcFailure(error, "Couldn't get a word on tap. Try again.");
  } finally {
    fetchingHint = false;
  }
}

// Random word in the menu, pressed while a hint word she hasn't found is on screen,
// asks first (Walei, December 10, 2026): each press brings a new word, and the one she
// leaves goes to Unfinished words. Focus goes to the dialog's heading. Keep this word,
// or Escape, closes the menu and puts focus back in the Enter word field.
const newWordDialog = $('newword-dialog');
let startingNewWord = false;

function closeNewWordDialog() {
  if (newWordDialog.open) newWordDialog.close();
}

// What Start new word does, and the menu item that asked: Words on tap or Top shelf words
// (both since CG-34, Walei, December 17, 2026).
let newWordChoice = { start: () => startRandom(), button: null };

function askNewWord(start, button) {
  startingNewWord = false;
  newWordChoice = { start, button };
  if (typeof newWordDialog.showModal !== 'function') return start(); // very old browser: no question
  newWordDialog.showModal();
  setTimeout(() => { if (newWordDialog.open) $('newword-heading').focus(); }, 300);
}

$('newword-start').addEventListener('click', async () => {
  startingNewWord = true;
  const screen = currentScreen;
  const session = play.session;
  closeNewWordDialog();
  await newWordChoice.start();
  // No word came, so she is still on her word: back to the menu item she pressed.
  if (currentScreen === screen && play.session === session) focusButton(newWordChoice.button || $('nav-random'));
});

$('newword-keep').addEventListener('click', () => closeNewWordDialog());

newWordDialog.addEventListener('close', () => {
  if (startingNewWord || currentScreen !== 'play-screen') return;
  setMenuOpen(false);
  setTimeout(() => { if (currentScreen === 'play-screen' && !newWordDialog.open) $('word-input').focus(); }, 300);
});

// Words on tap or Top shelf words in the menu, pressed while a hint word she hasn't found
// is on screen, of either kind, asks first (CG-25; Top shelf words too since CG-34).
function askFirst(button, start) {
  const unfinishedWordOpen = currentScreen === 'play-screen' && play.mode === 'hint' && play.state === 'hinting';
  if (unfinishedWordOpen && button && button.closest('#menu-list')) return askNewWord(start, button);
  return start();
}
const pressRandom = (button) => askFirst(button, () => startRandom());

// A new top shelf word she hasn't found that has hints. When every one is already open on
// her tab, the oldest unfinished top shelf word comes back instead, so the button never runs
// dry while words are left. null only when there are none of either (CG-34).
async function nextPickSession() {
  const fresh = await newRandomSession(TOP_SHELF);
  if (fresh) return { session: fresh, intro: '' };
  const { data, error } = await client.rpc('list_sessions', { p_bank: TOP_SHELF });
  if (error) throw error;
  const oldest = (data || []).find((s) => !play.session || s.session_id !== play.session.session_id);
  return oldest ? { session: oldest, intro: 'Back to an unfinished top shelf word.' } : null;
}

// Top shelf words (CG-34): a top shelf word she hasn't found that has hints. All are open,
// with no daily unlock. When none are left, it says so and she stays where she is.
async function startPick() {
  if (fetchingHint) return;
  fetchingHint = true;
  try {
    const next = await nextPickSession();
    if (!next) return announce(NO_PICKS_TEXT);
    const { session, intro } = next;
    openPlay({ mode: 'hint', session, announceText: `${intro ? `${intro} ` : ''}${latestHint(session)}` });
  } catch (error) {
    handleRpcFailure(error, "Couldn't get a top shelf word. Try again.");
  } finally {
    fetchingHint = false;
  }
}

function openUnfinished() {
  showScreen('unfinished-screen');
  loadUnfinished();
}

function openDots() {
  showScreen('dots-screen');
  loadDots();
}

// ---------- Drinking stats (CG-33) ----------
// The sliding puzzle and the top shelf words (CG-34) on one screen: words found, milestones,
// words found with and without hints, and the hint rating. get_progress gives all of it.
// Words found with hints is the rating's own count, so the two lines always agree. They
// are always shown in this order.
const STATS_BANKS = ['sliding', 'top-shelf'];
let statsRequest = 0;

function resetStats() {
  statsRequest++; // ignore any stats still on their way
  $('stats-list').replaceChildren();
  $('stats-error').textContent = '';
}

function openStats() {
  showScreen('stats-screen');
  loadStats();
}

// Such as "18 words found with hints, 102 without."
function hintCountsText(progress) {
  const withHints = Number((progress.rating && progress.rating.hint_words) || 0);
  const without = Math.max(0, Number(progress.found) - withHints);
  return `${plural(withHints, 'word', 'words')} found with hints, ${countFormat.format(without)} without.`;
}

async function loadStats() {
  const mine = ++statsRequest;
  resetStatsList('Loading…');
  $('stats-error').textContent = '';
  try {
    const answers = await Promise.all(STATS_BANKS.map((bank) => client.rpc('get_progress', { p_bank: bank })));
    if (mine !== statsRequest) return;
    const failed = answers.find((a) => a.error);
    if (failed) {
      if (isSignedOutError(failed.error)) return showSignIn('You were signed out. Sign in again to get back to the bar.');
      throw failed.error;
    }
    const parts = [];
    STATS_BANKS.forEach((bank, i) => {
      const progress = answers[i].data;
      const heading = document.createElement('h3');
      heading.textContent = BANK_NAMES[bank];
      const list = document.createElement('ul');
      list.setAttribute('role', 'list'); // Safari drops list semantics when bullets are hidden
      list.className = 'stats-list';
      for (const text of [
        progressText(progress),
        milestonesText(progress.milestones_reached),
        levelText(progress.milestones_reached, bank),
        hintCountsText(progress),
        ratingText(progress.rating, bank),
      ]) {
        const item = document.createElement('li');
        item.textContent = text;
        list.append(item);
      }
      parts.push(heading, list);
    });
    $('stats-list').replaceChildren(...parts);
  } catch {
    if (mine !== statsRequest) return;
    resetStatsList('');
    showError('stats-error', "Couldn't load your stats. Try again in a moment.");
  }
}

function resetStatsList(text) {
  const p = document.createElement('p');
  p.textContent = text;
  $('stats-list').replaceChildren(...(text ? [p] : []));
}

// The menu items and the home screen's buttons do the same things, so each kind is
// handled in one place. Choosing the screen she is already on opens it afresh.
const NAV_ACTIONS = {
  home: () => goHome(),
  // The rules load from Supabase after sign-in (CG-37).
  rules: () => openRules(),
  dots: () => openDots(),
  stats: () => openStats(),
  entry: () => openPlay({ mode: 'entry' }),
  random: (button) => pressRandom(button),
  // All top shelf words are open, with no daily unlock (CG-34).
  pick: (button) => askFirst(button, () => startPick()),
  unfinished: () => openUnfinished(),
};
document.querySelectorAll('[data-nav]').forEach((button) => {
  button.addEventListener('click', () => NAV_ACTIONS[button.dataset.nav](button));
});

// The custom buttons: the Home buttons (CG-28), and the Menu button, the menu items and every
// sign-in button (CG-39). They are div elements with role button, like Submit and Get hint,
// which have their own rules above. On a touch screen they have no tabindex, so VoiceOver
// landing on one never gives it the page's focus: the iPhone keyboard stays open, and
// Safari's address field doesn't open when one is double tapped.
// On a device with no touch screen, or as soon as anyone presses Tab, they join the Tab
// order, and Enter or Space press them.
const customButtons = [...document.querySelectorAll('div[role="button"]')].filter((b) => !entryButtons.includes(b));
function customButtonsTabbable() {
  for (const b of customButtons) b.setAttribute('tabindex', '0');
}
if (!navigator.maxTouchPoints) customButtonsTabbable();
document.addEventListener('keydown', (event) => {
  if (event.key === 'Tab') customButtonsTabbable();
}, true);
for (const b of customButtons) {
  b.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    if (!event.repeat) b.click(); // holding the key down presses it once
  });
}

$('get-hint').addEventListener('click', async () => {
  if (fetchingHint || !play.session) return;
  const lastHintText = (s) => `${latestHint(s)} That was the last hint. The glass is empty.`;
  // No hints left, and the button is still here: read the last one again.
  if (play.lastHintHeld === play.session) return announceWithSound(lastHintText(play.session), 'hint');
  fetchingHint = true;
  try {
    const { data, error } = await client.rpc('get_hint', { p_bank: play.bank, p_session_id: play.session.session_id });
    if (error) throw error;
    play.session = data;
    // The last hint with the iPhone keyboard open (CG-39, Walei, December 21, 2026): moving
    // focus to the heading closed the keyboard, and VoiceOver went back to the field and
    // talked over the hint. So focus stays in the field, and Get hint stays under VoiceOver
    // until the keyboard closes; pressing it again reads the last hint again.
    const held = data.hints_shown >= 4 && onScreenKeyboardOpen() && document.activeElement === $('word-input');
    play.lastHintHeld = held ? data : null;
    renderPlay();
    if (held) {
      announceWithSound(lastHintText(data), 'hint');
    } else if (data.hints_shown < 4) {
      // Focus stays on Get hint, so she can press it again.
      announceWithSound(latestHint(data), 'hint');
    } else {
      // The button is gone, so focus moves to the heading, then the last hint is read.
      setTimeout(() => { if (currentScreen === 'play-screen') $('play-heading').focus(); }, 300);
      announceAfterHeading(lastHintText(data), 'hint');
    }
  } catch (error) {
    handleRpcFailure(error, "Couldn't get the hint. Try again.");
  } finally {
    fetchingHint = false;
  }
});

// Show a new hint word on this same screen: the field comes back, focus moves to
// it, and the hint is read after that, as when a screen opens.
function showNextSession(session, intro) {
  Object.assign(play, { session, kind: session.kind, bank: session.bank, state: 'hinting' });
  clearResult();
  renderPlay();
  setTimeout(() => { if (currentScreen === 'play-screen') $('word-input').focus(); }, 300);
  announceAfterHeading(`${intro} ${latestHint(session)}`, 'hint');
}

// Always a sliding word, even after a top shelf word, as on the button Words on tap.
async function nextRandom() {
  const session = await newRandomSession(PLAY_BANK);
  if (!session) return announce(NO_WORDS_TEXT);
  showNextSession(session, 'New word on tap.');
}

// Her unfinished words in both lists, oldest first (CG-34).
async function allSessions() {
  const answers = await Promise.all([PLAY_BANK, TOP_SHELF].map((bank) => client.rpc('list_sessions', { p_bank: bank })));
  const failed = answers.find((a) => a.error);
  if (failed) throw failed.error;
  return answers.flatMap((a) => a.data || [])
    .sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
}

async function nextWord() {
  if (fetchingHint) return;
  fetchingHint = true;
  try {
    if (play.kind !== 'pick') return await nextRandom();
    // After a top shelf word: another one she hasn't found that has hints, or her oldest
    // unfinished one (CG-34).
    const next = await nextPickSession();
    if (next) return showNextSession(next.session, next.intro || 'Next top shelf word.');
    play.state = 'no-picks';
    renderPlay();
    setTimeout(() => { if (currentScreen === 'play-screen') $('play-random').focus(); }, 300);
    announceAfterHeading(NO_PICKS_TEXT);
  } catch (error) {
    handleRpcFailure(error, "Couldn't open the next word. Try again.");
  } finally {
    fetchingHint = false;
  }
}

$('next-word').addEventListener('click', () => nextWord());

// Next unfinished word, on the success screen (Walei, December 10, 2026): opens the
// oldest word she left unfinished of the same kind as the word just found, top shelf or on
// tap, and only then the oldest of the other kind (Walei, CG-34, December 16, 2026). When
// there are none, it says so and focus stays on the button.
$('next-unfinished').addEventListener('click', async () => {
  if (fetchingHint) return;
  fetchingHint = true;
  try {
    const sessions = await allSessions();
    const sameKind = play.kind === 'pick' ? 'pick' : 'random';
    const next = sessions.find((s) => s.kind === sameKind) || sessions[0];
    if (!next) return announce('No unfinished words. Your tab is settled.');
    showNextSession(next, 'Back to an unfinished word.');
  } catch (error) {
    handleRpcFailure(error, "Couldn't open the next unfinished word. Try again.");
  } finally {
    fetchingHint = false;
  }
});

$('play-random').addEventListener('click', async () => {
  if (fetchingHint) return;
  fetchingHint = true;
  try {
    await nextRandom();
  } catch (error) {
    handleRpcFailure(error, "Couldn't get a word on tap. Try again.");
  } finally {
    fetchingHint = false;
  }
});

$('play-close').addEventListener('click', () => goHome());

// ---------- Unfinished words (CG-10) ----------

const unf = { sessions: [], show: 'all', request: 0 };
const SHOW_NAMES = { all: 'All', random: 'On tap', pick: 'Top shelf' };

function shownSessions() {
  return unf.show === 'all' ? unf.sessions : unf.sessions.filter((s) => s.kind === unf.show);
}

const unfinishedCount = (n) => plural(n, 'unfinished word', 'unfinished words');

function renderUnfinished() {
  const list = shownSessions();
  $('unfinished-list').replaceChildren(...list.map((s) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dots-word';
    // Hint 1 names the word, since the word itself is never shown. Hints give the letter count.
    btn.textContent = `${s.hints[0] || 'Hint coming soon.'} ${s.hints_shown} of 4 hints.`;
    btn.addEventListener('click', () => openPlay({ mode: 'hint', session: s, announceText: latestHint(s) }));
    li.append(btn);
    return li;
  }));
  $('unfinished-count').textContent = `${SHOW_NAMES[unf.show]}, ${unfinishedCount(list.length)}.`;
  // Each Show choice says its count, such as Random (3) (Walei, December 6, 2026).
  const labels = { all: 'All', random: 'On tap', pick: 'Top shelf' };
  for (const kind of Object.keys(labels)) {
    const n = kind === 'all' ? unf.sessions.length : unf.sessions.filter((s) => s.kind === kind).length;
    $(`unf-show-${kind}`).textContent = `${labels[kind]} (${countFormat.format(n)})`;
  }
  const what = { all: 'unfinished words', random: 'unfinished words on tap', pick: 'unfinished top shelf words' }[unf.show];
  $('unfinished-empty').textContent = `No ${what}.${unf.show === 'all' ? ' Your tab is settled.' : ''}`;
  $('unfinished-empty').hidden = list.length > 0;
}

// Both lists at once since CG-34: On tap words are sliding, Top shelf words are top shelf.
async function loadUnfinished() {
  const mine = ++unf.request;
  $('unfinished-count').textContent = 'Loading…';
  $('unfinished-error').textContent = '';
  try {
    const sessions = await allSessions();
    if (mine !== unf.request) return;
    unf.sessions = sessions;
    renderUnfinished();
  } catch (error) {
    if (mine !== unf.request) return;
    if (isSignedOutError(error)) return showSignIn('You were signed out. Sign in again to get back to the bar.');
    unf.sessions = [];
    renderUnfinished();
    $('unfinished-empty').hidden = true;
    $('unfinished-count').textContent = '';
    $('unfinished-error').textContent = "Couldn't load your unfinished words. Check your internet connection, then choose Open tab in the menu to try again.";
  }
}

// Focus stays on the Show choice; the list changes without reloading and the count is read.
document.querySelectorAll('input[name="unf-show"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    unf.show = checkedValue('unf-show');
    renderUnfinished();
    announce(`${SHOW_NAMES[unf.show]}, ${unfinishedCount(shownSessions().length)}.`);
  });
});

// ---------- Dots collected (CG-08) ----------

const PAGE_SIZE = 50; // Walei's choice, December 5, 2026
const ALL_LETTERS = 'all';

function progressText(p) {
  return `${countFormat.format(p.found)} of ${countFormat.format(p.total)} words, ${percentText(p.found, p.percent)}.`;
}

const dots = {
  bank: '',
  words: [],        // every word collected in this bank, alphabetical
  letter: ALL_LETTERS,
  sort: 'az',       // az, fewest (hints first) or most (hints first), CG-11
  page: 1,
  details: new Map(), // details already loaded, by bank and word
  request: 0,
};

function resetDots() {
  dots.request++; // ignore any list still on its way
  Object.assign(dots, { bank: '', words: [], letter: ALL_LETTERS, sort: 'az', page: 1 });
  dots.details.clear();
  $('dots-sort').value = 'az';
  setChoice('dots-show', PLAY_BANK);
  $('dots-list').replaceChildren();
  resetStats();
}

// The heading a word sits under: its letter, or its hint count when sorted by hints.
function groupOf(item) {
  if (dots.sort === 'az') return letterOf(item) === '#' ? 'Other' : letterOf(item);
  const text = hintCountText(item.hints_used || 0);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function letterOf(item) {
  const first = (item.key || item.word || '').charAt(0).toUpperCase();
  return /[A-Z]/.test(first) ? first : '#';
}

// Every word in the list shown. The Only top shelf words filter went in CG-34: top shelf
// words have their own list under Show.
function pickedWords() {
  return dots.words;
}

// Filters only hide and show words already on the phone; nothing is reloaded.
function filteredWords() {
  const all = pickedWords();
  const words = dots.letter === ALL_LETTERS ? all : all.filter((w) => letterOf(w) === dots.letter);
  if (dots.sort === 'az') return words;
  // Sorted by hints used; words with the same count stay in alphabetical order.
  const direction = dots.sort === 'most' ? -1 : 1;
  return [...words].sort((a, b) => direction * ((a.hints_used || 0) - (b.hints_used || 0)));
}

function fillLetterChoices() {
  const words = pickedWords();
  const counts = new Map();
  for (const w of words) counts.set(letterOf(w), (counts.get(letterOf(w)) || 0) + 1);
  if (!counts.has(dots.letter)) dots.letter = ALL_LETTERS;
  const option = (value, text) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    o.selected = value === dots.letter;
    return o;
  };
  $('dots-letter').replaceChildren(
    option(ALL_LETTERS, `All letters, ${plural(words.length, 'word', 'words')}`),
    ...[...counts.keys()].sort().map((l) => option(l, `${l}, ${plural(counts.get(l), 'word', 'words')}`)));
}

function wordItem(item, index) {
  const li = document.createElement('li');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dots-word';
  // The word and its hint count are read in one swipe, such as "farm, used 2 hints" (CG-11; "used" added December 19, 2026).
  btn.textContent = `${item.word}, ${hintCountText(item.hints_used || 0)}`;
  btn.setAttribute('aria-expanded', 'false');
  const panel = document.createElement('div');
  panel.className = 'dots-details';
  panel.id = `dots-details-${index}`;
  panel.hidden = true;
  btn.setAttribute('aria-controls', panel.id);
  btn.addEventListener('click', () => toggleDetails(btn, panel, item));
  li.append(btn, panel);
  return li;
}

function renderDots() {
  const words = filteredWords();
  const pages = Math.max(1, Math.ceil(words.length / PAGE_SIZE));
  dots.page = Math.min(Math.max(dots.page, 1), pages);
  const start = (dots.page - 1) * PAGE_SIZE;
  const pageWords = words.slice(start, start + PAGE_SIZE);

  // A heading and a list for each letter on this page, or for each hint count
  // when the list is sorted by hints.
  const parts = [];
  let list = null;
  let group = '';
  pageWords.forEach((item, i) => {
    if (groupOf(item) !== group) {
      group = groupOf(item);
      const h = document.createElement('h3');
      h.tabIndex = -1; // so focus can move here after a Letter or Sort choice
      h.textContent = group;
      list = document.createElement('ul');
      list.className = 'dots-words';
      list.setAttribute('role', 'list');
      parts.push(h, list);
    }
    list.append(wordItem(item, start + i));
  });
  $('dots-list').replaceChildren(...parts);

  const what = dots.bank === TOP_SHELF ? 'top shelf words' : 'sliding puzzle words';
  $('dots-empty').textContent = `No ${what} in your Word cellar yet. Time to start pouring.`;
  $('dots-empty').hidden = words.length > 0;
  $('dots-letter-field').hidden = words.length === 0;
  $('dots-sort-field').hidden = words.length === 0;

  $('dots-page').hidden = pages < 2;
  $('dots-page').textContent = pages < 2 ? '' :
    `Page ${dots.page} of ${pages}, words ${countFormat.format(start + 1)} to ${countFormat.format(start + pageWords.length)}.`;
  $('dots-pager').hidden = pages < 2;
  $('dots-prev').hidden = dots.page <= 1;
  $('dots-next').hidden = dots.page >= pages;
}

async function loadDots({ announceIt = false } = {}) {
  const bank = checkedValue('dots-show') === TOP_SHELF ? TOP_SHELF : PLAY_BANK;
  const mine = ++dots.request;
  if (bank !== dots.bank) { dots.letter = ALL_LETTERS; dots.page = 1; }
  dots.bank = bank;
  $('dots-heading').textContent = `Word cellar, ${BANK_NAMES[bank]}`;
  $('dots-progress').textContent = 'Loading…';
  $('dots-error').textContent = '';
  try {
    const [list, progress] = await Promise.all([
      client.rpc('list_discoveries', { p_bank: bank }),
      client.rpc('get_progress', { p_bank: bank }),
    ]);
    if (mine !== dots.request) return;
    const error = list.error || progress.error;
    if (error) {
      if (isSignedOutError(error)) return showSignIn('You were signed out. Sign in again to get back to the bar.');
      throw error;
    }
    dots.words = list.data || [];
    $('dots-progress').textContent = progressText(progress.data);
    fillLetterChoices();
    renderDots();
    if (announceIt) announce(`${BANK_NAMES[bank]}, ${progressText(progress.data)}`);
  } catch {
    if (mine !== dots.request) return;
    $('dots-progress').textContent = '';
    dots.words = [];
    renderDots();
    $('dots-empty').hidden = true;
    $('dots-error').textContent = "Couldn't open your Word cellar. Check your internet connection, then choose Word cellar in the menu to try again.";
  }
}

function fillDetails(panel, item, d) {
  // The Also in line went with the 8-cell puzzle (CG-34).
  const hintsUsed = d.hints_used || 0;
  const lines = [
    ...(d.pick && topShelfLine() ? [topShelfLine()] : []),
    `Found ${longDate(d.found_at)}.`,
    hintsUsed ? `${plural(hintsUsed, 'hint', 'hints')}, ${plural(d.guesses || 0, 'guess', 'guesses')}.` : 'No hints used.',
  ];
  const parts = lines.map((t) => { const p = document.createElement('p'); p.textContent = t; return p; });
  const hints = d.hints || [];
  const h = document.createElement('h4');
  h.textContent = `Hints for ${item.word}`;
  parts.push(h);
  if (hints.length) {
    const ol = document.createElement('ol');
    ol.append(...hints.map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));
    parts.push(ol);
  } else {
    const p = document.createElement('p');
    p.textContent = 'Hints for this word are still brewing.';
    parts.push(p);
  }
  panel.replaceChildren(...parts);
}

// Double-tapping a word opens its details right under it. Focus stays on the word.
async function toggleDetails(btn, panel, item) {
  const open = btn.getAttribute('aria-expanded') !== 'true';
  btn.setAttribute('aria-expanded', String(open));
  panel.hidden = !open;
  if (!open) return;

  const cacheKey = `${dots.bank}|${item.key}`;
  if (dots.details.has(cacheKey)) return fillDetails(panel, item, dots.details.get(cacheKey));
  panel.textContent = 'Loading…';
  try {
    const { data, error } = await client.rpc('word_details', { p_bank: dots.bank, p_word: item.key });
    if (error) {
      if (isSignedOutError(error)) return showSignIn('You were signed out. Sign in again to get back to the bar.');
      throw error;
    }
    dots.details.set(cacheKey, data);
    fillDetails(panel, item, data);
  } catch {
    panel.textContent = "Couldn't load the details. Collapse the word and try again.";
  }
}

// Show (CG-34): focus stays on the choice, and the new list's count is read.
document.querySelectorAll('input[name="dots-show"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    loadDots({ announceIt: true });
  });
});

$('dots-letter').addEventListener('change', () => {
  dots.letter = $('dots-letter').value;
  dots.page = 1;
  renderDots();
  // Focus goes to the first letter heading, after the picker has closed.
  setTimeout(() => {
    const first = $('dots-list').querySelector('h3');
    if (first && currentScreen === 'dots-screen') first.focus();
  }, 300);
});

$('dots-sort').addEventListener('change', () => {
  dots.sort = $('dots-sort').value;
  dots.page = 1;
  renderDots();
  // As with Letter: focus goes to the first heading, after the picker has closed.
  setTimeout(() => {
    const first = $('dots-list').querySelector('h3');
    if (first && currentScreen === 'dots-screen') first.focus();
  }, 300);
});

function turnPage(step) {
  dots.page += step;
  renderDots();
  // Focus goes to the page line, so she hears which page she's on, then swipes on.
  // 300 milliseconds, the same wait as other focus moves, so VoiceOver on iPhone catches up.
  setTimeout(() => { if (currentScreen === 'dots-screen') $('dots-page').focus(); }, 300);
}
$('dots-prev').addEventListener('click', () => turnPage(-1));
$('dots-next').addEventListener('click', () => turnPage(1));

// ---------- Sign out ----------

$('signout-button').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  try {
    // 'local' signs out this device only, so Cindy stays signed in elsewhere.
    await client.auth.signOut({ scope: 'local' });
  } finally {
    busy = false;
    showSignIn('You are signed out. Cheers for now!');
  }
});

// ---------- Start up ----------

client.auth.onAuthStateChange((event) => {
  // Keep this light: the library asks that no other sign-in calls run in here.
  // If the sign-in runs out on its own (not from the Sign out button), go back to sign in.
  if (event === 'SIGNED_OUT' && !busy && GAME_SCREENS.includes(currentScreen)) {
    setTimeout(() => showSignIn('You were signed out. Sign in again to get back to the bar.'), 0);
  }
});

async function start() {
  // getSession waits for the library to read a reset link from the address first.
  const { data, error } = await client.auth.getSession();
  const session = data && data.session;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);

  if (linkErrorCode || (arrivedFromResetLink && (error || !session))) {
    // An old or already-used reset link.
    showScreen('reset-screen');
    showError('reset-error', 'That reset link has run out or was already used. If you already chose a new password with it, go back and sign in. Otherwise, send a new link below.');
  } else if (arrivedFromResetLink) {
    showScreen('newpass-screen');
  } else if (session) {
    // Returning visit: don't move focus on load, unless the welcome is due (CG-29).
    if (await welcomeDue()) showHomeWithWelcome(session.user);
    else showWelcome(session.user, '', false);
  } else {
    showSignIn('', false);
  }
}

start().catch(() => {
  showSignIn('', false);
  showError('signin-error', "Couldn't reach the game. Check your internet connection and try again.");
});

// CG-17: Filter and sort shows and hides Only top shelf words, Letter and Sort.
$('dots-filter-toggle').addEventListener('click', () => {
  const open = $('dots-filter-toggle').getAttribute('aria-expanded') !== 'true';
  $('dots-filter-toggle').setAttribute('aria-expanded', String(open));
  $('dots-filters').hidden = !open;
});
