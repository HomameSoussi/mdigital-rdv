/* M-Digital · Rendez-vous RH — M-AUTOMOTIV
   One static page: personal participant links (?t=) and the HR space (?admin=). */
(function () {
'use strict';
const SB_URL = 'https://xyckgatnleldpurkhkxa.supabase.co';
const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh5Y2tnYXRubGVsZHB1cmtoa3hhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwMjAsImV4cCI6MjExMTgwMTAyMH0.RRTo8PHisG4PJouCrIUOKP_2mvqRSENSUxCVRPV7B6c';
const TZ = 'Africa/Casablanca';
const params = new URLSearchParams(location.search);
const PTOKEN = params.get('t');
const ATOKEN = params.get('admin');
const BASE = location.origin + location.pathname;
const app = document.getElementById('app');
const nav = document.getElementById('nav');
const setAppTitle = t => { if (t) { const k = document.getElementById('appTitle'); if (k) k.textContent = t; } };

/* ---------------- helpers ---------------- */
class AppError extends Error { constructor(code) { super(code); this.code = code; } }
const MSG = {
  invalid_token: "Ce lien n'est pas valide. Utilisez le lien personnel reçu par e-mail.",
  campaign_draft: "Cette campagne n'est pas encore ouverte. Vous recevrez votre lien dès son ouverture.",
  campaign_closed: 'Les réservations sont clôturées pour cette campagne.',
  slot_taken: "Ce créneau vient d'être réservé par quelqu'un d'autre. Choisissez-en un autre.",
  already_booked: 'Un créneau est déjà réservé pour cette personne.',
  slot_past: 'Ce créneau est déjà passé.',
  slot_too_soon: 'Ce créneau est trop proche : choisissez-en un plus tard.',
  slot_not_found: "Ce créneau n'existe plus.",
  slot_invalid: "L'heure de fin doit être après l'heure de début.",
  slot_exists: 'Un créneau commence déjà à cette heure dans cette campagne.',
  not_admin: "Ce lien d'administration n'est pas valide ou a été révoqué.",
  not_found: 'Élément introuvable.',
  slot_booked: 'Ce créneau est réservé : libérez-le avant de le supprimer.',
  participant_booked: 'Cette personne a une réservation : libérez-la avant de la retirer.',
  campaign_has_bookings: 'Cette campagne contient des réservations : clôturez-la plutôt que de la supprimer.',
  email_exists: 'Une personne avec cet e-mail existe déjà.',
  person_invalid: 'Renseignez au moins un nom et un e-mail valide.',
  person_in_use: 'Cette personne fait partie de campagnes : désactivez-la plutôt.',
  title_required: 'Donnez un titre à la campagne.',
  no_webhook: "Enregistrez d'abord l'URL du flux Power Automate (Paramètres).",
  bad_url: "L'URL doit commencer par https://",
  cannot_remove_self: 'Vous ne pouvez pas révoquer votre propre accès.',
  network: 'Connexion impossible. Vérifiez votre réseau et réessayez.'
};
const msg = e => MSG[e && e.code] || 'Une erreur est survenue. Réessayez dans un instant.';

async function rpc(fn, args) {
  let r;
  try {
    r = await fetch(SB_URL + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY },
      body: JSON.stringify(args || {})
    });
  } catch (_) { throw new AppError('network'); }
  const text = await r.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch (_) {}
  if (!r.ok) throw new AppError((data && data.message) || 'error');
  return data;
}
const api = (fn, args) => rpc('rdv_a_' + fn, Object.assign({ p_token: ATOKEN }, args || {}));

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = true;
    else if (k === 'html') el.innerHTML = v; /* only for static, trusted markup */
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return el;
}
const put = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false));

const fmtDay = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
const fmtShort = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
const fmtDate = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' });
const fmtTime = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const fmtKey = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
const D = x => x instanceof Date ? x : new Date(x);
const dayLabel = d => cap(fmtDay.format(D(d)));
const shortDay = d => cap(fmtShort.format(D(d)));
const dayKey = d => fmtKey.format(D(d));
const hm = d => fmtTime.format(D(d));
const range = (a, b) => hm(a) + ' – ' + hm(b);
const when = (a, b) => dayLabel(a) + ', ' + range(a, b);
const plural = (n, one, many) => n + ' ' + (n > 1 ? many : one);

function tzOffsetMin(date) {
  const p = {}; for (const x of new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date)) p[x.type] = x.value;
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}
function casaToDate(dateStr, timeStr) {
  const [y, mo, d] = dateStr.split('-').map(Number), [hh, mi] = timeStr.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, hh, mi);
  const off = tzOffsetMin(new Date(guess));
  let ts = guess - off * 60000;
  const off2 = tzOffsetMin(new Date(ts)); if (off2 !== off) ts = guess - off2 * 60000;
  return new Date(ts);
}
const toCasaInput = iso => iso ? dayKey(iso) + 'T' + hm(iso) : '';
const fromCasaInput = v => v ? casaToDate(v.slice(0, 10), v.slice(11, 16)).toISOString() : '';
const toMin = t => { const [a, b] = t.split(':').map(Number); return a * 60 + b; };
const fromMin = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

let toastTimer;
function toast(text, isErr) {
  const t = document.getElementById('toast');
  t.textContent = text; t.className = 'show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, 4800);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch (_) {
    const ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text; document.body.append(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (_) {} ta.remove(); return ok;
  }
}
async function run(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); } catch (e) { toast(msg(e), true); return undefined; } finally { if (btn) btn.disabled = false; }
}
function fatal(title, text) {
  put(app, h('div', { class: 'fatal' }, h('span', { class: 'kicker kline' }, 'Rendez-vous'), h('h1', null, title), h('p', { class: 'lead', style: 'margin:0 auto' }, text)));
}

/* ---------------- modal ---------------- */
function modal(build) {
  return new Promise(resolve => {
    const d = h('dialog');
    let done = false;
    const close = v => { if (done) return; done = true; d.close(); d.remove(); resolve(v); };
    d.addEventListener('cancel', e => { e.preventDefault(); close(null); });
    put(d, h('div', { class: 'dlg' }, build(close)));
    document.body.append(d); d.showModal();
    const f = d.querySelector('[autofocus]') || d.querySelector('input,select,textarea,button.btn-violet,button.btn-signal');
    if (f) f.focus();
  });
}
function confirmBox(title, text, okLabel, danger) {
  return modal(close => [
    h('h2', null, title), h('p', { class: 'muted', style: 'margin:0;white-space:pre-line' }, text),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn btn-line', onclick: () => close(false) }, 'Annuler'),
      h('button', { type: 'button', class: 'btn ' + (danger ? 'btn-signal' : 'btn-violet'), onclick: () => close(true) }, okLabel || 'Confirmer'))
  ]);
}
function field(f) {
  let input;
  if (f.type === 'textarea') input = h('textarea', { rows: f.rows || 4, placeholder: f.placeholder || null }, f.value || '');
  else if (f.type === 'select') input = h('select', null, f.options.map(o => h('option', { value: o[0], selected: o[0] === f.value }, o[1])));
  else input = h('input', { type: f.type || 'text', value: f.value == null ? '' : f.value, placeholder: f.placeholder || null, min: f.min, max: f.max, step: f.step });
  input.dataset.key = f.key;
  return h('label', { class: 'f' + (f.grow ? ' grow' : '') }, h('span', null, f.label), input, f.hint ? h('small', { class: 'hint' }, f.hint) : null);
}
function formBox(title, fields, okLabel, intro) {
  return modal(close => {
    const els = fields.map(field);
    const collect = () => { const o = {}; els.forEach(l => { const i = l.querySelector('[data-key]'); o[i.dataset.key] = i.value; }); return o; };
    return [h('h2', null, title), intro ? h('p', { class: 'muted', style: 'margin:0 0 14px' }, intro) : null,
      h('div', { class: 'stack' }, els),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn btn-line', onclick: () => close(null) }, 'Annuler'),
        h('button', { type: 'button', class: 'btn btn-violet', onclick: () => close(collect()) }, okLabel || 'Enregistrer'))];
  });
}

