// Where records are kept. Live records go to the local server (corporate-server/server.mjs: a SQLite
// file and a PDF folder on this computer) when it is running on the dev machine. Otherwise, and always
// for the fictional demo, they stay in this browser's storage. The server is only ever 127.0.0.1.
import { LIVE } from "./data.js";
import { mergeBooks, diffBook, isEmptyPatch } from "./merge.js";

const params = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
// ?server=5429 points a test run at its own server instance; ?local forces browser storage.
// Built portals (beta) use the IndSure backend and need a sign-in. ?api=<url> tries that against a test server.
const devApi = import.meta.env.DEV ? params.get("api") : null;
const REMOTE = LIVE && (!import.meta.env.DEV || !!devApi);
const API = devApi || import.meta.env.VITE_API_URL || "https://api.indsure.in";
export const SERVER = REMOTE ? API : `http://127.0.0.1:${(import.meta.env.DEV && params.get("server")) || "5420"}`;
const useServer = REMOTE || (LIVE && import.meta.env.DEV && !params.has("local"));

// ---- Sign-in (built portals only)
const SESSION = "indsure-commercial-session";
export class SignedOut extends Error {}
function session() {
  try { const s = JSON.parse(localStorage.getItem(SESSION) || "null"); return s && s.exp > Date.now() ? s : null; } catch (e) { return null; }
}
export const needsLogin = () => REMOTE && !session();
export const isRemote = () => REMOTE;
export function logout() { try { localStorage.removeItem(SESSION); } catch (e) { /* storage blocked */ } }
// A new sign-in starts clean: nothing read or waiting to be saved for the last person may reach the next one's
// organisation. Record ids repeat between organisations.
function openSession(j) {
  texts.clear(); sent.clear(); toSend.clear();
  pending = null; version = 0; textStore = false; synced = null;
  localStorage.setItem(SESSION, JSON.stringify(j));
}
export const login = (email, password) => signIn({ email, password });
/** { org, password } for the owner, { org, user, pin } for an employee, { email, password } for the older logins. */
export async function signIn(details) {
  try {
    const r = await fetch(`${API}/api/corp/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(details) });
    if (r.status === 401) return { ok: false, reason: "wrong" };
    if (r.status === 429) return { ok: false, reason: "limit" };
    if (!r.ok) return { ok: false, reason: "down" };
    openSession(await r.json());
    return { ok: true };
  } catch (e) { return { ok: false, reason: "down" }; }
}
const auth = () => { const s = REMOTE ? session() : null; return s ? { authorization: `Bearer ${s.token}` } : {}; };

let kind = "browser"; // "server" | "browser" | "browser-fallback"
let version = 0;
let dataDir = "";
// The book as the server last had it: what a save is compared with, and where combining two people's work starts.
let synced = null;
// Whether the server takes a list of changes instead of the whole book. An older one does not say so.
let takesPatch = false;
let status = () => {};
export const storeInfo = () => ({ kind, dataDir, version });
export const onSaveStatus = (fn) => { status = fn; };

async function getJson(url, ms = REMOTE ? 30000 : 2500) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal, headers: auth() }); return { status: r.status, body: r.status === 204 ? null : await r.json() }; } finally { clearTimeout(t); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Document text. Each document's lines are most of a record's size, and every save sends the whole
// book, so online the text is stored once on its own and fetched only when a document is opened.
const texts = new Map();
const sent = new Set();
const toSend = new Map();
let textStore = false;
const stripOne = (x) => {
  if (!x.lines) return x;
  const id = x.textId || x.id;
  texts.set(id, x.lines);
  if (!sent.has(id)) toSend.set(id, x.lines);
  const { lines, ...rest } = x;
  return { ...rest, hasText: true };
};
const stripBook = (d) => (textStore ? { ...d, documents: d.documents.map(stripOne), inbox: (d.inbox || []).map(stripOne) } : d);
async function sendTexts() {
  while (toSend.size) {
    const batch = [...toSend].slice(0, 40);
    const r = await fetch(`${SERVER}/api/corp/doctext`, { method: "POST", headers: { "content-type": "application/json", ...auth() }, body: JSON.stringify({ items: batch.map(([id, lines]) => ({ id, lines })) }) });
    if (!r.ok) throw new Error(`text save failed ${r.status}`);
    batch.forEach(([id]) => { toSend.delete(id); sent.add(id); });
  }
}
/** The lines of a document or draft, if they are here. Call loadTexts first for one opened from a saved book. */
export const docText = (d) => (d ? d.lines || texts.get(d.textId || d.id) || null : null);
/** Fetches any text not already here. Never rejects: a document without text simply shows none. */
export async function loadTexts(ids) {
  const need = [...new Set(ids.filter(Boolean))].filter((id) => !texts.has(id));
  if (!textStore || !need.length || !stillMine()) return;
  for (let i = 0; i < need.length; i += 40) {
    try {
      const b = await getJson(`${SERVER}/api/corp/doctext?ids=${encodeURIComponent(need.slice(i, i + 40).join(","))}`, 30000);
      if (b.status === 200) Object.entries(b.body).forEach(([id, lines]) => { texts.set(id, lines); sent.add(id); });
    } catch (e) { /* shown as no text; opening again retries */ }
  }
}
export async function fileBlobUrl(id) {
  try { const r = await fetch(fileUrl(id)); return r.ok ? URL.createObjectURL(await r.blob()) : null; } catch (e) { return null; }
}
// The text store may not be on the server yet: until it is, text simply stays inside the book, as before.
async function checkTextStore() { try { const b = await getJson(`${SERVER}/api/corp/doctext?ids=`, 8000); textStore = b.status === 200; } catch (e) { textStore = false; } }

// Whose records this tab holds. The sign-in is shared by every tab of a browser, so before anything is written
// or read for them, it must still be the same person in the same organisation.
let holder = null;
const signedInAs = () => { const u = session()?.user; return u ? `${u.org || 1}|${u.uid || u.email || ""}` : null; };
const stillMine = (who = holder) => !REMOTE || (!!who && who === signedInAs());
if (REMOTE && typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === SESSION && holder && signedInAs() && !stillMine()) status({ state: "othersignin" }); });

// Loads the book. seed() gives the starting book when nothing has been saved yet.
export async function openStore(key, seed) {
  if (REMOTE) {
    kind = "server"; holder = signedInAs();
    const b = await getJson(`${SERVER}/api/corp/book`);
    if (b.status === 401) { logout(); throw new SignedOut(); }
    takesPatch = !!b.body?.patch;
    if (b.status === 200) { version = b.body.version; await checkTextStore(); synced = stripBook(b.body.db); return b.body.db; }
    if (b.status === 404) { version = 0; await checkTextStore(); return seed(); }
    throw new Error(`records unavailable (${b.status})`);
  }
  if (useServer) {
    try {
      const h = await getJson(`${SERVER}/api/corp/health`, 1500);
      if (h.status === 200) {
        kind = "server"; dataDir = h.body.dataDir; await checkTextStore();
        const b = await getJson(`${SERVER}/api/corp/book`);
        if (b.status === 200) { version = b.body.version; synced = stripBook(b.body.db); return b.body.db; }
        const d = seed(); version = 0; synced = null; return d;
      }
    } catch (e) { /* server not running */ }
    kind = "browser-fallback";
  }
  try { const raw = localStorage.getItem(key); if (raw) { const d = JSON.parse(raw); if (d && d.version === 2) return d; } } catch (e) { /* storage blocked */ }
  return seed();
}

// Saves are queued: only the newest book is sent, one request at a time. A failed save retries.
// full: the whole book is sent, to replace everything (going back to an earlier save, or restoring a backup).
let pending = null, busy = false, combining = false;
export const hasUnsaved = () => kind === "server" && (busy || combining || !!pending);
export function save(key, d, { note = "", full = false } = {}) {
  if (kind !== "server") {
    try { localStorage.setItem(key, JSON.stringify(d)); status({ state: "saved", at: new Date() }); }
    catch (e) { status({ state: "error", reason: e?.name === "QuotaExceededError" ? "full" : "blocked" }); }
    return;
  }
  pending = { d, note, full: full || !!pending?.full, who: holder };
  if (!busy && !combining) flush();
}
async function flush() {
  busy = true;
  while (pending) {
    const job = pending; pending = null;
    if (!stillMine(job.who) || (REMOTE && job.who !== holder)) { status({ state: session() ? "othersignin" : "signedout" }); break; }
    status({ state: "saving" });
    try {
      const small = stripBook(job.d);
      await sendTexts();
      // Only what changed is sent, so a save stays quick however many policies there are.
      const patch = takesPatch && synced && version && !job.full ? diffBook(synced, small) : null;
      if (patch && isEmptyPatch(patch)) { status({ state: "saved", at: new Date(), version }); continue; }
      const r = await fetch(`${SERVER}/api/corp/book`, { method: "PUT", headers: { "content-type": "application/json", ...auth() }, body: JSON.stringify({ baseVersion: version, ...(patch ? { patch } : { db: small }), note: job.note, org: REMOTE ? session()?.user?.org : undefined }) });
      if (r.status === 401) { pending = job; status({ state: "signedout" }); break; }
      if (r.status === 403) { pending = null; status({ state: "refused", why: (await r.json().catch(() => null))?.message || "" }); break; }
      if (r.status === 409) {
        if (job.full) { const now = await r.json().catch(() => null); if (now?.version) { version = now.version; pending = pending ? { ...pending, full: true } : job; continue; } }
        status({ state: "conflict" }); break;
      }
      // A server that has gone back to an older release: send the whole book, as it expects.
      if (r.status === 400 && patch) { takesPatch = false; pending ||= job; continue; }
      if (!r.ok) throw new Error(`save failed ${r.status}`);
      const j = await r.json();
      version = j.version; synced = small;
      status({ state: "saved", at: new Date(j.savedAt), version });
    } catch (e) {
      status({ state: "offline" });
      pending = pending ? { ...pending, full: pending.full || job.full } : job;
      await sleep(3000);
    }
  }
  busy = false;
}

/** Someone else saved first: their book and the one here become one. mine() gives the book on screen at the moment
 *  of combining, so nothing typed while theirs was on its way is missed. Null when it is already being done. */
export async function combineLatest(mine) {
  if (combining) return null;
  combining = true;
  try {
    for (;;) {
      if (!stillMine()) { status({ state: session() ? "othersignin" : "signedout" }); return null; }
      let b = null;
      try { b = await getJson(`${SERVER}/api/corp/book`); } catch (e) { /* no connection: tried again below */ }
      if (b?.status === 401) { status({ state: "signedout" }); return null; }
      if (b?.status === 200) {
        const theirs = stripBook(b.body.db), here = stripBook(mine());
        const r = mergeBooks(synced || theirs, here, theirs);
        version = b.body.version; synced = theirs; pending = null;
        return { ...r, unsaved: !isEmptyPatch(diffBook(theirs, r.book)) };
      }
      status({ state: "offline" });
      await sleep(3000);
    }
  } finally { combining = false; if (pending && !busy) flush(); }
}
/** The records as the server has them now, leaving out anything on screen that was refused. */
export async function reloadLatest() {
  if (!stillMine()) { status({ state: "othersignin" }); throw new Error("another sign-in"); }
  const b = await getJson(`${SERVER}/api/corp/book`);
  if (b.status !== 200) throw new Error("could not reload");
  version = b.body.version; synced = stripBook(b.body.db); pending = null;
  status({ state: "saved", at: new Date(), version });
  return b.body.db;
}

export async function listVersions() { const r = await getJson(`${SERVER}/api/corp/versions`); return r.status === 200 ? r.body : []; }
export async function getVersion(v) { const r = await getJson(`${SERVER}/api/corp/versions/${v}`); if (r.status !== 200) throw new Error("no such version"); return r.body; }

// Keeps the original PDF or photo on this computer. Returns its id, or null when there is no server.
export async function saveFile(file) {
  if (kind !== "server" || !file || file.size > 40 * 1024 * 1024 || !stillMine()) return null;
  try {
    const h = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const pdf = String.fromCharCode(...h.slice(0, 5)) === "%PDF-", png = h[0] === 0x89 && h[1] === 0x50, jpg = h[0] === 0xff && h[1] === 0xd8;
    if (!pdf && !png && !jpg) return null;
    // The backend's CORS rules allow only standard headers, so online the name travels in the address.
    const r = REMOTE ? await fetch(`${SERVER}/api/corp/files?name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "content-type": "application/octet-stream", ...auth() }, body: file })
      : await fetch(`${SERVER}/api/corp/files`, { method: "POST", headers: { "x-file-name": encodeURIComponent(file.name) }, body: file });
    return r.ok ? (await r.json()).id : null;
  } catch (e) { return null; }
}
export const fileUrl = (id, download = false) => {
  const q = [REMOTE && session() ? `t=${encodeURIComponent(session().fileKey)}` : "", download ? "download=1" : ""].filter(Boolean).join("&");
  return `${SERVER}/api/corp/files/${id}${q ? `?${q}` : ""}`;
};