/* =====================================================================
   PARTICIPANT
   ===================================================================== */
let board = null, busy = false;
async function loadBoard(silent) {
  try { board = await rpc('rdv_board', { p_token: PTOKEN }); renderBoard(); }
  catch (e) {
    if (e.code === 'campaign_draft') fatal('Bientôt disponible', msg(e));
    else if (!silent || e.code === 'invalid_token') fatal('Lien non valide', msg(e));
  }
}
function renderBoard() {
  const c = board.campaign, me = board.me, now = Date.now();
  const contact = board.hr_contact || 'les Ressources humaines';
  setAppTitle(board.app_title);
  document.title = c.title + ' · M-AUTOMOTIV';
  const slots = board.slots.map(s => Object.assign({}, s, { start: D(s.starts_at), end: D(s.ends_at) }));
  const mine = slots.find(s => s.mine);
  const minNotice = (c.min_notice_hours || 0) * 3600000;
  const visible = slots.filter(s => s.end.getTime() > now || s.mine);
  const groups = new Map();
  for (const s of visible) { const k = dayKey(s.start); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); }
  const bookable = visible.filter(s => !s.booked && s.start.getTime() > now + minNotice).length;

  const card = s => {
    const t = range(s.start, s.end);
    if (s.mine) return h('div', { class: 'slot mine' }, h('span', { class: 't' }, t), h('span', { class: 's' }, 'Votre créneau'));
    if (s.booked) return h('div', { class: 'slot taken', title: s.booked_by ? 'Réservé par ' + s.booked_by : 'Réservé' },
      h('span', { class: 't' }, t), h('span', { class: 's' }, s.booked_by ? s.booked_by : 'Réservé'), s.department ? h('span', { class: 's' }, s.department) : null);
    const tooSoon = s.start.getTime() <= now + minNotice;
    const off = !!mine || !c.open || tooSoon;
    return h('button', { type: 'button', class: 'slot free', disabled: off, 'aria-label': when(s.start, s.end) + (tooSoon ? ', trop proche' : ', libre'), onclick: () => confirmSlot(s) },
      h('span', { class: 't' }, t), h('span', { class: 's' }, tooSoon ? 'Trop proche' : 'Libre'));
  };

  put(app,
    h('section', { class: 'hero' },
      h('span', { class: 'kicker kline' }, 'Rendez-vous · Ressources humaines'),
      h('h1', null, c.title),
      c.description ? h('p', { class: 'lead', style: 'white-space:pre-line' }, c.description) : null,
      h('p', { style: 'margin:16px 0 0' }, 'Bonjour ', h('strong', null, me.name), me.department ? h('span', { class: 'muted' }, ' · ' + me.department) : null)),
    h('div', { class: 'info' },
      h('div', null, h('span', { class: 'kicker' }, 'Format'), h('span', null, c.mode === 'teams' ? 'Réunion Microsoft Teams' : 'Sur place' + (c.location ? ' · ' + c.location : ''))),
      c.close_at ? h('div', null, h('span', { class: 'kicker' }, 'Réserver avant le'), h('span', null, cap(fmtDate.format(D(c.close_at))) + ', ' + hm(c.close_at))) : null,
      h('div', null, h('span', { class: 'kicker' }, 'Fuseau'), h('span', null, 'Heure du Maroc'))),
    mine ? h('div', { class: 'banner ok' }, h('strong', null, 'Votre créneau est réservé : ' + when(mine.start, mine.end) + '.'), h('br'),
      h('span', { class: 'muted' }, c.mode === 'teams' ? "L'invitation Teams arrive dans votre agenda Outlook. " : "L'invitation arrive dans votre agenda Outlook. ", 'Pour tout changement, contactez ' + contact + '.')) : null,
    !mine && !c.open ? h('div', { class: 'banner warn' }, msg({ code: 'campaign_closed' }) + ' Pour toute question, contactez ' + contact + '.') : null,
    !mine && c.open && visible.length > 0 && !bookable ? h('div', { class: 'banner warn' }, 'Tous les créneaux sont pris pour le moment. De nouveaux créneaux peuvent être ajoutés : revenez plus tard ou contactez ' + contact + '.') : null,
    h('div', { class: 'legend' }, h('span', null, h('i', { class: 'sw' }), 'Libre'), h('span', null, h('i', { class: 'sw taken' }), 'Déjà réservé'), h('span', null, h('i', { class: 'sw mine' }), 'Votre créneau')),
    visible.length ? Array.from(groups.values()).map(list => h('section', { class: 'day-block' },
      h('span', { class: 'kicker' }, dayLabel(list[0].start)), h('div', { class: 'slots' }, list.map(card))))
      : h('div', { class: 'empty' }, "Aucun créneau n'est encore disponible. Revenez un peu plus tard.")
  );
}
async function confirmSlot(s) {
  const ok = await modal(close => [
    h('span', { class: 'kicker kline' }, 'Confirmation'), h('h2', { style: 'margin-top:10px' }, when(s.start, s.end)),
    h('p', { class: 'muted', style: 'margin:0' }, 'Une fois confirmé, ce créneau est bloqué à votre nom : les autres participants le verront comme réservé et ne pourront plus le prendre.'),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn btn-line', onclick: () => close(false) }, 'Annuler'),
      h('button', { type: 'button', class: 'btn btn-signal arrow', autofocus: true, onclick: () => close(true) }, 'Réserver ce créneau'))]);
  if (!ok || busy) return;
  busy = true;
  try { await rpc('rdv_book', { p_token: PTOKEN, p_slot_id: s.id }); toast('Créneau réservé. Votre invitation est en route.'); }
  catch (e) { toast(msg(e), true); }
  finally { busy = false; loadBoard(true); }
}
function startParticipant() {
  loadBoard(false);
  setInterval(() => { if (!document.querySelector('dialog[open]') && document.visibilityState === 'visible') loadBoard(true); }, 15000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !document.querySelector('dialog[open]')) loadBoard(true); });
}

/* =====================================================================
   HR SPACE
   ===================================================================== */
const WEEK = [['Lun', 1], ['Mar', 2], ['Mer', 3], ['Jeu', 4], ['Ven', 5], ['Sam', 6], ['Dim', 0]];
const STATUS = { draft: ['Brouillon', 'b-draft'], open: ['Ouverte', 'b-open'], closed: ['Clôturée', 'b-closed'] };
const statusBadge = s => h('span', { class: 'badge ' + STATUS[s][1] }, STATUS[s][0]);
let me = null;
const go = hash => { location.hash = hash; };

function renderNav(active) {
  const link = (href, label, key) => h('a', { href, class: active === key ? 'on' : null }, label);
  put(nav, h('nav', { class: 'nav' }, link('#/', 'Campagnes', 'c'), link('#/annuaire', 'Annuaire', 'p'), link('#/parametres', 'Paramètres', 's')),
    me ? h('span', { class: 'who' }, me.name) : null);
}
async function route() {
  const parts = (location.hash.replace(/^#\/?/, '') || '').split('/');
  window.scrollTo(0, 0);
  try {
    if (!me) { me = await api('whoami'); setAppTitle(me.app_title); }
    if (parts[0] === 'c' && parts[1]) { renderNav('c'); await viewCampaign(parts[1], parts[2] || 'suivi'); }
    else if (parts[0] === 'annuaire') { renderNav('p'); await viewPeople(); }
    else if (parts[0] === 'parametres') { renderNav('s'); await viewSettings(); }
    else { renderNav('c'); await viewCampaigns(); }
  } catch (e) {
    if (e.code === 'not_admin') { put(nav); fatal('Accès refusé', msg(e)); }
    else fatal('Oups', msg(e));
  }
}

/* ---------- campaigns list ---------- */
async function viewCampaigns() {
  const list = await api('campaigns');
  document.title = 'Campagnes · Rendez-vous RH';
  const newBtn = h('button', { type: 'button', class: 'btn btn-violet arrow', onclick: newCampaign }, 'Nouvelle campagne');
  const card = c => {
    const pct = c.participants ? Math.round(100 * c.booked / c.participants) : 0;
    return h('a', { class: 'ccard', href: '#/c/' + c.id },
      h('div', { class: 'spread' }, statusBadge(c.status), h('span', { class: 'kicker muted' }, c.mode === 'teams' ? 'Teams' : 'Sur place')),
      h('h2', null, c.title),
      h('div', { class: 'muted', style: 'font-size:13.5px' }, c.first_slot ? 'Du ' + shortDay(c.first_slot) + ' au ' + shortDay(c.last_slot) : 'Aucun créneau pour le moment'),
      h('div', null, h('div', { class: 'spread', style: 'font-size:13.5px;margin-bottom:8px' },
        h('span', null, h('strong', { class: 'num' }, c.booked + ' / ' + c.participants), ' réservés'),
        h('span', { class: 'muted num' }, plural(c.free_future, 'créneau libre', 'créneaux libres'))),
        h('div', { class: 'bar' }, h('i', { style: 'width:' + pct + '%' }))),
      h('span', { class: 'kicker', style: 'color:var(--violet)' }, 'Ouvrir →'));
  };
  put(app,
    h('section', { class: 'hero spread', style: 'align-items:flex-end' },
      h('div', null, h('span', { class: 'kicker kline' }, 'Ressources humaines'), h('h1', null, 'Campagnes de rendez-vous'),
        h('p', { class: 'lead' }, 'Entretiens, cadrages, visites : chaque campagne a ses créneaux, ses participants et ses liens personnels. Une réservation est verrouillée : personne ne peut prendre ou modifier le créneau d’un autre.')),
      newBtn),
    !me.webhook ? h('div', { class: 'banner warn' }, h('strong', null, 'Invitations Outlook non configurées. '), 'Les réservations fonctionnent, mais aucune invitation ne part tant que le flux Power Automate n’est pas branché. ', h('a', { href: '#/parametres' }, 'Configurer')) : null,
    list.length ? h('div', { class: 'grid-cards' }, list.map(card))
      : h('div', { class: 'empty' }, 'Aucune campagne. Créez la première avec « Nouvelle campagne ».'));
}
async function newCampaign() {
  const v = await formBox('Nouvelle campagne', [
    { key: 'title', label: 'Titre', placeholder: 'ex. Entretiens annuels 2027' },
    { key: 'description', label: 'Message aux participants', type: 'textarea', rows: 3, hint: 'Affiché en haut de la page de réservation.' }], 'Créer');
  if (!v) return;
  const id = await run(null, () => api('campaign_save', { p_id: null, p_data: v }));
  if (id) go('#/c/' + id + '/parametres');
}

/* ---------- campaign detail ---------- */
async function viewCampaign(id, tab) {
  const data = await api('campaign', { p_id: id });
  const c = data.campaign, P = data.participants, S = data.slots, now = Date.now();
  document.title = c.title + ' · Rendez-vous RH';
  const booked = P.filter(p => p.booking_id).length;
  const freeFuture = S.filter(s => !s.booking_id && D(s.starts_at).getTime() > now);
  const reload = () => viewCampaign(id, tab);

  const setStatus = async (st, btn) => {
    if (st === 'open' && !S.length) { toast('Ajoutez des créneaux avant d’ouvrir la campagne.', true); return; }
    if (await run(btn, () => api('campaign_save', { p_id: id, p_data: { status: st } }))) { toast(st === 'open' ? 'Campagne ouverte : les liens fonctionnent.' : st === 'closed' ? 'Campagne clôturée.' : 'Campagne repassée en brouillon.'); reload(); }
  };
  const actions = [];
  if (c.status === 'draft') actions.push(h('button', { type: 'button', class: 'btn btn-signal arrow', onclick: e => setStatus('open', e.currentTarget) }, 'Ouvrir la campagne'));
  if (c.status === 'open') actions.push(h('button', { type: 'button', class: 'btn btn-line', onclick: e => setStatus('closed', e.currentTarget) }, 'Clôturer'));
  if (c.status === 'closed') actions.push(h('button', { type: 'button', class: 'btn btn-line', onclick: e => setStatus('open', e.currentTarget) }, 'Rouvrir'));
  actions.push(h('button', { type: 'button', class: 'btn btn-line', onclick: async e => {
    if (!await confirmBox('Dupliquer la campagne ?', 'Une copie en brouillon est créée avec les mêmes paramètres et les mêmes participants (nouveaux liens). Les créneaux ne sont pas copiés.', 'Dupliquer')) return;
    const nid = await run(e.currentTarget, () => api('campaign_duplicate', { p_id: id })); if (nid) { toast('Copie créée.'); go('#/c/' + nid + '/parametres'); }
  } }, 'Dupliquer'));

  const T = [['suivi', 'Suivi'], ['creneaux', 'Créneaux'], ['participants', 'Participants'], ['parametres', 'Paramètres']];
  const body = h('div');
  put(app,
    h('section', { class: 'hero' },
      h('a', { class: 'back', href: '#/' }, '← Campagnes'),
      h('div', { class: 'spread', style: 'align-items:flex-end;margin-top:14px' },
        h('div', null, statusBadge(c.status), h('h1', null, c.title)),
        h('div', { class: 'row' }, actions))),
    h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('b', null, P.length), h('span', null, 'Participants')),
      h('div', { class: 'stat' }, h('b', null, booked), h('span', null, 'Réservés')),
      h('div', { class: 'stat' }, h('b', null, P.length - booked), h('span', null, 'En attente')),
      h('div', { class: 'stat' }, h('b', null, freeFuture.length), h('span', null, 'Créneaux libres'))),
    h('nav', { class: 'tabs' }, T.map(([k, l]) => h('a', { href: '#/c/' + id + '/' + k, class: tab === k ? 'on' : null }, l))),
    body);
  const ctx = { id, c, P, S, freeFuture, reload, body };
  if (tab === 'creneaux') tabSlots(ctx);
  else if (tab === 'participants') await tabParticipants(ctx);
  else if (tab === 'parametres') tabSettings(ctx);
  else tabFollow(ctx);
}

const linkOf = p => BASE + '?t=' + p.token;
function fillTemplate(tpl, c, p) {
  return (tpl || 'Bonjour {prenom},\n\nMerci de réserver votre créneau pour « {campagne} » via votre lien personnel :\n{lien}\n\nBien cordialement,')
    .split('{prenom}').join((p.name || '').split(' ')[0]).split('{nom}').join(p.name || '').split('{campagne}').join(c.title)
    .split('{lien}').join(linkOf(p)).split('{direction}').join(p.department || '')
    .split('{date_limite}').join(c.close_at ? cap(fmtDate.format(D(c.close_at))) + ' à ' + hm(c.close_at) : '');
}
const mailto = (c, p) => 'mailto:' + encodeURIComponent(p.email) + '?subject=' + encodeURIComponent(c.title) + '&body=' + encodeURIComponent(fillTemplate(c.email_template, c, p));