// ---- Online only: who is signed in, logins, problem reports, reminders
export const currentUser = () => (REMOTE ? session()?.user || { name: "Admin", role: "admin" } : null);
async function api(method, path, body) {
  const r = await fetch(`${SERVER}${path}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...auth() }, body: body ? JSON.stringify(body) : undefined });
  return { ok: r.ok, status: r.status, body: await r.json().catch(() => null) };
}
export async function listLogins() { const r = await api("GET", "/api/corp/users"); if (!r.ok) throw new Error("logins"); return r.body; }
export async function addLogin(u) { try { return await api("POST", "/api/corp/users", u); } catch (e) { return { ok: false }; } }
export async function changeLogin(email, patch) { try { return await api("PATCH", `/api/corp/users/${encodeURIComponent(email)}`, patch); } catch (e) { return { ok: false }; } }
// ---- Organisations: invite links, employees, one's own PIN or password
const tryApi = async (m, p, b) => { try { return await api(m, p, b); } catch (e) { return { ok: false, status: 0, body: null }; } };
export const joinLook = (token) => tryApi("POST", "/api/corp/join/look", { token });
export async function joinAccept(details) { const r = await tryApi("POST", "/api/corp/join", details); if (r.ok) openSession(r.body); return r; }
export const listTeam = () => tryApi("GET", "/api/corp/team");
export const inviteEmployee = (email, role, teams = []) => tryApi("POST", "/api/corp/team/invite", { email, role, teams });
export const fetchLogs = (f) => tryApi("GET", `/api/corp/logs?${new URLSearchParams(Object.entries(f).filter(([, v]) => v))}`);
export const fetchMe = () => tryApi("GET", "/api/corp/me");
export const saveRole = (key, r) => tryApi("POST", key ? `/api/corp/roles/${key}` : "/api/corp/roles", r);
export const removeRole = (key) => tryApi("POST", `/api/corp/roles/${key}/remove`, {});
export const saveTeam = (id, t) => tryApi("POST", id ? `/api/corp/teams/${id}` : "/api/corp/teams", t);
export const removeTeam = (id) => tryApi("POST", `/api/corp/teams/${id}/remove`, {});
export const cancelInvite = (id) => tryApi("POST", `/api/corp/team/invite/${id}/cancel`, {});
export const changeEmployee = (id, patch) => tryApi("PATCH", `/api/corp/team/${id}`, patch);
export const newPinLink = (id) => tryApi("POST", `/api/corp/team/${id}/new-pin`, {});
// The same person stays signed in with the new session, so nothing already open is cleared.
export async function changeSecret(current, next) { const r = await tryApi("POST", "/api/corp/me/secret", { current, next }); if (r.ok) { try { localStorage.setItem(SESSION, JSON.stringify(r.body)); } catch (e) { /* storage blocked */ } } return r; }
export async function remindersSent() { if (!REMOTE) return []; try { const r = await api("GET", "/api/corp/reminders"); return r.ok ? r.body : []; } catch (e) { return []; } }
export async function sendFeedback(report) {
  if (kind !== "server") return { ok: false };
  try { const r = await api("POST", "/api/corp/feedback", report); return { ok: r.ok, id: r.body?.id }; } catch (e) { return { ok: false }; }
}