function tabFollow({ id, c, P, S, freeFuture, reload, body }) {
  let filter = 'all', q = '';
  const pending = P.filter(p => !p.booking_id);
  const tableBox = h('div');
  const checklist = c.status === 'draft' ? h('div', { class: 'card' },
    h('h2', null, 'Mise en route'), h('p', { class: 'muted', style: 'margin:0' }, 'Quatre étapes avant d’envoyer les liens.'),
    h('ul', { class: 'checklist' }, [
      [P.length > 0, 'Ajouter les participants', '#/c/' + id + '/participants'],
      [S.length > 0, 'Créer les créneaux', '#/c/' + id + '/creneaux'],
      [!!me.webhook, 'Brancher les invitations Outlook (une seule fois)', '#/parametres'],
      [false, 'Ouvrir la campagne, puis envoyer les liens (bouton E-mail ou export)', null]
    ].map(([done, label, href]) => h('li', { class: done ? 'done' : null }, h('span', { class: 'dot' }, done ? '✓' : ''), h('span', { class: 'l' }, href && !done ? h('a', { href }, label) : label))))) : null;

  const invite = p => {
    if (!p.booking_id) return h('span', { class: 'muted' }, '—');
    const m = { ok: ['Envoyée', 'b-ok'], sent: ['Transmise', 'b-wait'], error: ['Échec', 'b-warn'], none: ['Non envoyée', 'b-warn'] }[p.invite] || ['—', 'b-wait'];
    return h('span', { class: 'badge ' + m[1], title: p.invite === 'none' ? 'Aucun flux configuré au moment de la réservation' : (p.invite_detail || '') }, m[0]);
  };
  const bookFor = async p => {
    if (!freeFuture.length) { toast('Aucun créneau libre : ajoutez-en dans l’onglet Créneaux.', true); return; }
    const v = await formBox('Réserver pour ' + p.name, [{ key: 'slot', label: 'Créneau', type: 'select', options: freeFuture.map(s => [s.id, when(s.starts_at, s.ends_at)]) }], 'Réserver',
      'Le créneau est bloqué au nom de la personne et l’invitation lui est envoyée.');
    if (!v) return;
    if (await run(null, () => api('book_for', { p_participant: p.id, p_slot: v.slot }))) { toast('Créneau réservé pour ' + p.name + '.'); reload(); }
  };
  const release = async p => {
    if (!await confirmBox('Libérer le créneau de ' + p.name + ' ?', when(p.starts_at, p.ends_at) + '\n\nLe créneau redevient libre et la personne pourra en choisir un autre. Pensez à annuler la réunion dans Outlook.', 'Libérer', true)) return;
    if (await run(null, () => api('release', { p_booking: p.booking_id }))) { toast('Créneau libéré.'); reload(); }
  };
  const remove = async p => {
    if (!await confirmBox('Retirer ' + p.name + ' de la campagne ?', 'Son lien personnel ne fonctionnera plus.', 'Retirer', true)) return;
    if (await run(null, () => api('participant_remove', { p_participant: p.id }))) { toast(p.name + ' retiré.'); reload(); }
  };

  const draw = () => {
    const rows = P.filter(p => (filter === 'all' || (filter === 'wait' ? !p.booking_id : !!p.booking_id)) &&
      (!q || (p.name + ' ' + (p.department || '') + ' ' + p.email).toLowerCase().includes(q)));
    put(tableBox, P.length ? h('div', { class: 'tw' }, h('table', null,
      h('thead', null, h('tr', null, h('th', null, 'Participant'), h('th', null, 'Créneau'), h('th', null, 'Invitation'), h('th', null, ''))),
      h('tbody', null, rows.length ? rows.map(p => h('tr', null,
        h('td', null, h('strong', null, p.name), h('span', { class: 'sub' }, [p.department, p.job_title].filter(Boolean).join(' · ') || p.email)),
        h('td', null, p.booking_id ? [h('span', { class: 'badge b-booked' }, 'Réservé'), h('span', { class: 'sub num' }, when(p.starts_at, p.ends_at)), p.booked_by === 'admin' ? h('span', { class: 'sub' }, 'Réservé par les RH') : null] : h('span', { class: 'badge b-wait' }, 'En attente')),
        h('td', null, invite(p)),
        h('td', { class: 'acts' },
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: async () => toast(await copy(linkOf(p)) ? 'Lien de ' + p.name + ' copié.' : 'Copie impossible.') }, 'Lien'),
          h('a', { class: 'btn btn-ghost', href: mailto(c, p) }, 'E-mail'),
          p.booking_id ? [h('button', { type: 'button', class: 'btn btn-ghost', onclick: async () => { if (await run(null, () => api('resend', { p_booking: p.booking_id }))) { toast('Invitation renvoyée.'); setTimeout(reload, 2500); } } }, 'Renvoyer'),
                          h('button', { type: 'button', class: 'btn btn-ghost danger', onclick: () => release(p) }, 'Libérer')]
            : [h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => bookFor(p) }, 'Réserver pour'),
               h('button', { type: 'button', class: 'btn btn-ghost danger', onclick: () => remove(p) }, 'Retirer')])))
        : h('tr', null, h('td', { colspan: 4, class: 'muted' }, 'Aucun résultat.')))))
      : h('div', { class: 'empty' }, 'Aucun participant. ', h('a', { href: '#/c/' + id + '/participants' }, 'Ajouter depuis l’annuaire')));
  };
  const chip = (k, label) => h('button', { type: 'button', class: 'chip' + (filter === k ? ' on' : ''), onclick: () => { filter = k; put(chipsBox, chips()); draw(); } }, label);
  const chips = () => [chip('all', 'Tous · ' + P.length), chip('wait', 'En attente · ' + pending.length), chip('ok', 'Réservés · ' + (P.length - pending.length))];
  const chipsBox = h('div', { class: 'chips' }, chips());
  const search = h('input', { type: 'search', placeholder: 'Rechercher…', oninput: e => { q = e.target.value.trim().toLowerCase(); draw(); } });

  const exportCsv = () => {
    const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const lines = [['Nom', 'E-mail', 'Direction', 'Fonction', 'Statut', 'Date', 'Heure', 'Réservé par', 'Lien personnel'].map(esc).join(';')]
      .concat(P.map(p => [p.name, p.email, p.department, p.job_title, p.booking_id ? 'Réservé' : 'En attente',
        p.booking_id ? dayLabel(p.starts_at) : '', p.booking_id ? range(p.starts_at, p.ends_at) : '', p.booking_id ? (p.booked_by === 'admin' ? 'RH' : 'Participant') : '', linkOf(p)].map(esc).join(';')));
    const a = h('a', { href: URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })), download: c.title.replace(/[^\w\-]+/g, '_') + '.csv' });
    document.body.append(a); a.click(); a.remove();
  };
  put(body, checklist,
    h('div', { class: 'spread', style: 'margin-top:20px' }, h('div', { class: 'row', style: 'align-items:center' }, chipsBox, search),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-line btn-sm', disabled: !pending.length, onclick: async () => toast(await copy(pending.map(p => p.name + ' : ' + linkOf(p)).join('\n')) ? plural(pending.length, 'lien copié', 'liens copiés') + ' (personnes en attente).' : 'Copie impossible.') }, 'Copier les liens en attente'),
        h('button', { type: 'button', class: 'btn btn-line btn-sm', disabled: !P.length, onclick: exportCsv }, 'Exporter (Excel)'))),
    tableBox);
  draw();
}

function tabSlots({ id, c, S, reload, body }) {
  const now = Date.now();
  const first = (() => { let d = new Date(dayKey(new Date(now + 86400000)) + 'T12:00:00Z'); while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d = new Date(d.getTime() + 86400000); return d.toISOString().slice(0, 10); })();
  const from = h('input', { type: 'date', value: first }), to = h('input', { type: 'date', value: first });
  const wd = c.weekdays || [1, 2, 3, 4, 5];
  const days = WEEK.map(([l, n]) => { const i = h('input', { type: 'checkbox', checked: wd.includes(n) }); i.dataset.n = n; return [l, i]; });
  const st = h('input', { type: 'time', value: c.day_start || '09:00', step: 300 }), en = h('input', { type: 'time', value: c.day_end || '12:00', step: 300 });
  const dur = h('input', { type: 'number', value: c.slot_minutes, min: 5, max: 480, step: 5 }), pause = h('input', { type: 'number', value: c.pause_minutes == null ? 15 : c.pause_minutes, min: 0, max: 240, step: 5 });
  const preview = h('p', { class: 'muted', style: 'margin:14px 0 0;font-size:13.5px' });
  const gen = () => {
    const out = []; const sel = days.filter(([, i]) => i.checked).map(([, i]) => +i.dataset.n);
    if (!from.value || !st.value || !en.value || !(+dur.value > 0)) return out;
    let d = new Date(from.value + 'T12:00:00Z'); const last = new Date((to.value || from.value) + 'T12:00:00Z'); let guard = 0;
    while (d <= last && guard++ < 120) {
      if (sel.includes(d.getUTCDay())) {
        const iso = d.toISOString().slice(0, 10); let cur = toMin(st.value); const end = toMin(en.value);
        while (cur + +dur.value <= end) { const s = casaToDate(iso, fromMin(cur)); if (s.getTime() > Date.now()) out.push({ starts_at: s.toISOString(), ends_at: new Date(s.getTime() + +dur.value * 60000).toISOString() }); cur += +dur.value + Math.max(0, +pause.value || 0); }
      }
      d = new Date(d.getTime() + 86400000);
    }
    return out;
  };
  const upd = () => { const n = gen().length; preview.textContent = n ? '→ ' + plural(n, 'créneau', 'créneaux') + ' de ' + dur.value + ' min (heure du Maroc). Les doublons sont ignorés.' : '→ Aucun créneau avec ces paramètres.'; };
  [from, to, st, en, dur, pause].forEach(i => i.addEventListener('input', upd)); days.forEach(([, i]) => i.addEventListener('change', upd));
  const add = h('button', { type: 'button', class: 'btn btn-violet', onclick: async e => {
    const g = gen(); if (!g.length) { toast('Aucun créneau à ajouter.', true); return; }
    const n = await run(e.currentTarget, () => api('slots_add', { p_campaign: id, p_slots: g }));
    if (n != null) { toast(plural(n, 'créneau ajouté', 'créneaux ajoutés') + '.'); reload(); }
  } }, 'Ajouter les créneaux');
  upd();

  const rows = []; let last = null;
  for (const s of S) {
    const k = dayKey(s.starts_at); if (k !== last) { rows.push(h('tr', { class: 'day' }, h('td', { colspan: 3 }, dayLabel(s.starts_at)))); last = k; }
    const past = D(s.ends_at).getTime() <= now;
    rows.push(h('tr', null, h('td', { class: 'num', style: 'white-space:nowrap' }, range(s.starts_at, s.ends_at)),
      h('td', null, s.booking_id ? [h('span', { class: 'badge b-booked' }, 'Réservé'), ' ', s.name, s.department ? h('span', { class: 'sub' }, s.department) : null] : h('span', { class: 'badge b-wait' }, past ? 'Passé' : 'Libre')),
      h('td', { class: 'acts' }, s.booking_id ? null : [
        !past ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => editSlot(s) }, 'Modifier') : null,
        h('button', { type: 'button', class: 'btn btn-ghost danger', onclick: async () => { if (await run(null, () => api('slot_delete', { p_slot: s.id }))) { toast('Créneau supprimé.'); reload(); } } }, 'Supprimer')])));
  }
  async function editSlot(s) {
    const mins = Math.round((D(s.ends_at) - D(s.starts_at)) / 60000);
    const v = await formBox('Modifier le créneau', [
      { key: 'date', label: 'Date', type: 'date', value: dayKey(s.starts_at) },
      { key: 'time', label: 'Début (heure du Maroc)', type: 'time', value: hm(s.starts_at) },
      { key: 'dur', label: 'Durée (min)', type: 'number', value: mins, min: 5, max: 480, step: 5 }], 'Enregistrer',
      'Seul un créneau libre peut être modifié.');
    if (!v || !v.date || !v.time) return;
    const start = casaToDate(v.date, v.time), end = new Date(start.getTime() + Math.max(5, +v.dur || mins) * 60000);
    if (await run(null, () => api('slot_update', { p_slot: s.id, p_starts_at: start.toISOString(), p_ends_at: end.toISOString() }))) { toast('Créneau modifié.'); reload(); }
  }
  put(body,
    h('div', { class: 'card' }, h('h2', null, 'Générer des créneaux'),
      h('p', { class: 'muted', style: 'margin:0 0 18px' }, 'Choisissez une période, des jours et une plage horaire : l’outil découpe les créneaux. Un créneau réservé ne peut pas être supprimé ; libérez-le depuis le Suivi.'),
      h('div', { class: 'row' }, h('label', { class: 'f' }, h('span', null, 'Du'), from), h('label', { class: 'f' }, h('span', null, 'Au'), to),
        h('div', { class: 'f' }, h('span', null, 'Jours'), h('div', { class: 'days' }, days.map(([l, i]) => h('label', null, i, l)))),
      h('a', { class: 'btn btn-ghost', style: 'align-self:flex-end', href: '#/c/' + id + '/parametres' }, 'Changer les valeurs par défaut')),
      h('div', { class: 'row', style: 'margin-top:14px' }, h('label', { class: 'f' }, h('span', null, 'De'), st), h('label', { class: 'f' }, h('span', null, 'À'), en),
        h('label', { class: 'f' }, h('span', null, 'Durée (min)'), dur), h('label', { class: 'f' }, h('span', null, 'Pause (min)'), pause), add),
      preview),
    S.length ? h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'Heure'), h('th', null, 'Statut'), h('th', null, ''))), h('tbody', null, rows)))
      : h('div', { class: 'empty' }, 'Aucun créneau. Générez-les ci-dessus.'));
}

async function tabParticipants({ id, P, reload, body }) {
  const people = (await api('people')).filter(p => p.active);
  const inCamp = new Set(P.map(p => p.person_id));
  const avail = people.filter(p => !inCamp.has(p.id));
  const depts = Array.from(new Set(avail.map(p => p.department).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'fr'));
  const chosen = new Set(); let q = '', dept = '';
  const list = h('div', { class: 'pick' });
  const addBtn = h('button', { type: 'button', class: 'btn btn-violet', onclick: async e => {
    const n = await run(e.currentTarget, () => api('participants_add', { p_campaign: id, p_people: Array.from(chosen) }));
    if (n != null) { toast(plural(n, 'participant ajouté', 'participants ajoutés') + '.'); go('#/c/' + id + '/suivi'); }
  } });
  const visible = () => avail.filter(p => (!dept || p.department === dept) && (!q || (p.name + ' ' + p.email + ' ' + (p.job_title || '')).toLowerCase().includes(q)));
  const refresh = () => { addBtn.textContent = 'Ajouter la sélection (' + chosen.size + ')'; addBtn.disabled = !chosen.size; };
  const draw = () => {
    const v = visible();
    put(list, v.length ? v.map(p => { const cb = h('input', { type: 'checkbox', checked: chosen.has(p.id), onchange: e => { e.target.checked ? chosen.add(p.id) : chosen.delete(p.id); refresh(); } });
      return h('label', null, cb, h('span', null, h('strong', null, p.name), h('span', { class: 'muted' }, ' · ' + [p.department, p.job_title].filter(Boolean).join(' · ')))); })
      : h('div', { class: 'muted', style: 'padding:16px' }, avail.length ? 'Aucun résultat.' : 'Tout l’annuaire actif fait déjà partie de cette campagne.'));
    refresh();
  };
  const sel = h('select', { onchange: e => { dept = e.target.value; draw(); } }, h('option', { value: '' }, 'Toutes les directions'), depts.map(d => h('option', { value: d }, d)));
  put(body, h('div', { class: 'card' },
    h('div', { class: 'spread' }, h('div', null, h('h2', null, 'Ajouter depuis l’annuaire'), h('p', { class: 'muted', style: 'margin:0' }, plural(P.length, 'participant', 'participants') + ' dans cette campagne. Chaque personne ajoutée reçoit un lien personnel.')),
      h('a', { class: 'btn btn-line btn-sm', href: '#/annuaire' }, 'Gérer l’annuaire')),
    people.length ? [
      h('div', { class: 'row', style: 'margin-top:18px' },
        h('label', { class: 'f grow' }, h('span', null, 'Rechercher'), h('input', { type: 'search', placeholder: 'Nom, e-mail, fonction…', oninput: e => { q = e.target.value.trim().toLowerCase(); draw(); } })),
        h('label', { class: 'f' }, h('span', null, 'Direction'), sel),
        h('button', { type: 'button', class: 'btn btn-line', onclick: () => { visible().forEach(p => chosen.add(p.id)); draw(); } }, 'Tout cocher'),
        h('button', { type: 'button', class: 'btn btn-line', onclick: () => { chosen.clear(); draw(); } }, 'Décocher')),
      list, h('div', { class: 'row', style: 'margin-top:14px' }, addBtn)]
      : h('div', { class: 'empty' }, 'L’annuaire est vide. ', h('a', { href: '#/annuaire' }, 'Importez vos collaborateurs'), ' puis revenez ici.')));
  draw();
}

function tabSettings({ id, c, P, reload, body }) {
  const F = {};
  const inp = (k, attrs) => (F[k] = h('input', Object.assign({ type: 'text', value: c[k] == null ? '' : c[k] }, attrs || {})));
  const ta = (k, rows) => (F[k] = h('textarea', { rows: rows || 4 }, c[k] || ''));
  const L = (label, el, hint, grow) => h('label', { class: 'f' + (grow ? ' grow' : '') }, h('span', null, label), el, hint ? h('small', { class: 'hint' }, hint) : null);
  const modeT = h('input', { type: 'radio', name: 'mode', checked: c.mode === 'teams' }), modeO = h('input', { type: 'radio', name: 'mode', checked: c.mode === 'onsite' });
  const names = h('input', { type: 'checkbox', checked: c.show_names });
  const closeAt = h('input', { type: 'datetime-local', value: toCasaInput(c.close_at) });
  const dStart = h('input', { type: 'time', value: c.day_start || '09:00', step: 300 }), dEnd = h('input', { type: 'time', value: c.day_end || '12:00', step: 300 });
  const wd = c.weekdays || [1, 2, 3, 4, 5];
  const wdBoxes = WEEK.map(([l, n]) => { const i = h('input', { type: 'checkbox', checked: wd.includes(n) }); i.dataset.n = n; return [l, i]; });
  const save = h('button', { type: 'button', class: 'btn btn-violet', onclick: async e => {
    const data = {
      title: F.title.value, description: F.description.value, mode: modeT.checked ? 'teams' : 'onsite', location: F.location.value,
      slot_minutes: Math.min(480, Math.max(5, +F.slot_minutes.value || 45)), pause_minutes: Math.min(240, Math.max(0, +F.pause_minutes.value || 0)),
      day_start: dStart.value || '09:00', day_end: dEnd.value || '12:00', weekdays: wdBoxes.filter(([, i]) => i.checked).map(([, i]) => +i.dataset.n),
      min_notice_hours: Math.max(0, +F.min_notice_hours.value || 0), close_at: fromCasaInput(closeAt.value),
      show_names: names.checked, meeting_title: F.meeting_title.value, meeting_message: F.meeting_message.value,
      extra_attendees: F.extra_attendees.value, email_template: F.email_template.value };
    if (await run(e.currentTarget, () => api('campaign_save', { p_id: id, p_data: data }))) { toast('Paramètres enregistrés.'); reload(); }
  } }, 'Enregistrer');
  put(body,
    h('div', { class: 'card stack' }, h('h2', null, 'La campagne'),
      L('Titre', inp('title'), null, true),
      L('Message aux participants', ta('description', 3), 'Affiché en haut de la page de réservation.'),
      h('div', { class: 'row' },
        h('div', { class: 'f' }, h('span', null, 'Format'), h('div', { class: 'seg' }, h('label', null, modeT, 'Teams'), h('label', null, modeO, 'Sur place'))),
        L('Lieu (si sur place)', inp('location', { placeholder: 'ex. Siège, salle 2' }), null, true)),
      h('div', { class: 'row' },
        L('Délai minimum (heures)', inp('min_notice_hours', { type: 'number', min: 0, max: 336 }), 'On ne peut pas réserver un créneau qui commence avant ce délai.'),
        L('Date limite de réservation', closeAt, 'Facultatif, heure du Maroc.')),
      h('label', { class: 'check' }, names, h('span', null, h('strong', null, 'Afficher le nom sur les créneaux réservés'), h('br'), h('span', { class: 'muted', style: 'font-size:13.5px' }, 'Transparence pour les cadrages entre directeurs. Décochez pour les sujets confidentiels (visites médicales, entretiens individuels) : les autres verront seulement « Réservé ».')))),
    h('div', { class: 'card stack' }, h('h2', null, 'Créneaux par défaut'),
      h('p', { class: 'muted', style: 'margin:0' }, 'Valeurs proposées par le générateur de l’onglet Créneaux (modifiables à chaque génération). Les créneaux déjà créés ne changent pas : modifiez-les un par un si besoin.'),
      h('div', { class: 'row' },
        L('Durée d’un créneau (min)', inp('slot_minutes', { type: 'number', min: 5, max: 480, step: 5 })),
        L('Pause entre deux (min)', inp('pause_minutes', { type: 'number', min: 0, max: 240, step: 5 })),
        L('Début de journée', dStart), L('Fin de journée', dEnd)),
      h('div', { class: 'f' }, h('span', null, 'Jours'), h('div', { class: 'days' }, wdBoxes.map(([l, i]) => h('label', null, i, l))))),
    h('div', { class: 'card stack' }, h('h2', null, 'Invitation Outlook'),
      L('Objet de la réunion', inp('meeting_title'), 'Variables : {campagne}, {nom}, {prenom}, {direction}.', true),
      L('Message de l’invitation', ta('meeting_message', 3)),
      L('Participants RH à inviter aussi', inp('extra_attendees', { placeholder: 'drh@…, assistante.rh@…' }), 'Ajoutés à chaque réunion, en plus de la personne qui réserve.', true)),
    h('div', { class: 'card stack' }, h('h2', null, 'E-mail d’envoi du lien'),
      L('Modèle', ta('email_template', 8), 'Utilisé par le bouton « E-mail » du Suivi (ouvre Outlook). Variables : {prenom}, {nom}, {direction}, {campagne}, {lien}, {date_limite}.')),
    h('div', { class: 'row' }, save),
    h('div', { class: 'card flat', style: 'margin-top:34px' }, h('h3', null, 'Supprimer la campagne'),
      h('p', { class: 'muted', style: 'margin:0 0 12px' }, 'Possible uniquement sans réservation. Sinon, clôturez-la : l’historique est conservé.'),
      h('button', { type: 'button', class: 'btn btn-ghost danger', onclick: async e => {
        if (!await confirmBox('Supprimer « ' + c.title + ' » ?', 'Les créneaux et les liens des ' + plural(P.length, 'participant', 'participants') + ' seront supprimés.', 'Supprimer', true)) return;
        if (await run(e.currentTarget, () => api('campaign_delete', { p_id: id }))) { toast('Campagne supprimée.'); go('#/'); }
      } }, 'Supprimer la campagne')));
}

/* ---------- people directory ---------- */
async function viewPeople() {
  const people = await api('people');
  document.title = 'Annuaire · Rendez-vous RH';
  const depts = Array.from(new Set(people.map(p => p.department).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'fr'));
  let q = '', dept = '', showInactive = false;
  const tableBox = h('div');
  const edit = async p => {
    const v = await formBox(p ? 'Modifier ' + p.name : 'Ajouter une personne', [
      { key: 'name', label: 'Nom complet', value: p && p.name }, { key: 'email', label: 'E-mail', type: 'email', value: p && p.email },
      { key: 'department', label: 'Direction', value: p && p.department }, { key: 'job_title', label: 'Fonction', value: p && p.job_title }]);
    if (!v) return;
    if (await run(null, () => api('person_save', { p_id: p ? p.id : null, p_data: v }))) { toast('Enregistré.'); viewPeople(); }
  };
  const draw = () => {
    const rows = people.filter(p => (showInactive || p.active) && (!dept || p.department === dept) && (!q || (p.name + ' ' + p.email + ' ' + (p.job_title || '')).toLowerCase().includes(q)));
    put(tableBox, h('div', { class: 'tw' }, h('table', null,
      h('thead', null, h('tr', null, h('th', null, 'Personne'), h('th', null, 'Direction'), h('th', null, 'Campagnes'), h('th', null, ''))),
      h('tbody', null, rows.length ? rows.map(p => h('tr', { style: p.active ? null : 'opacity:.55' },
        h('td', null, h('strong', null, p.name), h('span', { class: 'sub' }, p.email)),
        h('td', null, p.department || h('span', { class: 'muted' }, '—'), p.job_title ? h('span', { class: 'sub' }, p.job_title) : null),
        h('td', { class: 'num' }, p.campaigns, !p.active ? h('span', { class: 'sub' }, 'Inactif') : null),
        h('td', { class: 'acts' },
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => edit(p) }, 'Modifier'),
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: async () => { if (await run(null, () => api('person_active', { p_id: p.id, p_active: !p.active }))) viewPeople(); } }, p.active ? 'Désactiver' : 'Réactiver'),
          !p.campaigns ? h('button', { type: 'button', class: 'btn btn-ghost danger', onclick: async () => { if (await confirmBox('Supprimer ' + p.name + ' ?', 'Cette personne sera retirée de l’annuaire.', 'Supprimer', true) && await run(null, () => api('person_delete', { p_id: p.id }))) viewPeople(); } }, 'Supprimer') : null)))
        : h('tr', null, h('td', { colspan: 4, class: 'muted' }, people.length ? 'Aucun résultat.' : 'L’annuaire est vide : importez vos collaborateurs ci-dessus.'))))));
  };
  const paste = h('textarea', { rows: 6, placeholder: 'Collez ici depuis Excel (colonnes : Nom · E-mail · Direction · Fonction)\nKarim Benali\tk.benali@m-automotive.com\tDirection Commerciale\tDirecteur' });
  const importBtn = h('button', { type: 'button', class: 'btn btn-violet', onclick: async e => {
    const rows = paste.value.split(/\r?\n/).map(l => l.trim()).filter(l => l.includes('@')).map(l => {
      const c = (l.includes('\t') ? l.split('\t') : l.includes(';') ? l.split(';') : l.split(',')).map(x => x.trim());
      const ei = c.findIndex(x => x.includes('@')); const email = c[ei]; const rest = c.filter((_, i) => i !== ei);
      return { name: rest[0] || '', email, department: rest[1] || '', job_title: rest[2] || '' };
    });
    if (!rows.length) { toast('Aucune ligne avec un e-mail trouvée.', true); return; }
    const r = await run(e.currentTarget, () => api('people_import', { p_rows: rows }));
    if (r) { toast(r.added + ' ajouté(s), ' + r.updated + ' mis à jour' + (r.invalid ? ', ' + r.invalid + ' ignoré(s)' : '') + '.'); paste.value = ''; viewPeople(); }
  } }, 'Importer');
  put(app,
    h('section', { class: 'hero spread', style: 'align-items:flex-end' },
      h('div', null, h('span', { class: 'kicker kline' }, 'Ressources humaines'), h('h1', null, 'Annuaire'),
        h('p', { class: 'lead' }, 'Les collaborateurs sont saisis une fois et réutilisés dans toutes les campagnes. Un collaborateur parti se désactive : son historique reste.')),
      h('button', { type: 'button', class: 'btn btn-violet arrow', onclick: () => edit(null) }, 'Ajouter une personne')),
    h('div', { class: 'card' }, h('h2', null, 'Importer depuis Excel'),
      h('p', { class: 'muted', style: 'margin:0 0 14px' }, 'Copiez les lignes de votre fichier (Nom, E-mail, Direction, Fonction) et collez-les. Les e-mails déjà présents sont mis à jour, pas dupliqués.'),
      paste, h('div', { class: 'row', style: 'margin-top:12px' }, importBtn)),
    h('div', { class: 'row', style: 'margin-top:26px;align-items:center' },
      h('input', { type: 'search', placeholder: 'Rechercher…', oninput: e => { q = e.target.value.trim().toLowerCase(); draw(); } }),
      h('select', { onchange: e => { dept = e.target.value; draw(); } }, h('option', { value: '' }, 'Toutes les directions'), depts.map(d => h('option', { value: d }, d))),
      h('label', { class: 'check', style: 'font-size:13.5px' }, h('input', { type: 'checkbox', onchange: e => { showInactive = e.target.checked; draw(); } }), 'Afficher les inactifs'),
      h('span', { class: 'muted', style: 'margin-left:auto;font-size:13.5px' }, plural(people.filter(p => p.active).length, 'personne active', 'personnes actives'))),
    tableBox);
  draw();
}

/* ---------- settings ---------- */
const FLOW_SCHEMA = '{"type":"object","properties":{"type":{"type":"string"},"bookingId":{"type":"string"},"campaign":{"type":"string"},"participantName":{"type":"string"},"participantEmail":{"type":"string"},"department":{"type":"string"},"attendees":{"type":"string"},"start":{"type":"string"},"end":{"type":"string"},"subject":{"type":"string"},"message":{"type":"string"},"online":{"type":"boolean"},"location":{"type":"string"}}}';
async function viewSettings() {
  const data = await api('settings');
  document.title = 'Paramètres · Rendez-vous RH';
  const s = data.settings || {};
  const url = h('input', { type: 'url', value: s.webhook_url || '', placeholder: 'https://… (URL du déclencheur du flux)' });
  const testMail = h('input', { type: 'email', placeholder: 'votre e-mail' });
  const testOut = h('span', { class: 'muted', style: 'font-size:13.5px' });
  const test = async e => {
    const em = testMail.value.trim(); if (!em.includes('@')) { toast('Indiquez votre e-mail pour le test.', true); return; }
    const btn = e.currentTarget; btn.disabled = true; testOut.textContent = 'Envoi…';
    try {
      const req = await api('webhook_test', { p_email: em }); let r = null;
      for (let i = 0; i < 12; i++) { await new Promise(x => setTimeout(x, 1500)); r = await api('request_status', { p_request: req }); if (r && r.done) break; }
      testOut.textContent = !r || !r.done ? 'Envoyé, en attente de réponse du flux…' : (r.status >= 200 && r.status < 300) ? '✓ Le flux a reçu la demande. Vérifiez votre agenda Outlook (demain, 30 min).' : '✗ Échec' + (r.status ? ' (code ' + r.status + ')' : '') + (r.error ? ' : ' + r.error : '') + '. Vérifiez l’URL.';
    } catch (err) { testOut.textContent = msg(err); } finally { btn.disabled = false; }
  };
  const addAdmin = async () => {
    const v = await formBox('Ajouter un administrateur', [{ key: 'name', label: 'Nom' }, { key: 'email', label: 'E-mail', type: 'email' }], 'Créer le lien',
      'Chaque administrateur a son propre lien d’accès, révocable à tout moment.');
    if (!v) return;
    const r = await run(null, () => api('admin_add', { p_name: v.name, p_email: v.email }));
    if (r) { await copy(BASE + '?admin=' + r.token); toast('Accès créé. Lien copié : transmettez-le en privé.'); viewSettings(); }
  };
  const appTitle = h('input', { type: 'text', value: s.app_title || '' , placeholder: 'Rendez-vous RH' });
  const hrContact = h('input', { type: 'text', value: s.hr_contact || '', placeholder: 'les Ressources humaines (rh@…)' });
  put(app,
    h('section', { class: 'hero' }, h('span', { class: 'kicker kline' }, 'Ressources humaines'), h('h1', null, 'Paramètres')),
    h('div', { class: 'card' }, h('h2', null, 'Général'),
      h('p', { class: 'muted', style: 'margin:0 0 18px' }, 'Textes communs à toutes les campagnes.'),
      h('div', { class: 'row' },
        h('label', { class: 'f grow' }, h('span', null, 'Nom de l’outil'), appTitle, h('small', { class: 'hint' }, 'Affiché dans l’en-tête, à côté du logo.')),
        h('label', { class: 'f grow' }, h('span', null, 'Contact affiché aux participants'), hrContact, h('small', { class: 'hint' }, 'Complète la phrase « Pour tout changement, contactez … ».')),
        h('button', { type: 'button', class: 'btn btn-violet', style: 'align-self:flex-start;margin-top:22px', onclick: async e => {
          const ok = await run(e.currentTarget, async () => { await api('setting_set', { p_key: 'app_title', p_value: appTitle.value }); await api('setting_set', { p_key: 'hr_contact', p_value: hrContact.value }); return true; });
          if (ok) { setAppTitle(appTitle.value || 'Rendez-vous RH'); me = null; toast('Enregistré.'); }
        } }, 'Enregistrer'))),
    h('div', { class: 'card' }, h('div', { class: 'spread' }, h('h2', null, 'Invitations Outlook / Teams'), s.webhook_url ? h('span', { class: 'badge b-ok' }, 'Branché') : h('span', { class: 'badge b-warn' }, 'À configurer')),
      h('p', { class: 'muted', style: 'margin:0 0 18px' }, 'À chaque réservation, l’outil appelle un flux Power Automate qui crée la réunion depuis la boîte Outlook de son propriétaire (idéalement une boîte RH) et invite la personne et les RH de la campagne. Connecteurs standard : pas de licence premium.'),
      h('div', { class: 'row' }, h('label', { class: 'f grow' }, h('span', null, 'URL du flux'), url),
        h('button', { type: 'button', class: 'btn btn-violet', onclick: async e => { if (await run(e.currentTarget, () => api('setting_set', { p_key: 'webhook_url', p_value: url.value }))) { me = null; toast('Enregistré.'); route(); } } }, 'Enregistrer')),
      h('div', { class: 'row', style: 'margin-top:14px;align-items:center' }, h('label', { class: 'f' }, h('span', null, 'Tester avec'), testMail),
        h('button', { type: 'button', class: 'btn btn-line', style: 'align-self:flex-end', onclick: test }, 'Envoyer une invitation test'), testOut),
      h('ol', { class: 'steps' },
        h('li', null, 'Dans Teams, ouvrez l’app ', h('strong', null, 'Workflows'), ' (ou make.powerautomate.com) → Créer → ', h('em', null, 'Créer à partir de zéro'), '.'),
        h('li', null, 'Déclencheur ', h('code', null, 'When a Teams webhook request is received'), ', « Qui peut déclencher » : ', h('strong', null, 'Anyone'), '.'),
        h('li', null, 'Action ', h('code', null, 'Parse JSON'), ' — Content : le corps du déclencheur ; Schema : ', h('button', { type: 'button', class: 'btn btn-ghost', onclick: async () => toast(await copy(FLOW_SCHEMA) ? 'Schéma copié.' : 'Copie impossible.') }, 'Copier le schéma')),
        h('li', null, 'Action Teams ', h('code', null, 'Create a Teams meeting'), ' : Calendar = Calendar · Time zone = (UTC) Coordinated Universal Time · Subject = ', h('code', null, 'subject'), ' · Message = ', h('code', null, 'message'), ' · Start = ', h('code', null, 'start'), ' · End = ', h('code', null, 'end'), ' · Required attendees = ', h('code', null, 'attendees'), '.'),
        h('li', null, 'Pour les campagnes « Sur place » : ajoutez une Condition sur ', h('code', null, 'online'), ' ; branche Non → Outlook ', h('code', null, 'Create event (V4)'), ' avec Location = ', h('code', null, 'location'), '.'),
        h('li', null, 'Enregistrez, copiez l’URL du déclencheur, collez-la ci-dessus puis lancez le test.'))),
    h('div', { class: 'card' }, h('div', { class: 'spread' }, h('h2', null, 'Administrateurs'), h('button', { type: 'button', class: 'btn btn-violet btn-sm', onclick: addAdmin }, 'Ajouter')),
      h('p', { class: 'muted', style: 'margin:0' }, 'Chaque lien donne accès à tout l’espace RH. Révoquez un lien dès qu’une personne change de poste.'),
      h('div', { class: 'tw' }, h('table', null, h('tbody', null, (data.admins || []).map(a => h('tr', null,
        h('td', null, h('strong', null, a.name), a.me ? h('span', { class: 'badge b-booked', style: 'margin-left:8px' }, 'Vous') : null, h('span', { class: 'sub' }, a.email || 'Ajouté le ' + fmtDate.format(D(a.created_at)))),
        h('td', { class: 'acts' },
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: async () => toast(await copy(BASE + '?admin=' + a.token) ? 'Lien copié : transmettez-le en privé.' : 'Copie impossible.') }, 'Copier le lien'),
          !a.me ? h('button', { type: 'button', class: 'btn btn-ghost danger', onclick: async () => { if (await confirmBox('Révoquer l’accès de ' + a.name + ' ?', 'Son lien cessera immédiatement de fonctionner.', 'Révoquer', true) && await run(null, () => api('admin_remove', { p_id: a.id }))) { toast('Accès révoqué.'); viewSettings(); } } }, 'Révoquer') : null))))))));
}

function startAdmin() {
  document.body.classList.add('is-admin');
  window.addEventListener('hashchange', route);
  route();
}

/* ---------------- boot ---------------- */
if (ATOKEN) startAdmin();
else if (PTOKEN) startParticipant();
else fatal('Lien non valide', MSG.invalid_token);
})();
