// ============ MIXO frontend (camera, delete posts and comments) ============
const MAX_SECONDS = 180; // longest video: 3 minutes
const MAX_MB = 50;      // Supabase free plan file size limit

// ---------- Supabase connection (these two values are safe to keep in the app) ----------
const SUPABASE_URL = "https://xgjhusjdlimpjujtwxaz.supabase.co";
const SUPABASE_KEY = "sb_publishable_s3bTCqCYLjoW8MuRVr7mIw_21go9IUT";
let sb = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;
const MIXO = { backendReady: !!sb, user: null, profile: null };

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const icon = (n) => `<svg class="ic"><use href="#i-${n}"/></svg>`;
const fmt = (n) => (n >= 1000 ? (n / 1000).toFixed(1).replace(".0", "") + "K" : n);

let toastTimer;
var TOASTS = false;   // the pop-up pill messages are OFF everywhere. Set to true to bring them back.
// ---------- load once: remember what was already loaded ----------
// First visit shows the spinner. After that the saved copy shows instantly,
// and fresh data is checked quietly (the screen only changes if something is new).
const MEM = new Map(), STATS = new Map(), PROFS = new Map();
const memKey = (k) => (MIXO.user ? MIXO.user.id : "guest") + "|" + k;
function keep(box, html, after) {
  if (box._html === html && box._first && box.firstElementChild === box._first) return; // already on screen
  box.innerHTML = html; box._html = html; box._first = box.firstElementChild;
  if (after) after();
}
function put(box, key, html, after) { MEM.set(memKey(key), { html, after }); keep(box, html, after); }
function recall(box, key) { const c = MEM.get(memKey(key)); if (!c) return false; keep(box, c.html, c.after); return true; }

function toast(msg) {
  if (!TOASTS) return;
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2000);
}

// ---------- splash: full-screen logo, then fade into the app ----------
window.addEventListener("load", async () => {
  let session = null;
  if (sb) {
    try { session = (await sb.auth.getSession()).data.session; } catch (e) {}
    if (session) await loadMe(session.user);
  }
  const t0 = Date.now();
  if (session) enterApp(); else $("#auth").classList.remove("hidden");   // built behind the splash
  if (session) await firstMediaReady(5000);                              // first clips load while the logo shows
  setTimeout(() => {
    const s = $("#splash");
    s.classList.add("hide");
    setTimeout(() => s.remove(), 800);
  }, Math.max(0, 2200 - (Date.now() - t0)));
});
function firstMediaReady(maxMs) {
  return new Promise((res) => {
    const t0 = Date.now();
    const tick = () => {
      const feed = $("#feed"), clip = feed && feed.querySelector(".clip");
      const v = clip && clip.querySelector("video.vid"), im = clip && clip.querySelector("img.pimg");
      const ok = (v && v.readyState >= 3) || (im && im.complete && im.naturalWidth) || (clip && !v && !im) || (feed && feed.children.length && !clip);
      if (ok || Date.now() - t0 > maxMs) return res();
      setTimeout(tick, 120);
    };
    tick();
  });
}

// ---------- login / sign up / forgot ----------
const say = (m) => ($("#authMsg").textContent = m);

function showForm(id) {
  ["login", "signup", "forgot"].forEach((f) => $("#" + f).classList.toggle("hidden", f !== id));
  $$("#authTabs button").forEach((b) => b.classList.toggle("on", b.dataset.f === id));
  $("#authTabs").classList.toggle("hidden", id === "forgot");
  say("");
}
$$("#authTabs button").forEach((b) => (b.onclick = () => showForm(b.dataset.f)));
$("#forgotLink").onclick = () => showForm("forgot");
$("#backLogin").onclick = () => showForm("login");

// show / hide password
$$(".eye").forEach((b) => (b.onclick = () => {
  const input = b.previousElementSibling;
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  b.innerHTML = icon(show ? "eye" : "eyeoff");
}));

const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const validUser = (u) => /^[a-z0-9_.]{3,20}$/.test(u);

function checkForm(id, f) {
  if (id === "signup" && !validUser(f.username.value.trim().toLowerCase()))
    return "Username: 3-20 letters, numbers, _ or .";
  if (id === "signup") {
    if (!f.dob.value) return "Enter your date of birth.";
    if (Date.now() - new Date(f.dob.value) < 13 * 365.25 * 864e5) return "You need to be at least 13 to join.";
    if (!f.gender.value) return "Choose your gender.";
  }
  if (!validEmail(f.email.value.trim())) return "Enter a valid email address.";
  if (id !== "forgot" && f.password.value.length < 8) return "Password needs at least 8 characters.";
  return "";
}

const niceError = (m = "") =>
  /^blocked$/i.test(m) ? "You can't follow this person."
  : /invalid login/i.test(m) ? "Wrong email or password."
  : /already registered|already been registered/i.test(m) ? "That email already has an account. Try logging in."
  : /database error/i.test(m) ? "That username is taken. Try another."
  : /rate limit/i.test(m) ? "Too many tries. Wait a few minutes and try again."
  : /\blink\b.*(column|schema)|(column|schema).*\blink\b/i.test(m) ? "Links aren't set up yet. Run the link SQL in Supabase first."
  : /banner_url/i.test(m) ? "Banner isn't set up yet. Run the banner SQL in Supabase first."
  : /relation .*does not exist|schema cache|could not find the table/i.test(m) ? "Posts aren't set up yet. Run the posts SQL in Supabase first."
  : /exceeded|too large|payload/i.test(m) ? "That video is too big. Keep it under 50 MB."
  : /bucket not found/i.test(m) ? "Storage isn't set up yet. Run the storage SQL in Supabase."
  : /row-level security/i.test(m) ? "Not allowed. Check that the storage SQL ran correctly."
  : /fetch|network/i.test(m) ? "Can't reach the server. Check your internet."
  : m || "Something went wrong. Try again.";

async function handleAuth(id, form) {
  const email = form.email.value.trim();
  const btn = $(".btn", form);
  btn.disabled = true;
  say("");
  const hideLoader = showLoader();
  try {
    if (id === "login") {
      const { data, error } = await sb.auth.signInWithPassword({ email, password: form.password.value });
      if (error) throw error;
      await loadMe(data.user);
      enterApp();
    } else if (id === "signup") {
      const username = form.username.value.trim().toLowerCase();
      const { data: taken } = await sb.from("profiles").select("id").eq("username", username).maybeSingle();
      if (taken) throw new Error("That username is taken. Try another.");
      const { data, error } = await sb.auth.signUp({ email, password: form.password.value, options: { data: { username, dob: form.dob.value, gender: form.gender.value } } });
      if (error) throw error;
      if (!data.session) { say("Check your email to confirm your account, then log in."); return; }
      window.__signedUp = true;
      await loadMe(data.user);
      enterApp();
    } else {
      const { error } = await sb.auth.resetPasswordForEmail(email);
      if (error) throw error;
      say("If that email has an account, a reset link is on its way.");
    }
  } catch (err) {
    say(niceError(err.message));
  } finally {
    hideLoader();
    btn.disabled = false;
  }
}

["login", "signup", "forgot"].forEach((id) => {
  $("#" + id).addEventListener("submit", (e) => {
    e.preventDefault();
    const err = checkForm(id, e.target);
    if (err) return say(err);
    if (!sb) return say("Can't reach the server. Check your internet and reload.");
    handleAuth(id, e.target);
  });
});

async function loadMe(user) {
  MIXO.user = user;
  try {
    const { data } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
    MIXO.profile = data;
  } catch (e) {}
}

// banner: a still picture, or a short looping clip (a "live" banner)
const isVidUrl = (u) => /\/videos\//.test(u || "") || /\.(mp4|webm|mov|m4v|3gp|mkv|avi)(\?|$)/i.test(u || "");
const bannerIo = "IntersectionObserver" in window ? new IntersectionObserver((es) => es.forEach((en) => {
  if (en.isIntersecting) en.target.play().catch(() => {}); else en.target.pause();
})) : null;
function paintBanner(imgEl, url) {
  const box = imgEl.parentElement;
  let v = box.querySelector("video.bvid");
  if (url && isVidUrl(url)) {
    if (!v) {
      v = document.createElement("video");
      v.className = "bimg bvid"; v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true; v.preload = "metadata";
      v.setAttribute("playsinline", ""); v.setAttribute("webkit-playsinline", ""); v.setAttribute("disablepictureinpicture", "");
      imgEl.after(v);
      if (bannerIo) bannerIo.observe(v);
    }
    if (v.getAttribute("src") !== url) v.src = url;
    v.classList.remove("hidden"); imgEl.classList.add("hidden"); box.classList.add("custom");
    v.play().catch(() => {});
  } else {
    if (v) { v.pause(); v.classList.add("hidden"); }
    if (url) { imgEl.src = url; imgEl.classList.remove("hidden"); box.classList.add("custom"); }
    else { imgEl.classList.add("hidden"); box.classList.remove("custom"); }
  }
}
async function uploadBannerClip(file) {
  const dur = await new Promise((res, rej) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => { URL.revokeObjectURL(v.src); res(v.duration); };
    v.onerror = () => rej(new Error("Couldn't read that video."));
    v.src = URL.createObjectURL(file);
  });
  if (dur > 8.5) throw new Error("Live banners can be up to 8 seconds. Trim it and try again.");
  if (file.size > 6 * 1048576) throw new Error("That clip is over 6 MB. Pick a shorter one.");
  const ext = ((file.name || "").split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "mp4";
  const path = MIXO.user.id + "/banner-" + Date.now() + "." + ext;
  const old = (MIXO.profile || {}).banner_url;
  const up = await sb.storage.from("videos").upload(path, file, { cacheControl: "31536000", contentType: /^video\//.test(file.type) ? file.type : "video/mp4" });
  if (up.error) throw up.error;
  const url = sb.storage.from("videos").getPublicUrl(path).data.publicUrl;
  const res = await sb.from("profiles").update({ banner_url: url }).eq("id", MIXO.user.id).select().single();
  if (res.error) throw res.error;
  try { const m = old && old.match(/\/videos\/([^?]+)/); if (m) sb.storage.from("videos").remove([decodeURIComponent(m[1])]); } catch (e) {}
  MIXO.profile = res.data;
  fillProfile();
  paintEdit();
}

function md(s) {
  const inl = (t) => t.replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>").replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  const lines = esc(String(s == null ? "" : s)).split("\n");
  return lines.map((l, i) => {
    const h = l.match(/^#{1,3}\s+(.+)/), b = l.match(/^\s*[-•]\s+(.+)/);
    if (h) return `<span class="mdh">${inl(h[1])}</span>`;
    if (b) return `<span class="mdl">${inl(b[1])}</span>`;
    const nx = lines[i + 1];
    return inl(l) + (nx !== undefined && !/^(#{1,3}\s|\s*[-•]\s)/.test(nx) ? "<br>" : "");
  }).join("");
}

function paintLink(a, url) {
  if (!a) return;
  const ok = url && /^https?:\/\//i.test(url);
  a.classList.toggle("hidden", !ok);
  if (ok) { a.href = url; a.innerHTML = '<svg class="ni" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg><span>' + esc(url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "").slice(0, 34)) + "</span>"; }
}

function paintAvatar(el, p, name) {
  if (p && p.avatar_url) el.innerHTML = `<img src="${p.avatar_url}" alt="">`;
  else el.textContent = (name || "M")[0].toUpperCase();
}

// shows the pin for a country, or the custom Earth logo
function flagOf(country) {
  if (!country || !window.Intl || !Intl.DisplayNames) return "";
  if (!flagOf.map) {
    flagOf.map = {};
    const names = new Intl.DisplayNames(["en"], { type: "region" }), L = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    for (const a of L) for (const b of L) { const nm = names.of(a + b); if (nm && nm !== a + b && !flagOf.map[nm.toLowerCase()]) flagOf.map[nm.toLowerCase()] = a + b; }
    Object.assign(flagOf.map, { "united states of america": "US", usa: "US", uk: "GB", "united kingdom": "GB" });
  }
  const code = flagOf.map[String(country).toLowerCase()];
  return code ? String.fromCodePoint(...[...code].map((c) => 127397 + c.charCodeAt(0))) : "";
}
function setLoc(el, country, empty) {
  const none = country === "Earth" || country === "None";
  const row = el.parentElement;
  if (row) row.style.display = none ? "none" : "";
  if (none) return;
  const flag = flagOf(country);
  el.textContent = flag || country || empty;
  el.classList.toggle("flagbox", !!flag);
  if (flag) { el.title = country; el.setAttribute("aria-label", country); }
  if (el.previousElementSibling) el.previousElementSibling.style.display = "none";
  const ic = el.previousElementSibling;
  if (!ic) return;
  ic.classList.remove("earth");
  ic.firstElementChild.setAttribute("href", "#i-pin");
}

function fillProfile() {
  const p = MIXO.profile || {};
  const name = p.display_name || p.username || "Your name";
  paintAvatar($("#pAvatar"), p, p.display_name || p.username);
  paintStoryRings();
  $("#pName").textContent = name;
  if (typeof CX !== "undefined" && CX.premium) $("#pName").insertAdjacentHTML("beforeend", crownHTML("in"));
  $("#pUser").textContent = p.username ? "@" + p.username : "@username";
  $("#pBio").innerHTML = p.bio ? md(p.bio) : "Add a bio"; trFresh($("#pBio"));
  $("#pBio").classList.toggle("hint", !p.bio);
  setLoc($("#pCountry"), p.country, MIXO.user ? "Detecting your country..." : "Add your location");
  $("#pCountry").classList.toggle("hint", !p.country);
  paintBanner($("#pBannerImg"), p.banner_url);
  paintLink($("#pLink"), p.link);
  paintNote("pNote", p.status, true);
  if (typeof cxPaintMe === "function" && typeof CX !== "undefined") cxPaintMe();
}

function enterApp() {
  $("#auth").classList.add("hidden");
  $("#app").classList.remove("hidden");
  fillProfile();
  ensureCountry();
  startInbox();
  loadPremium();
  loadSocial().finally(() => { renderFeed(); loadMyPosts(); refreshMyStats(); openFromHash(); });
}
// PREVIEW: a practice account kept in memory (no Supabase). Reload the page to leave it.
function demoBackend() {
  const me = { id: "preview-user", username: "preview", display_name: "Preview User", bio: "Just looking around", country: "Nigeria", real_country: "Nigeria", status: "", created_at: new Date().toISOString() };
  const db = { profiles: [me] }, files = {};
  let n = 0;
  function query(table) {
    let op = "select", val, one = false;
    const eq = [];
    const run = () => {
      const all = (db[table] = db[table] || []);
      const hit = (r) => eq.every(([k, v]) => !(k in r) || String(r[k]) === String(v));
      let out = all.filter(hit);
      if (op === "insert" || op === "upsert") {
        out = [].concat(val).map((v) => ({ id: "demo" + ++n, created_at: new Date().toISOString(), profiles: me, ...v }));
        all.push(...out);
      } else if (op === "update") out.forEach((r) => Object.assign(r, val));
      else if (op === "delete") db[table] = all.filter((r) => !hit(r));
      return { data: one ? (out[0] ? { ...out[0] } : null) : out.map((r) => ({ ...r })), error: null, count: out.length };
    };
    const q = new Proxy({}, { get: (_, k) => {
      if (k === "then") return (ok, no) => Promise.resolve().then(run).then(ok, no);
      return (a, b) => {
        if (["insert", "upsert", "update", "delete"].includes(k)) { op = k; val = a; }
        if (k === "eq") eq.push([a, b]);
        if (k === "single" || k === "maybeSingle") one = true;
        return q;
      };
    } });
    return q;
  }
  const channel = new Proxy({}, { get: (_, k) => (k === "then" ? undefined : k === "presenceState" ? () => ({}) : () => channel) });
  const ok = async (data = null) => ({ data, error: null });
  return {
    me,
    from: query,
    rpc: () => ok([]),
    channel: () => channel,
    removeChannel: () => {},
    getChannels: () => [],
    functions: { invoke: async () => ({ data: null, error: { message: "Not available in preview" } }) },
    auth: { getSession: () => ok({ session: null }), getUser: () => ok({ user: null }), updateUser: () => ok({}), signOut: () => ok(), onAuthStateChange: () => ok({}) },
    storage: { from: () => ({
      upload: async (path, file) => { files[path] = URL.createObjectURL(file) + (/\.(mp4|webm|mov)$/i.test(path) ? "#.mp4" : ""); return { data: { path }, error: null }; },
      getPublicUrl: (path) => ({ data: { publicUrl: files[path] || "" } }),
      remove: () => ok([]), list: () => ok([]), createSignedUrl: (path) => ok({ signedUrl: files[path] || "" }),
    }) },
  };
}
$("#previewBtn").onclick = () => {
  sb = demoBackend();
  MIXO.user = { id: sb.me.id, email: "preview@mixo.app", user_metadata: {} };
  MIXO.profile = { ...sb.me };
  enterApp();
};

$("#logoutBtn").onclick = async () => {
  $("#setSheet").classList.add("hidden");
  if (sb) { try { sb.rpc("log_account", { p_event: "Logged out" }); logLocal("Logged out", true); } catch (e) {} await sb.auth.signOut(); }
  pauseAll();
  stopInbox();
  $("#feed").innerHTML = "";
  MIXO.user = null;
  MIXO.profile = null;
  CX.premium = false; CX.until = null; CX.quota = null; CX.recent = []; CX.views = 0; premCache.clear();
  fillProfile();
  $("#app").classList.add("hidden");
  $("#auth").classList.remove("hidden");
  showForm("login");
  go("home");
};

// ---------- navigation ----------
const state = { liked: new Set(), following: new Set(), prev: "home" };
const social = { likes: new Set(), saves: new Set(), following: new Set(), blocked: new Set() };

function go(page) {
  $$(".page").forEach((p) => p.classList.toggle("on", p.id === page));
  $$("#nav [data-page]").forEach((b) => b.classList.toggle("on", b.dataset.page === page));
  if (page === "home") { if (MIXO.current) MIXO.current.play().catch(() => {}); loadStories(); }
  else { pauseAll(); killMedia("#lvRoom,#callUI"); }
  if (page === "profile") { loadMyPosts(); loadStories(); }
  if (page === "explore") loadExplore();
  if (page === "inbox") { refreshInbox(); refreshActivity(); }
  if (page === "connect") connectEnter(); else connectLeave();
}
$$("#nav [data-page]").forEach((b) => (b.onclick = () => go(b.dataset.page)));

$$(".page .seg").forEach((seg) => {
  seg.addEventListener("click", (e) => {
    if (e.target.tagName !== "BUTTON") return;
    $$("button", seg).forEach((b) => b.classList.toggle("on", b === e.target));
  });
});

// ---------- create sheet ----------
$("#createBtn").onclick = () => $("#sheet").classList.remove("hidden");
$("#sheet").onclick = (e) => {
  if (e.target.id === "sheet") $("#sheet").classList.add("hidden");
  const opt = e.target.closest(".opt");
  if (opt) {
    $("#sheet").classList.add("hidden");
    if (opt.dataset.kind === "video") openCamera();
    else if (opt.dataset.kind === "photo") openPhoto();
    else if (opt.dataset.kind === "story") { stPend = null; $("#stFile").click(); }
    else openTopic();
  }
};

// ONE rule for every video / sound in the app (Agora audio does not go through this)
function liveOpen() { return ["lvHub", "lvSetup", "lvRoom"].some((i) => { const e = document.getElementById(i); return e && !e.classList.contains("hidden"); }); }
// ---------- filters (color looks). The chosen look is saved in the video link as #fx=name and applied when it plays ----------
const FX = [
  ["orig", "Original", ""],
  ["vivid", "Vivid", "saturate(1.45) contrast(1.08)"],
  ["warm", "Warm", "sepia(.22) saturate(1.3) hue-rotate(-8deg) brightness(1.04)"],
  ["cool", "Cool", "saturate(1.1) hue-rotate(14deg) brightness(1.02) contrast(1.05)"],
  ["sunset", "Sunset", "sepia(.35) saturate(1.7) hue-rotate(-22deg) contrast(1.05)"],
  ["dream", "Dream", "brightness(1.08) contrast(.9) saturate(1.3) blur(.5px)"],
  ["fade", "Fade", "contrast(.85) brightness(1.1) saturate(.75)"],
  ["vintage", "Vintage", "sepia(.5) contrast(.95) brightness(1.05) saturate(1.2)"],
  ["mono", "Mono", "grayscale(1) contrast(1.1)"],
  ["noir", "Noir", "grayscale(1) contrast(1.5) brightness(.9)"]
];
const FX_CSS = {};
FX.forEach((f) => { if (f[2]) FX_CSS[f[0]] = f[2]; });
const fxOf = (u) => { const m = /#fx=([a-z]+)/.exec(String(u || "")); return m && FX_CSS[m[1]] ? m[1] : ""; };
const fxStyle = (u) => { const f = fxOf(u); return f ? ` style="filter:${FX_CSS[f]}"` : ""; };
// ---------- extra look data (trim, speed, text on video) lives in the video link too: #fx=name&tr=1,9&sp=1.5&tx=... ----------
const TX_FONTS = [["classic", "Classic"], ["serif", "Serif"], ["mono", "Typewriter"], ["script", "Script"], ["marker", "Marker"], ["neon", "Neon"]];
const TX_COLORS = ["#ffffff", "#000000", "#ff3b5c", "#ff9f1c", "#ffd23f", "#3ddc84", "#19c8ff", "#2f63ff", "#8a5bff", "#ff4fd8", "#c9a27a", "#9aa5b1"];
function b64u(s) { return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
function unb64u(s) { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return decodeURIComponent(escape(atob(s))); }
function fxHash(fx, ex) { const p = []; if (fx || ex) p.push("fx=" + (fx || "none")); if (ex) p.push(ex); return p.length ? "#" + p.join("&") : ""; }
function fxParams(u) {
  const h = String(u || "").split("#")[1] || "", o = {};
  h.split("&").forEach((kv) => { const i = kv.indexOf("="); if (i > 0) o[kv.slice(0, i)] = kv.slice(i + 1); });
  return o;
}
function txInk(c) { const n = parseInt(String(c).replace("#", ""), 16) || 0, r = n >> 16, g = (n >> 8) & 255, b = n & 255; return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? "#000000" : "#ffffff"; }
function fxTexts(u) {
  const t = fxParams(u).tx;
  if (!t) return [];
  try {
    const a = JSON.parse(unb64u(t));
    const k = (n, lo, hi, d) => (isFinite(+n) ? Math.min(hi, Math.max(lo, +n)) : d);
    return Array.isArray(a) ? a.slice(0, 6).map((x) => ({ s: String(x[0] || "").slice(0, 80), c: /^[0-9a-f]{3,8}$/i.test(String(x[1] || "")) ? "#" + x[1] : "#ffffff", f: k(x[2], 0, 5, 0) | 0, bg: k(x[3], 0, 2, 0) | 0, a: k(x[4], 0, 2, 1) | 0, z: k(x[5], 3, 18, 7), r: k(x[6], -360, 360, 0), x: k(x[7], 0, 1, 0.5), y: k(x[8], 0, 1, 0.4) })) : [];
  } catch (e) { return []; }
}
function txHTML(o, i) {
  return `<div class="fxt f-${TX_FONTS[o.f] ? TX_FONTS[o.f][0] : "classic"} bg${o.bg} a${o.a}" data-i="${i}" style="left:${o.x * 100}%;top:${o.y * 100}%;--z:${o.z};--c:${o.c};--ct:${txInk(o.c)};--r:${o.r || 0}deg">${esc(o.s)}</div>`;
}
function fxLayerHTML(u) { const t = fxTexts(u); return t.length ? '<div class="fx-layer">' + t.map(txHTML).join("") + "</div>" : ""; }
function fxAttrs(u) {
  const p = fxParams(u); let s = "";
  const tr = String(p.tr || "").split(",").map(Number);
  if (tr.length === 2 && isFinite(tr[0]) && isFinite(tr[1]) && tr[1] > tr[0]) s += ` data-tr="${tr[0]},${tr[1]}"`;
  const sp = +p.sp;
  if (sp >= 0.25 && sp <= 3 && sp !== 1) s += ` data-sp="${sp}"`;
  return s;
}
function fxApplyEl(el, hash) {
  const p = fxParams(hash);
  if (p.tr) el.dataset.tr = p.tr; else el.removeAttribute("data-tr");
  if (p.sp) el.dataset.sp = p.sp; else el.removeAttribute("data-sp");
  const host = el.parentElement;
  if (host) { const l = host.querySelector(":scope > .fx-layer"); if (l) l.remove(); const h = fxLayerHTML(hash); if (h) host.insertAdjacentHTML("beforeend", h); }
}
// trim + speed while playing (feed, viewer, preview, review)
["timeupdate", "play", "loadedmetadata"].forEach((ev) => document.addEventListener(ev, (e) => {
  const v = e.target;
  if (!v || v.tagName !== "VIDEO") return;
  const h = v.dataset.tr || v.dataset.sp ? v : v.closest("[data-tr],[data-sp]");
  if (!h) return;
  const sp = +h.dataset.sp || 1;
  if (ev !== "timeupdate" && v.playbackRate !== sp) { v.defaultPlaybackRate = sp; v.playbackRate = sp; }
  const t = String(h.dataset.tr || "").split(",").map(Number);
  if (t.length === 2 && t[1] > t[0]) {
    if (ev === "loadedmetadata" || (ev === "play" && v.currentTime < t[0])) v.currentTime = t[0];
    else if (ev === "timeupdate" && (v.currentTime >= t[1] || v.currentTime < t[0] - 0.4)) v.currentTime = t[0];
  }
}, true));
// a video that is not 9:16 shows whole instead of zoomed in
document.addEventListener("loadedmetadata", (e) => {
  const v = e.target;
  if (v && v.tagName === "VIDEO" && v.classList.contains("vid") && v.videoWidth && v.videoHeight) v.classList.toggle("fit", v.videoWidth / v.videoHeight > 0.7);
}, true);
// comments or the camera are open: the Home videos stay silent (no matter where you tap)
function hushOn() {
  const c = document.getElementById("comSheet"), m = document.getElementById("cam");
  return !!((c && !c.classList.contains("hidden")) || (m && !m.classList.contains("hidden")));
}
function mediaAllowed(el) {
  if (el && el.srcObject) return true;   // camera, call and live streams
  if (document.hidden || liveOpen()) return false;
  if (hushOn() && el && ((el.closest && el.closest("#feed,#vcCard")) || (el.dataset && el.dataset.feed === "1"))) return false;
  if (el && el.closest && el.closest("#feed") && !document.getElementById("home").classList.contains("on")) return false;
  if (el && el.closest && el.closest("#feed")) { const sr = document.getElementById("mxSearch"); if (sr && !sr.classList.contains("hidden")) return false; }   // search is open: Home stays silent
  return true;
}
const mediaPlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () {
  if (mediaAllowed(this)) return mediaPlay.call(this);
  try { this.pause(); } catch (e) {}
  return Promise.reject(new DOMException("Blocked while live or away from Home", "NotAllowedError"));
};

// ---------- sound mixer: a video + a separate sound, each with its own volume ----------
const MX = { ctx: null, map: new WeakMap(), all: new Set() };
const mxClamp = (n, d = 1) => (n === null || n === undefined || n === "" || !isFinite(+n) ? d : Math.min(1, Math.max(0, +n)));
function mxCtx() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!MX.ctx) { MX.ctx = new AC(); MX.ctx.onstatechange = () => { if (MX.ctx.state === "running") MX.all.forEach((m) => m.kick()); }; }
    if (MX.ctx.state === "suspended") MX.ctx.resume().catch(() => {});
    return MX.ctx;
  } catch (e) { return null; }
}
// the phone only lets audio start after a tap, so any tap wakes the mixer
["pointerdown", "touchend", "click", "keydown"].forEach((ev) => document.addEventListener(ev, () => mxCtx(), { capture: true, passive: true }));
// sound is ON by default. If the phone blocks it before the first touch, the very first touch anywhere turns it on (no extra tap needed)
MIXO.sound = true;
let sndAt = 0;
function sndUnlock() {
  if (liveOpen()) return;
  MIXO.sound = true;
  let did = false;
  document.querySelectorAll("video.vid, .stv-media video").forEach((x) => {
    if (x.muted && !x.closest("#vcSheet.hidden")) { x.muted = false; did = true; const m = mxGet(x, false); if (m) m.kick(); }
    if (x.paused && x === MIXO.current && $("#home").classList.contains("on") && !(x.closest(".clip") || document.body).classList.contains("paused")) x.play().catch(() => {});
  });
  if (did) sndAt = Date.now();
}
["pointerdown", "touchend", "click"].forEach((ev) => document.addEventListener(ev, sndUnlock, { capture: true, passive: true }));

// the sound is downloaded once and played from memory, started at the video's own time (reliable on iPhone)
const MXBUF = new Map();
function mxLoad(url) {
  if (!MXBUF.has(url)) {
    const c = mxCtx();
    MXBUF.set(url, !c ? Promise.resolve(null) : fetch(url, { mode: "cors" }).then((r) => r.arrayBuffer())
      .then((ab) => new Promise((res, rej) => c.decodeAudioData(ab, res, rej)))
      .catch(() => { MXBUF.delete(url); return null; }));
  }
  return MXBUF.get(url);
}
function mxGet(vid, create = true) {
  let m = MX.map.get(vid);
  if (m || !create) return m || null;
  m = { url: "", buf: null, src: null, sv: 1, vv: 1, vg: null, sg: null, off: 0, at: 0 };
  const c = mxCtx();
  if (c) {
    try { const vs = c.createMediaElementSource(vid); m.vg = c.createGain(); vs.connect(m.vg); m.vg.connect(c.destination); } catch (e) { m.vg = null; }
    m.sg = c.createGain(); m.sg.connect(c.destination);
  }
  const fbStop = () => { if (m.aud) { try { m.aud.pause(); } catch (e) {} } };
  const fbStart = () => {
    if (!m.url || vid.paused) return;
    if (!m.aud) { m.aud = new Audio(); m.aud.preload = "auto"; }
    m.aud.dataset.feed = vid.closest && vid.closest("#feed,#vcCard") ? "1" : "";
    if (m.aud.getAttribute("src") !== m.url) m.aud.src = m.url;
    try { m.aud.currentTime = vid.currentTime; } catch (e) {}
    m.aud.volume = Math.min(1, Math.max(0, m.sv)); m.aud.muted = vid.muted;
    m.aud.play().catch(() => {});
  };
  const stop = () => { fbStop(); if (m.src) { try { m.src.stop(); } catch (e) {} try { m.src.disconnect(); } catch (e) {} m.src = null; } };
  const start = () => {
    stop();
    if (m.fb && !m.buf) return fbStart();
    const cx = MX.ctx;
    if (!cx || !m.buf || !m.url || vid.paused) return;
    if (!mediaAllowed(vid)) return;
    const t = vid.currentTime;
    if (t >= m.buf.duration) return;
    const s = cx.createBufferSource();
    s.buffer = m.buf;
    s.playbackRate.value = vid.playbackRate || 1;
    s.connect(m.sg);
    s.start(0, t);
    m.src = s; m.off = t; m.at = cx.currentTime;
  };
  const gain = () => { if (m.sg) m.sg.gain.value = vid.muted ? 0 : m.sv; if (m.aud) { m.aud.muted = vid.muted; m.aud.volume = Math.min(1, Math.max(0, m.sv)); } };
  ["play", "playing", "seeked", "ratechange"].forEach((ev) => vid.addEventListener(ev, start));
  ["pause", "waiting"].forEach((ev) => vid.addEventListener(ev, stop));
  vid.addEventListener("timeupdate", () => {
    if (!m.src || !MX.ctx || MX.ctx.state !== "running") return;
    const exp = m.off + (MX.ctx.currentTime - m.at) * (vid.playbackRate || 1);
    if (Math.abs(exp - vid.currentTime) > 0.35) start();
  });
  vid.addEventListener("volumechange", gain);
  m.setVols = (sv, vv) => {
    m.sv = sv; m.vv = vv;
    if (m.vg) m.vg.gain.value = vv; else vid.volume = vv;
    gain();
  };
  m.setSound = (url) => {
    url = url || "";
    if (url === m.url) return;
    m.url = url; m.buf = null; m.fb = false; stop();
    if (url) mxLoad(url).then((b) => { if (m.url === url) { m.buf = b; m.fb = !b; start(); } });
  };
  m.kick = () => { if (m.url && m.buf && !vid.paused) start(); };
  MX.map.set(vid, m);
  MX.all.add(m);
  return m;
}
// feed / card clips that carry a sound or a changed volume get mixed
// true on Save data, the browser's own data-saver flag, or a known mobile connection
function lowData() {
  try { const c = navigator.connection; return (typeof dsOn === "function" && dsOn()) || !!(c && (c.saveData || c.type === "cellular")); } catch (e) { return false; }
}
function hardSaver() {
  try { const c = navigator.connection; return (typeof dsOn === "function" && dsOn()) || !!(c && c.saveData); } catch (e) { return false; }
}
function warmClip(n) {
  const nv = n.querySelector("video.vid");
  if (nv && nv.preload !== "auto" && !(nv.duration > 60)) nv.preload = "auto";   // long videos are never pre-buffered
  const im = n.querySelector("img.pimg");
  if (im) { im.dataset.eager = "1"; im.loading = "eager"; }
}
// the clip on screen + the next 2 (just 1 on mobile data, none when Data saver is on)
function warmNext(vid) {
  if (hardSaver()) return;
  let n = vid.closest(".clip");
  n = n && n.nextElementSibling;
  for (let i = 0, k = lowData() ? 2 : 3; i < k && n; i++, n = n.nextElementSibling) warmClip(n);
}
// when the feed opens: the first few clips and photos load right away, the rest wait until you get close
function warmStart() {
  if (hardSaver()) return;
  $$("#feed .clip").slice(0, lowData() ? 3 : 4).forEach(warmClip);
}
function mxPrep(vid) {
  const clip = vid.closest(".clip");
  if (!clip || !clip.dataset.mx) return;
  const m = mxGet(vid);
  m.setVols(mxClamp(clip.dataset.sv), mxClamp(clip.dataset.vv));
  m.setSound(clip.dataset.sndurl || "");
}

// ---------- post a video ----------
const postSheet = $("#postSheet"), postVid = $("#postVid"), postMsg = $("#postMsg");
let picked = null, uploading = false, postFx = "", postEx = "";
const po = { loc: "", link: "", vis: "everyone", comments: true, share: false };
const VIS = { everyone: "Everyone can view this post", followers: "Only followers can view this post", me: "Only you can view this post" };
function paintRows() {
  $("#ppLocT").textContent = po.loc || "Location";
  $("#ppLinkT").textContent = po.link ? po.link.replace(/^https?:\/\//, "") : "Add link";
  $("#ppVisT").textContent = VIS[po.vis];
  $("#ppMoreT").textContent = po.comments ? "Comments on" : "Comments off";
  $("#ppShareT").textContent = po.share ? "On" : "Off";
}
let optH = null;
function optOpen(title, body, fn) { $("#optTitle").textContent = title; $("#optBody").innerHTML = body; optH = fn; $("#optSheet").classList.remove("hidden"); }
function optClose() { $("#optSheet").classList.add("hidden"); }
$("#optSheet").addEventListener("click", (e) => {
  if (e.target.id === "optSheet") return optClose();
  const b = e.target.closest("[data-o]");
  if (b && optH) optH(b.dataset.o);
});
$("#ppLoc").onclick = () => optOpen("Location", `<input id="optIn" class="opt-in" maxlength="60" placeholder="City or place" value="${esc(po.loc)}"><button type="button" class="opt" data-o="gps">Use my country</button><button type="button" class="opt" data-o="save">Save</button><button type="button" class="opt" data-o="clear">Remove location</button>`, async (o) => {
  if (o === "gps") { $("#optIn").value = "Finding..."; $("#optIn").value = (await detectCountry()) || ""; return; }
  po.loc = o === "save" ? $("#optIn").value.trim() : ""; paintRows(); optClose();
});
$("#ppLink").onclick = () => optOpen("Add link", `<input id="optIn" class="opt-in" maxlength="200" placeholder="https://" value="${esc(po.link)}"><button type="button" class="opt" data-o="save">Save</button><button type="button" class="opt" data-o="clear">Remove link</button>`, (o) => {
  let v = o === "save" ? $("#optIn").value.trim() : "";
  if (v && !/^https?:\/\//i.test(v)) v = "https://" + v;
  po.link = v; paintRows(); optClose();
});
$("#ppVis").onclick = () => optOpen("Who can view this post", Object.keys(VIS).map((k) => `<button type="button" class="opt${po.vis === k ? " sel" : ""}" data-o="${k}">${VIS[k].replace(" this post", "")}</button>`).join(""), (o) => { po.vis = o; paintRows(); optClose(); });
$("#ppMore").onclick = () => optOpen("More options", `<button type="button" class="opt" data-o="c">Allow comments: ${po.comments ? "On" : "Off"}</button>`, () => { po.comments = !po.comments; paintRows(); optClose(); });
$("#ppShare").onclick = () => { po.share = !po.share; paintRows(); };
$$("#postSheet [data-ins]").forEach((b) => (b.onclick = () => {
  const t = $("#postCap"), s = t.selectionStart == null ? t.value.length : t.selectionStart, e = t.selectionEnd == null ? s : t.selectionEnd;
  if (t.value.length - (e - s) >= t.maxLength) return;
  t.value = t.value.slice(0, s) + b.dataset.ins + t.value.slice(e);
  t.focus(); t.setSelectionRange(s + 1, s + 1);
}));
$("#postBack").onclick = () => closePost();
const pm = { sound: null, sv: 1, vv: 1 };   // sound chosen for this post + the two volumes (0 to 1)
function paintMix() {
  $("#postMix").classList.toggle("hidden", !picked);
  $("#postSoundTxt").textContent = pm.sound ? sndTitle(pm.sound.name) : "Add sound";
  $("#postSoundX").classList.toggle("hidden", !pm.sound);
  $("#postSound").classList.toggle("on", !!pm.sound);
  $("#mxSnd").value = Math.round(pm.sv * 100);
  $("#mxVid").value = Math.round(pm.vv * 100);
  $("#mxSnd").disabled = !pm.sound;
  $("#mxSndRow").classList.toggle("off", !pm.sound);
  $("#mxSndN").textContent = Math.round(pm.sv * 100) + "%";
  $("#mxVidN").textContent = Math.round(pm.vv * 100) + "%";
}
function applyMix() {
  const m = mxGet(postVid);
  m.setVols(pm.sv, pm.vv);
  m.setSound(pm.sound ? pm.sound.url : "");
}
$("#mxSnd").addEventListener("input", (e) => { pm.sv = e.target.value / 100; $("#mxSndN").textContent = e.target.value + "%"; postVid.muted = false; applyMix(); });
$("#mxVid").addEventListener("input", (e) => { pm.vv = e.target.value / 100; $("#mxVidN").textContent = e.target.value + "%"; postVid.muted = false; applyMix(); });
$("#postSound").onclick = (e) => {
  if (e.target.closest("#postSoundX")) { pm.sound = null; applyMix(); paintMix(); return; }
  openSoundPicker("post");
};

function resetPost() {
  picked = null; postFx = ""; postEx = ""; postVid.style.filter = ""; postVid.removeAttribute("data-tr"); postVid.removeAttribute("data-sp");
  pm.sound = null; pm.sv = 1; pm.vv = 1;
  po.loc = ""; po.link = ""; po.vis = "everyone"; po.comments = true; po.share = false; paintRows();
  { const m = mxGet(postVid, false); if (m) { m.setSound(""); m.setVols(1, 1); } }
  if (postVid.src) URL.revokeObjectURL(postVid.src);
  postVid.removeAttribute("src");
  postVid.load();
  postVid.classList.add("hidden");
  $("#postPick").classList.remove("has");
  $("#postForm").reset();
  postMsg.textContent = "";
  paintMix();
}
function openPost() {
  if (!MIXO.user) return toast("Log in with your account to post");
  resetPost();
  postSheet.classList.remove("hidden");
}
function closePost() {
  if (uploading) return;
  postSheet.classList.add("hidden");
  resetPost();
}
$("#postCancel").onclick = closePost;
postSheet.onclick = (e) => { if (e.target.id === "postSheet") closePost(); };
$("#postPick").onclick = () => (picked ? openPostPreview() : $("#postFile").click());
$("#ppPreview").onclick = (e) => { e.stopPropagation(); openPostPreview(); };

$("#postFile").onchange = (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  if (!camEl.classList.contains("hidden")) return camPickFile(file);
  if (postSheet.classList.contains("hidden")) { camClose(); openPost(); }
  handleVideoFile(file);
};
$("#camNative").onchange = (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  if (!camEl.classList.contains("hidden")) return camPickFile(file);
  camClose();
  openPost();
  handleVideoFile(file);
};
function handleVideoFile(file) {
  postMsg.textContent = "";
  if (file.size > MAX_MB * 1048576) { postMsg.textContent = "That video is over " + MAX_MB + " MB. Record it in 720p or pick a shorter one."; return; }
  const url = URL.createObjectURL(file);
  const probe = document.createElement("video");
  probe.preload = "metadata";
  probe.onloadedmetadata = () => {
    const d = probe.duration;
    URL.revokeObjectURL(url);
    if (isFinite(d) && d > MAX_SECONDS + 0.5) { postMsg.textContent = "Videos can be up to 3 minutes. Yours is " + Math.floor(d / 60) + "m " + Math.round(d % 60) + "s."; return; }
    picked = file;
    if (postVid.src) URL.revokeObjectURL(postVid.src);
    postVid.src = URL.createObjectURL(file);
    postVid.classList.remove("hidden");
    postFx = file._fx || ""; postEx = file._ex || ""; postVid.style.filter = FX_CSS[postFx] || "";
    fxApplyEl(postVid, fxHash(postFx, postEx));
    $("#postPick").classList.add("has");
    pm.sound = file._sound ? { id: file._sound.id, name: file._sound.name, url: file._sound.url } : null;
    pm.sv = file._sv != null ? file._sv : 1;
    pm.vv = file._vv != null ? file._vv : 1;
    postVid.muted = false;
    applyMix();
    paintMix();
    postVid.play().catch(() => { postVid.muted = true; postVid.play().catch(() => {}); });
  };
  probe.onerror = () => { URL.revokeObjectURL(url); postMsg.textContent = "Couldn't read that video. Try an MP4."; };
  probe.src = url;
}

$("#postForm").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!picked) { postMsg.textContent = "Choose a video first."; return; }
  const job = {
    file: picked, fx: postFx, ex: postEx, caption: e.target.caption.value.trim(),
    sound: pm.sound ? { id: pm.sound.id } : null, sv: pm.sv, vv: pm.vv,
    opt: { loc: po.loc, link: po.link, vis: po.vis, comments: po.comments, mature: $("#ppMature").checked }, share: po.share,
    kind: "post"
  };
  closePost();     // back to Home right away; the upload carries on in the background
  go("home");
  startJob(job);
});

// ---------- camera: opens first when you tap Video post ----------
const cam = { stream: null, rec: null, chunks: [], facing: "user", max: 15, timer: false, torch: false, t0: 0, raf: 0, cd: 0, file: null, url: "", busy: false };
const camEl = $("#cam"), camVid = $("#camVid");
const REC_C = 289.03;
const CAM_MIMES = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
const setRing = (p) => { $("#camProg").style.strokeDashoffset = REC_C * (1 - Math.min(1, Math.max(0, p))); };
const camUi = (s) => { camEl.dataset.state = s; };
function camFail(msg) { $("#camErrTxt").textContent = msg; $("#camErr").classList.remove("hidden"); }


async function camStart() {
  camStop();
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: cam.facing, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: true
  });
  cam.stream = stream;
  camVid.srcObject = stream;
  camVid.classList.toggle("mirror", cam.facing === "user");
  try { await camVid.play(); } catch (e) {}
  const track = stream.getVideoTracks()[0];
  const caps = (track && track.getCapabilities && track.getCapabilities()) || {};
  if (caps.zoom) track.applyConstraints({ advanced: [{ zoom: caps.zoom.min }] }).catch(() => {});   // never start zoomed in
  cam.torch = false;
  $("#camFlash").classList.toggle("hidden", !caps.torch);
  $("#camFlash").classList.remove("on");
  $("#camErr").classList.add("hidden");
}
function camStop() {
  if (cam.stream) cam.stream.getTracks().forEach((t) => t.stop());
  cam.stream = null;
  camVid.srcObject = null;
}
async function openCamera(opts) {
  cam.reply = (opts && opts.reply) || null;
  cam.sound = (opts && opts.sound) || null;
  cam.sndDur = 0;
  cam.mix = null;
  cam.fx = "";
  cam.ed = { tr: null, sp: 1, t: [] }; cam.vv = null; cam.sv = 1;
  setFx("orig");
  fxDock("cam");
  $("#camFx").classList.add("hidden");
  camEl.classList.remove("rv");
  paintCamSound();
  pauseAll();
  killMedia("#cam");
  // replying from the comments: the comments step aside while the camera is open, and come back after
  cam.backToCom = false;
  if (cam.reply && !comSheet.classList.contains("hidden")) { cam.backToCom = true; comSheet.classList.add("hidden"); }
  camEl.classList.remove("hidden");
  camUi("idle");
  $("#camReview").classList.add("hidden");
  $("#camTime").classList.add("hidden");
  $("#camCount").classList.add("hidden");
  $("#camErr").classList.add("hidden");
  setRing(0);
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    return camFail("This browser can't open the camera here. Use your phone's camera instead.");
  }
  try { await camStart(); }
  catch (err) {
    camFail(err && err.name === "NotAllowedError"
      ? "Camera or microphone access is blocked. Allow it in your browser settings, or use your phone's camera."
      : "Couldn't start the camera. Use your phone's camera instead.");
  }
}
function camClose() {
  soundOff();
  if (cam.rec && cam.rec.state === "recording") { cam.rec.onstop = null; try { cam.rec.stop(); } catch (e) {} }
  cancelAnimationFrame(cam.raf);
  clearTimeout(cam.cd);
  cam.busy = false;
  camStop();
  if (cam.url) { URL.revokeObjectURL(cam.url); cam.url = ""; }
  const rv = $("#camRevVid");
  rv.pause();
  rv.removeAttribute("src");
  { const rm = mxGet(rv, false); if (rm) rm.setSound(""); }
  $("#camCount").classList.add("hidden");
  rv.style.filter = ""; camVid.style.filter = "";
  $("#camFx").classList.add("hidden");
  camEl.classList.remove("rv");
  camEl.classList.add("hidden");
  if (cam.backToCom) { cam.backToCom = false; comSheet.classList.remove("hidden"); loadComments(true, true); }
  else if ($("#home").classList.contains("on") && MIXO.current) MIXO.current.play().catch(() => {});
}

function camStartRec() {
  const mime = CAM_MIMES.find((m) => MediaRecorder.isTypeSupported(m)) || "";
  try {
    cam.rec = new MediaRecorder(cam.stream, Object.assign({ videoBitsPerSecond: 1500000 }, mime ? { mimeType: mime } : {}));
  } catch (err) { return toast("This browser can't record video here."); }
  cam.chunks = [];
  cam.rec.ondataavailable = (e) => { if (e.data && e.data.size) cam.chunks.push(e.data); };
  cam.rec.onstop = camFinish;
  cam.rec.start(250);
  if (cam.sound && cam.sndEl) { try { cam.sndEl.currentTime = 0; } catch (e) {} cam.sndEl.play().catch(() => {}); }
  cam.t0 = Date.now();
  camUi("rec");
  $("#camTime").classList.remove("hidden");
  const loop = () => {
    const t = (Date.now() - cam.t0) / 1000;
    setRing(t / camLim());
    $("#camTime").textContent = "0:" + String(Math.floor(t)).padStart(2, "0");
    if (t >= camLim()) return camStopRec();
    cam.raf = requestAnimationFrame(loop);
  };
  loop();
}
function camStopRec() {
  soundOff();
  cancelAnimationFrame(cam.raf);
  if (cam.rec && cam.rec.state === "recording") cam.rec.stop();
}
function camFinish() {
  camUi("idle");
  $("#camTime").classList.add("hidden");
  setRing(0);
  if (Date.now() - cam.t0 < 800) return toast("Too short. Record a little longer.");
  const type = (cam.rec.mimeType || "video/mp4").split(";")[0];
  cam.file = new File(cam.chunks, "mixo-" + Date.now() + "." + (type.indexOf("mp4") > -1 ? "mp4" : "webm"), { type });
  camReviewFile(cam.file);
}
// the review screen: used after recording and after picking a video from your phone
function camReviewFile(file) {
  cam.file = file;
  camStop();
  if (cam.url) URL.revokeObjectURL(cam.url);
  cam.url = URL.createObjectURL(file);
  const rv = $("#camRevVid");
  rv.style.filter = FX_CSS[cam.fx] || "";
  rv.style.objectFit = "contain";
  rv.onloadedmetadata = () => { rv.style.objectFit = rv.videoWidth / rv.videoHeight > 0.7 ? "contain" : "cover"; };
  rv.src = cam.url;
  if (cam.vv == null) cam.vv = cam.sound && !cam.reply ? 0 : 1;
  if (cam.sv == null) cam.sv = 1;
  rvMix();
  fxDock("rv");
  edReset(file);
  rv.muted = false;
  rv.addEventListener("loadedmetadata", () => { try { if (rv.currentTime < 0.05) rv.currentTime = 0.05; } catch (e) {} }, { once: true });
  try { rv.load(); } catch (e) {}
  const pl = rv.play();
  if (pl && pl.catch) pl.catch(() => { rv.muted = true; rv.play().catch(() => {}); });
  $("#camErr").classList.add("hidden");
  $("#camReview").classList.remove("hidden");
  camEl.classList.add("rv");
}
function camBackToCamera() {
  const rv = $("#camRevVid");
  rv.pause();
  $("#camReview").classList.add("hidden");
  $("#camFx").classList.add("hidden");
  $("#edPan").classList.add("hidden");
  $("#txEd").classList.add("hidden");
  fxDock("cam");
  camEl.classList.remove("rv");
  if (!cam.stream) camStart().catch(() => camFail("Couldn't start the camera. Use your phone's camera instead."));
}
// a video picked from the phone goes to the same review screen
function camPickFile(file) {
  const limit = cam.reply ? 60 : MAX_MB;
  if (file.size > limit * 1048576) {
    if (cam.reply) return camFail("That video is too big. Keep it under 60 MB.");
    camClose(); openPost(); return handleVideoFile(file);   // shows the usual size message
  }
  const url = URL.createObjectURL(file), probe = document.createElement("video");
  probe.preload = "metadata";
  probe.onloadedmetadata = () => {
    const d = probe.duration;
    URL.revokeObjectURL(url);
    if (!cam.reply && isFinite(d) && d > MAX_SECONDS + 0.5) { camClose(); openPost(); return handleVideoFile(file); }
    camReviewFile(file);
  };
  probe.onerror = () => { URL.revokeObjectURL(url); camReviewFile(file); };
  probe.src = url;
}
function camCountdown(n) {
  cam.busy = true;
  const c = $("#camCount");
  c.classList.remove("hidden");
  const tick = () => {
    if (n === 0) { c.classList.add("hidden"); cam.busy = false; camStartRec(); return; }
    c.textContent = n;
    n--;
    c.classList.remove("pop");
    void c.offsetWidth;
    c.classList.add("pop");
    cam.cd = setTimeout(tick, 1000);
  };
  tick();
}

$("#camRec").onclick = () => {
  if (cam.rec && cam.rec.state === "recording") return camStopRec();
  if (!cam.stream || cam.busy) return;
  if (cam.sound) soundUnlock();
  if (cam.timer) camCountdown(3); else camStartRec();
};
$("#camClose").onclick = camClose;
$("#camErrClose").onclick = camClose;
$("#camErrBtn").onclick = () => $("#camNative").click();
$("#camUp").onclick = () => (cam.reply ? $("#vrFile") : $("#postFile")).click();
$("#camFlip").onclick = async () => {
  if (cam.busy || (cam.rec && cam.rec.state === "recording")) return;
  cam.facing = cam.facing === "user" ? "environment" : "user";
  try { await camStart(); } catch (err) { toast("Couldn't switch the camera."); }
};
$("#camFlash").onclick = async () => {
  const track = cam.stream && cam.stream.getVideoTracks()[0];
  if (!track) return;
  cam.torch = !cam.torch;
  try { await track.applyConstraints({ advanced: [{ torch: cam.torch }] }); $("#camFlash").classList.toggle("on", cam.torch); }
  catch (err) { cam.torch = false; toast("Flash isn't available."); }
};
$("#camTimer").onclick = () => {
  cam.timer = !cam.timer;
  $("#camTimer").classList.toggle("on", cam.timer);
};
$$("#camModes button").forEach((b) => (b.onclick = () => {
  cam.max = +b.dataset.s;
  $$("#camModes button").forEach((x) => x.classList.toggle("on", x === b));
}));
$("#camStory").onclick = () => { const f = cam.file; if (!f) return; if (cam.sound && !cam.reply) { f._sound = { id: cam.sound.id, name: cam.sound.name, url: cam.sound.url }; f._vv = 0; } camClose(); postStory(f); };
$("#camRetake").onclick = camBackToCamera;
$("#camRevBack").onclick = camBackToCamera;
$("#camNext").onclick = () => {
  const f = cam.file;
  if (!f) return;
  f._fx = cam.fx || "";
  f._ex = edPack();
  f._vv = cam.vv == null ? 1 : cam.vv; f._sv = cam.sv == null ? 1 : cam.sv;
  if (cam.sound && !cam.reply) f._sound = { id: cam.sound.id, name: cam.sound.name, url: cam.sound.url };
  if (cam.reply) { const r = cam.reply; camClose(); return sendVideoReply(r, f); }
  camClose();
  openPost();
  handleVideoFile(f);
};

// ---------- sounds: use someone's sound on your video ----------
const snd = { id: "", root: null, audio: null };
let spRows = [], spTarget = "cam";
const camLim = () => (cam.sndDur ? Math.min(cam.max, cam.sndDur) : cam.max);
const sndTitle = (name) => name + " - Original sound";

function paintCamSound() {
  $("#camSound").classList.toggle("hidden", !!cam.reply);
  $("#camSoundTxt").textContent = cam.sound ? sndTitle(cam.sound.name) : "Add sound";
  $("#camSoundX").classList.toggle("hidden", !cam.sound);
  $("#camSound").classList.toggle("on", !!cam.sound);
}
$("#camSound").onclick = (e) => {
  if (cam.rec && cam.rec.state === "recording") return;
  if (e.target.closest("#camSoundX")) { cam.sound = null; cam.sndDur = 0; cam.mix = null; paintCamSound(); return; }
  openSoundPicker();
};

// runs inside the Record tap so the phone allows the audio to play
// (the sound plays out loud while you record; it is mixed in later, when you post)
function soundUnlock() {
  try {
    const el = new Audio();
    el.preload = "auto";
    el.src = cam.sound.url;
    el.onloadedmetadata = () => { if (isFinite(el.duration)) cam.sndDur = el.duration; };
    cam.sndEl = el;
    el.play().then(() => el.pause()).catch(() => {});
  } catch (err) {
    cam.sndEl = null;
    cam.sound = null;
    paintCamSound();
    toast("Couldn't load that sound. Recording without it.");
  }
}
function soundOff() { if (cam.sndEl) { try { cam.sndEl.pause(); } catch (e) {} } }

async function openSoundPicker(target) {
  spTarget = target === "post" ? "post" : "cam";
  const body = $("#spBody");
  $("#sndPick").classList.remove("hidden");
  body.innerHTML = '<p class="hint"><i class="mx-spin"></i></p>';
  try {
    const list = await queryPosts((q) => q.eq("type", "video").order("created_at", { ascending: false }).limit(40));
    spRows = list.map((p) => ({ id: String(p.id), url: p.img, name: p.name, avatar: p.avatar, time: p.time }));
  } catch (e) { body.innerHTML = `<p class="hint">Couldn't load sounds.</p>`; return; }
  body.innerHTML = spRows.length
    ? spRows.map((x, i) => `<button type="button" class="lrow" data-i="${i}"><div class="lav"></div><div class="ltx"><b>${esc(sndTitle(x.name))}</b><span>${ago(x.time)}</span></div></button>`).join("")
    : '<p class="hint">No sounds yet.<br>Post a video and it becomes a sound.</p>';
  $$("#spBody .lav").forEach((el, i) => setAv(el, spRows[i].avatar, spRows[i].name));
}
$("#sndPick").addEventListener("click", (e) => {
  if (e.target.id === "sndPick") return $("#sndPick").classList.add("hidden");
  const row = e.target.closest(".lrow");
  if (!row) return;
  const s = spRows[+row.dataset.i];
  if (spTarget === "post") {
    pm.sound = { id: s.id, url: s.url, name: s.name };
    postVid.muted = false;
    applyMix();
    paintMix();
    postVid.play().catch(() => {});
  } else {
    cam.sound = { id: s.id, url: s.url, name: s.name };
    cam.sndDur = 0;
    cam.mix = null;
    paintCamSound();
  }
  $("#sndPick").classList.add("hidden");
});

function stopSndPreview() {
  if (snd.audio) { snd.audio.pause(); snd.audio = null; }
  $("#sndPlay use").setAttribute("href", "#i-play");
  $("#sndWave").classList.remove("on");
}
function closeSound() {
  stopSndPreview();
  $("#sndPage").classList.add("hidden");
}

async function openSound(id) {
  if (!sb || !MIXO.user) return toast("Log in with your account to open sounds");
  pauseAll();
  snd.id = String(id);
  snd.root = null;
  $(".snd-sheet").classList.remove("full");
  $("#sndPage").classList.remove("hidden");
  const key = memKey("snd:" + id), old = MEM.get(key);
  if (old) paintSound(old.root, old.list);
  else {
    $("#sndGrid").innerHTML = '<p class="snd-hint"><i class="mx-spin"></i></p>';
    ["#sndCount", "#sndCreators", "#sndLikes"].forEach((k) => ($(k).textContent = "-"));
  }
  const root = await fetchOne(id).catch(() => null);
  if (snd.id !== String(id)) return;
  if (!root) { if (!old) { closeSound(); toast("That sound isn't available anymore."); } return; }
  let list = [];
  try {
    list = await queryPosts((q) => q.eq("type", "video").or(`id.eq.${id},sound_id.eq.${id}`).order("created_at", { ascending: false }).limit(60));
  } catch (e) { if (old) return; list = []; }
  if (!list.some((p) => String(p.id) === snd.id)) list.unshift(root);
  list.sort((a, b) => (String(b.id) === snd.id) - (String(a.id) === snd.id));
  if (snd.id !== String(id)) return;
  MEM.set(key, { root, list });
  paintSound(root, list);
}
function paintSound(root, list) {
  snd.root = root;
  setAv($("#sndAv"), root.avatar, root.user);
  $("#sndName").textContent = root.name;
  $("#sndSub").textContent = "@" + root.user + " \u00b7 " + new Date(root.time).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  $("#sndCount").textContent = fmt(list.length);
  $("#sndCreators").textContent = fmt(new Set(list.map((p) => p.uid)).size);
  $("#sndLikes").textContent = fmt(list.reduce((n, p) => n + (p.likes || 0), 0));
  keep($("#sndGrid"), list.map((p) => `<button type="button" class="snt" data-id="${esc(p.id)}"><video src="${esc(String(p.img || "").split("#")[0])}#t=0.1"${fxStyle(p.img)} muted playsinline preload="metadata"></video>${String(p.id) === snd.id ? "<em>Original</em>" : ""}<span class="sl">${icon("heart")}${fmt(p.likes || 0)}</span></button>`).join(""));
}

$("#sndWave").innerHTML = Array.from({ length: 24 }, (_, i) => `<i style="--h:${6 + Math.round(Math.abs(Math.sin(i * 1.7)) * 14)}px;--d:${i * 50}ms"></i>`).join("");
$("#sndBack").onclick = closeSound;
// drag the handle / header: up = full screen, down = back to normal, down again = close
(function sndDrag() {
  const sheet = $(".snd-sheet");
  [$(".snd-grab"), $(".snd-hd")].forEach((el) => {
    let y0 = null;
    el.addEventListener("pointerdown", (e) => { y0 = e.clientY; try { el.setPointerCapture(e.pointerId); } catch (err) {} });
    el.addEventListener("pointermove", (e) => {
      if (y0 === null) return;
      const dy = e.clientY - y0;
      if (dy < -36) { sheet.classList.add("full"); y0 = e.clientY; }
      else if (dy > 36) { if (sheet.classList.contains("full")) sheet.classList.remove("full"); else closeSound(); y0 = null; }
    });
    const end = () => { y0 = null; };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  });
})();
$("#sndPage").addEventListener("click", (e) => { if (e.target.id === "sndPage") closeSound(); });
$("#sndOwner").onclick = () => { const r = snd.root; if (r) { closeSound(); openCreator(r); } };
$("#sndPlay").onclick = () => {
  if (snd.audio) return stopSndPreview();
  if (!snd.root) return;
  snd.audio = new Audio(snd.root.img);
  snd.audio.onended = stopSndPreview;
  snd.audio.play().catch(stopSndPreview);
  $("#sndPlay use").setAttribute("href", "#i-pause");
  $("#sndWave").classList.add("on");
};
$("#sndUse").onclick = () => {
  const r = snd.root;
  if (!r) return;
  closeSound();
  openCamera({ sound: { id: String(r.id), url: r.img, name: r.name } });
};
$("#sndGrid").addEventListener("click", (e) => {
  const t = e.target.closest(".snt");
  if (!t) return;
  stopSndPreview();
  openVidCard(t.dataset.id, gridIds("#sndGrid .snt"));
});

// ---------- video card: a video opens small, with its buttons (not full screen) ----------
let vcIo = null;
function closeVidCard() {
  if (vcIo) { vcIo.disconnect(); vcIo = null; }
  $$("#vcCard video").forEach((v) => { v.pause(); const m = mxGet(v, false); if (m) m.setSound(""); });
  $("#vcSheet").classList.add("hidden");
  $("#vcCard").innerHTML = "";
  { const sr = document.getElementById("mxSearch"); if (sr) sr.classList.remove("lowz"); if (window.mixoSrPlay) window.mixoSrPlay(); }
}
const gridIds = (sel) => $$(sel).map((t) => String(t.dataset.id));
// ctx = the ids of the videos you can scroll through (only the ones from the grid you tapped in)
async function openVidCard(id, ctx) {
  if (!sb) return;
  pauseAll();
  { const sr = document.getElementById("mxSearch"); if (sr && !sr.classList.contains("hidden")) { sr.classList.add("lowz"); if (window.mixoSrPause) window.mixoSrPause(); } }
  id = String(id);
  let first = postCache.get(id);
  if (!first) { try { first = await fetchOne(id); } catch (err) { const sr0 = document.getElementById("mxSearch"); if (sr0) sr0.classList.remove("lowz"); if (window.mixoSrPlay) window.mixoSrPlay(); return toast(socialErr(err)); } }
  let ids = (ctx && ctx.length ? ctx : [id]).map(String);
  if (ids.indexOf(id) < 0) ids = [id];
  const list = ids.map((k) => postCache.get(k)).filter((p) => p && p.type === "video" && p.img);
  let at = list.findIndex((p) => String(p.id) === id);
  if (at < 0) { list.unshift(first); at = 0; }
  list.forEach((p) => Object.assign(p, { src: p.img, caption: p.text, sound: "Original sound" }));
  if (vcIo) { vcIo.disconnect(); vcIo = null; }
  $("#vcCard").innerHTML = '<div class="vclist" id="vcList">' + list.map(clipHTML).join("") + "</div>";
  $("#vcSheet").classList.remove("hidden");
  injectReplyChips(list);
  const sc = $("#vcList");
  sc.scrollTop = at * sc.clientHeight;
  vcIo = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      const vid = en.target, clip = vid.closest(".clip");
      if (en.isIntersecting) {
        vid.muted = !MIXO.sound;
        clip.classList.remove("paused");
        mxPrep(vid); warmNext(vid);
        vid.play().catch(() => { vid.muted = true; vid.play().catch(() => {}); });
      } else { vid.pause(); vid.currentTime = 0; endHold(clip); }
    });
  }, { root: sc, threshold: 0.7 });
  $$("video.vid", sc).forEach((v) => { v.playsInline = true; vcIo.observe(v); });
}
$("#vcClose").onclick = closeVidCard;
$("#vcSheet").addEventListener("click", (e) => { if (e.target.id === "vcSheet") closeVidCard(); });
$("#vcCard").addEventListener("click", clipClick);

$("#sndStory").onclick = () => { const r = snd.root; stPend = r && r.img ? { id: r.id, name: r.name, url: r.img } : null; $("#stFile").click(); };

// ---------- connect + profile ----------
// ---------- edit profile ----------

// ---------- country: found automatically, locked, or Earth ----------
let countryChoice = "real";
const regionName = (cc) => { try { return new Intl.DisplayNames(["en"], { type: "region" }).of(String(cc).toUpperCase()) || ""; } catch (e) { return ""; } };
const getPosition = () => new Promise((res, rej) => {
  if (!navigator.geolocation) return rej(new Error("no geolocation"));
  navigator.geolocation.getCurrentPosition(res, rej, { timeout: 10000, maximumAge: 3600000 });
});
// only the country is kept, never the coordinates
async function detectCountry() {
  try {
    const pos = await getPosition();
    const r = await fetch("https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=" + pos.coords.latitude + "&longitude=" + pos.coords.longitude + "&localityLanguage=en");
    const j = await r.json();
    const name = (j.countryCode && regionName(j.countryCode)) || j.countryName;
    if (name) return name;
  } catch (e) {}
  try { // location blocked: fall back to the network's country
    const r = await fetch("https://api.country.is/");
    const j = await r.json();
    if (j.country) return regionName(j.country);
  } catch (e) {}
  return "";
}
async function ensureCountry() {
  const p = MIXO.profile;
  if (!sb || !MIXO.user || !p || p.real_country) return;
  const name = await detectCountry();
  if (!name) return toast("Couldn't find your country. We'll try again next time.");
  const { data, error } = await sb.from("profiles").update({ real_country: name, country: name }).eq("id", MIXO.user.id).select().single();
  if (error) return toast(/real_country/.test(error.message) ? "Run mixo_country.sql in Supabase first." : niceError(error.message));
  MIXO.profile = data;
  fillProfile();
  toast("Your country is set to " + name);
}
function paintCountryPick() {
  const real = (MIXO.profile || {}).real_country;
  $("#cpReal").textContent = real || "Not found yet";
  $('#countryPick [data-v="real"]').disabled = !real;
  if (!real) countryChoice = "none";
  $$("#countryPick button").forEach((b) => b.classList.toggle("on", b.dataset.v === countryChoice));
}
$("#countryPick").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || b.disabled) return;
  countryChoice = b.dataset.v;
  paintCountryPick();
  { const pr = MIXO.profile || {}; setLoc($("#pCountry"), countryChoice === "none" ? "None" : pr.real_country || pr.country, "Not found yet"); }   // the profile behind updates straight away
});

function openEdit() {
  if (!MIXO.user) return toast("Log in with your account to edit your profile");
  const p = MIXO.profile || {};
  const f = $("#editForm");
  f.display_name.value = p.display_name || "";
  f.bio.value = p.bio || "";
  f.link.value = p.link || "";
  f.status.value = (p.status || "").slice(0, 60);
  paintStatusCount();
  countryChoice = (p.country === "Earth" || p.country === "None") ? "none" : "real";
  paintCountryPick();
  paintEdit();
  $("#editMsg").textContent = "";
  $("#editSheet").classList.remove("hidden");
}
$("#editBtn").onclick = openEdit;
$("#editCancel").onclick = () => { $("#editSheet").classList.add("hidden"); fillProfile(); };
$("#editSheet").onclick = (e) => { if (e.target.id === "editSheet") { $("#editSheet").classList.add("hidden"); fillProfile(); } };

// ---------- profile photo + banner (with crop and adjust) ----------
function paintEdit() {
  const p = MIXO.profile || {};
  paintAvatar($("#editAv"), p, p.display_name || p.username);
  $("#editBanner").style.backgroundImage = p.banner_url && !isVidUrl(p.banner_url) ? `url("${p.banner_url}")` : "";
}

// Opens the crop screen. Resolves with a JPEG blob, or null if cancelled.
function openCropper(file, kind) {
  return new Promise((resolve, reject) => {
    const box = $("#cropper"), stage = $("#cropStage"), img = $("#cropImg");
    const frame = $("#cropFrame"), zoom = $("#cropZoom");
    const banner = kind === "banner";
    const [outW, outH] = banner ? [1200, 420] : [512, 512];
    const url = URL.createObjectURL(file);
    const ac = new AbortController();
    const pts = new Map();
    let fw, fh, min, s = 1, x = 0, y = 0, lastDist = 0;

    const finish = () => { box.classList.add("hidden"); URL.revokeObjectURL(url); ac.abort(); img.removeAttribute("src"); };
    const draw = () => {
      const mw = Math.max(0, (img.naturalWidth * s - fw) / 2);
      const mh = Math.max(0, (img.naturalHeight * s - fh) / 2);
      x = Math.min(mw, Math.max(-mw, x));
      y = Math.min(mh, Math.max(-mh, y));
      img.style.transform = `translate(-50%,-50%) translate(${x}px,${y}px) scale(${s})`;
    };
    const setScale = (ns, fromSlider) => {
      s = Math.min(min * 5, Math.max(min, ns));
      if (!fromSlider) zoom.value = Math.round((Math.log(s / min) / Math.log(5)) * 100);
      draw();
    };

    $("#cropTitle").textContent = banner ? "Adjust banner" : "Adjust photo";
    box.classList.remove("hidden");

    img.onload = () => {
      const nw = img.naturalWidth, nh = img.naturalHeight;
      img.style.width = nw + "px";
      img.style.height = nh + "px";
      fw = banner ? stage.clientWidth - 28 : Math.min(stage.clientWidth, stage.clientHeight) * 0.8;
      fh = banner ? fw * (outH / outW) : fw;
      frame.style.width = fw + "px";
      frame.style.height = fh + "px";
      frame.className = "cframe " + (banner ? "wide" : "round");
      min = Math.max(fw / nw, fh / nh);
      x = 0; y = 0;
      zoom.value = 0;
      setScale(min);
    };
    img.onerror = () => { finish(); reject(new Error("Could not read that picture.")); };
    img.src = url;

    const opt = { signal: ac.signal };
    stage.addEventListener("pointerdown", (e) => {
      stage.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      lastDist = 0;
    }, opt);
    stage.addEventListener("pointermove", (e) => {
      const prev = pts.get(e.pointerId);
      if (!prev) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) {
        x += e.clientX - prev.x;
        y += e.clientY - prev.y;
        draw();
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (lastDist) setScale((s * d) / lastDist);
        lastDist = d;
      }
    }, opt);
    const up = (e) => { pts.delete(e.pointerId); lastDist = 0; };
    stage.addEventListener("pointerup", up, opt);
    stage.addEventListener("pointercancel", up, opt);
    stage.addEventListener("wheel", (e) => { e.preventDefault(); setScale(s * (e.deltaY < 0 ? 1.08 : 0.92)); }, { signal: ac.signal, passive: false });

    zoom.oninput = () => setScale(min * Math.pow(5, zoom.value / 100), true);
    $("#cropCancel").onclick = () => { finish(); resolve(null); };
    $("#cropDone").onclick = () => {
      const nw = img.naturalWidth, nh = img.naturalHeight;
      const cv = document.createElement("canvas");
      cv.width = outW;
      cv.height = outH;
      cv.getContext("2d").drawImage(img, nw / 2 - x / s - fw / (2 * s), nh / 2 - y / s - fh / (2 * s), fw / s, fh / s, 0, 0, outW, outH);
      cv.toBlob((b) => {
        finish();
        b ? resolve(b) : reject(new Error("Could not save that picture."));
      }, "image/jpeg", 0.88);
    };
  });
}

async function uploadPicture(blob, kind) {
  const col = kind === "banner" ? "banner_url" : "avatar_url";
  const path = MIXO.user.id + "/" + kind + ".jpg";
  const up = await sb.storage.from("avatars").upload(path, blob, { cacheControl: "31536000", upsert: true, contentType: "image/jpeg" });
  if (up.error) throw up.error;
  const url = sb.storage.from("avatars").getPublicUrl(path).data.publicUrl + "?v=" + Date.now();
  const res = await sb.from("profiles").update({ [col]: url }).eq("id", MIXO.user.id).select().single();
  if (res.error) throw res.error;
  MIXO.profile = res.data;
  fillProfile();
  paintEdit();
}

[["#photoBtn", "#photoIn", "avatar", "Photo updated."], ["#bannerBtn", "#bannerIn", "banner", "Banner updated."]]
  .forEach(([btn, input, kind, done]) => {
    $(btn).onclick = () => $(input).click();
    $(input).onchange = async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      const msg = $("#editMsg");
      msg.textContent = "";
      try {
        if (kind === "banner" && /^video\//.test(file.type)) { msg.textContent = "Uploading..."; await uploadBannerClip(file); msg.textContent = "Live banner updated."; return; }
        const blob = await openCropper(file, kind);
        if (!blob) return;
        msg.textContent = "Uploading...";
        await uploadPicture(blob, kind);
        msg.textContent = done;
      } catch (err) {
        msg.textContent = niceError(err.message);
      }
    };
  });

$("#editForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, msg = $("#editMsg"), btn = $("#editSave");
  const display_name = f.display_name.value.trim();
  if (!display_name) { msg.textContent = "Enter a display name."; return; }
  btn.disabled = true;
  msg.textContent = "";
  const hideLoader = showLoader(), t0 = Date.now();
  try {
    let link = (f.link.value || "").trim().replace(/\s+/g, "");
    if (link && !/^https?:\/\//i.test(link)) link = "https://" + link;
    if (link && !/^https?:\/\/[^\s.]+\.[^\s]{2,}/i.test(link)) { msg.textContent = "Enter a valid link."; btn.disabled = false; return; }
    const upd = { display_name, bio: f.bio.value.trim(), link: link || null };
    let real = (MIXO.profile || {}).real_country;
    if (countryChoice !== "none" && !real) real = await detectCountry();
    if (countryChoice === "none") upd.country = "None";
    else if (real) upd.country = real;
    const { data, error } = await sb.from("profiles")
      .update(upd)
      .eq("id", MIXO.user.id).select().single();
    if (error) throw error;
    MIXO.profile = data;
    fillProfile();
    const stv = f.status.value.trim().slice(0, 60);
    if (stv !== String(data.status || "")) {
      const r2 = await sb.from("profiles").update({ status: stv || null }).eq("id", MIXO.user.id).select().single();
      if (r2.error) toast(/status/.test(r2.error.message) ? "Run mixo_status.sql in Supabase first." : niceError(r2.error.message));
      else { MIXO.profile = r2.data; fillProfile(); }
    }
    // keep the loading screen up until the new pictures are ready
    await Promise.all([MIXO.profile.avatar_url, MIXO.profile.banner_url].filter(Boolean).map((src) => new Promise((done) => {
      const i = new Image(); i.onload = i.onerror = done; i.src = src; setTimeout(done, 4000);
    })));
    await new Promise((done) => setTimeout(done, Math.max(0, 1600 - (Date.now() - t0))));
    $("#editSheet").classList.add("hidden");
    toast("Profile saved");
  } catch (err) {
    msg.textContent = niceError(err.message);
  } finally {
    hideLoader();
    btn.disabled = false;
  }
});

function showLoader() {   // the loading circle (log in and save profile)
  const s = document.createElement("div");
  s.id = "saveLoad";
  s.setAttribute("role", "status");
  s.setAttribute("aria-label", "Loading");
  s.innerHTML = "<i></i>";
  document.body.appendChild(s);
  return () => s.remove();
}
function paintStatusCount() {
  const i = $("#editForm").status;
  $("#stCount").textContent = i.value.length + "/60";
}
$("#editForm").status.addEventListener("input", paintStatusCount);

// ---------- follow + like (shared by feed and creator page) ----------
// ---------- follow (saved in the database) ----------
function paintFollow(uid) {
  const on = social.following.has(uid);
  $$(`.creator[data-uid="${uid}"]`).forEach((c) => {
    c.classList.toggle("following", on);
    const p = $(".plus", c);
    if (!p) return;
    p.innerHTML = icon(on ? "check" : "plus");
    p.classList.remove("pop");
    void p.offsetWidth;
    p.classList.add("pop");
  });
  const cf = $("#cFollow");
  if (cf.dataset.uid === uid) {
    cf.textContent = on ? "Following" : "Follow";
    cf.classList.toggle("is-on", on);
  }
}

async function toggleFollow(uid, uname) {
  if (!MIXO.user) return toast("Log in with your account to follow");
  if (!uid) return toast("This is just a preview post");
  if (uid === MIXO.user.id) return;
  const on = !social.following.has(uid);
  on ? social.following.add(uid) : social.following.delete(uid);
  paintFollow(uid);
  const r = on
    ? await sb.from("follows").insert({ following_id: uid })
    : await sb.from("follows").delete().eq("follower_id", MIXO.user.id).eq("following_id", uid);
  if (r.error && r.error.code !== "23505") {
    on ? social.following.delete(uid) : social.following.add(uid);
    paintFollow(uid);
    return toast(socialErr(r.error));
  }
  refreshMyStats();
  if ($("#cFollow").dataset.uid === uid) refreshCreatorStats(uid);
}

async function loadStats(uid) {
  const head = { count: "exact", head: true };
  const [a, b, c] = await Promise.all([
    sb.from("follows").select("follower_id", head).eq("follower_id", uid),
    sb.from("follows").select("follower_id", head).eq("following_id", uid),
    sb.from("post_likes").select("post_id,posts!inner(user_id)", head).eq("posts.user_id", uid),
  ]);
  const s = { following: a.count || 0, followers: b.count || 0, likes: c.count || 0 };
  STATS.set(uid, s);
  return s;
}
function showStats(prefix, s) {
  $("#" + prefix + "Following").textContent = fmt(s.following);
  $("#" + prefix + "Followers").textContent = fmt(s.followers);
  $("#" + prefix + "Likes").textContent = fmt(s.likes);
}
async function refreshMyStats() {
  if (!sb || !MIXO.user) return;
  try { showStats("p", await loadStats(MIXO.user.id)); } catch (e) {}
}
async function refreshCreatorStats(uid) {
  if (!sb || !uid) return;
  try {
    const s = await loadStats(uid);
    if ($("#cFollow").dataset.uid === uid) showStats("c", s);
  } catch (e) {}
}

// ---------- followers / following lists ----------
let listUsers = [];
async function openList(kind, uid) {
  if (!sb || !uid) return;
  const followers = kind === "followers", box = $("#lsBody"), key = "list:" + kind + ":" + uid;
  $("#lsTitle").textContent = followers ? "Followers" : "Following";
  $("#lsSub").textContent = "";
  box.dataset.key = key;
  const had = recall(box, key);
  if (!had) box.innerHTML = '<p class="hint"><i class="mx-spin"></i></p>';
  $("#listSheet").classList.remove("hidden");
  const r = await sb.from("follows")
    .select("p:profiles!" + (followers ? "follower_id" : "following_id") + "(id,username,display_name,avatar_url,bio,country)")
    .eq(followers ? "following_id" : "follower_id", uid)
    .order("created_at", { ascending: false }).limit(100);
  if (box.dataset.key !== key) return; // another list was opened meanwhile
  if (r.error) { if (!had) box.innerHTML = `<p class="hint">${esc(socialErr(r.error))}</p>`; return; }
  const users = r.data.map((x) => x.p).filter((p) => p && !social.blocked.has(p.id));
  $("#lsSub").textContent = users.length ? users.length + (followers ? (users.length === 1 ? " follower" : " followers") : " following") : "";
  const html = users.length
    ? users.map((p, i) => `<button type="button" class="lrow" data-i="${i}"><div class="lav" data-av="${esc(p.avatar_url || "")}"></div><div class="ltx"><b>${esc(p.display_name || p.username)}</b><span>@${esc(p.username)}</span></div></button>`).join("")
    : `<p class="hint">${followers ? "No followers yet." : "Not following anyone yet."}</p>`;
  const after = () => { listUsers = users; $$("#lsBody .lav").forEach((el, i) => setAv(el, users[i].avatar_url, users[i].username)); };
  put(box, key, html, after);
  listUsers = users;
}
$("#listSheet").addEventListener("click", (e) => {
  if (e.target.id === "listSheet") return $("#listSheet").classList.add("hidden");
  const row = e.target.closest(".lrow");
  if (!row) return;
  const p = listUsers[+row.dataset.i];
  $("#listSheet").classList.add("hidden");
  openCreator({ uid: p.id, user: p.username, name: p.display_name || p.username, avatar: p.avatar_url,
    bio: p.bio || "", country: p.country || "", profile: { following: 0, followers: 0, likes: 0 } });
});
$("#profile .statcard").addEventListener("click", (e) => {
  const d = e.target.closest("[data-list]");
  if (d && MIXO.user) openList(d.dataset.list, MIXO.user.id);
});
$("#creator .statcard").addEventListener("click", (e) => {
  const d = e.target.closest("[data-list]");
  const u = $("#cFollow").dataset.uid;
  if (d && u) openList(d.dataset.list, u);
});

function setLike(v, on) {
  on ? state.liked.add(v.id) : state.liked.delete(v.id);
  const b = $(`.clip[data-id="${v.id}"] [data-act="like"]`);
  if (!b) return;
  b.classList.toggle("on", on);
  $(".n", b).textContent = fmt(v.likes + (on ? 1 : 0));
}

// ---------- creator profile page ----------
function openCreator(v) {
  if (MIXO.user && v.uid && v.uid === MIXO.user.id) return go("profile");
  state.prev = $(".page.on")?.id || "home";
  setAv($("#cAvatar"), v.avatar, v.user);
  $("#cName").textContent = v.name;
  $("#cUser").textContent = "@" + v.user;
  showStats("c", STATS.get(v.uid) || v.profile || { following: 0, followers: 0, likes: 0 });
  $("#cBio").innerHTML = md(v.bio || ""); trFresh($("#cBio"));
  paintLink($("#cLink"), "");
  setLoc($("#cCountry"), v.country, "Not set");
  paintNote("cNote", "", false);
  $("#cFollow").dataset.uid = v.uid || "";
  paintFollow(v.uid || "");
  paintStoryRings();
  go("creator");
  if (v.uid) refreshCreatorStats(v.uid);
  cUid = v.uid || ""; cTab = 0;
  $$("#cTabs button").forEach((x, n) => x.classList.toggle("on", n === 0));
  $("#cPrev").classList.toggle("hidden", !!v.uid);
  $("#cTabs").classList.toggle("hidden", !v.uid);
  $("#cBanner").classList.remove("custom");
  $("#cBannerImg").classList.add("hidden");
  const cbv = $("#cBanner video.bvid"); if (cbv) { cbv.pause(); cbv.classList.add("hidden"); }
  $("#cGrid").innerHTML = "";
  if (v.uid && PROFS.has(v.uid)) paintCreatorProfile(PROFS.get(v.uid));
  if (v.uid && sb) { loadCreatorProfile(v.uid); loadCreatorPosts(); }
}
$("#backBtn").onclick = () => go(state.prev || "home");
$("#cFollow").onclick = (e) => toggleFollow(e.currentTarget.dataset.uid, $("#cUser").textContent.replace("@", ""));

// ---------- home feed ----------
const DEMO = [
  { id: 1, user: "mixo.team", name: "MIXO Team", caption: "This is where short videos will play.",
    sound: "Original sound", likes: 1280, comments: 64, bio: "Creating vibes | Music, videos, good energy", country: "United States", profile: { following: 12, followers: 2400, likes: 18600 } }
];
let videos = [];
let io;

const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function setAv(el, url, name) {
  el.textContent = "";
  if (url) { const i = new Image(); i.alt = ""; i.src = url; el.appendChild(i); }
  else el.textContent = (name || "M")[0].toUpperCase();
}

function clipHTML(v) {
  const fol = !!(v.uid && social.following.has(v.uid));
  const liked = MIXO.user ? social.likes.has(String(v.id)) : state.liked.has(v.id);
  const mine = !!(MIXO.user && v.uid && v.uid === MIXO.user.id);
  const av = v.avatar ? `<img src="${esc(v.avatar)}" alt="">` : esc((v.user || "M")[0].toUpperCase());
  const type = v.type || "video";
  const isVid = type === "video" && v.src;
  const mx = !!(isVid && (v.sndUrl || (v.vv !== undefined && v.vv !== null && v.vv !== 1)));
  const videoMedia = `<video class="vid"${mx ? ' crossorigin="anonymous"' : ""} src="${esc(v.src)}"${fxStyle(v.src)} loop muted playsinline webkit-playsinline disablepictureinpicture disableremoteplayback controlslist="nofullscreen nodownload noremoteplayback" preload="metadata"></video><div class="pp"><svg class="ic" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></div>`;
  const media = type === "photo" ? `<img class="pimg" src="${esc(v.src)}" alt="" draggable="false" loading="lazy" decoding="async">`
    : type === "topic" ? `<div class="topic" style="background:${topicBg(v.id)}"><p>${md(v.caption)}</p></div>`
    : v.src ? videoMedia : `<div class="bg"></div><span class="tag">Preview layout</span>`;
  return `
  <article class="clip" data-id="${esc(v.id)}"${fxAttrs(v.src)}${mx ? ` data-mx="1" data-sv="${v.sv == null ? 1 : v.sv}" data-vv="${v.vv == null ? 1 : v.vv}" data-sndurl="${esc(v.sndUrl || "")}"` : ""}>
    ${media}
    ${isVid ? fxLayerHTML(v.src) : ""}
    ${mine || (MIXO.user && v.uid) ? `<button class="more" data-act="more" aria-label="${mine ? "Delete or more" : "More"}">${icon("more")}</button>` : ""}
    ${isVid ? `<div class="pill"><span class="arr"><i></i><i></i></span><span class="pt">Pull down to lock 2x speed</span></div>` : ""}
    <div class="info">
      ${v.replyTo ? rchipHTML(v.replyTo) : ""}
      <div class="user">@${esc(v.user)}</div>
      ${v.caption && type !== "topic" ? `<p class="cap">${md(v.caption)}</p>` : ""}
      ${v.loc ? `<div class="ptag">${icon("pin")}<span>${esc(v.loc)}</span></div>` : ""}${v.link && /^https?:\/\//i.test(v.link) ? `<a class="plink" href="${esc(v.link)}" target="_blank" rel="noopener noreferrer">${esc(v.link.replace(/^https?:\/\//i, "").slice(0, 32))}</a>` : ""}
      ${type === "video" ? `<div class="snd" data-act="sound">${icon("music")}<span>${esc(v.snd ? v.snd.name + " - Original sound" : (v.name ? "Original sound - " + v.name : v.sound))}</span></div>` : ""}
    </div>
    <div class="rail">
      <div class="creator ${fol ? "following" : ""} ${mine ? "solo" : ""}" data-uid="${esc(v.uid || "")}">
        <div class="av" data-act="profile" role="button" aria-label="Open profile">${av}</div>
        ${mine ? "" : `<button class="plus" data-act="follow" aria-label="Follow">${icon(fol ? "check" : "plus")}</button>`}
      </div>
      <button data-act="like" class="${liked ? "on" : ""}">${icon("heart")}<span class="n">${fmt(MIXO.user ? v.likes : v.likes + (liked ? 1 : 0))}</span></button>
      <button data-act="comment">${icon("comment")}<span>${fmt(v.comments)}</span></button>
      <button data-act="save" class="${social.saves.has(String(v.id)) ? "on" : ""}">${icon("save")}<span>Save</span></button>
      <button data-act="share">${icon("share")}<span>Share</span></button>
      ${type === "video" ? `<div class="disc" data-act="sound"><span class="dc">${v.snd && v.snd.avatar ? `<img src="${esc(v.snd.avatar)}" alt="">` : av}</span></div>` : ""}
    </div>
  </article>`;
}

const TOPIC_BG = ["linear-gradient(135deg,#0b1f66,#1f5bff)", "linear-gradient(135deg,#3a0f66,#7a3bff)", "linear-gradient(135deg,#06425a,#19b6d3)", "linear-gradient(135deg,#5a0f3a,#e8497a)", "linear-gradient(135deg,#0f4a2e,#2fbf7a)", "linear-gradient(135deg,#5a3a0f,#f2a03b)"];
function topicBg(id) { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return TOPIC_BG[h % TOPIC_BG.length]; }
// ---------- "nothing found" picture: a microscope looking for it ----------
window.mxMicro = `<svg viewBox="0 0 160 160" aria-hidden="true"><defs>
    <linearGradient id="meG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5fd4ff"/><stop offset="1" stop-color="#8f5bff"/></linearGradient>
    <linearGradient id="meF" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1c43cc"/><stop offset="1" stop-color="#0c1a6a"/></linearGradient>
    <radialGradient id="meB" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#5a78ff" stop-opacity=".32"/><stop offset="1" stop-color="#5a78ff" stop-opacity="0"/></radialGradient></defs>
    <circle cx="80" cy="82" r="76" fill="url(#meB)"/>
    <rect x="30" y="132" width="100" height="12" rx="6" fill="url(#meG)"/>
    <path d="M104 130 C146 126 146 66 104 46" fill="none" stroke="url(#meG)" stroke-width="10" stroke-linecap="round"/>
    <rect x="44" y="114" width="56" height="8" rx="4" fill="url(#meG)"/>
    <g transform="rotate(-22 76 68)">
      <rect x="66" y="12" width="22" height="14" rx="5" fill="url(#meG)"/>
      <rect x="62" y="24" width="30" height="54" rx="9" fill="url(#meF)" stroke="url(#meG)" stroke-width="5"/>
      <rect x="68" y="78" width="18" height="12" rx="4" fill="url(#meG)"/>
      <rect x="71" y="90" width="12" height="10" rx="3" fill="url(#meG)"/>
    </g>
    <circle cx="58" cy="109" r="4.5" fill="#ff7ad9"/>
    <path d="M26 46 l3 8 l8 3 l-8 3 l-3 8 l-3-8 l-8-3 l8-3z" fill="#7fe0ff"/>
    <path d="M132 98 l2 5 l5 2 l-5 2 l-2 5 l-2-5 l-5-2 l5-2z" fill="#c9a8ff"/>
  </svg>`;
function emptyArt(title) {
  // the picture says it all: no title, no extra text
  return `<div class="mx-empty" role="img" aria-label="${esc(title || "Nothing found")}"><img src="ERROR.PNG" alt="" onerror="this.insertAdjacentHTML('afterend', window.mxMicro); this.remove();"></div>`;
}
const emptyFeed = (msg) => `<div class="empty"><svg class="ic big"><use href="#i-video"/></svg><p>${msg}</p></div>`;

async function renderFeed() {
  const feed = $("#feed");
  pauseAll();
  if (!MIXO.user || !sb) {
    videos = DEMO;
    feed.innerHTML = videos.map(clipHTML).join("");
    return;
  }
  feed.innerHTML = "";
  try {
    const list = await queryPosts((q) => q.eq("type", "video").order("created_at", { ascending: false }).limit(30));
    videos = list.map((o) => Object.assign(o, { src: o.img, caption: o.text, sound: "Original sound" }));
    // your own posts first, then everyone else's (newest first in each group)
    videos.sort((a, b) => (b.uid === MIXO.user.id) - (a.uid === MIXO.user.id));
  } catch (err) {
    videos = [];
    feed.innerHTML = emptyFeed(esc(niceError(err.message)));
    return;
  }
  if (!videos.length) { feed.innerHTML = emptyFeed("No posts yet.<br>Tap + to post the first one."); return; }
  feed.innerHTML = videos.map(clipHTML).join("");
  feed.scrollTop = 0;
  watchVideos();
  injectReplyChips(videos);
  loadStories();
}

// autoplay the video that fills the screen, pause the rest
let ioFar = null;
function watchVideos() {
  if (io) io.disconnect();
  MIXO.current = null;
  io = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      const vid = en.target;
      if (en.isIntersecting) {
        MIXO.current = vid;
        vid.muted = !MIXO.sound;
        vid.closest(".clip").classList.remove("paused");
        mxPrep(vid); warmNext(vid);
        vid.play().catch(() => { vid.muted = true; vid.play().catch(() => {}); });
      } else {
        vid.pause();
        vid.currentTime = 0;
        endHold(vid.closest(".clip"));
      }
    });
  }, { root: $("#feed"), threshold: 0.7 });
  $$("#feed video.vid").forEach((v) => { v.playsInline = true; v.setAttribute("playsinline", ""); io.observe(v); });
  // only the videos near the screen stay loaded (saves memory and decoders on phones)
  if (ioFar) ioFar.disconnect();
  ioFar = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      const v = en.target;
      if (en.isIntersecting) {
        if (v.dataset.src && !v.getAttribute("src")) { v.setAttribute("src", v.dataset.src); }
      } else if (v !== MIXO.current && v.getAttribute("src")) {
        v.dataset.src = v.getAttribute("src");
        try { v.pause(); } catch (e) {}
        v.removeAttribute("src"); v.preload = "metadata"; v.load();
      }
    });
  }, { root: $("#feed"), rootMargin: "300% 0px 300% 0px", threshold: 0 });
  $$("#feed video.vid").forEach((v) => ioFar.observe(v));
  warmStart();
}
function pauseAll() { $$("video.vid").forEach((v) => v.pause()); }
function quietFeed() {
  try { $$("#feed video").forEach((v) => { if (!v.paused) v.pause(); }); } catch (e) {}
  try { MX.all.forEach((m) => { try { if (m.aud) m.aud.pause(); } catch (e) {} try { if (m.src) { m.src.stop(); m.src = null; } } catch (e) {} }); } catch (e) {}
}
function killMedia(keep) {
  try { $$("video,audio").forEach((m) => { if (keep && m.closest(keep)) return; try { m.pause(); } catch (e) {} }); } catch (e) {}
  try { MX.all.forEach((m) => { try { if (m.aud) m.aud.pause(); } catch (e) {} try { if (m.src) m.src.stop(); } catch (e) {} }); } catch (e) {}
  try { if (typeof vAud !== "undefined" && vAud) vAud.pause(); } catch (e) {}
}
document.addEventListener("visibilitychange", () => { if (document.hidden) pauseAll(); else if ($("#home").classList.contains("on") && MIXO.current) MIXO.current.play().catch(() => {}); });

// tap video: first tap turns sound on, later taps pause / play
function tapVideo(clip) {
  const vid = $("video.vid", clip);
  if (!vid || !mediaAllowed(vid)) return;
  if (Date.now() - sndAt < 700) return;
  if (vid.muted) { MIXO.sound = true; $$("video.vid").forEach((x) => { x.muted = false; const m = mxGet(x, false); if (m) m.kick(); }); return; }
  if (vid.paused) { vid.play().catch(() => {}); clip.classList.remove("paused"); }
  else { vid.pause(); clip.classList.add("paused"); }
}

function clipClick(e) {
  const el = e.target.closest("[data-act]");
  if (!el) return;
  const clip = el.closest(".clip");
  const v = videos.find((x) => x.id == clip.dataset.id) || postCache.get(String(clip.dataset.id));
  if (!v) return;
  const act = el.dataset.act;
  const inCard = !!el.closest("#vcCard");

  if (act === "profile") { if (inCard) { closeVidCard(); closeSound(); } { const sr = document.getElementById("mxSearch"); if (sr) sr.classList.add("hidden"); } openCreator(v); }
  else if (act === "follow") toggleFollow(v.uid, v.user); else if (act === "like") { if (MIXO.user) toggleLike(v.id); else setLike(v, !state.liked.has(v.id)); }
  else if (act === "save") {
    toggleSave(v.id);
  } else if (act === "comment") { openComments(v.id); }
  else if (act === "share") sharePost(v.id);
  else if (act === "sound") {
    const sid = String(v.soundId || v.id);
    if (inCard) { closeVidCard(); if (!$("#sndPage").classList.contains("hidden") && snd.id === sid) return; }
    { const sr = document.getElementById("mxSearch"); if (sr) sr.classList.add("hidden"); }
    openSound(sid);
  }
  else if (act === "more") postMore(v);
  else if (act === "rcomment") openReplyComment(v);
}
$("#feed").addEventListener("click", clipClick);

// ---------- double tap: love animation ----------
function burst(clip, e) {
  const r = clip.getBoundingClientRect();
  const h = document.createElement("div");
  h.className = "heart-pop";
  h.style.left = e.clientX - r.left + "px";
  h.style.top = e.clientY - r.top + "px";
  h.innerHTML = `<svg viewBox="0 0 24 24"><use href="#i-love"/></svg>`;
  clip.appendChild(h);
  setTimeout(() => h.remove(), 900);
}

let lastTap = 0, lastX = 0, lastY = 0, tapTimer;
const onHosts2 = (ev, fn) => [$("#feed"), $("#vcCard")].forEach((h) => h.addEventListener(ev, fn));
onHosts2("pointerup", (e) => {
  if (justHeld || hold) return;
  if (e.target.closest("[data-act], .info")) { lastTap = 0; return; }
  const clip = e.target.closest(".clip");
  if (!clip) return;
  const now = Date.now();
  if (now - lastTap < 320 && Math.hypot(e.clientX - lastX, e.clientY - lastY) < 70) {
    clearTimeout(tapTimer);
    const v = videos.find((x) => x.id == clip.dataset.id) || postCache.get(String(clip.dataset.id));
    if (!v) return;
    if (MIXO.user) { if (!social.likes.has(String(v.id))) toggleLike(v.id); }
    else if (!state.liked.has(v.id)) setLike(v, true);
    burst(clip, e);
    if (navigator.vibrate) navigator.vibrate(12);
    lastTap = 0;
    return;
  }
  lastTap = now; lastX = e.clientX; lastY = e.clientY;
  clearTimeout(tapTimer);
  tapTimer = setTimeout(() => tapVideo(clip), 330);
});

// remove the old canvas-player switch if an earlier version saved it
try { localStorage.removeItem("mixoCanvas"); } catch (err) {}

// ---------- hold = 2x speed, pull down = lock (pill fades after 3s) ----------
let hTimer, pillTimer, hold = false, hLocked = false, hPulled = false, hY = 0, hX = 0, hClip = null, justHeld = false;
const hVid = (c) => $("video.vid", c);
function speed(c, r) { const v = hVid(c); if (v) v.playbackRate = r; }
function pillShow(c, text, locked) {
  const p = $(".pill", c); if (!p) return;
  clearTimeout(pillTimer);
  $(".pt", p).textContent = text;
  p.classList.toggle("locked", !!locked);
  p.classList.add("show");
}
function pillHide(c) { const p = c && $(".pill", c); if (p) p.classList.remove("show"); }
function endHold(c) { // reset everything for a clip (used when it scrolls away)
  clearTimeout(pillTimer); clearTimeout(hTimer);
  if (c) { pillHide(c); speed(c, 1); }
  hLocked = false; hold = false; hPulled = false;
}
const feedEl = $("#feed");
const onHosts = (ev, fn, o) => [$("#feed"), $("#vcCard")].forEach((h) => h.addEventListener(ev, fn, o));
onHosts("pointerdown", (e) => {
  if (e.target.closest("[data-act], .info")) return;
  const clip = e.target.closest(".clip");
  if (!clip || !hVid(clip)) return;
  { const r = clip.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width; if (fx > 0.33 && fx < 0.67) return; }   // hold on the left or right side, never the middle (like TikTok)
  hClip = clip; hY = e.clientY; hX = e.clientX; hPulled = false;
  clearTimeout(hTimer);
  hTimer = setTimeout(() => {
    hold = true;
    try { clip.setPointerCapture(e.pointerId); } catch (err) {}
    if (hLocked) pillShow(clip, "Pull down for normal speed", true);
    else { speed(clip, 2); pillShow(clip, "Pull down to lock 2x speed", false); }
    if (navigator.vibrate) navigator.vibrate(10);
  }, 300);
});
onHosts("pointermove", (e) => {
  if (!hold) { if (Math.hypot(e.clientX - hX, e.clientY - hY) > 12) clearTimeout(hTimer); return; }
  if (hPulled || e.clientY - hY <= 70) return;
  hPulled = true;
  if (navigator.vibrate) navigator.vibrate(20);
  if (!hLocked) {                       // lock 2x, show the pill 3s, then fade
    hLocked = true;
    pillShow(hClip, "2x speed locked", true);
    pillTimer = setTimeout(() => pillHide(hClip), 3000);
  } else {                              // back to normal
    hLocked = false;
    speed(hClip, 1);
    pillShow(hClip, "Normal speed", false);
    pillTimer = setTimeout(() => pillHide(hClip), 1200);
  }
});
const holdEnd = () => {
  clearTimeout(hTimer);
  if (!hold) return;
  hold = false;
  justHeld = true; setTimeout(() => (justHeld = false), 400);
  if (!hPulled) {                       // released without pulling
    if (!hLocked) speed(hClip, 1);
    pillHide(hClip);
  }
};
onHosts("pointerup", holdEnd);
onHosts("pointercancel", holdEnd);
onHosts("touchmove", (e) => { if (hold) e.preventDefault(); }, { passive: false });
onHosts("contextmenu", (e) => e.preventDefault());

// ---------- photo post (image + description) ----------
const photoSheet = $("#photoSheet"), photoMsg = $("#photoMsg"), photoPrev = $("#photoPrev");
let photoBlob = null;
function resetPhoto() {
  photoBlob = null;
  if (photoPrev.src) URL.revokeObjectURL(photoPrev.src);
  photoPrev.removeAttribute("src");
  photoPrev.classList.add("hidden");
  $("#photoPick").classList.remove("has");
  $("#photoForm").reset();
  photoMsg.textContent = "";
}
function openPhoto() {
  if (!MIXO.user) return toast("Log in with your account to post");
  resetPhoto();
  photoSheet.classList.remove("hidden");
}
function closePhoto() {
  if (uploading) return;
  photoSheet.classList.add("hidden");
  resetPhoto();
}
$("#photoCancel").onclick = closePhoto;
photoSheet.onclick = (e) => { if (e.target.id === "photoSheet") closePhoto(); };
$("#photoPick").onclick = () => $("#photoFile").click();
$("#photoFile").onchange = (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  photoMsg.textContent = "";
  const url = URL.createObjectURL(file), img = new Image();
  img.onload = () => {
    const k = Math.min(1, 1440 / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement("canvas");
    cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
    URL.revokeObjectURL(url);
    cv.toBlob((b) => {
      if (!b) { photoMsg.textContent = "Couldn't read that photo."; return; }
      photoBlob = b;
      if (photoPrev.src) URL.revokeObjectURL(photoPrev.src);
      photoPrev.src = URL.createObjectURL(b);
      photoPrev.classList.remove("hidden");
      $("#photoPick").classList.add("has");
    }, "image/jpeg", 0.85);
  };
  img.onerror = () => { URL.revokeObjectURL(url); photoMsg.textContent = "Couldn't read that photo. Try a JPG or PNG."; };
  img.src = url;
};
$("#photoForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!photoBlob) { photoMsg.textContent = "Choose a photo first."; return; }
  const btn = $("#photoSubmit");
  btn.disabled = true; uploading = true;
  photoMsg.textContent = "Uploading...";
  let path = "";
  try {
    path = MIXO.user.id + "/post-" + Date.now() + ".jpg";
    const up = await sb.storage.from("avatars").upload(path, photoBlob, { cacheControl: "31536000", contentType: "image/jpeg" });
    if (up.error) throw up.error;
    const url = sb.storage.from("avatars").getPublicUrl(path).data.publicUrl;
    const ins = await sb.from("posts").insert({ user_id: MIXO.user.id, type: "photo", caption: e.target.caption.value.trim(), media_url: url });
    if (ins.error) { await sb.storage.from("avatars").remove([path]); throw ins.error; }
    uploading = false;
    closePhoto();
    setExTab(0);
    go("explore");
    toast("Posted!");
    loadMyPosts();
  } catch (err) {
    photoMsg.textContent = niceError(err.message);
  } finally {
    uploading = false; btn.disabled = false;
  }
});

// ---------- topic post (text only, no image) ----------
const topicSheet = $("#topicSheet"), topicMsg = $("#topicMsg"), topicText = $("#topicText");
function openTopic() {
  if (!MIXO.user) return toast("Log in with your account to post");
  $("#topicForm").reset();
  $("#topicCount").textContent = "0";
  topicMsg.textContent = "";
  topicSheet.classList.remove("hidden");
}
function closeTopic() { if (!uploading) topicSheet.classList.add("hidden"); }
$("#topicCancel").onclick = closeTopic;
topicSheet.onclick = (e) => { if (e.target.id === "topicSheet") closeTopic(); };
topicText.addEventListener("input", () => { $("#topicCount").textContent = topicText.value.length; });
$("#topicForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = topicText.value.trim();
  if (!text) { topicMsg.textContent = "Write something first."; return; }
  const btn = $("#topicSubmit");
  btn.disabled = true; uploading = true;
  topicMsg.textContent = "Posting...";
  try {
    const ins = await sb.from("posts").insert({ user_id: MIXO.user.id, type: "topic", caption: text, media_url: "" });
    if (ins.error) throw ins.error;
    uploading = false;
    closeTopic();
    setExTab(1);
    go("explore");
    toast("Posted!");
    loadMyPosts();
  } catch (err) {
    topicMsg.textContent = niceError(err.message);
  } finally {
    uploading = false; btn.disabled = false;
  }
});


// ---------- social: likes / saves / comments ----------
const postCache = new Map();
const cnt = (x) => (Array.isArray(x) && x[0] && x[0].count) || 0;
function ago(d) {
  const s = (Date.now() - new Date(d)) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return Math.floor(s / 60) + "m";
  if (s < 86400) return Math.floor(s / 3600) + "h";
  if (s < 604800) return Math.floor(s / 86400) + "d";
  return new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
const socialErr = (err) => /follows/.test(err.message || "") ? "Run mixo_follows.sql in Supabase first." : /parent_id|image_url|video_url|only the poster/.test(err.message || "") ? "Run mixo_comments.sql in Supabase first."
  : /post_(likes|saves|comments)/.test(err.message || "") ? "Run mixo_social.sql in Supabase first." : niceError(err.message);

async function loadSocial() {
  social.likes = new Set(); social.saves = new Set(); social.following = new Set(); social.blocked = new Set();
  if (!MIXO.user || !sb) return;
  const [l, s, f] = await Promise.all([
    sb.from("post_likes").select("post_id").eq("user_id", MIXO.user.id),
    sb.from("post_saves").select("post_id").eq("user_id", MIXO.user.id),
    sb.from("follows").select("following_id").eq("follower_id", MIXO.user.id),
  ]);
  if (!f.error) social.following = new Set(f.data.map((r) => r.following_id));
  if (!l.error) social.likes = new Set(l.data.map((r) => String(r.post_id)));
  if (!s.error) social.saves = new Set(s.data.map((r) => String(r.post_id)));
  const bl = await sb.from("blocks").select("blocked_id").eq("blocker_id", MIXO.user.id);
  if (!bl.error) social.blocked = new Set(bl.data.map((r) => r.blocked_id));
}

function sndOf(r) {
  const s = Array.isArray(r.sound) ? r.sound[0] : r.sound;
  if (!s) return null;
  const p = (Array.isArray(s.profiles) ? s.profiles[0] : s.profiles) || {};
  return { id: s.id, uid: s.user_id, name: p.display_name || p.username || "user", avatar: p.avatar_url };
}
// the sound's own file, only for posts made with the volume mixer (older posts have the sound baked in)
function sndUrlOf(r) {
  if (r.sound_vol == null) return "";
  const s = Array.isArray(r.sound) ? r.sound[0] : r.sound;
  return (s && s.media_url) || "";
}
function normPost(r) {
  const p = (Array.isArray(r.profiles) ? r.profiles[0] : r.profiles) || {};
  const o = { id: r.id, uid: r.user_id, type: r.type, text: r.caption || "", img: r.media_url, time: r.created_at,
    user: p.username || "user", name: p.display_name || p.username || "User", avatar: p.avatar_url,
    bio: p.bio || "", country: p.country || "", likes: cnt(r.post_likes), comments: cnt(r.post_comments), views: Number(r.views) || 0, soundId: r.sound_id || null, snd: sndOf(r),
    sv: r.sound_vol == null ? null : Number(r.sound_vol), vv: r.video_vol == null ? 1 : Number(r.video_vol), sndUrl: sndUrlOf(r),
    loc: r.location || "", link: r.link_url || "", vis: r.visibility || "everyone", allowComments: r.allow_comments !== false,
    profile: { following: 0, followers: 0, likes: 0 } };
  postCache.set(String(r.id), o);
  return o;
}
const SND_COLS = ",sound_id,sound:posts!sound_id(id,user_id,media_url,profiles!user_id(username,display_name,avatar_url))";
const VOL_COLS = ",sound_vol,video_vol";
const OPT_COLS = ",location,link_url,visibility,allow_comments";
const canSee = (p) => !social.blocked.has(p.uid) && (!p.vis || p.vis === "everyone" || (MIXO.user && p.uid === MIXO.user.id) || (p.vis === "followers" && social.following.has(p.uid)));
const POST_COLS = "id,user_id,type,caption,media_url,created_at,profiles!user_id(username,display_name,avatar_url,bio,country)";
async function fetchPosts(types) {
  const q = (cols) => sb.from("posts").select(cols).in("type", types).order("created_at", { ascending: false }).limit(60);
  const r = await selectPosts(q);
  if (r.error) throw r.error;
  return r.data.map(normPost).filter(canSee);
}
async function selectPosts(q) {
  const tail = ",views,post_likes(count),post_comments(count)";
  let r = await q(POST_COLS + SND_COLS + VOL_COLS + OPT_COLS + tail);
  if (r.error) r = await q(POST_COLS + SND_COLS + VOL_COLS + tail);
  if (r.error) r = await q(POST_COLS + SND_COLS + tail);
  if (r.error) r = await q(POST_COLS + tail);
  if (r.error) r = await q(POST_COLS + ",post_likes(count),post_comments(count)");
  if (r.error) r = await q(POST_COLS);
  return r;
}
async function fetchOne(id) {
  const q = (cols) => sb.from("posts").select(cols).eq("id", id).maybeSingle();
  const r = await selectPosts(q);
  if (r.error || !r.data) throw r.error || new Error("Post not found");
  return normPost(r.data);
}

function postCard(p) {
  const k = String(p.id);
  const mine = !!(MIXO.user && p.uid && p.uid === MIXO.user.id);
  const av = p.avatar ? `<img src="${esc(p.avatar)}" alt="">` : esc((p.user || "U")[0].toUpperCase());
  return `<article class="pc" data-id="${esc(k)}">
    <div class="pc-av" data-pa="profile">${av}</div>
    <div class="pc-main">
      ${mine || (MIXO.user && p.uid) ? `<button class="pc-more" data-pa="more" aria-label="${mine ? "Delete or more" : "More"}">${icon("more")}</button>` : ""}
      <div class="pc-h" data-pa="profile"><b>${esc(p.name)}</b><span><i class="pc-u">@${esc(p.user)} &middot; </i>${ago(p.time)}</span></div>
      ${p.text ? `<p class="pc-t">${esc(p.text)}</p>` : ""}
      ${p.type === "photo" ? `<img class="pc-img" src="${esc(p.img)}" alt="" loading="lazy">` : ""}
      <div class="pc-a">
        <button data-pa="comment">${icon("comment")}<span>${p.comments ? fmt(p.comments) : ""}</span></button>
        <button data-pa="like" class="${social.likes.has(k) ? "on" : ""}">${icon("heart")}<span>${p.likes ? fmt(p.likes) : ""}</span></button>
        <button data-pa="save" class="${social.saves.has(k) ? "on" : ""}">${icon("save")}</button>
        <button data-pa="share">${icon("share")}</button>
      </div>
    </div>
  </article>`;
}
function paintPost(k) {
  k = String(k);
  const p = postCache.get(k);
  $$(`.pc[data-id="${k}"]`).forEach((c) => {
    $('[data-pa="like"]', c).classList.toggle("on", social.likes.has(k));
    $('[data-pa="save"]', c).classList.toggle("on", social.saves.has(k));
    if (p) {
      $('[data-pa="like"] span', c).textContent = p.likes ? fmt(p.likes) : "";
      $('[data-pa="comment"] span', c).textContent = p.comments ? fmt(p.comments) : "";
    }
  });
  $$(`.clip[data-id="${k}"] [data-act="save"]`).forEach((b) => b.classList.toggle("on", social.saves.has(k)));
  $$(`.clip[data-id="${k}"] [data-act="like"]`).forEach((b) => {
    b.classList.toggle("on", social.likes.has(k));
    $(".n", b).textContent = fmt(p ? p.likes : 0);
  });
  $$(`.clip[data-id="${k}"] [data-act="comment"] span`).forEach((s) => (s.textContent = fmt(p ? p.comments : 0)));
}
async function toggleLike(id) {
  if (!MIXO.user || !sb) return toast("Log in to like");
  const k = String(id), p = postCache.get(k), on = !social.likes.has(k);
  on ? social.likes.add(k) : social.likes.delete(k);
  if (p) p.likes = Math.max(0, p.likes + (on ? 1 : -1));
  paintPost(k);
  const r = on ? await sb.from("post_likes").insert({ post_id: id })
               : await sb.from("post_likes").delete().eq("post_id", id).eq("user_id", MIXO.user.id);
  if (r.error) {
    on ? social.likes.delete(k) : social.likes.add(k);
    if (p) p.likes = Math.max(0, p.likes + (on ? -1 : 1));
    paintPost(k); toast(socialErr(r.error));
  }
}
async function toggleSave(id) {
  if (!MIXO.user || !sb) return toast("Log in to save");
  const k = String(id), on = !social.saves.has(k);
  on ? social.saves.add(k) : social.saves.delete(k);
  paintPost(k);
  const r = on ? await sb.from("post_saves").insert({ post_id: id })
               : await sb.from("post_saves").delete().eq("post_id", id).eq("user_id", MIXO.user.id);
  if (r.error) { on ? social.saves.delete(k) : social.saves.add(k); paintPost(k); toast(socialErr(r.error)); }
  else if (pTab === 3 && $("#profile").classList.contains("on")) loadMyPosts();
}

function compressImage(file, max, q = 0.85) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const cv = document.createElement("canvas");
      cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      cv.toBlob((b) => (b ? res(b) : rej(new Error("Couldn't read that photo"))), "image/jpeg", q);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Couldn't read that photo")); };
    img.src = url;
  });
}
async function queryPosts(mod) {
  const run = (cols) => mod(sb.from("posts").select(cols));
  const r = await selectPosts(run);
  if (r.error) throw r.error;
  return r.data.map(normPost).filter(canSee);
}

// comments sheet (replies + pictures)
const comSheet = $("#comSheet"), comList = $("#comList");
let comId = null, comReply = null, comImg = null;
const comOpen = new Set();   // comment threads whose replies are shown
const COM_BASE = "id,user_id,body,created_at,profiles!user_id(username,avatar_url)";
function comClearReply() { comReply = null; $("#comReply").classList.add("hidden"); }
function clearComImg() {
  comImg = null;
  const img = $("#comPrev img");
  if (img.src) URL.revokeObjectURL(img.src);
  img.removeAttribute("src");
  $("#comPrev").classList.add("hidden");
}
function comSetReply(id, user, isReply) {
  comReply = { id, user };
  $("#comReply span").textContent = "Replying to @" + user;
  $("#comReply").classList.remove("hidden");
  $("#comIn").value = isReply ? "@" + user + " " : "";
  $("#comIn").focus();
}
// silent = keep what is on screen until the new list arrives (used after sending / deleting)
async function loadComments(silent, keepScroll) {
  const forId = comId, was = comList.scrollTop;
  const key = "com:" + forId;
  let had = false;
  if (!silent) {
    had = recall(comList, key);
    if (had) comList.scrollTop = comList.scrollHeight;
    else comList.innerHTML = '<p class="cmt-empty"><i class="mx-spin"></i></p>';
  }
  const q = (cols) => sb.from("post_comments").select(cols).eq("post_id", comId).order("created_at", { ascending: true });
  let r = await q(COM_BASE + ",image_url,parent_id,video_url");
  if (r.error) r = await q(COM_BASE + ",image_url,parent_id");
  if (r.error) r = await q(COM_BASE);
  if (forId !== comId) return;
  if (r.error) { if (!silent && !had) comList.innerHTML = `<p class="cmt-empty">${esc(socialErr(r.error))}</p>`; return; }
  r.data = r.data.filter((c) => !social.blocked.has(c.user_id));
  if (!r.data.length) { put(comList, key, '<p class="cmt-empty">No comments yet. Be the first.</p>'); return; }
  const me = MIXO.user && MIXO.user.id, owner = (postCache.get(String(comId)) || {}).uid;
  const kids = {};
  r.data.filter((c) => c.parent_id).forEach((c) => (kids[c.parent_id] = kids[c.parent_id] || []).push(c));
  const one = (c, topId) => {
    const p = (Array.isArray(c.profiles) ? c.profiles[0] : c.profiles) || {};
    const u = p.username || "user";
    const av = p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : esc(u[0].toUpperCase());
    return `<div class="cmt"><div class="pc-av sm go-prof" data-uid="${esc(c.user_id || "")}">${av}</div><div class="cb"><b class="go-prof" data-uid="${esc(c.user_id || "")}">@${esc(u)}</b><span>${ago(c.created_at)}</span>${c.body ? `<p>${md(c.body)}</p>` : ""}${c.image_url ? `<img class="cmt-img" src="${esc(c.image_url)}" alt="" loading="lazy">` : ""}${c.video_url ? `<video class="cmt-vid" src="${esc(c.video_url)}" controls playsinline preload="metadata"></video>` : ""}<button type="button" class="cmt-rep" data-top="${esc(topId)}" data-user="${esc(u)}" data-reply="${c.parent_id ? 1 : 0}">${icon("cmreply")}Reply</button>${(owner === me && c.user_id !== me) ? `<button type="button" class="cmt-vrep" data-top="${esc(topId)}" data-user="${esc(u)}">${icon("video")}Reply with video</button>` : ""}${(c.user_id === me || owner === me) ? `<button type="button" class="cmt-del" data-cid="${esc(c.id)}" data-own="${c.user_id === me ? 1 : 0}" data-img="${esc(c.image_url || "")}" data-vid="${esc(c.video_url || "")}" aria-label="Delete comment">${icon("trash")}</button>` : ""}</div></div>`;
  };
  const before = comList.scrollTop;
  put(comList, key, r.data.filter((c) => !c.parent_id).map((c) => {
    const ks = kids[c.id];
    if (!ks) return one(c, c.id);
    const open = comOpen.has(String(c.id)), n = ks.length, lab = `View ${n} ${n > 1 ? "replies" : "reply"}`;
    return one(c, c.id) + `<button type="button" class="cmt-vr${open ? " open" : ""}" data-k="${esc(c.id)}" data-lab="${lab}"><i></i><span>${open ? "Hide replies" : lab}</span>${icon("down")}</button><div class="cmt-kids${open ? " open" : ""}" data-k="${esc(c.id)}">${ks.map((k) => one(k, c.id)).join("")}</div>`;
  }).join(""));
  comList.scrollTop = keepScroll ? was : had ? before : comList.scrollHeight;
}
function openComments(id) {
  if (!MIXO.user || !sb) {
    comId = id;
    comList.innerHTML = '<p class="cmt-empty">Preview: type a comment to try it.</p>';
    $("#comIn").value = "";
    comSheet.classList.remove("hidden");
    return;
  }
  { const p0 = postCache.get(String(id)); if (p0 && p0.allowComments === false) return toast("Comments are turned off for this post"); }
  comId = id;
  comOpen.clear();
  comClearReply(); clearComImg();
  $("#comIn").value = "";
  $(".cpanel").classList.remove("full");
  comSheet.classList.remove("hidden");
  loadComments();
}
comSheet.onclick = (e) => {
  if (e.target.id !== "comSheet") return;
  // while you are typing a reply, a tap outside only puts the keyboard away
  const ci = $("#comIn");
  if (document.activeElement === ci) { ci.blur(); return; }
  comSheet.classList.add("hidden");
};

comList.addEventListener("click", (e) => {
  const vr = e.target.closest(".cmt-vr");
  if (vr) {
    const k = vr.dataset.k, box = comList.querySelector(`.cmt-kids[data-k="${k}"]`);
    if (!box) return;
    const on = !box.classList.contains("open");
    box.classList.toggle("open", on); vr.classList.toggle("open", on);
    vr.querySelector("span").textContent = on ? "Hide replies" : vr.dataset.lab;
    on ? comOpen.add(String(k)) : comOpen.delete(String(k));
    return;
  }
  const gp = e.target.closest(".go-prof");
  if (gp && gp.dataset.uid) return openUserById(gp.dataset.uid);
  const d = e.target.closest(".cmt-del");
  if (d) return deleteComment(d);
  const v = e.target.closest(".cmt-vrep");
  if (v) return openCamera({ reply: { parent: v.dataset.top, user: v.dataset.user } });
  const b = e.target.closest(".cmt-rep");
  if (b) comSetReply(b.dataset.top, b.dataset.user, b.dataset.reply === "1");
});
$("#comReply button").onclick = () => { comClearReply(); $("#comIn").value = ""; };
$("#comPrev button").onclick = clearComImg;
$("#comAttach").onclick = () => $("#comFile").click();
$("#comFile").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    comImg = await compressImage(f, 1080, 0.82);
    const img = $("#comPrev img");
    if (img.src) URL.revokeObjectURL(img.src);
    img.src = URL.createObjectURL(comImg);
    $("#comPrev").classList.remove("hidden");
  } catch (err) { toast(err.message); }
};
$("#comForm").addEventListener("submit", async (e) => {
  if (!MIXO.user) {
    e.preventDefault();
    const text = $("#comIn").value.trim();
    if (!text) return;
    const empty = comList.querySelector(".cmt-empty");
    if (empty) empty.remove();
    comList.insertAdjacentHTML("beforeend", '<div class="cmt"><div class="pc-av sm">Y</div><div class="cb"><b>You</b><p>' + esc(text) + "</p></div></div>");
    $("#comIn").value = "";
    comList.scrollTop = comList.scrollHeight;
    return;
  }
  e.preventDefault();
  const body = $("#comIn").value.trim();
  if (!body && !comImg) return;
  const btn = $("#comSend");
  btn.disabled = true;
  try {
    const row = { post_id: comId, body };
    if (comImg) {
      const path = MIXO.user.id + "/comment-" + Date.now() + ".jpg";
      const up = await sb.storage.from("avatars").upload(path, comImg, { cacheControl: "31536000", contentType: "image/jpeg" });
      if (up.error) throw up.error;
      row.image_url = sb.storage.from("avatars").getPublicUrl(path).data.publicUrl;
    }
    if (comReply) { row.parent_id = comReply.id; comOpen.add(String(comReply.id)); }
    const r = await sb.from("post_comments").insert(row);
    if (r.error) throw r.error;
    $("#comIn").value = ""; comClearReply(); clearComImg();
    const p = postCache.get(String(comId));
    if (p) { p.comments++; paintPost(comId); }
    loadComments(true);
  } catch (err) { toast(socialErr(err)); }
  finally { btn.disabled = false; }
});

// shared tap handling for post cards (Explore + post viewer)
function cardTap(e) {
  const el = e.target.closest("[data-pa]");
  const card = e.target.closest(".pc");
  if (!el || !card) return;
  const id = card.dataset.id, a = el.dataset.pa;
  if (a === "like") toggleLike(id);
  else if (a === "save") toggleSave(id);
  else if (a === "comment") openComments(id);
  else if (a === "share") sharePost(id);
  else if (a === "more") postMore(postCache.get(id) || { id });
  else if (a === "profile") { const p = postCache.get(id); if (p && !(MIXO.user && p.uid === MIXO.user.id)) { $("#viewSheet").classList.add("hidden"); openCreator(p); } }
}
$("#viewBody").addEventListener("click", cardTap);
$("#viewSheet").onclick = (e) => { if (e.target.id === "viewSheet") $("#viewSheet").classList.add("hidden"); };
async function openPostView(id) {
  try {
    const p = await fetchOne(id);
    if (p.type === "video") return openVidCard(p.id);
    $("#viewBody").innerHTML = postCard(p);
    $("#viewSheet").classList.remove("hidden");
  } catch (err) { toast(socialErr(err)); }
}

// ---------- delete posts and comments ----------
function confirmBox(title, text, okLabel) {
  return new Promise((resolve) => {
    const s = $("#confirmSheet");
    const tm = String(title).match(/^(\S+)\s+(.+)$/);
    $("#cfTitle").innerHTML = tm ? esc(tm[1]) + ' <span class="gr">' + esc(tm[2]) + "</span>" : esc(title);
    $("#cfText").textContent = text;
    $("#cfYesTxt").textContent = okLabel || "Delete";
    s.classList.remove("hidden");
    const done = (v) => { s.classList.add("hidden"); resolve(v); };
    $("#cfYes").onclick = () => done(true);
    $("#cfNo").onclick = () => done(false);
    s.onclick = (e) => { if (e.target === s) done(false); };
  });
}
const delErr = (err) => /foreign key|violates/i.test((err && err.message) || "") ? "Run mixo_delete.sql in Supabase first." : socialErr(err);
function storagePath(url, bucket) {
  const part = String(url || "").split("/object/public/" + bucket + "/")[1];
  return part ? decodeURIComponent(part.split("?")[0].split("#")[0]) : "";
}

async function deletePost(id) {
  const k = String(id);
  const p = postCache.get(k);
  if (!sb || !MIXO.user || !p || p.uid !== MIXO.user.id) return toast("You can only delete your own posts");
  const ok = await confirmBox("Delete this post?", "This can't be undone. Its likes and comments are deleted too.", "Delete");
  if (!ok) return;
  const r = await sb.from("posts").delete().eq("id", id).eq("user_id", MIXO.user.id).select("id");
  if (r.error) return toast(delErr(r.error));
  if (!r.data || !r.data.length) return toast("Couldn't delete. Run mixo_delete.sql in Supabase first.");
  if (p.type !== "topic") {
    const bucket = p.type === "video" ? "videos" : "avatars";
    const path = storagePath(p.img, bucket);
    if (path) {
      let used = false;
      if (p.type === "video") { try { const u = await sb.from("post_comments").select("id", { count: "exact", head: true }).eq("video_url", String(p.img).split("#")[0]); used = !u.error && (u.count || 0) > 0; } catch (e) {} }
      if (!used) sb.storage.from(bucket).remove([path]);
    }
  }
  MEM.clear();
  postCache.delete(k);
  social.likes.delete(k);
  social.saves.delete(k);
  $$(`.clip[data-id="${k}"], .pc[data-id="${k}"], .pt[data-id="${k}"]`).forEach((el) => el.remove());
  $("#viewSheet").classList.add("hidden");
  videos = videos.filter((v) => String(v.id) !== k);
  if (!$$("#feed .clip").length) $("#feed").innerHTML = emptyFeed("No posts yet.<br>Tap + to post the first one.");
  if ($("#profile").classList.contains("on")) loadMyPosts();
}

async function deleteComment(btn) {
  MEM.clear();
  const ok = await confirmBox("Delete this comment?", "Replies to it are deleted too.", "Delete");
  if (!ok) return;
  const r = await sb.from("post_comments").delete().eq("id", btn.dataset.cid).select("id");
  if (r.error) return toast(delErr(r.error));
  if (!r.data || !r.data.length) return toast("Couldn't delete. Run mixo_delete.sql in Supabase first.");
  if (btn.dataset.own === "1" && btn.dataset.img) {
    const path = storagePath(btn.dataset.img, "avatars");
    if (path) sb.storage.from("avatars").remove([path]);
  }
  if (btn.dataset.own === "1" && btn.dataset.vid) {
    const vp = storagePath(btn.dataset.vid, "videos");
    if (vp) {
      let used = false;
      try { const u = await sb.from("posts").select("id", { count: "exact", head: true }).like("media_url", String(btn.dataset.vid).split("#")[0] + "%"); used = !u.error && (u.count || 0) > 0; } catch (e) {}
      if (!used) sb.storage.from("videos").remove([vp]);
    }
  }
  const p = postCache.get(String(comId));
  const c = await sb.from("post_comments").select("id", { count: "exact", head: true }).eq("post_id", comId);
  if (p && !c.error && typeof c.count === "number") { p.comments = c.count; paintPost(comId); }
  loadComments(true, true);
}

// ---------- explore: Pictures / Topics / Trending ----------
let exTab = 0; // 0 = pictures, 1 = topics, 2 = trending
const exEmpty = (msg, up) => `<div class="empty"><svg class="ic big"><use href="${up ? "#x-up" : "#i-explore"}"/></svg><p>${msg}</p></div>`;
function setExTab(i) {
  exTab = i;
  $$("#explore .seg button").forEach((b, n) => b.classList.toggle("on", n === i));
}
async function loadExplore() {
  const box = $("#exGrid"), tab = exTab;
  if (!box) return;
  if (!MIXO.user || !sb) { box.innerHTML = exEmpty("Log in to explore posts."); return; }
  const key = "ex:" + tab, had = recall(box, key);
  if (!had) box.innerHTML = '<div class="empty"><i class="mx-spin"></i></div>';
  try {
    let list = await fetchPosts(tab === 0 ? ["photo"] : tab === 1 ? ["topic"] : ["photo", "topic"]);
    if (tab !== exTab) return;
    if (tab === 2) {   // Trending: topics and photos with 5K likes or more, most liked first
      list = list.filter((p) => p.likes >= 5000);
      list.sort((a, b) => b.likes - a.likes || b.comments - a.comments || new Date(b.time) - new Date(a.time));
    }
    put(box, key, list.length ? '<div class="pcl">' + list.map(postCard).join("") + "</div>"
      : emptyArt(["No pictures yet", "No topics yet", "Nothing trending yet"][tab], "New posts will show up here."));
  } catch (err) { if (!had && tab === exTab) box.innerHTML = exEmpty(esc(socialErr(err))); }
}
$$("#explore .seg button").forEach((b, i) => b.addEventListener("click", () => { exTab = i; loadExplore(); }));
$("#exGrid").addEventListener("click", cardTap);

// ---------- profile: Videos / Topics / Photos / Saved ----------
let pTab = 0, sTab = 0;
const P_TYPES = ["video", "topic", "photo"];
const videoTile = (p) => `<div class="pt" data-id="${esc(p.id)}" data-type="video"><video src="${esc(String(p.img || "").split("#")[0])}#t=0.1"${fxStyle(p.img)} muted playsinline preload="metadata"></video><span class="pt-v">${icon("play")}<span class="vwn">${fmt(p.views || 0)}</span></span>${MIXO.user && p.uid === MIXO.user.id ? `<button class="pt-more" data-pt="more" aria-label="Delete or more">${icon("more")}</button>` : ""}</div>`;
async function loadMyPosts() {
  const g = $("#pGrid");
  if (!g) return;
  $("#sSub").classList.toggle("hidden", pTab !== 3);
  const tab = pTab, sub = sTab;
  if (!MIXO.user || !sb) { g.innerHTML = '<div class="pempty">Log in to see your posts.</div>'; return; }
  const type = P_TYPES[tab === 3 ? sub : tab];
  const key = "mp:" + tab + ":" + (tab === 3 ? sub : 0), had = recall(g, key);
  let list = [];
  try {
    if (tab === 3) {
      const s = await sb.from("post_saves").select("post_id").eq("user_id", MIXO.user.id).order("created_at", { ascending: false });
      if (s.error) throw s.error;
      const ids = s.data.map((r) => r.post_id);
      if (ids.length) {
        list = await queryPosts((q) => q.in("id", ids).eq("type", type));
        const ord = new Map(ids.map((id, i) => [String(id), i]));
        list.sort((x, y) => ord.get(String(x.id)) - ord.get(String(y.id)));
      }
    } else {
      list = await queryPosts((q) => q.eq("user_id", MIXO.user.id).eq("type", type).order("created_at", { ascending: false }));
    }
  } catch (err) {
    if (!had && tab === pTab && sub === sTab) g.innerHTML = `<div class="pempty">${esc(socialErr(err))}</div>`;
    return;
  }
  if (tab !== pTab || sub !== sTab) return;
  if (!list.length) {
    const word = { video: "videos", topic: "topics", photo: "photos" }[type];
    put(g, key, emptyArt(tab === 3 ? "Nothing saved yet" : `No ${word} yet`, tab === 3 ? "Tap Save on a post and it will show up here." : "What you post will show up here."));
    return;
  }
  put(g, key, type === "video"
    ? '<div class="pgrid">' + list.map(videoTile).join("") + "</div>"
    : '<div class="pcl pcl-p">' + list.map(postCard).join("") + "</div>");
}
$$("#pTabs button").forEach((b, i) => b.addEventListener("click", () => {
  pTab = i;
  $$("#pTabs button").forEach((x, n) => x.classList.toggle("on", n === i));
  loadMyPosts();
}));
$$("#sSub button").forEach((b, i) => b.addEventListener("click", () => {
  sTab = i;
  $$("#sSub button").forEach((x, n) => x.classList.toggle("on", n === i));
  loadMyPosts();
}));
$("#pGrid").addEventListener("click", (e) => {
  const mb = e.target.closest(".pt-more");
  if (mb) { e.stopPropagation(); return deletePost(mb.closest(".pt").dataset.id); }
  if (e.target.closest(".pc")) return cardTap(e);
  const t = e.target.closest(".pt");
  if (!t) return;
  const pv = postCache.get(String(t.dataset.id));
  if (pv && pv.type === "video") return openVidCard(pv.id, gridIds("#pGrid .pt"));
  go("home");
  const c = $(`.clip[data-id="${t.dataset.id}"]`);
  if (c) c.scrollIntoView(); else toast("Open it from the feed");
});

// ============ INBOX: real messages, instant delivery, message requests ============
const inbox = { convs: [], profiles: new Map(), unread: new Map(), lastKind: new Map(), tab: "msg", loaded: false, error: "" };
const chat = { uid: null, conv: null, user: null, msgs: [], open: false, sending: false };

// ----- ACTIVITY: everything that happens to you (likes, saves, comments, follows, news from MIXO, "someone is online") -----
var BELL = '<svg class="ic bell" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 17v-6a6 6 0 0 1 12 0v6l2 2H4z"/><path d="M10 21a2 2 0 0 0 4 0"/></svg>';
var ACT = { local: [], remote: [], seen: 0, busy: false, timer: null };
const actKey = (n) => "mixo_" + n + "_" + (meId() || "guest");
function actLoad() {
  try { const j = JSON.parse(localStorage.getItem(actKey("act")) || "[]"); ACT.local = Array.isArray(j) ? j.slice(0, 50) : []; } catch (e) { ACT.local = []; }
  ACT.local.forEach((x) => { if (!x.key) x.key = x.id || "l" + x.at; });
  let s = 0;
  try { s = Number(localStorage.getItem(actKey("actseen"))) || 0; } catch (e) {}
  if (!s) { s = Date.now(); try { localStorage.setItem(actKey("actseen"), String(s)); } catch (e) {} }   // first run: old history isn't "new"
  ACT.seen = s;
  ACT.remote = [];
}
function actSave() { try { localStorage.setItem(actKey("act"), JSON.stringify(ACT.local.slice(0, 50))); } catch (e) {} }
function actItems() { return ACT.local.concat(ACT.remote).sort((x, y) => y.at - x.at).slice(0, 80); }
function actUnread() { return actItems().filter((x) => x.at > ACT.seen).length; }
function actMarkSeen() {
  ACT.seen = Math.max(Date.now(), ...actItems().map((x) => x.at));
  try { localStorage.setItem(actKey("actseen"), String(ACT.seen)); } catch (e) {}
}
function actAdd(item) {
  ACT.local.unshift(Object.assign({ key: "l" + Date.now() + Math.random().toString(36).slice(2, 6), at: Date.now() }, item));
  ACT.local = ACT.local.slice(0, 50);
  actSave();
  renderInbox();
}
// pull what happened to you from Supabase: likes / saves / comments / replies / follows on your stuff + announcements
async function refreshActivity() {
  if (!sb || !MIXO.user || ACT.busy) return;
  ACT.busy = true;
  try {
    const me = MIXO.user.id, lim = 60;
    const run = async (p) => { try { const r = await p; if (r.error) { console.warn("activity:", r.error.message); return []; } return r.data || []; } catch (e) { return []; } };
    const mineP = "posts!inner(user_id,type,media_url)";
    const cols = "id,post_id,user_id,body,image_url,video_url,parent_id,created_at";
    const myc = await run(sb.from("post_comments").select("id").eq("user_id", me).order("created_at", { ascending: false }).limit(100));
    const [likes, saves, coms, reps, folls, news, slikes] = await Promise.all([
      run(sb.from("post_likes").select("post_id,user_id,created_at," + mineP).eq("posts.user_id", me).neq("user_id", me).order("created_at", { ascending: false }).limit(lim)),
      run(sb.from("post_saves").select("post_id,user_id,created_at," + mineP).eq("posts.user_id", me).neq("user_id", me).order("created_at", { ascending: false }).limit(lim)),
      run(sb.from("post_comments").select(cols + "," + mineP).eq("posts.user_id", me).neq("user_id", me).order("created_at", { ascending: false }).limit(lim)),
      myc.length ? run(sb.from("post_comments").select(cols + ",posts(user_id,type,media_url)").in("parent_id", myc.map((x) => x.id)).neq("user_id", me).order("created_at", { ascending: false }).limit(lim)) : Promise.resolve([]),
      run(sb.from("follows").select("follower_id,created_at").eq("following_id", me).order("created_at", { ascending: false }).limit(30)),
      run(sb.from("announcements").select("id,title,body,created_at").order("created_at", { ascending: false }).limit(20)),
      run(sb.from("story_likes").select("story_id,user_id,created_at,stories!inner(user_id,media_url,kind)").eq("stories.user_id", me).neq("user_id", me).order("created_at", { ascending: false }).limit(lim)),
    ]);
    const rates = await run(sb.from("call_ratings").select("id,rater_id,stars,created_at").eq("ratee_id", me).order("created_at", { ascending: false }).limit(30));
    const ts = (d) => new Date(d).getTime() || 0;
    const postOf = (r) => { const p = Array.isArray(r.posts) ? r.posts[0] : r.posts; return { id: r.post_id, type: (p && p.type) || "video", url: (p && p.media_url) || "" }; };
    const items = [];
    const group = (rows, kind) => {
      const m = new Map();
      rows.forEach((r) => {
        if (social.blocked.has(r.user_id)) return;
        let g = m.get(r.post_id);
        if (!g) { g = { key: kind + ":" + r.post_id, kind, at: 0, actors: [], post: postOf(r) }; m.set(r.post_id, g); }
        g.at = Math.max(g.at, ts(r.created_at));
        if (!g.actors.includes(r.user_id)) g.actors.push(r.user_id);
      });
      m.forEach((g) => items.push(g));
    };
    group(likes, "like");
    const sm = new Map();
    slikes.forEach((r) => {
      if (social.blocked.has(r.user_id)) return;
      const st = Array.isArray(r.stories) ? r.stories[0] : r.stories;
      let g = sm.get(r.story_id);
      if (!g) { g = { key: "sl:" + r.story_id, kind: "slike", at: 0, actors: [], story: true, post: { id: r.story_id, type: st && st.kind === "video" ? "video" : "photo", url: (st && st.media_url) || "" } }; sm.set(r.story_id, g); }
      g.at = Math.max(g.at, ts(r.created_at));
      if (!g.actors.includes(r.user_id)) g.actors.push(r.user_id);
    });
    sm.forEach((g) => items.push(g));
    group(saves, "save");
    const mine = new Set(myc.map((x) => x.id)), seenC = new Set();
    coms.concat(reps).forEach((r) => {
      if (seenC.has(r.id) || social.blocked.has(r.user_id)) return;
      seenC.add(r.id);
      const txt = (r.body || "").trim() || (r.video_url ? "sent a video reply" : r.image_url ? "sent a photo" : "");
      items.push({ key: "c:" + r.id, kind: mine.has(r.parent_id) ? "reply" : "comment", at: ts(r.created_at), actors: [r.user_id], post: postOf(r), text: txt });
    });
    rates.forEach((r) => { if (!social.blocked.has(r.rater_id)) items.push({ key: "r:" + r.id, kind: "rate", at: ts(r.created_at), actors: [r.rater_id], stars: r.stars }); });
    folls.forEach((r) => { if (!social.blocked.has(r.follower_id)) items.push({ key: "f:" + r.follower_id, kind: "follow", at: ts(r.created_at), actors: [r.follower_id] }); });
    news.forEach((r) => items.push({ key: "n:" + r.id, kind: "news", at: ts(r.created_at), title: r.title || "MIXO", text: r.body || "" }));
    const need = [...new Set(items.flatMap((x) => x.actors || []))].filter((id) => !inbox.profiles.has(id));
    if (need.length) {
      const pr = await run(sb.from("profiles").select("id,username,display_name,avatar_url,bio,country").in("id", need));
      pr.forEach((p) => inbox.profiles.set(p.id, p));
    }
    ACT.remote = items.sort((x, y) => y.at - x.at).slice(0, 80);
    renderInbox();
  } finally { ACT.busy = false; }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshActivity(); });
let rtChannel = null, rtOK = false, inboxTimer = null, pollTimer = null;

const meId = () => (MIXO.user ? MIXO.user.id : null);
const otherOf = (c) => (c.user_a === meId() ? c.user_b : c.user_a);
const isReq = (c) => c.status === "request" && c.initiator !== meId();   // someone wrote to me first
const isMsg = (c) => c.status === "accepted" || c.initiator === meId();   // normal chats + ones I started

// A reply / story message is a normal text message with an invisible header: U+2063 kind U+2063 quoted-text U+2063 text
//   kind: s = about your story, a = quoting the sender's own message, b = quoting the other person's message
const QM = "\u2063";
function encQuote(kind, snip, text) { return QM + kind + QM + String(snip || "").replace(/\u2063/g, "").slice(0, 90) + QM + text; }
function decBody(body) {
  const m = /^\u2063([sab])\u2063([^\u2063]*)\u2063([\s\S]*)$/.exec(body || "");
  if (!m) return { kind: "", snip: "", text: body || "" };
  const sm = m[1] === "s" && /^story:(.+)$/.exec(m[2]);
  return { kind: m[1], snip: sm ? "" : m[2], text: m[3], story: sm ? sm[1] : "" };
}
function snipOf(m) { return m.kind === "image" ? "Photo" : m.kind === "voice" ? "Voice message" : decBody(m.body).text.replace(/\s+/g, " ").slice(0, 90); }

function inboxErr(e) {
  const m = (e && e.message) || "";
  if (/request pending/i.test(m)) return "Request sent. You can write more once they accept.";
  if (/message not allowed/i.test(m)) return "You can't message this person.";
  if (/slow down/i.test(m)) return "Slow down a little.";
  if (/dm closed/i.test(m)) return "This person isn't accepting messages.";
  if (/does not exist|schema cache|could not find the (table|function)|send_message|respond_request|mark_read/i.test(m)) return "Run mixo_inbox.sql in Supabase first.";
  return niceError(m);
}

function setBadge(n) {
  const b = $("#inBadge");
  b.textContent = n > 9 ? "9+" : n;
  b.classList.toggle("hidden", !n);
}

async function refreshInbox() {
  if (!sb || !MIXO.user) return renderInbox();
  const [cr, ur, lr] = await Promise.all([
    sb.from("conversations").select("*").order("last_message_at", { ascending: false }).limit(100),
    sb.from("messages").select("conversation_id").is("read_at", null).neq("sender_id", meId()).limit(1000),
    sb.from("messages").select("conversation_id,kind,created_at").in("kind", ["image", "voice"]).order("created_at", { ascending: false }).limit(300),
  ]);
  if (cr.error) { inbox.error = inboxErr(cr.error); return renderInbox(); }
  inbox.error = "";
  inbox.convs = (cr.data || []).filter((c) => !social.blocked.has(otherOf(c)));
  inbox.unread = new Map();
  (ur.data || []).forEach((r) => inbox.unread.set(r.conversation_id, (inbox.unread.get(r.conversation_id) || 0) + 1));
  inbox.lastKind = new Map();
  (lr.data || []).forEach((r) => { if (!inbox.lastKind.has(r.conversation_id)) inbox.lastKind.set(r.conversation_id, r); });
  const need = [...new Set(inbox.convs.map(otherOf))].filter((id) => !inbox.profiles.has(id));
  if (need.length) {
    const pr = await sb.from("profiles").select("id,username,display_name,avatar_url,bio,country").in("id", need);
    (pr.data || []).forEach((p) => inbox.profiles.set(p.id, p));
  }
  inbox.loaded = true;
  renderInbox();
  if (chat.open) {
    const c = inbox.convs.find((x) => otherOf(x) === chat.uid);
    if (c) { chat.conv = c; renderChat(); }
  }
}
const refreshInboxSoon = () => { clearTimeout(inboxTimer); inboxTimer = setTimeout(refreshInbox, 300); };

// what the Inbox list shows under a name: the text, 📷 for a photo, 🎙️ for a voice note (no "You:")
function previewOf(c) {
  const k = inbox.lastKind.get(c.id);
  if (k && Math.abs(new Date(k.created_at) - new Date(c.last_message_at)) < 5000) return k.kind === "image" ? "📷" : "🎙️";
  const dq = decBody(c.last_message || "");
  const t = (dq.kind && dq.kind !== "s" ? "↩ " : "") + dq.text.trim();
  if (/^(📷|🖼️)?\s*(photo|picture|image)s?$/i.test(t)) return "📷";
  if (/^(🎙️|🎤)?\s*voice(\s*(note|message))?$/i.test(t)) return "🎙️";
  return t;
}

const SVG_ATTR = 'viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const VOICE_BADGE = '<i class="pvbadge v" role="img" aria-label="Voice message"><svg ' + SVG_ATTR + '><rect x="9" y="3.5" width="6" height="10" rx="3" fill="#fff" stroke="none"/><path d="M6 11.5a6 6 0 0 0 12 0M12 17.5v3"/></svg></i>';
const PHOTO_BADGE = '<i class="pvbadge p" role="img" aria-label="Photo"><svg ' + SVG_ATTR + '><rect x="4" y="5" width="16" height="14" rx="3.5"/><circle cx="9" cy="10" r="1.6" fill="#fff" stroke="none"/><path d="M5 17l4.5-4.5 3 3L15 13l4 4"/></svg></i>';
const prevHtml = (t) => (t === "📷" ? PHOTO_BADGE : t === "🎙️" ? VOICE_BADGE : esc(t));
const STORY_BADGE = '<i class="stbadge"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.2" fill="none" stroke="#fff" stroke-width="1.8" stroke-dasharray="3.4 2.3" stroke-linecap="round"/><path d="M10 8.5v7l5.8-3.5z" fill="#fff"/></svg></i>';
const isStoryMsg = (c) => decBody(c.last_message || "").kind === "s";
// Archive and delete are remembered on this phone, separately for each account.
// a = archived chat ids, d = deleted chats -> time of the last message that was removed
const boxKey = () => "mixo_box_" + meId();
function boxState() {
  try { const o = JSON.parse(localStorage.getItem(boxKey()) || "{}"); return { a: o.a || {}, d: o.d || {} }; } catch (e) { return { a: {}, d: {} }; }
}
function boxSave(o) { try { localStorage.setItem(boxKey(), JSON.stringify(o)); } catch (e) { toast("Couldn't save. Your phone storage may be full."); } }
const isGone = (c, st) => !!st.d[c.id] && new Date(c.last_message_at) <= new Date(st.d[c.id]); // a newer message brings it back
function chatRow(c, st, archived) {
  return `<div class="swr${inbox.unread.get(c.id) ? " unread" : ""}" data-c="${esc(c.id)}"><div class="sw-track">__ROW__<div class="sw-acts">` +
    `<button type="button" class="sw-arc" data-sw="arc">${archived ? UNARC_ART : ARC_ART}<span>${archived ? "Unarchive" : "Archive"}</span></button>` +
    `<button type="button" class="sw-del" data-sw="del">${icon("trash")}<span>Delete</span></button></div></div></div>`;
}
const swArt = (d) => '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="5" rx="1.500"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9"/><path d="' + d + '"/></svg>';
const ARC_ART = swArt("M12 11.500v5M9.500 14.500l2.500 2.500 2.500-2.500"), UNARC_ART = swArt("M12 17v-5M9.500 14l2.500-2.500 2.500 2.500");

function renderInbox() {
  const st0 = boxState(), live = inbox.convs.filter((c) => !isGone(c, st0));
  const reqs = live.filter((c) => isReq(c) && !st0.a[c.id]);
  const msgs = live.filter((c) => isMsg(c) && !st0.a[c.id]);
  renderArchive(live.filter((c) => st0.a[c.id]), st0);
  const unreadMsgs = msgs.reduce((n, c) => n + (cpGet(otherOf(c)).m ? 0 : (inbox.unread.get(c.id) || 0)), 0);
  const unreadAct = actUnread();
  inbox.base = unreadMsgs + reqs.length;
  setBadge(inbox.base + unreadAct);
  $("#inTabMsg").classList.toggle("on", inbox.tab === "msg");
  $("#inTabReq").classList.toggle("on", inbox.tab === "req");
  $("#inTabAct").classList.toggle("on", inbox.tab === "act");
  $("#inTabReq").innerHTML = "Requests" + (reqs.length ? ` <i class="bdg">${reqs.length}</i>` : "");
  $("#inTabAct").innerHTML = "Activity" + (unreadAct ? ` <i class="bdg">${unreadAct}</i>` : "");
  const box = $("#inList");
  if (inbox.tab === "act") return renderActivity(box);
  const list = inbox.tab === "req" ? reqs : msgs.map((c, i) => [c, i]).sort((a, b) => (cpGet(otherOf(b[0])).p ? 1 : 0) - (cpGet(otherOf(a[0])).p ? 1 : 0) || a[1] - b[1]).map((x) => x[0]);
  if (inbox.error) { box.innerHTML = `<p class="hint c">${esc(inbox.error)}</p>`; return; }
  if (!list.length) {
    if (MIXO.user) { box.innerHTML = emptyArt(inbox.tab === "req" ? "No message requests" : "No messages yet"); return; }
    box.innerHTML = `<div class="empty">${icon("inbox").replace('class="ic"', 'class="ic big"')}<p>${inbox.tab === "req" ? "No message requests." : MIXO.user ? "No messages yet.<br>Follow people and say hello." : "Log in to see your messages."}</p></div>`;
    return;
  }
  keep(box, list.map((c) => swipeRow(c, st0, false)).join(""), () => paintRowPics("#inList"));
}
function rowHtml(c) {
  const p = inbox.profiles.get(otherOf(c)) || {};
  const n = inbox.unread.get(c.id) || 0;
  const prev = previewOf(c);
  return `<button type="button" class="irow" data-c="${esc(c.id)}"><div class="iav" data-av="${esc(p.avatar_url || "")}"></div><div class="itx"><b>${esc(p.display_name || p.username || "User")}${cpGet(otherOf(c)).p ? icon("pin").replace('class="ic"', 'class="ic pinmk"') : ""}</b><span class="${n ? "new" : ""}">${isStoryMsg(c) ? STORY_BADGE : ""}${prevHtml(prev)}</span></div><div class="imeta"><small>${ago(c.last_message_at)}</small>${n ? `<i class="bdg">${n}</i>` : ""}</div></button>`;
}
function swipeRow(c, st, archived) { return chatRow(c, st, archived).replace("__ROW__", () => rowHtml(c)); }
function paintRowPics(sel) {
  $$(sel + " .swr").forEach((w) => {
    const c = inbox.convs.find((x) => x.id === w.dataset.c), p = (c && inbox.profiles.get(otherOf(c))) || {};
    setAv($(".iav", w), p.avatar_url, p.username);
  });
}
$("#inTabMsg").addEventListener("click", () => { inbox.tab = "msg"; renderInbox(); });
$("#inTabReq").addEventListener("click", () => { inbox.tab = "req"; renderInbox(); });
$("#inTabAct").addEventListener("click", () => { inbox.tab = "act"; renderInbox(); refreshActivity(); });

const ACT_ICON = { rate: "star", slike: "heart", like: "heart", save: "save", comment: "comment", reply: "comment", follow: "userplus" };
function actRow(x) {
  const unread = x.at > ACT.seen;
  const time = ago(x.at);
  if (x.kind === "news" || x.kind === "online") {
    const ic = x.kind === "news" ? '<svg class="ic"><use href="#i-mega"/></svg>' : BELL;
    return `<button type="button" class="irow arow news${unread ? " unread" : ""}" data-k="${esc(x.key)}"><div class="aic">${ic}</div><div class="itx"><b>${esc(x.title)}</b><span>${esc(x.text)}</span></div><div class="imeta"><small>${time}</small>${unread ? '<i class="adot"></i>' : ""}</div></button>`;
  }
  const id0 = x.actors[0], p = inbox.profiles.get(id0) || {};
  const name = p.display_name || p.username || "Someone";
  const more = x.actors.length > 1 ? ` and ${x.actors.length - 1} other${x.actors.length > 2 ? "s" : ""}` : "";
  const noun = x.story ? "story" : x.post ? (x.post.type === "video" ? "video" : x.post.type === "photo" ? "photo" : "topic") : "";
  const prev = (x.text || "").slice(0, 70);
  const what = x.kind === "slike" ? "liked your story" : x.kind === "like" ? "liked your " + noun
    : x.kind === "save" ? "saved your " + noun
    : x.kind === "rate" ? "rated your call " + x.stars + (x.stars === 1 ? " star" : " stars")
    : x.kind === "follow" ? "started following you"
    : (x.kind === "reply" ? "replied to your comment" : "commented on your " + noun) + (prev ? ": " + prev : "");
  const thumb = !x.post ? "" : x.post.type === "video" ? `<video class="athumb" src="${esc(x.post.url)}#t=0.1" muted playsinline preload="metadata"></video>`
    : x.post.type === "photo" ? `<img class="athumb" src="${esc(x.post.url)}" alt="">` : '<div class="athumb tp">Aa</div>';
  return `<button type="button" class="irow arow${unread ? " unread" : ""}" data-k="${esc(x.key)}"><div class="aav"><div class="lav" data-uid="${esc(id0)}">${esc(name[0].toUpperCase())}</div><i class="abg k-${x.kind}"><svg class="ic"><use href="#i-${ACT_ICON[x.kind]}"/></svg></i></div><div class="itx"><b>${esc(name + more)}</b><span>${esc(what)}</span></div><div class="imeta"><small>${time}</small>${unread ? '<i class="adot"></i>' : ""}</div>${thumb}</button>`;
}
function renderActivity(box) {
  const items = actItems();
  if (!items.length) {
    box.innerHTML = emptyArt("No activity yet");
    return;
  }
  keep(box, items.map(actRow).join(""), () => $$("#inList .aav .lav").forEach((el) => { const p = inbox.profiles.get(el.dataset.uid); if (p && p.avatar_url) setAv(el, p.avatar_url, p.display_name || p.username); }));
  // opening the tab counts as reading everything (only when the Inbox page is really on screen)
  if ($("#inbox").classList.contains("on") && items.some((x) => x.at > ACT.seen)) {
    actMarkSeen();
    setBadge(inbox.base || 0);
    $("#inTabAct").innerHTML = "Activity";
  }
}
function actProfile(uid) {
  const p = inbox.profiles.get(uid) || {};
  openCreator({ uid, user: p.username || "user", name: p.display_name || p.username || "User", avatar: p.avatar_url, bio: p.bio || "", country: p.country || "", profile: { following: 0, followers: 0, likes: 0 } });
}
async function actOpen(k, row, onPic) {
  const x = actItems().find((i) => i.key === k);
  if (!x) return;
  if (onPic && x.actors && x.actors.length) return actProfile(x.actors[0]);
  if (x.kind === "online") return go("connect");
  if (x.kind === "news") return row.classList.toggle("open");
  if (x.kind === "follow" || x.kind === "rate") return actProfile(x.actors[0]);
  if (x.kind === "slike") {
    await loadStories();
    const gi = ST.groups.findIndex((g) => g.uid === meId());
    return gi >= 0 ? openStories(gi) : toast("That story has expired");
  }
  if (x.post) {
    await openPostView(x.post.id);
    if (x.kind === "comment" || x.kind === "reply") openComments(x.post.id);
  }
}
$("#inList").addEventListener("click", (e) => {
  const row = e.target.closest(".irow");
  if (!row) return;
  if (row.dataset.k) return actOpen(row.dataset.k, row, !!e.target.closest(".aav"));   // an Activity row (picture = their profile)
  const c = inbox.convs.find((x) => x.id === row.dataset.c);
  if (c && e.target.closest(".iav")) return openUserById(otherOf(c));
  if (c && inbox.profiles.get(otherOf(c))) openChat(inbox.profiles.get(otherOf(c)));
});

// ----- chat screen -----
const CALLS_READY = true;
let callCh = null;
const REACTS = ["❤️", "😂", "😮", "😢", "🔥", "👍"];
const signed = new Map();
const vr = { rec: null, chunks: [], stream: null, t0: 0, tick: 0, send: false };
let online = new Set(), presCh = null, vAud = null, vSrc = "", lpTimer = 0, rxFor = null;
chat.reacts = new Map();

const fmtDur = (s) => Math.floor(s / 60) + ":" + String(Math.round(s % 60)).padStart(2, "0");
const autoGrow = () => { const t = $("#chatInput"); t.style.height = "46px"; t.style.height = Math.min(Math.max(t.scrollHeight, 46), 120) + "px"; };
const syncSend = () => $("#chatSend").classList.toggle("mic", !($("#chatInput").value.trim() || vr.rec));
const msgCap = () => (typeof CX !== "undefined" && CX.premium ? 3 : 1);
const iAmLocked = () => { const c = chat.conv, me = meId(); return !!(c && c.initiator === me && c.status !== "accepted" && chat.msgs.filter((m) => m.sender_id === me).length >= msgCap()); };
const showLimit = () => { $("#limitTxt").textContent = "You can only send up to " + (msgCap() === 1 ? "one message" : msgCap() + " messages") + " until user accepts"; $("#limitModal").classList.remove("hidden"); };
$("#limitOk").onclick = () => $("#limitModal").classList.add("hidden");
const paintOnline = () => {
  const on = !!(chat.open && online.has(chat.uid));
  $("#chatDot").classList.toggle("hidden", !on);
  $("#chatStat").textContent = on ? " · Online" : "";
  $("#chatCall").classList.toggle("off", !(on && chat.conv && chat.conv.status === "accepted"));
};

async function signMedia(list) {
  const need = [...new Set(list.filter((m) => m.media_url && !signed.has(m.media_url)).map((m) => m.media_url))];
  if (!need.length) return;
  const r = await sb.storage.from("chat").createSignedUrls(need, 3600);
  (r.data || []).forEach((x) => { if (x.signedUrl) signed.set(x.path, x.signedUrl); });
}
async function loadReacts() {
  const ids = chat.msgs.map((m) => m.id);
  chat.reacts = new Map();
  if (!ids.length) return;
  const r = await sb.from("message_reactions").select("message_id,user_id,emoji").in("message_id", ids);
  (r.data || []).forEach((x) => setReact(x.message_id, x.user_id, x.emoji));
}
function setReact(mid, uid, emoji) {
  const list = (chat.reacts.get(mid) || []).filter((r) => r.user_id !== uid);
  if (emoji) list.push({ user_id: uid, emoji });
  chat.reacts.set(mid, list);
}

async function openChat(user) {
  if (!sb || !MIXO.user) return toast("Log in with a real account to send messages.");
  if (!user || user.id === meId()) return;
  if (!inbox.loaded) await refreshInbox();
  inbox.profiles.set(user.id, { ...(inbox.profiles.get(user.id) || {}), ...user });
  chat.uid = user.id;
  chat.user = inbox.profiles.get(user.id);
  chat.conv = inbox.convs.find((c) => otherOf(c) === user.id) || null;
  chat.msgs = [];
  chat.reacts = new Map();
  clearReply();
  chat.open = true;
  $("#chatName").textContent = chat.user.display_name || chat.user.username || "User";
  $("#chatUser").textContent = "@" + (chat.user.username || "user");
  paintChatCrown(user.id);
  setAv($("#chatAv"), chat.user.avatar_url, chat.user.username);
  $("#chatInput").value = "";
  autoGrow(); syncSend(); paintOnline();
  $("#chat").classList.remove("hidden", "recording");
  renderChat(true);
  fitChat();
  await loadChatMsgs();
}
function closeChat() {
  if (vr.rec) voiceStop(false);
  if (vAud) { vAud.pause(); vAud = null; vSrc = ""; }
  chat.open = false; chat.uid = null; chat.conv = null; chat.msgs = [];
  $("#chat").classList.add("hidden");
  $("#chatInput").blur();
  $("#reactBar").classList.add("hidden");
  paintOnline();
  refreshInboxSoon();
}
async function loadChatMsgs() {
  if (!chat.conv) return;
  const id = chat.conv.id;
  const r = await sb.from("messages").select("*").eq("conversation_id", id).order("created_at", { ascending: false }).limit(100);
  if (!chat.open || !chat.conv || chat.conv.id !== id) return;
  if (r.error) return toast(inboxErr(r.error));
  const cut = boxState().d[id];
  chat.msgs = (r.data || []).reverse().filter((m) => !cut || new Date(m.created_at) > new Date(cut));
  await signMedia(chat.msgs);
  await loadReacts();
  if (!chat.open || !chat.conv || chat.conv.id !== id) return;
  renderChat(true);
  markRead();
}
function addMsg(m) {
  if (!m || chat.msgs.some((x) => x.id === m.id)) return;
  chat.msgs.push(m);
  renderChat(true);
}
async function markRead() {
  if (!chat.open || !chat.conv) return;
  if (!chat.msgs.some((m) => m.sender_id !== meId() && !m.read_at)) return;
  chat.msgs.forEach((m) => { if (m.sender_id !== meId()) m.read_at = m.read_at || new Date().toISOString(); });
  inbox.unread.delete(chat.conv.id);
  renderInbox();
  await sb.rpc("mark_read", { p_conv: chat.conv.id });
}

function bubbleHTML(m) {
  const mine = m.sender_id === meId();
  let inner;
  if (m.kind === "image") inner = `<img src="${esc(signed.get(m.media_url) || "")}" alt="" data-full>`;
  else if (m.kind === "voice") inner = `<button type="button" class="vplay" data-src="${esc(signed.get(m.media_url) || "")}" aria-label="Play">${icon("play").replace('class="ic"', 'class="ic pl"')}${icon("pause").replace('class="ic"', 'class="ic pa"')}</button><div class="vbar"><i></i></div><span class="vdur">${fmtDur(m.media_secs || 0)}</span>`;
  else {
    const q = decBody(m.body);
    inner = esc(q.text);
    if (q.kind) {
      const other = (chat.user && (chat.user.display_name || chat.user.username)) || "them";
      const who = q.kind === "s" ? (mine ? "You replied to their story" : "Replied to your story")
        : ((q.kind === "a") === mine ? (mine ? "You" : other) : (mine ? other : "You"));
      inner = `<div class="bq ${q.kind === "s" ? "st" : ""}"${q.kind === "s" ? ` data-story="${esc(q.story)}" data-su="${esc(mine ? chat.uid : meId())}" role="button"` : ""}><b>${esc(who)}</b>${q.snip ? `<span>${esc(q.snip)}</span>` : ""}</div>` + inner;
    }
  }
  const groups = {};
  (chat.reacts.get(m.id) || []).forEach((r) => (groups[r.emoji] = groups[r.emoji] || []).push(r.user_id));
  const chips = Object.keys(groups).map((e) => `<button type="button" class="rxc ${groups[e].includes(meId()) ? "mine" : ""}" data-e="${esc(e)}">${e}${groups[e].length > 1 ? " " + groups[e].length : ""}</button>`).join("");
  return `<div class="bw ${mine ? "me" : "them"}" data-m="${esc(m.id)}"><div class="bub ${m.kind || "text"}">${inner}</div>${chips ? `<div class="rx">${chips}</div>` : ""}</div>`;
}
function renderChat(stick) {
  const body = $("#chatBody");
  const near = body.scrollHeight - body.scrollTop - body.clientHeight < 90;
  const me = meId();
  const t = (d) => new Date(d).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  let html = "";
  chat.msgs.forEach((m, i) => {
    const mine = m.sender_id === me, next = chat.msgs[i + 1];
    html += bubbleHTML(m);
    if (!next || next.sender_id !== m.sender_id || new Date(next.created_at) - new Date(m.created_at) > 300000) {
      html += `<div class="bmeta ${mine ? "me" : "them"}">${mine && !next && m.read_at ? "Seen" : t(m.created_at)}</div>`;
    }
  });
  body.innerHTML = html;
  $("#chat").classList.toggle("ch-empty", !chat.msgs.length);
  if (stick || near) body.scrollTop = body.scrollHeight;
  if (vAud) { const b = $(`.vplay[data-src="${CSS.escape(vSrc)}"]`); if (b) b.classList.toggle("on", !vAud.paused); }
  const incoming = !!(chat.conv && isReq(chat.conv));
  $("#chatReq").classList.toggle("hidden", !incoming);
  $("#chatForm").classList.toggle("hidden", incoming);
  paintOnline();
}

// ----- sending: text, photos, voice notes -----
async function afterSend(data) {
  await signMedia([data]);
  if (!chat.open) return;
  addMsg(data);
  await refreshInbox();
  if (chat.open) { chat.conv = inbox.convs.find((c) => c.id === data.conversation_id) || chat.conv; renderChat(true); }
}
$("#chatForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (vr.rec) return voiceStop(true);
  const inp = $("#chatInput"), text = inp.value.trim();
  if (!text) return voiceStart();
  if (chat.sending || !chat.uid) return;
  if (iAmLocked()) return showLimit();
  chat.sending = true; inp.value = ""; autoGrow(); syncSend();
  const rp = chat.replyTo;
  const body = rp ? encQuote(rp.kind, rp.snip, text) : text;
  clearReply();
  const { data, error } = await sb.rpc("send_message", { p_to: chat.uid, p_body: body, p_kind: "text" });
  chat.sending = false;
  if (error) { inp.value = text; if (rp) setReply(rp.id); autoGrow(); syncSend(); return /request pending/i.test(error.message || "") ? showLimit() : toast(inboxErr(error)); }
  await afterSend(data);
});
$("#chatSend").addEventListener("pointerdown", (e) => e.preventDefault()); // keeps the keyboard open
$("#chatInput").addEventListener("input", () => { autoGrow(); syncSend(); });

async function sendMedia(kind, blob, ext, type, secs) {
  if (chat.sending || !chat.uid) return;
  chat.sending = true;
  try {
    const path = meId() + "/" + (kind === "image" ? "img-" : "voice-") + Date.now() + "." + ext;
    const up = await sb.storage.from("chat").upload(path, blob, { cacheControl: "31536000", contentType: type });
    if (up.error) throw up.error;
    const { data, error } = await sb.rpc("send_message", { p_to: chat.uid, p_body: "", p_kind: kind, p_media: path, p_secs: secs });
    if (error) { sb.storage.from("chat").remove([path]); throw error; }
    await afterSend(data);
  } catch (err) {
    const m = (err && err.message) || "";
    if (/request pending/i.test(m)) showLimit();
    else toast(/bucket not found/i.test(m) ? "Run mixo_update.sql in Supabase first." : inboxErr(err));
  } finally { chat.sending = false; }
}
$("#chatPlus").onclick = () => { if (iAmLocked()) return showLimit(); $("#chatImg").click(); };
$("#chatImg").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f || !chat.uid) return;
  if (iAmLocked()) return showLimit();
  try { await sendMedia("image", await compressImage(f, 1280, 0.8), "jpg", "image/jpeg", null); }
  catch (err) { toast("Couldn't send that photo."); }
};

async function voiceStart() {
  if (iAmLocked()) return showLimit();
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast("Voice notes aren't supported on this browser.");
  try { vr.stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (err) { return toast("Allow the microphone to send voice notes."); }
  const mime = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((m) => MediaRecorder.isTypeSupported(m)) || "";
  vr.rec = new MediaRecorder(vr.stream, mime ? { mimeType: mime } : {});
  vr.chunks = []; vr.send = false;
  vr.rec.ondataavailable = (e) => { if (e.data && e.data.size) vr.chunks.push(e.data); };
  vr.rec.onstop = voiceDone;
  vr.rec.start(250);
  vr.t0 = Date.now();
  $("#chatRecT").textContent = "0:00";
  $("#chat").classList.add("recording");
  syncSend();
  vr.tick = setInterval(() => { const s = (Date.now() - vr.t0) / 1000; $("#chatRecT").textContent = fmtDur(s); if (s >= 120) voiceStop(true); }, 200);
}
function voiceStop(send) { vr.send = send; if (vr.rec && vr.rec.state === "recording") vr.rec.stop(); }
async function voiceDone() {
  clearInterval(vr.tick);
  if (vr.stream) vr.stream.getTracks().forEach((t) => t.stop());
  const secs = (Date.now() - vr.t0) / 1000;
  const type = ((vr.rec && vr.rec.mimeType) || "audio/mp4").split(";")[0];
  const chunks = vr.chunks, send = vr.send;
  vr.rec = null; vr.stream = null;
  $("#chat").classList.remove("recording");
  syncSend();
  if (!send || secs < 0.7) return;
  await sendMedia("voice", new Blob(chunks, { type }), type.indexOf("mp4") > -1 ? "m4a" : "webm", type, Math.round(secs));
}
$("#chatRecX").onclick = () => voiceStop(false);

// ----- playing voice notes, opening photos, emoji reactions -----
function playVoice(btn) {
  const src = btn.dataset.src;
  if (!src) return;
  if (vAud && vSrc === src) { vAud.paused ? vAud.play() : vAud.pause(); return; }
  if (vAud) vAud.pause();
  $$(".vplay.on").forEach((b) => b.classList.remove("on"));
  vAud = new Audio(src); vSrc = src;
  const el = () => $(`.vplay[data-src="${CSS.escape(src)}"]`);
  vAud.onplay = () => { const b = el(); if (b) b.classList.add("on"); };
  vAud.onpause = () => { const b = el(); if (b) b.classList.remove("on"); };
  vAud.ontimeupdate = () => { const b = el(); if (b && vAud.duration) b.parentElement.querySelector(".vbar i").style.width = (vAud.currentTime / vAud.duration * 100) + "%"; };
  vAud.onended = () => { const b = el(); if (b) { b.classList.remove("on"); b.parentElement.querySelector(".vbar i").style.width = "0"; } };
  vAud.play().catch(() => toast("Couldn't play that voice note."));
}
async function reactTo(mid, emoji) {
  if (!mid || !sb) return;
  const me = meId(), cur = ((chat.reacts.get(mid) || []).find((r) => r.user_id === me) || {}).emoji;
  setReact(mid, me, cur === emoji ? null : emoji);
  renderChat();
  const r = await sb.rpc("react_message", { p_msg: mid, p_emoji: emoji });
  if (r.error) { setReact(mid, me, cur || null); renderChat(); toast(/does not exist|schema cache|could not find/i.test(r.error.message || "") ? "Run mixo_update.sql in Supabase first." : inboxErr(r.error)); }
}
async function deleteMsg(mid) {
  const m = chat.msgs.find((x) => x.id === mid);
  if (!m || m.sender_id !== meId()) return;
  if (!(await confirmBox("Delete message?", "It's removed for everyone. They won't be told.", "Delete"))) return;
  chat.msgs = chat.msgs.filter((x) => x.id !== mid);
  renderChat();
  const r = await sb.rpc("delete_message", { p_msg: mid });
  if (r.error) {
    chat.msgs.push(m); chat.msgs.sort((a, b) => new Date(a.created_at) - new Date(b.created_at)); renderChat();
    return toast(/does not exist|schema cache|could not find/i.test(r.error.message || "") ? "Run mixo_delete_message.sql in Supabase first." : inboxErr(r.error));
  }
  if (m.media_url) sb.storage.from("chat").remove([m.media_url]);
  refreshInbox();
}
function setReply(mid) {
  const m = chat.msgs.find((x) => x.id === mid); if (!m) return;
  const mineMsg = m.sender_id === meId();
  chat.replyTo = { id: mid, kind: mineMsg ? "a" : "b", snip: snipOf(m) };
  $("#chatReplyWho").textContent = "Replying to " + (mineMsg ? "yourself" : ((chat.user && (chat.user.display_name || chat.user.username)) || "them"));
  $("#chatReplyTxt").textContent = chat.replyTo.snip;
  $("#chatReplyCtx").classList.remove("hidden");
  $("#chatInput").focus();
}
function clearReply() { chat.replyTo = null; $("#chatReplyCtx").classList.add("hidden"); }
$("#chatReplyX").onclick = clearReply;
function hideReactBar() { $("#reactBar").classList.add("hidden"); }
function showReactBar(bw) {
  rxFor = bw.dataset.m;
  const bar = $("#reactBar");
  bar.innerHTML = REACTS.map((e) => `<button type="button" data-e="${e}">${e}</button>`).join("")
    + `<button type="button" class="rrep" data-rep="1" aria-label="Reply">${icon("cmreply")}</button>`
    + (bw.classList.contains("me") ? `<button type="button" class="rdel" data-del="1" aria-label="Delete for everyone">${icon("trash")}</button>` : "");
  bar.classList.remove("hidden");
  const r = bw.getBoundingClientRect(), w = bar.offsetWidth;
  bar.style.left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8) + "px";
  bar.style.top = Math.max(80, r.top - 58) + "px";
  if (navigator.vibrate) navigator.vibrate(10);
}
const chatBody = $("#chatBody");
chatBody.addEventListener("pointerdown", (e) => {
  const bw = e.target.closest(".bw");
  if (!bw || e.target.closest(".rxc") || e.target.closest(".vplay")) return;
  clearTimeout(lpTimer);
  lpTimer = setTimeout(() => showReactBar(bw), 380);
});
["pointerup", "pointermove", "pointercancel", "scroll"].forEach((ev) => chatBody.addEventListener(ev, () => clearTimeout(lpTimer), true));
chatBody.addEventListener("contextmenu", (e) => e.preventDefault());
// swipe a message to the right to reply: the bubble follows your finger, let go past the mark to reply
let swp = null;
chatBody.addEventListener("touchstart", (e) => { const bw = e.target.closest(".bw"); swp = bw && e.touches.length === 1 ? { bw, x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, on: false, buzz: false } : null; }, { passive: true });
chatBody.addEventListener("touchmove", (e) => {
  if (!swp) return;
  const dx = e.touches[0].clientX - swp.x, dy = Math.abs(e.touches[0].clientY - swp.y);
  if (!swp.on) {
    if (dy > 14 && dy > Math.abs(dx)) { swp = null; return; }
    if (dx < 10) return;
    swp.on = true; clearTimeout(lpTimer); swp.bw.classList.remove("swb");
  }
  swp.dx = Math.max(0, dx);
  swp.bw.style.transform = "translateX(" + Math.min(swp.dx * 0.7, 96) + "px)";
  if (swp.dx >= 70 && !swp.buzz) { swp.buzz = true; if (navigator.vibrate) navigator.vibrate(8); }
}, { passive: true });
function swpEnd() {
  if (!swp) return;
  const s = swp; swp = null;
  if (!s.on) return;
  s.bw.classList.add("swb"); s.bw.style.transform = "";
  setTimeout(() => s.bw.classList.remove("swb"), 260);
  if (s.dx >= 70) setReply(s.bw.dataset.m);
}
chatBody.addEventListener("touchend", swpEnd, { passive: true });
chatBody.addEventListener("touchcancel", swpEnd, { passive: true });
chatBody.addEventListener("dblclick", (e) => { const bw = e.target.closest(".bw"); if (bw) reactTo(bw.dataset.m, "❤️"); });
chatBody.addEventListener("click", (e) => {
  const bq = e.target.closest(".bq.st");
  if (bq) return openStoryRef(bq.dataset.story, bq.dataset.su);
  const v = e.target.closest(".vplay");
  if (v) return playVoice(v);
  const chip = e.target.closest(".rxc");
  if (chip) return reactTo(chip.closest(".bw").dataset.m, chip.dataset.e);
  const img = e.target.closest("img[data-full]");
  if (img) { $("#lbVid").classList.add("hidden"); $("#lbImg").classList.remove("hidden"); $("#lbImg").src = img.src; $("#lightbox").classList.remove("hidden"); }
});
$("#lightbox").onclick = (e) => {
  if (e.target.id === "lbVid") return;
  const v = $("#lbVid"); v.pause(); v.removeAttribute("src");
  $("#lightbox").classList.add("hidden");
};
$("#reactBar").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  hideReactBar();
  if (b.dataset.del) return deleteMsg(rxFor);
  if (b.dataset.rep) return setReply(rxFor);
  reactTo(rxFor, b.dataset.e);
});
document.addEventListener("pointerdown", (e) => { if (!e.target.closest("#reactBar")) hideReactBar(); }, true);

// ============ VOICE CALLS: WebRTC audio, signalling saved in the database ============
// To make calls also connect on mobile data, paste your free TURN servers here
// (metered.ca -> TURN Server -> Add Credential -> Show ICE Servers Array).
const TURN_SERVERS = [];
const ICE = { iceServers: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }].concat(TURN_SERVERS) };
const call = { id: null, peer: null, pc: null, stream: null, role: "", state: "idle", t0: 0, tick: 0, ring: 0, queue: [], seen: new Set() };
const callAudio = $("#callAudio");

function callShow(mode, peerId, info) {
  const p = inbox.profiles.get(peerId) || {};
  callCard(info || null);
  $("#clSkip").classList.toggle("hidden", !(mode === "out" && info && info.connect));
  setAv($("#clAv"), p.avatar_url, p.username);
  $("#clName").textContent = p.display_name || p.username || "User";
  $("#callUI").dataset.mode = mode;
  $("#callUI").classList.remove("hidden");
  cxRetrack();
}
const callStat = (t) => { $("#clStat").textContent = t; };
const callErr = (e) => (/calls|call_signals|schema cache/i.test((e && e.message) || "") ? "Run mixo_calls.sql in Supabase first." : "Couldn't start the call.");
const sendSignal = (kind, data) => sb.from("call_signals").insert({ call_id: call.id, kind, data });
const micOpts = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } };

function callCleanup() {
  const prevState = call.state, prevPeer = call.peer, prevCallId = call.id, prevMs = call.t0 ? Date.now() - call.t0 : 0;
  agoraLeave();
  clearTimeout(call.ring);
  clearInterval(call.tick);
  if (call.pc) { try { call.pc.close(); } catch (e) {} }
  if (call.stream) call.stream.getTracks().forEach((t) => t.stop());
  callAudio.srcObject = null;
  Object.assign(call, { silent: false, id: null, peer: null, pc: null, stream: null, role: "", state: "idle", queue: [], seen: new Set() });
  $("#callUI").classList.add("hidden");
  $("#clMute").classList.remove("on");
  cxRetrack();
  cxAfterCall(prevState);
  if (prevState === "live" && prevPeer && prevMs > 8000) setTimeout(() => { try { rateOpen(prevPeer, prevCallId); } catch (e) {} }, 500);
}
async function callEnd(status) {
  const id = call.id;
  callCleanup();
  if (id && sb) await sb.from("calls").update({ status, ended_at: new Date().toISOString() }).eq("id", id);
}

function callLive() {
  if (call.state === "live") return;
  clearTimeout(call.ring);
  call.state = "live";
  call.t0 = Date.now();
  if (call.silent) { call.silent = false; $("#callUI").classList.remove("hidden"); }
  $("#callUI").dataset.mode = "live";
  call.tick = setInterval(() => callStat(fmtDur((Date.now() - call.t0) / 1000)), 500);
}
function makePc() {
  const pc = new RTCPeerConnection(ICE);
  call.pc = pc;
  call.stream.getTracks().forEach((t) => pc.addTrack(t, call.stream));
  pc.onicecandidate = (e) => { if (e.candidate) sendSignal("ice", e.candidate.toJSON()); };
  pc.ontrack = (e) => { callAudio.srcObject = e.streams[0]; callAudio.play().catch(() => {}); };
  pc.onconnectionstatechange = () => {
    if (call.pc !== pc) return;
    if (pc.connectionState === "connected") callLive();
    else if (pc.connectionState === "failed") { toast("The call couldn't connect. Mobile networks may need a TURN server."); callEnd("ended"); }
    else if (pc.connectionState === "disconnected") setTimeout(() => { if (call.pc === pc && pc.connectionState === "disconnected") callEnd("ended"); }, 6000);
  };
}
async function applySignal(s) {
  if (!call.pc || call.seen.has(s.id) || s.sender_id === meId()) return;
  call.seen.add(s.id);
  try {
    if (s.kind === "ice") {
      if (call.pc.remoteDescription) await call.pc.addIceCandidate(s.data); else call.queue.push(s.data);
    } else {
      await call.pc.setRemoteDescription(s.data);
      for (const c of call.queue.splice(0)) await call.pc.addIceCandidate(c);
    }
  } catch (e) {}
}

async function startCall() {
  if (!sb || !MIXO.user) return;
  if (call.state !== "idle") return toast("You're already in a call.");
  const c = chat.conv;
  if (!c || c.status !== "accepted") return toast("You can call once your message request is accepted.");
  if (!online.has(chat.uid)) return toast("They're offline right now.");
  if (!window.RTCPeerConnection || !navigator.mediaDevices) return toast("Calls aren't supported in this browser.");
  const peer = chat.uid;
  call.state = "starting";
  try { await callMic(); }
  catch (e) { call.state = "idle"; return toast("Allow the microphone to make calls."); }
  const ins = await sb.from("calls").insert({ callee_id: peer }).select().single();
  if (ins.error) { callCleanup(); return toast(callErr(ins.error)); }
  call.id = ins.data.id;
  call.peer = peer;
  call.role = "caller";
  call.state = "ringing";
  callShow("out", peer);
  callStat("Calling...");
  try { await callOffer(); } catch (e) { toast("Couldn't start the call."); return callEnd("ended"); }
  call.ring = setTimeout(() => { if (call.state === "ringing") { toast("No answer."); callEnd("missed"); } }, 45000);
}

async function onCallInsert(p) {
  const row = p.new;
  if (!row || row.callee_id !== meId() || row.status !== "ringing") return;
  if (cpGet(row.caller_id).c) return;   // calls muted for this person
  if (Date.now() - new Date(row.created_at).getTime() > 45000) return;
  if (call.state !== "idle") { sb.from("calls").update({ status: "busy" }).eq("id", row.id); return; }
  call.state = "incoming";
  call.id = row.id;
  call.peer = row.caller_id;
  call.role = "callee";
  let info = null;
  {
    let r = await sb.from("profiles").select("id,username,display_name,avatar_url,connect_card,premium_until").eq("id", row.caller_id).maybeSingle();
    if (r.error) r = await sb.from("profiles").select("id,username,display_name,avatar_url").eq("id", row.caller_id).maybeSingle();
    if (r.data) {
      inbox.profiles.set(r.data.id, Object.assign({}, inbox.profiles.get(r.data.id) || {}, r.data));
      if (r.data.connect_card) { const c = cardOf(r.data); info = { frame: c.frame, prem: isPrem(r.data), int: c.int, intro: c.intro }; }
      else if (isPrem(r.data)) info = { frame: "neon", prem: true, int: [], intro: "" };
    }
  }
  if (call.id !== row.id) return;
  callShow("in", row.caller_id, info);
  if (info) sb.rpc("record_card_view", { p_owner: row.caller_id });
  callStat("Incoming voice call");
  if (navigator.vibrate) navigator.vibrate([300, 200, 300, 200, 300]);
  call.ring = setTimeout(() => { if (call.state === "incoming") callCleanup(); }, 45000);
}
function onCallUpdate(p) {
  const row = p.new;
  if (!row || row.id !== call.id) return;
  if (["declined", "busy", "ended", "missed"].includes(row.status)) {
    const live = call.state === "live";
    const auto = CX && CX.state === "calling";
    if (row.status === "declined") { if (!auto) toast("Call declined."); }
    else if (row.status === "busy") { if (!auto) toast("They're on another call."); }
    else if (row.status === "ended" && live) toast("Call ended.");
    callCleanup();
  } else if (row.status === "active" && call.role === "caller" && call.state !== "live") callStat("Connecting...");
}
function onSignal(p) {
  const s = p.new;
  if (s && s.call_id === call.id) applySignal(s);
}

$("#clAccept").onclick = async () => {
  if (call.state !== "incoming") return;
  clearTimeout(call.ring);
  call.state = "answering";
  try { await callMic(); }
  catch (e) { toast("Allow the microphone to answer."); return callEnd("declined"); }
  if (callProvider() === "agora") {
    try { await agoraJoin(); } catch (e) { toast("Couldn't answer the call."); return callEnd("ended"); }
    await sb.from("calls").update({ status: "active", answered_at: new Date().toISOString() }).eq("id", call.id);
    call.state = "connecting";
    $("#callUI").dataset.mode = "live";
    callStat("Connecting...");
    return;
  }
  makePc();
  const sigs = await sb.from("call_signals").select("*").eq("call_id", call.id).order("id");
  const rows = sigs.data || [];
  const offer = rows.find((s) => s.kind === "offer");
  if (!offer) { toast("The call ended."); return callCleanup(); }
  await applySignal(offer);
  for (const s of rows) if (s.kind === "ice") await applySignal(s);
  try {
    const ans = await call.pc.createAnswer();
    await call.pc.setLocalDescription(ans);
    await sendSignal("answer", { type: ans.type, sdp: ans.sdp });
  } catch (e) { toast("Couldn't answer the call."); return callEnd("ended"); }
  await sb.from("calls").update({ status: "active", answered_at: new Date().toISOString() }).eq("id", call.id);
  call.state = "connecting";
  $("#callUI").dataset.mode = "live";
  callStat("Connecting...");
};
$("#clDecline").onclick = () => callEnd("declined");
$("#clHang").onclick = () => { CX.next = false; callEnd(call.state === "ringing" ? "missed" : "ended"); };
$("#clMute").onclick = () => {
  if (!call.stream && !ag.track) return;
  const on = $("#clMute").classList.toggle("on");
  if (ag.track) ag.track.setEnabled(!on);
  if (call.stream) call.stream.getAudioTracks().forEach((t) => { t.enabled = !on; });
};

// ----- header buttons -----
$("#chatBack").onclick = closeChat;
$("#chatCall").onclick = startCall;
$("#chatWho").onclick = () => {
  const p = chat.user;
  if (!p) return;
  closeChat();
  openCreator({ uid: p.id, user: p.username, name: p.display_name || p.username, avatar: p.avatar_url,
    bio: p.bio || "", country: p.country || "", profile: { following: 0, followers: 0, likes: 0 } });
};
async function answerReq(ok) {
  if (!chat.conv) return;
  const id = chat.conv.id;
  const r = await sb.rpc("respond_request", { p_conv: id, p_accept: ok });
  if (r.error) return toast(inboxErr(r.error));
  await refreshInbox();
  if (ok) { loadChatMsgs(); }
  else { closeChat(); }
}
$("#chatAccept").onclick = () => answerReq(true);
$("#chatReject").onclick = () => answerReq(false);

// keep the input above the phone keyboard
function fitChat() {
  const vv = window.visualViewport;
  if (!vv || !chat.open) return;
  const c = $("#chat");
  c.style.height = vv.height + "px";
  c.style.top = vv.offsetTop + "px";
  chatBody.scrollTop = chatBody.scrollHeight;
}
if (window.visualViewport) { visualViewport.addEventListener("resize", fitChat); visualViewport.addEventListener("scroll", fitChat); }

// Message button on someone's profile
$("#cMsg").onclick = () => {
  const uid = $("#cFollow").dataset.uid;
  if (!MIXO.user || !uid) return toast("Log in with a real account to send messages.");
  const country = $("#cCountry").textContent;
  openChat({ id: uid, username: $("#cUser").textContent.replace("@", ""), display_name: $("#cName").textContent,
    avatar_url: ($("#cAvatar img") || {}).src || "", bio: $("#cBio").textContent, country: country === "Not set" ? "" : country });
};

// ----- instant delivery (Supabase Realtime), plus the green "online" dot -----
async function onMsgEvent(p) {
  if (p.eventType === "DELETE") {   // the other person deleted a message: it just disappears, no notice
    const id = p.old && p.old.id;
    if (id && chat.msgs.some((x) => x.id === id)) { chat.msgs = chat.msgs.filter((x) => x.id !== id); renderChat(); }
    refreshInboxSoon();
    return;
  }
  const m = p.new;
  if (!m || !m.id) return;
  if (p.eventType === "UPDATE") {
    const x = chat.msgs.find((q) => q.id === m.id);
    if (x) { x.read_at = m.read_at; renderChat(); }
    return;
  }
  if (p.eventType !== "INSERT") return;
  if (chat.open) {
    if (!chat.conv && m.sender_id === chat.uid) {
      await refreshInbox();
      chat.conv = inbox.convs.find((c) => c.id === m.conversation_id) || chat.conv;
    }
    if (chat.conv && m.conversation_id === chat.conv.id) {
      await signMedia([m]);
      addMsg(m);
      if (m.sender_id !== meId()) markRead();
    }
  }
  refreshInboxSoon();
}
function onReactEvent(p) {
  const row = p.eventType === "DELETE" ? p.old : p.new;
  if (!row || !row.message_id || !chat.open || !chat.msgs.some((m) => m.id === row.message_id)) return;
  setReact(row.message_id, row.user_id, p.eventType === "DELETE" ? null : row.emoji);
  renderChat();
}
function startInbox() {
  if (!sb || !MIXO.user || rtChannel) return;
  actLoad();
  refreshActivity();
  clearInterval(ACT.timer);
  ACT.timer = setInterval(() => { if (!document.hidden) refreshActivity(); }, 45000);
  refreshInbox();
  cxWatch();   // if "Notify me" is on, keep listening for people coming online
  rtChannel = sb.channel("inbox-" + meId())
    .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, onMsgEvent)
    .on("postgres_changes", { event: "*", schema: "public", table: "conversations" }, refreshInboxSoon)
    .on("postgres_changes", { event: "*", schema: "public", table: "message_reactions" }, onReactEvent)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "story_likes" }, (p) => { if (p.new && p.new.user_id !== meId()) { refreshActivity(); toast("Someone liked your story"); } })
    .subscribe((s) => { rtOK = s === "SUBSCRIBED"; });
  presCh = sb.channel("mixo-online", { config: { presence: { key: meId() } } });
  presCh.on("broadcast", { event: "mod" }, (m) => onMod(m.payload))
      .on("presence", { event: "join" }, (j) => { if (R && R.isHost) { const bl = BL(); (j.newPresences || []).forEach((p) => { if (p.id && bl.has(p.id)) sendMod("block", p.id, true); }); } })
      .on("presence", { event: "sync" }, () => { online = new Set(Object.keys(presCh.presenceState())); paintOnline(); if (typeof cxRenderRecent === "function") cxRenderRecent(); })
    .subscribe(async (s) => { if (s === "SUBSCRIBED") await presCh.track({ at: Date.now() }); });
  callCh = sb.channel("calls-" + meId())
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "calls" }, onCallInsert)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "calls" }, onCallUpdate)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "call_signals" }, onSignal)
    .subscribe();
  pollTimer = setInterval(() => {
    if (rtOK || document.hidden) return;
    refreshInbox();
    if (chat.open) loadChatMsgs();
  }, 8000);
}
function stopInbox() {
  connectLeave();
  cxCloseCh();
  ACT.local = []; ACT.remote = []; clearInterval(ACT.timer);
  if (call.state !== "idle") callEnd("ended");
  if (sb) { if (rtChannel) sb.removeChannel(rtChannel); if (presCh) sb.removeChannel(presCh); if (callCh) sb.removeChannel(callCh); }
  rtChannel = null; presCh = null; callCh = null; rtOK = false; online = new Set();
  clearInterval(pollTimer);
  inbox.convs = []; inbox.unread = new Map(); inbox.loaded = false; inbox.error = ""; inbox.tab = "msg";
  closeChat();
  renderInbox();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !MIXO.user) return;
  refreshInbox();
  if (chat.open) loadChatMsgs();
});
renderInbox();

// ============ SAFETY: block, report, privacy settings, delete account ============
const safeErr = (e) => {
  const m = (e && e.message) || "";
  return /does not exist|schema cache|could not find|dm_privacy|block_user|report_content|delete_my_account|"blocks"/i.test(m)
    ? "Run mixo_safety.sql in Supabase first." : /slow down/i.test(m) ? "Slow down a little." : niceError(m);
};
const isBlocked = (uid) => social.blocked.has(uid);
function postMore(p) {
  if (!p) return;
  if (MIXO.user && p.uid === MIXO.user.id) deletePost(p.id);
  else openActions({ uid: p.uid, user: p.user, postId: p.id });
}

// ----- the ... menu: report / block -----
let actCtx = null;
function openActions(ctx) {
  if (!MIXO.user || !sb) return toast("Log in with a real account first.");
  if (!ctx || !ctx.uid) return toast("Not available in the preview.");
  if (ctx.uid === meId()) return;
  actCtx = ctx;
  const user = ctx.user || "user", blocked = isBlocked(ctx.uid);
  $("#actTitle").textContent = "@" + user;
  $("#actBody").innerHTML =
    (ctx.postId ? `<button type="button" class="opt" data-a="rpost">${icon("flag")}Report this post</button>` : "") +
    `<button type="button" class="opt" data-a="ruser">${icon("flag")}Report @${esc(user)}</button>` +
    `<button type="button" class="opt danger" data-a="block">${icon("block")}${blocked ? "Unblock" : "Block"} @${esc(user)}</button>` +
    `<button type="button" class="opt" data-a="x">Cancel</button>`;
  $("#actSheet").classList.remove("hidden");
}
$("#actSheet").addEventListener("click", (e) => {
  const s = $("#actSheet");
  if (e.target === s) return s.classList.add("hidden");
  const b = e.target.closest("[data-a]");
  if (!b) return;
  s.classList.add("hidden");
  const c = actCtx;
  if (!c) return;
  const a = b.dataset.a, user = c.user || "user";
  if (a === "rpost") openReport({ uid: c.uid, user, type: "post", id: String(c.postId) });
  else if (a === "ruser") openReport({ uid: c.uid, user, type: "user", id: c.uid });
  else if (a === "block") isBlocked(c.uid) ? unblockUser(c.uid, user) : blockUserFlow(c.uid, user);
});
$("#cMore").onclick = () => openActions({ uid: $("#cFollow").dataset.uid, user: $("#cUser").textContent.replace("@", "") });

async function blockUserFlow(uid, user) {
  const ok = await confirmBox("Block @" + user + "?", "They can't message or follow you, and you won't see their posts. They aren't told.", "Block");
  if (!ok) return;
  const r = await sb.rpc("block_user", { p_user: uid });
  if (r.error) return toast(safeErr(r.error));
  MEM.clear(); STATS.clear();
  social.blocked.add(uid);
  social.following.delete(uid);
  videos = videos.filter((v) => v.uid !== uid);
  $$(".clip[data-id], .pc[data-id], .pt[data-id]").forEach((el) => {
    const p = postCache.get(el.dataset.id);
    if (p && p.uid === uid) el.remove();
  });
  if (chat.open && chat.uid === uid) closeChat();
  if ($("#creator").classList.contains("on") && $("#cFollow").dataset.uid === uid) go(state.prev && state.prev !== "creator" ? state.prev : "home");
  if (!$$("#feed .clip").length) $("#feed").innerHTML = emptyFeed("No posts yet.<br>Tap + to post the first one.");
  refreshInbox();
  toast("Blocked @" + user);
}
async function unblockUser(uid, user) {
  MEM.clear();
  const r = await sb.rpc("unblock_user", { p_user: uid });
  if (r.error) return toast(safeErr(r.error));
  social.blocked.delete(uid);
  toast("Unblocked @" + user);
  refreshInbox();
  renderFeed();
}

// ----- report -----
const REASONS = ["Spam", "Harassment or bullying", "Nudity or sexual content", "Violence or hate", "Scam or fake account", "Something else"];
let rep = null, repReason = "";
function openReport(ctx) {
  rep = ctx; repReason = "";
  $("#repWho").textContent = ctx.type === "post" ? "Report a post by @" + ctx.user : "Report @" + ctx.user;
  $("#repReasons").innerHTML = REASONS.map((r) => `<button type="button" data-r="${esc(r)}">${esc(r)}</button>`).join("");
  $("#repDetails").value = "";
  $("#repMsg").textContent = "";
  $("#reportSheet").classList.remove("hidden");
}
$("#repReasons").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  repReason = b.dataset.r;
  $$("#repReasons button").forEach((x) => x.classList.toggle("on", x === b));
});
$("#repCancel").onclick = () => $("#reportSheet").classList.add("hidden");
$("#reportSheet").addEventListener("click", (e) => { if (e.target.id === "reportSheet") $("#reportSheet").classList.add("hidden"); });
$("#repSend").onclick = async () => {
  if (!rep) return;
  if (!repReason) { $("#repMsg").textContent = "Pick a reason."; return; }
  $("#repMsg").textContent = "Sending...";
  const r = await sb.rpc("report_content", { p_user: rep.uid, p_type: rep.type, p_id: rep.id, p_reason: repReason, p_details: $("#repDetails").value.trim() });
  if (r.error) { $("#repMsg").textContent = safeErr(r.error); return; }
  $("#reportSheet").classList.add("hidden");
  toast("Thanks. We'll review your report.");
};

// ----- settings: blocked list, log out, delete account -----
$("#setBtn").onclick = () => {
  if (!MIXO.user) return toast("Log in with a real account first.");
  $("#setSheet").classList.remove("hidden");
};
$("#setClose").onclick = () => $("#setSheet").classList.add("hidden");
$("#setSheet").addEventListener("click", (e) => { if (e.target.id === "setSheet") $("#setSheet").classList.add("hidden"); });

$("#setBlocked").onclick = async () => {
  $("#setSheet").classList.add("hidden");
  const body = $("#blkBody");
  body.innerHTML = '<p class="hint"><i class="mx-spin"></i></p>';
  $("#blkSheet").classList.remove("hidden");
  const r = await sb.from("blocks").select("blocked_id").eq("blocker_id", meId());
  if (r.error) { body.innerHTML = `<p class="hint">${esc(safeErr(r.error))}</p>`; return; }
  const ids = r.data.map((x) => x.blocked_id);
  if (!ids.length) { body.innerHTML = '<p class="hint">You haven\'t blocked anyone.</p>'; return; }
  const pr = await sb.from("profiles").select("id,username,display_name,avatar_url").in("id", ids);
  const list = pr.data || [];
  body.innerHTML = list.map((p) => `<div class="lrow"><div class="lav"></div><div class="ltx"><b>${esc(p.display_name || p.username)}</b><span>@${esc(p.username)}</span></div><button type="button" class="pbtn line" data-u="${esc(p.id)}" data-n="${esc(p.username)}">Unblock</button></div>`).join("");
  $$("#blkBody .lav").forEach((el, i) => setAv(el, list[i].avatar_url, list[i].username));
};
$("#blkBody").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-u]");
  if (!b) return;
  await unblockUser(b.dataset.u, b.dataset.n);
  if (!isBlocked(b.dataset.u)) {
    b.closest(".lrow").remove();
    if (!$("#blkBody .lrow")) $("#blkBody").innerHTML = '<p class="hint">You haven\'t blocked anyone.</p>';
  }
});
$("#blkSheet").addEventListener("click", (e) => { if (e.target.id === "blkSheet") $("#blkSheet").classList.add("hidden"); });

$("#setDelete").onclick = async () => {
  $("#setSheet").classList.add("hidden");
  if (!(await confirmBox("Delete account?", "Your profile, posts, comments, messages and followers are deleted for good. This can't be undone.", "Delete"))) return;
  if (!(await confirmBox("Really delete?", "Last chance. Everything will be gone.", "Yes, delete"))) return;
  toast("Deleting...");
  try { // remove my uploaded videos and pictures first
    for (const bucket of ["videos", "avatars", "chat"]) {
      const ls = await sb.storage.from(bucket).list(meId(), { limit: 1000 });
      if (ls.data && ls.data.length) await sb.storage.from(bucket).remove(ls.data.map((f) => meId() + "/" + f.name));
    }
  } catch (e) {}
  const r = await sb.rpc("delete_my_account");
  if (r.error) return toast(safeErr(r.error));
  await $("#logoutBtn").onclick();
  toast("Your account was deleted.");
};


// ============ SHARE ============
async function sharePost(id) {
  const p = postCache.get(String(id)) || {};
  const url = location.href.split("#")[0] + "#post=" + encodeURIComponent(id);
  try {
    if (navigator.share) { await navigator.share({ title: "MIXO", text: p.text || "Watch this on MIXO", url }); return; }
  } catch (e) { if (e && e.name === "AbortError") return; }
  copyLink(url);
}
async function copyLink(url) {
  try { await navigator.clipboard.writeText(url); toast("Link copied"); return; } catch (e) {}
  const t = document.createElement("textarea");
  t.value = url; t.readOnly = true; t.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  document.body.appendChild(t); t.focus(); t.select(); t.setSelectionRange(0, url.length);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch (e) {}
  t.remove();
  toast(ok ? "Link copied" : "Couldn't copy the link.");
}
function openFromHash() {
  const m = location.hash.match(/^#post=(.+)$/);
  if (!m || !MIXO.user) return;
  history.replaceState(null, "", location.href.split("#")[0]);
  openPostView(decodeURIComponent(m[1]));
}

// ============ STORIES (status, last 24 hours) ============
let stPend = null;   // sound waiting to go on the next story you pick
const ST = { groups: [], gi: 0, i: 0, raf: 0, t0: 0, dur: 5000, pAt: 0, liked: new Set() };
const stSeen = () => { try { return JSON.parse(localStorage.getItem("mixoSeen") || "{}"); } catch (e) { return {}; } };
function stFlash(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2400); }
async function loadStories() {
  const bar = $("#stBar");
  if (!sb || !MIXO.user) { ST.groups = []; bar.innerHTML = ""; paintStoryRings(); return; }
  const since = new Date(Date.now() - 864e5).toISOString();
  const SCOLS = "id,user_id,media_url,kind,caption,created_at,profiles!user_id(username,display_name,avatar_url)";
  let r = await sb.from("stories").select(SCOLS + ",sound_url,sound_vol,video_vol").gte("created_at", since).order("created_at", { ascending: true });
  if (r.error) r = await sb.from("stories").select(SCOLS).gte("created_at", since).order("created_at", { ascending: true });
  const rows = r.error ? [] : r.data.filter((s) => !social.blocked.has(s.user_id));
  const by = new Map();
  rows.forEach((s) => {
    const p = (Array.isArray(s.profiles) ? s.profiles[0] : s.profiles) || {};
    let g = by.get(s.user_id);
    if (!g) by.set(s.user_id, (g = { uid: s.user_id, user: p.username || "user", avatar: p.avatar_url, items: [] }));
    g.items.push(s);
  });
  const me = MIXO.user.id, last = (g) => new Date(g.items[g.items.length - 1].created_at);
  ST.groups = [...by.values()].sort((a, b) => (b.uid === me) - (a.uid === me) || (social.following.has(b.uid) - social.following.has(a.uid)) || (last(b) - last(a)));
  const seen = stSeen(), pr = MIXO.profile || {};
  const ring = (g) => (g.items.some((s) => !seen[s.id]) ? "new" : "old");
  const mine = ST.groups.findIndex((g) => g.uid === me);
  let h = `<div class="stb" data-i="${mine}"><div class="sr ${mine >= 0 ? ring(ST.groups[mine]) : "none"}"><div class="sa" data-uid="${esc(me)}" data-av="${esc(pr.avatar_url || "")}"></div><button type="button" class="stplus" data-add="1" aria-label="Add story">+</button></div></div>`;
  ST.groups.forEach((g, i) => { if (g.uid !== me) h += `<div class="stb" data-i="${i}" aria-label="Story"><div class="sr ${ring(g)}"><div class="sa" data-uid="${esc(g.uid)}" data-av="${esc(g.avatar || "")}"></div></div></div>`; });
  keep(bar, h, () => $$(".sa", bar).forEach((el) => { const g = ST.groups.find((x) => x.uid === el.dataset.uid); if (g) setAv(el, g.avatar, g.user); else setAv(el, pr.avatar_url, pr.username || "M"); }));
  paintStoryRings();
  try {
    const lk = await sb.from("story_likes").select("story_id").eq("user_id", me);
    ST.liked = new Set(lk.error ? [] : (lk.data || []).map((x) => String(x.story_id)));
  } catch (e) { ST.liked = new Set(); }
  if (!$("#stView").classList.contains("hidden")) stPaintLike();
  try {
    if (!lowData()) {   // header only (a few KB), never the whole story video
      ST.warm = ST.warm || []; ST.warmed = ST.warmed || new Set();
      ST.groups.slice(0, 2).forEach((g) => { const s = g.items.find((x) => x.kind === "video"); if (s && !ST.warmed.has(s.id || s.media_url)) { ST.warmed.add(s.id || s.media_url); const p = document.createElement("video"); p.preload = "metadata"; p.muted = true; p.src = s.media_url; ST.warm.push(p); } });
      ST.warm = ST.warm.slice(-2);
      ST.imgw = ST.imgw || new Set(); ST.imgk = ST.imgk || [];
      ST.groups.slice(0, 4).forEach((g) => { const sd = stSeen(), s = g.items.find((x) => x.kind !== "video" && !sd[x.id]) || g.items.find((x) => x.kind !== "video"); if (s && !ST.imgw.has(s.media_url)) { ST.imgw.add(s.media_url); const im = new Image(); im.src = s.media_url; ST.imgk.push(im); ST.imgk = ST.imgk.slice(-6); } });
    }
  } catch (e) {}
}

// story ring around the profile picture (own profile + other people's profiles), like other apps
function paintStoryRings() {
  const seen = stSeen();
  const set = (el, uid) => {
    if (!el) return;
    el.classList.remove("hasst", "new", "old"); delete el.dataset.gi;
    const gi = uid ? ST.groups.findIndex((g) => g.uid === uid) : -1;
    if (gi < 0) return;
    el.classList.add("hasst", ST.groups[gi].items.some((s) => !seen[s.id]) ? "new" : "old");
    el.dataset.gi = gi;
  };
  set($("#pAvatar"), meId());
  set($("#cAvatar"), $("#cFollow").dataset.uid);
}
["#pAvatar", "#cAvatar"].forEach((sel) => $(sel).addEventListener("click", () => {
  const el = $(sel);
  if (el.classList.contains("hasst") && el.dataset.gi !== undefined) openStories(+el.dataset.gi);
}));
$("#stBar").addEventListener("click", (e) => {
  if (e.target.closest("[data-add]")) { stPend = null; return $("#stFile").click(); }
  const b = e.target.closest(".stb");
  if (!b) return;
  const i = +b.dataset.i;
  if (i >= 0) openStories(i); else { stPend = null; $("#stFile").click(); }
});
function openStories(gi) {
  const g = ST.groups[gi];
  if (!g) return;
  const seen = stSeen(), k = g.items.findIndex((s) => !seen[s.id]);
  ST.gi = gi; ST.i = k < 0 ? 0 : k;
  pauseAll();
  $("#stView").classList.remove("hidden");
  stShow();
}
function stMixOff() { $$("#stvMedia video").forEach((o) => { const m = mxGet(o, false); if (m) m.setSound(""); }); }
function stPreload() {
  const g = ST.groups[ST.gi]; if (!g) return;
  const n = g.items[ST.i + 1] || (ST.groups[ST.gi + 1] && ST.groups[ST.gi + 1].items[0]);
  if (!n) return;
  if (lowData()) return;
  if (n.kind === "video") { const p = document.createElement("video"); p.preload = "metadata"; p.src = n.media_url; ST.pre = p; }
  else { const im = new Image(); im.src = n.media_url; ST.pre = im; }
}
function stClose() {
  stMixOff();
  cancelAnimationFrame(ST.raf);
  ST.pAt = 0; $("#stvMsg").value = ""; $("#stvMsg").blur();
  $$("#stvMedia video").forEach((v) => v.pause());
  $("#stvMedia").innerHTML = "";
  $("#stView").classList.add("hidden");
  loadStories();
  if ($("#home").classList.contains("on") && MIXO.current) MIXO.current.play().catch(() => {});
}
function stShow() {
  cancelAnimationFrame(ST.raf);
  const g = ST.groups[ST.gi], s = g.items[ST.i];
  const seen = stSeen(); seen[s.id] = 1;
  try { localStorage.setItem("mixoSeen", JSON.stringify(seen)); } catch (e) {}
  $("#stvProg").innerHTML = g.items.map((_, n) => `<i class="${n < ST.i ? "done" : ""}"><b></b></i>`).join("");
  setAv($("#stvAv"), g.avatar, g.user);
  $("#stvName").textContent = "@" + g.user;
  $("#stvTime").textContent = ago(s.created_at);
  $("#stvDel").classList.toggle("hidden", g.uid !== MIXO.user.id);
  $("#stvCap").textContent = s.caption || "";
  ST.pAt = 0; $("#stvMsg").value = ""; stSyncSend();
  $("#stvBar").classList.toggle("hidden", g.uid === MIXO.user.id);   // you can't like or message your own story
  stPaintLike();
  stMixOff();
  const withSnd = s.kind === "video" && s.sound_url;
  const media = $("#stvMedia");
  media.innerHTML = "";
  if (s.kind === "video") {   // one video element is reused for every story, so the phone keeps allowing sound and starts faster
    const pv = ST.v || (ST.v = document.createElement("video"));
    pv.playsInline = true; pv.setAttribute("playsinline", ""); pv.setAttribute("webkit-playsinline", ""); pv.preload = "auto"; pv.loop = false;
    if (withSnd) pv.crossOrigin = "anonymous"; else pv.removeAttribute("crossorigin");
    pv.muted = false; pv.src = s.media_url;
    media.appendChild(pv);
  } else media.innerHTML = `<img src="${esc(s.media_url)}" alt="" decoding="async" fetchpriority="high">`;
  const v = $("#stvMedia video"), fill = $$("#stvProg i b")[ST.i], im = $("#stvMedia img");
  ST.ready = false;   // the bar does not move until the picture is shown / the video is really playing
  const begin = () => { if (ST.ready) return; ST.ready = true; ST.t0 = performance.now(); };
  if (im) { if (im.complete && im.naturalWidth) begin(); else { im.onload = begin; im.onerror = () => { stFlash("Couldn't open this story."); setTimeout(() => { if (!$("#stView").classList.contains("hidden") && $("#stvMedia img") === im) stNext(); }, 900); }; } }
  if (v && withSnd) { const m = mxGet(v); m.setVols(mxClamp(s.sound_vol), mxClamp(s.video_vol, 0)); m.setSound(s.sound_url); }
  stPreload();
  ST.t0 = performance.now();
  if (v) {
    v.onended = stNext;
    v.onplaying = begin;
    v.oncanplay = () => { if (!ST.pAt && v.paused) v.play().catch(() => {}); };
    v.onerror = () => { stFlash("Couldn't play this story."); setTimeout(() => { if (ST.v === v && !$("#stView").classList.contains("hidden")) stNext(); }, 900); };
    const go = () => v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
    go();
    setTimeout(() => { if (v.paused && !ST.pAt && v.readyState >= 2) go(); }, 700);
  }
  const tick = () => {
    if (ST.pAt || !ST.ready) { ST.raf = requestAnimationFrame(tick); return; }
    const p = v ? (v.duration ? v.currentTime / v.duration : 0) : (performance.now() - ST.t0) / ST.dur;
    fill.style.width = Math.min(100, p * 100) + "%";
    if (!v && p >= 1) return stNext();
    ST.raf = requestAnimationFrame(tick);
  };
  tick();
}
function stNext() {
  const g = ST.groups[ST.gi];
  if (ST.i < g.items.length - 1) ST.i++;
  else if (ST.gi < ST.groups.length - 1) { ST.gi++; ST.i = 0; }
  else return stClose();
  stShow();
}
function stPrev() {
  if (ST.i > 0) ST.i--;
  else if (ST.gi > 0) { ST.gi--; ST.i = 0; }
  stShow();
}
function stPause() { if (ST.pAt) return; ST.pAt = performance.now(); const v = $("#stvMedia video"); if (v) v.pause(); }
function stResume() { if (!ST.pAt) return; ST.t0 += performance.now() - ST.pAt; ST.pAt = 0; const v = $("#stvMedia video"); if (v) v.play().catch(() => {}); }
function stSyncSend() {}
async function stShare(g) {
  const url = location.href.split("#")[0] + "#u=" + encodeURIComponent(g.user);
  stPause();
  try {
    if (navigator.share) { await navigator.share({ title: "MIXO", text: "Check out @" + g.user + " on MIXO", url }); return; }
  } catch (e) { if (e && e.name === "AbortError") return; }
  finally { if (document.activeElement !== $("#stvMsg")) stResume(); }
  copyLink(url);
}
function stPaintLike() {
  const g = ST.groups[ST.gi], s = g && g.items[ST.i]; if (!s) return;
  const on = ST.liked.has(String(s.id));
  $("#stvLike").classList.toggle("on", on); $("#stvLike").setAttribute("aria-pressed", on);
}
// like: the poster gets an Activity notification. Nobody sees a like count anywhere.
$("#stvLike").onclick = async () => {
  const g = ST.groups[ST.gi], s = g && g.items[ST.i]; if (!s || g.uid === MIXO.user.id) return;
  const id = String(s.id), was = ST.liked.has(id), btn = $("#stvLike");
  if (was) ST.liked.delete(id); else { ST.liked.add(id); btn.classList.remove("pop"); void btn.offsetWidth; btn.classList.add("pop"); if (navigator.vibrate) navigator.vibrate(8); }
  stPaintLike();
  const r = was ? await sb.from("story_likes").delete().eq("story_id", s.id).eq("user_id", MIXO.user.id)
                : await sb.from("story_likes").insert({ story_id: s.id, user_id: MIXO.user.id });
  if (r.error && !/duplicate|23505/i.test(r.error.message || "")) {
    if (was) ST.liked.add(id); else ST.liked.delete(id);
    stPaintLike();
    stFlash(/does not exist|schema cache|could not find|story_likes/i.test(r.error.message || "") ? "Run mixo_story_likes.sql in Supabase first." : niceError(r.error.message));
  }
};
// message the poster about their story (goes to the normal Inbox chat)
$("#stvMsg").addEventListener("focus", stPause);
$("#stvMsg").addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== $("#stvMsg")) stResume(); }, 120));
$("#stvMsg").addEventListener("input", stSyncSend);
$("#stvBar").addEventListener("submit", async (e) => {
  e.preventDefault();
  const g = ST.groups[ST.gi], text = $("#stvMsg").value.trim();
  if (!g || g.uid === MIXO.user.id) return;
  if (!text) return stShare(g);
  $("#stvSend").disabled = true;
  const { error } = await sb.rpc("send_message", { p_to: g.uid, p_body: encQuote("s", "story:" + g.items[ST.i].id, text), p_kind: "text" });
  $("#stvSend").disabled = false;
  if (error) return stFlash(inboxErr(error));
  $("#stvMsg").value = ""; stSyncSend(); $("#stvMsg").blur();
  stFlash("Sent");
  refreshInboxSoon();
});
$("#stvAv").onclick = $("#stvName").onclick = () => { const g = ST.groups[ST.gi]; if (!g) return; const uid = g.uid; stClose(); openUserById(uid); };
const stHold = { t: 0, on: false };
["#stvPrev", "#stvNext"].forEach((sel) => {
  const el = $(sel);
  el.addEventListener("pointerdown", () => { stHold.on = false; clearTimeout(stHold.t); stHold.t = setTimeout(() => { stHold.on = true; stPause(); }, 200); });
  const up = () => { clearTimeout(stHold.t); if (stHold.on) { if (document.activeElement !== $("#stvMsg")) stResume(); setTimeout(() => { stHold.on = false; }, 80); } };
  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => el.addEventListener(ev, up));
  el.addEventListener("contextmenu", (e) => e.preventDefault());
});
$("#stvNext").onclick = () => { if (!stHold.on) stNext(); };
$("#stvPrev").onclick = () => { if (!stHold.on) stPrev(); };
$("#stvX").onclick = stClose;
$("#stvDel").onclick = async () => {
  const s = ST.groups[ST.gi].items[ST.i];
  cancelAnimationFrame(ST.raf);
  const v = $("#stvMedia video"); if (v) v.pause();
  const ok = await confirmBox("Delete this story?", "It will be removed for everyone.", "Delete");
  if (!ok) return stShow();
  const r = await sb.from("stories").delete().eq("id", s.id).select("id");
  if (r.error || !r.data || !r.data.length) stFlash("Couldn't delete the story.");
  else { const p = storagePath(s.media_url, s.kind === "video" ? "videos" : "avatars"); if (p) sb.storage.from(s.kind === "video" ? "videos" : "avatars").remove([p]); }
  stClose();
};
async function postStory(file) {
  if (!sb || !MIXO.user || !file) return;
  const isVid = /^video\//.test(file.type) || /\.(mp4|mov|webm|m4v)$/i.test(file.name || "");
  if (isVid && file.size > MAX_MB * 1048576) return stFlash("That video is over " + MAX_MB + " MB.");
  stFlash("Posting your story...");
  let bucket = "videos", path = "";
  try {
    let blob = file, ext = ((file.name || "").split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "") || "mp4", type = file.type || "video/mp4";
    if (!isVid) { blob = await compressImage(file, 1080, 0.85); bucket = "avatars"; ext = "jpg"; type = "image/jpeg"; }
    path = MIXO.user.id + "/story-" + Date.now() + "." + ext;
    const up = await sb.storage.from(bucket).upload(path, blob, { cacheControl: "31536000", contentType: type });
    if (up.error) throw up.error;
    const url = sb.storage.from(bucket).getPublicUrl(path).data.publicUrl;
    const srow = { user_id: MIXO.user.id, media_url: url, kind: isVid ? "video" : "image" };
    let ins, soundLost = false;
    if (isVid && file._sound) {
      ins = await sb.from("stories").insert(Object.assign({}, srow, { sound_url: file._sound.url, sound_name: file._sound.name, sound_vol: 1, video_vol: file._vv != null ? file._vv : 0 }));
      if (ins.error) { ins = await sb.from("stories").insert(srow); if (!ins.error) soundLost = true; }
    } else ins = await sb.from("stories").insert(srow);
    if (ins.error) { await sb.storage.from(bucket).remove([path]); throw ins.error; }
    stFlash(soundLost ? "Posted without the sound. Run mixo_story_sound.sql in Supabase." : "Story posted");
    loadStories();
  } catch (err) { stFlash(/stories/i.test(err.message || "") ? "Run mixo_stories_and_post_options.sql in Supabase first." : niceError(err.message)); }
}
$("#stFile").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f && stPend && /^video\//.test(f.type || "")) { f._sound = stPend; f._vv = 0; } stPend = null; if (f) { closeSound(); postStory(f); } };

// ============ VIEWS (footprints) ============
const viewedSet = new Set();
function paintViews(id) {
  const p = postCache.get(String(id));
  if (!p) return;
  $$(`[data-id="${id}"] .vwn`).forEach((el) => (el.textContent = fmt(p.views || 0)));
}
async function recordView(id) {
  id = String(id);
  if (!MIXO.user || !sb || viewedSet.has(id)) return;
  const p = postCache.get(id);
  if (!p || p.uid === MIXO.user.id) return;
  viewedSet.add(id);
  const r = await sb.rpc("record_view", { p_post: id });
  if (!r.error && r.data === true) { p.views = (p.views || 0) + 1; paintViews(id); }
}
if ("IntersectionObserver" in window) {
  const viewObs = new IntersectionObserver((es) => es.forEach((en) => {
    if (!en.isIntersecting) return;
    viewObs.unobserve(en.target);
    recordView(en.target.dataset.id);
  }), { threshold: 0.6 });
  const watch = (n) => {
    if (n.nodeType !== 1) return;
    if (n.matches(".clip[data-id], .pc[data-id]")) viewObs.observe(n);
    n.querySelectorAll(".clip[data-id], .pc[data-id]").forEach((x) => viewObs.observe(x));
  };
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(watch))).observe($("#app"), { childList: true, subtree: true });
}

// ============ VIDEO REPLIES (only the person who posted the video) ============
$("#vrFile").onchange = (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f || !cam.reply) return;
  camPickFile(f);
};
function sendVideoReply(r, file) {
  if (!file || !r) return;
  if (file.size > 60 * 1024 * 1024) return toast("That video is too big. Keep it under 60 MB.");
  comOpen.add(String(r.parent));
  startJob({ file, fx: file._fx || "", ex: file._ex || "", kind: "reply", reply: r, pid: comId });
}

// ============ OTHER PEOPLE'S PROFILES: banner + posts ============
let cUid = "", cTab = 0;
async function loadCreatorProfile(uid) {
  const cols = "username,display_name,avatar_url,bio,country";
  let r = await sb.from("profiles").select(cols + ",banner_url,link").eq("id", uid).maybeSingle();
  if (r.error) r = await sb.from("profiles").select(cols).eq("id", uid).maybeSingle();
  if (r.error || !r.data || cUid !== uid) return;
  PROFS.set(uid, r.data);
  paintCreatorProfile(r.data);
}
function paintCreatorProfile(p) {
  paintBanner($("#cBannerImg"), p.banner_url);
  if (p.display_name || p.username) $("#cName").textContent = p.display_name || p.username;
  if (p.username) $("#cUser").textContent = "@" + p.username;
  setAv($("#cAvatar"), p.avatar_url, p.username);
  $("#cBio").innerHTML = md(p.bio || ""); trFresh($("#cBio"));
  paintLink($("#cLink"), p.link);
  setLoc($("#cCountry"), p.country, "Not set");
  paintNote("cNote", p.status, false);
}
async function loadCreatorPosts() {
  const g = $("#cGrid"), tab = cTab, uid = cUid;
  if (!uid || !sb) { g.innerHTML = ""; return; }
  const type = P_TYPES[tab];
  const key = "cp:" + uid + ":" + tab, had = recall(g, key);
  if (!had) g.innerHTML = '<div class="pempty"><i class="mx-spin"></i></div>';
  let list = [];
  try { list = await queryPosts((q) => q.eq("user_id", uid).eq("type", type).order("created_at", { ascending: false })); }
  catch (err) { if (!had && tab === cTab && uid === cUid) g.innerHTML = `<div class="pempty">${esc(socialErr(err))}</div>`; return; }
  if (tab !== cTab || uid !== cUid) return;
  if (!list.length) { put(g, key, emptyArt(`No ${{ video: "videos", topic: "topics", photo: "photos" }[type]} yet`, "Nothing here to see yet.")); return; }
  put(g, key, type === "video"
    ? '<div class="pgrid">' + list.map(videoTile).join("") + "</div>"
    : '<div class="pcl pcl-p">' + list.map(postCard).join("") + "</div>");
}
$$("#cTabs button").forEach((b, i) => b.addEventListener("click", () => {
  cTab = i;
  $$("#cTabs button").forEach((x, n) => x.classList.toggle("on", n === i));
  loadCreatorPosts();
}));
function openVideo(url) {
  const v = $("#lbVid");
  $("#lbImg").classList.add("hidden");
  v.classList.remove("hidden");
  v.src = url;
  $("#lightbox").classList.remove("hidden");
  v.play().catch(() => {});
}
$("#cGrid").addEventListener("click", (e) => {
  if (e.target.closest(".pc")) return cardTap(e);
  const t = e.target.closest(".pt");
  if (!t) return;
  const p = postCache.get(String(t.dataset.id));
  if (p) openVidCard(p.id, gridIds("#cGrid .pt"));
});


// ============ CONNECT: swipe through people online, Start Talking, your card, filters + MIXO Premium ============
// Voice calls run on Agora. Paste your Agora App ID below (console.agora.io -> Project -> App ID).
// Token function: deploy supabase/functions/agora-token (included) so calls stay secure. If you leave
// App ID empty, calls fall back to the old peer-to-peer WebRTC.
var AGORA = { appId: "26c001abbb52451092b7e12134134d49", tokenFn: "agora-token" };
// Payments: Polar checkout links (one per plan). Premium itself lives in premium_users.
var PAY_LINKS = {
  weekly: "https://sandbox-api.polar.sh/v1/checkout-links/polar_cl_1OaBrPFlf1p9zTpa8XLvF58e6bwWp6yjISewL3SK8yA/redirect",
  monthly: "https://sandbox-api.polar.sh/v1/checkout-links/polar_cl_r5rjdKffh3DnsCd5ln65NwFNk1aBXmCbMjMHz1MziNX/redirect",
  yearly: "https://sandbox-api.polar.sh/v1/checkout-links/polar_cl_TjEnzlV5dEAuLVp63nZvMaQSk6Sm412mVZyhR3eWuNA/redirect"
};
var PLANS = [
  { id: "weekly", name: "Weekly", price: "2.99", sub: "No discount" },
  { id: "monthly", name: "Monthly", price: "7.99", save: "Save 38%" },
  { id: "yearly", name: "Yearly", price: "49.99", sub: "About $4.17 a month", save: "Save 68%", note: "48% cheaper than monthly", badge: "BEST VALUE" },
];
var PL = { sel: "yearly" };
var FREE_CONNECTS = 10, FREE_SKIPS = 3, MAX_INTERESTS = 5;

var FRAMES = [{"id": "neon", "name": "Neon", "premium": false, "anim": "static"}, {"id": "aqua", "name": "Aqua", "premium": false, "anim": "static"}, {"id": "rose", "name": "Rose", "premium": false, "anim": "static"}, {"id": "aurora", "name": "Aurora", "premium": true, "anim": "spin"}, {"id": "gold", "name": "Gold", "premium": true, "anim": "spin"}, {"id": "inferno", "name": "Inferno", "premium": true, "anim": "spin"}, {"id": "ocean", "name": "Ocean", "premium": true, "anim": "spin"}, {"id": "galaxy", "name": "Galaxy", "premium": true, "anim": "spin"}, {"id": "candy", "name": "Candy", "premium": true, "anim": "spin"}, {"id": "matrix", "name": "Matrix", "premium": true, "anim": "spin"}, {"id": "lava", "name": "Lava", "premium": true, "anim": "pulse"}, {"id": "rainbow", "name": "Rainbow", "premium": true, "anim": "spin"}, {"id": "diamond", "name": "Diamond", "premium": true, "anim": "pulse"}, {"id": "sakura", "name": "Sakura", "premium": true, "anim": "pulse"}, {"id": "glitch", "name": "Glitch", "premium": true, "anim": "hue"}];
// every interest has its own hand-drawn icon (#x-<id> in index.html)
var INTERESTS = [["gaming","Gaming"],["music","Music"],["adventures","Adventures"],["movies","Movies"],["sports","Sports"],["fitness","Fitness"],["travel","Travel"],["food","Food"],["art","Art"],["tech","Tech"],["books","Books"],["anime","Anime"],["fashion","Fashion"],["pets","Pets"],["photography","Photo"],["cars","Cars"],["comedy","Comedy"],["dance","Dance"],["science","Science"],["languages","Languages"],["business","Business"],["cooking","Cooking"],["nature","Nature"],["spirituality","Mindful"]];
var LANG_CODES = ["en","es","fr","de","pt","it","ru","ar","hi","bn","ur","zh","ja","ko","tr","id","vi","th","fa","nl","pl","sv","uk","ro","el","he","sw","ta","te","mr","pa","ms","fil","cs","hu"];
var LOOKING = { chat: "Chat", friends: "Friends", language: "Language" };

var svgI = (id) => `<svg class="x"><use href="#x-${id}"/></svg>`;
var intName = (id) => { const x = INTERESTS.find((i) => i[0] === id); return x ? x[1] : id; };
var intChip = (id) => `<span class="chip">${svgI(id)}${esc(intName(id))}</span>`;
var langName = (c) => { try { return new Intl.DisplayNames(["en"], { type: "language" }).of(c) || c; } catch (e) { return c; } };
var myLang = () => (navigator.language || "en").split("-")[0].toLowerCase();
var crownHTML = (cls) => `<b class="crown-b ${cls || "in"}"><svg class="x"><use href="#x-crown"/></svg></b>`;

// every country name (English); the filter shows the two-letter code instead of a flag emoji
var CC = (function () {
  const m = new Map();
  try {
    const dn = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    for (const a of A) for (const b of A) {
      const n = dn.of(a + b);
      if (n && n !== a + b && !/Unknown|European Union|United Nations|Eurozone|Pseudo/i.test(n)) m.set(n, a + b);
    }
  } catch (e) {}
  return m;
})();

// ---------- card data ----------
function cardOf(p) {
  const c = (p && p.connect_card) || {};
  return {
    int: Array.isArray(c.int) ? c.int.filter((x) => INTERESTS.some((i) => i[0] === x)).slice(0, MAX_INTERESTS) : [],
    look: LOOKING[c.look] ? c.look : "chat",
    intro: String(c.intro || "").slice(0, 1200),
    frame: c.frame || "neon",
    banner: c.banner || "",
    lang: c.lang || "",
  };
}
function paintFrame(el, id, prem) {
  if (!el) return;
  const f = FRAMES.find((x) => x.id === id);
  const use = !f || (f.premium && !prem) ? FRAMES[0] : f;
  el.dataset.frame = use.id;
  el.dataset.anim = use.anim === "static" ? "" : use.anim;
}
const isPrem = (p) => !!(p && p.premium_until && new Date(p.premium_until) > new Date());
const premCache = new Map();
async function premiumOf(uid) {
  if (!uid) return false;
  if (uid === meId()) return CX.premium;
  if (premCache.has(uid)) return premCache.get(uid);
  let v = false;
  try {
    const r = await sb.from("profiles").select("premium_until").eq("id", uid).maybeSingle();
    v = !r.error && isPrem(r.data);
  } catch (e) {}
  premCache.set(uid, v);
  return v;
}
async function paintChatCrown(uid) {
  const prem = await premiumOf(uid);
  if (!prem || chat.uid !== uid) return;
  const n = $("#chatName");
  if (n && !$(".crown-b", n)) n.insertAdjacentHTML("beforeend", crownHTML("in chat-crown"));
}

// ---------- state ----------
function cxLoadFilt() {
  try {
    const j = JSON.parse(localStorage.getItem("mixo_cx_filter2") || "null");
    if (j) return { scope: j.scope === "country" ? "country" : "earth", countries: j.countries || [], langs: j.langs || [], interests: j.interests || [] };
  } catch (e) {}
  return { scope: "earth", countries: [], langs: [], interests: [] };
}
var CX = { ch: null, all: [], pool: [], deck: [], passed: new Set(), filt: cxLoadFilt(), premium: false, until: null, quota: null, state: "idle", tried: new Map(), t0: 0, next: true, busy: false, searchT: 0, tick: 0, recent: [], views: 0, init: false, live: false };
var ag = { client: null, track: null };

const cxFiltCustom = () => CX.premium && !!(CX.filt.countries.length || CX.filt.langs.length || CX.filt.interests.length);
function cxTrack() {
  const p = MIXO.profile || {}, c = cardOf(p);
  return CX.ch && CX.ch.track({ id: meId(), u: p.username || "", n: p.display_name || p.username || "", a: p.avatar_url || "", c: p.country || "", busy: call.state !== "idle",
    p: CX.premium ? 1 : 0, i: c.int, l: c.lang || myLang(), f: c.frame, bn: c.banner, t: c.intro, k: c.look, b: String((MIXO.profile && MIXO.profile.bio) || "").slice(0, 100) });
}
function cxRetrack() { if (CX && CX.ch) cxTrack(); }

async function loadPremium() {
  CX.premium = false; CX.until = null;
  if (sb && MIXO.user) {
    const r = await sb.from("premium_users").select("plan,premium_until").eq("user_id", meId()).maybeSingle();
    if (r.data && new Date(r.data.premium_until) > new Date()) { CX.premium = true; CX.until = r.data.premium_until; }
  }
  fillProfile();
  cxApply();
  cxRetrack();
}
async function loadQuota() {
  if (!sb || !MIXO.user) return;
  const r = await sb.rpc("connect_quota2");
  CX.quota = r.error ? null : r.data;
  cxRenderQuota();
}

// ---------- paint: top-right circle (your card), start button, filters, quota ----------
function cxPaintMe() {
  if (!$("#cxRing")) return;
  const p = MIXO.profile || {}, c = cardOf(p);
  setAv($("#cxAv"), p.avatar_url, p.display_name || p.username);
  $("#cxCrown").classList.toggle("hidden", !CX.premium);
  paintFrame($("#cxRing"), c.frame, CX.premium);
}
const START_TXT = {
  idle: ["Start<br>Talking", "Tap to connect"],
  searching: ["Searching...", "Tap to cancel"],
  calling: ["Calling...", "Tap to cancel"],
};
function cxPaintStart() {
  $$("#cxDeck .pc-call").forEach((b) => {
    const m = CX.deck.find((x) => x.id === b.closest(".pc").dataset.id);
    if (m) { b.innerHTML = cxCallLabel(m); b.classList.toggle("sent", call.silent && CX.state === "calling" && call.peer === m.id); }
  });
}
function cxCallLabel(m) {
  if (CX.state === "calling" && call.silent && call.peer === m.id) return "REQUEST SENT";
  if (CX.state !== "idle") return "CANCEL";
  return (CX.passed.has(m.id) && !CX.premium ? svgI("lock") : "") + "REQUEST";
}
function cxPaintFilters() {
  const custom = cxFiltCustom();
  $$("#cxFilters [data-scope]").forEach((b) => b.classList.toggle("on", !custom && CX.filt.scope === b.dataset.scope));
  $("#cxFPrem").classList.toggle("on", custom);
}
function cxRenderQuota() {
  const box = $("#cxQuotaBox");
  if (!box) return;
  box.classList.toggle("pro", CX.premium);
  if (CX.premium) { $("#cxQuotaTxt").innerHTML = "<em>Unlimited</em> connects"; $("#cxQuotaBar").style.width = "100%"; return; }
  const lim = Math.max(CX.quota && CX.quota.limit ? CX.quota.limit : 0, FREE_CONNECTS);
  const used = CX.quota ? CX.quota.used : 0, left = Math.max(0, lim - used);
  $("#cxQuotaTxt").innerHTML = `<em>${left}</em> of ${lim} connects left today`;
  $("#cxQuotaBar").style.width = Math.round((left / lim) * 100) + "%";
}

// ---------- presence + filtering ----------
function cxSync() {
  if (!CX.ch) return;
  const st = CX.ch.presenceState();
  CX.all = Object.keys(st).filter((k) => k !== meId()).map((k) => st[k][0])
    .filter((m) => m && m.id && !m.busy && !social.blocked.has(m.id));
  cxApply();
}
function cxPass(m) {
  const f = CX.filt;
  if (cxFiltCustom()) {
    if (f.countries.length && !f.countries.includes(m.c)) return false;
    if (f.langs.length && !f.langs.includes(m.l)) return false;
    if (f.interests.length && !(m.i || []).some((x) => f.interests.includes(x))) return false;
    return true;
  }
  if (f.scope === "country") {
    const p = MIXO.profile || {}, mine = p.real_country || p.country;
    return !!m.c && m.c !== "Earth" && m.c !== "None" && m.c === mine;
  }
  return true;
}
function cxApply() {
  CX.pool = CX.all.filter(cxPass);
  cxPaintFilters();
  cxDeckSync();
  if (CX.state === "searching") cxSearch();
  cxCheckNotify();
}

// ---------- NOTIFY ME: nobody online -> ask to be told in Inbox > Activity ----------
const cxNotifyKey = () => "mixo_cx_notify_" + (meId() || "guest");
function cxNotifyOn() { try { return localStorage.getItem(cxNotifyKey()) === "1"; } catch (e) { return false; } }
function cxNotifySet(v) { try { if (v) localStorage.setItem(cxNotifyKey(), "1"); else localStorage.removeItem(cxNotifyKey()); } catch (e) {} }
function cxCheckNotify() {
  if (!CX.pool.length || !cxNotifyOn()) return;
  cxNotifySet(false);   // one alert per tap
  const n = CX.pool.length, m = CX.pool[0];
  actAdd({
    kind: "online",
    title: n > 1 ? n + " people are online" : (m.n || m.u || "Someone") + " is online",
    text: "Tap here to connect with " + "them" + " now.",
  });
  toast("Someone is online! Check Activity.");
  if (!CX.live && !cxAppearOn()) cxCloseCh();   // we were only listening in the background
}
const cxAppearKey = () => "mixo_cx_appear_" + (meId() || "guest");
function cxAppearOn() { try { return localStorage.getItem(cxAppearKey()) === "1"; } catch (e) { return false; } }
function cxAppearTap() {
  if (!sb || !MIXO.user) return toast("Log in first.");
  const on = !cxAppearOn();
  try { if (on) localStorage.setItem(cxAppearKey(), "1"); else localStorage.removeItem(cxAppearKey()); } catch (e) {}
  if (on) { if (CX.ch) cxTrack(); else cxOpenCh(); }
  cxRenderDeck();
}
function cxNotifyTap() {
  if (!sb || !MIXO.user) return toast("Log in first.");
  if (cxNotifyOn()) { cxNotifySet(false); toast("Notification turned off."); }
  else { cxNotifySet(true); toast("Done. We'll tell you in Activity when someone is online."); cxWatch(); }
  cxRenderDeck();
}
// listen for people coming online without announcing ourselves (used when Notify me is on and we're not on Connect)
function cxOpenCh() {
  if (CX.ch || !sb || !MIXO.user) return;
  CX.ch = sb.channel("mixo-connect", { config: { presence: { key: meId() } } });
  CX.ch.on("presence", { event: "sync" }, cxSync).subscribe(async (s) => { if (s === "SUBSCRIBED" && (CX.live || cxAppearOn())) await cxTrack(); });
}
function cxWatch() { if (cxNotifyOn() || cxAppearOn()) cxOpenCh(); }
function cxCloseCh() {
  if (CX.ch && sb) { try { sb.removeChannel(CX.ch); } catch (e) {} }
  CX.ch = null; CX.all = []; CX.pool = [];
}

// ---------- the swipe deck: people online ----------
// Order stays put while you swipe; new people join at the end (Premium members go to the front of the unseen ones).
function cxDeckSync() {
  const ids = new Set(CX.pool.map((m) => m.id));
  const byId = new Map(CX.pool.map((m) => [m.id, m]));
  let deck = CX.deck.filter((m) => ids.has(m.id)).map((m) => byId.get(m.id));
  const have = new Set(deck.map((m) => m.id));
  const fresh = CX.pool.filter((m) => !have.has(m.id)).sort((a, b) => (b.p | 0) - (a.p | 0));
  deck = deck.concat(fresh);
  const same = deck.length === CX.deck.length && deck.every((m, i) => m.id === CX.deck[i].id && m.p === CX.deck[i].p && m.f === CX.deck[i].f && m.t === CX.deck[i].t && m.bn === CX.deck[i].bn);
  CX.deck = deck;
  if (!same || !$("#cxDeck").children.length) cxRenderDeck();
}
// ---------- star rating (accurate to the hundredth: 4.9 fills 90% of the 5th star) ----------
var RT = { map: new Map(), pend: new Set() };
var STAR_PATH = "M12 2.6l2.9 6.2 6.8.8-5 4.7 1.3 6.7L12 17.6 6 21l1.3-6.7-5-4.7 6.8-.8z";
function ratingRaw(id) {
  if (id === "me-preview" || (MIXO.user && id === meId())) { const p = MIXO.profile || {}; return { a: +p.rating_avg || 0, n: +p.rating_count || 0 }; }
  return RT.map.get(id) || { a: 0, n: 0 };
}
// 5 ratings of 5 stars fill 1 star, 25 of them fill all 5. Under 5 ratings nothing shows yet.
function ratingOf(id) {
  const r = ratingRaw(id);
  return { a: r.n >= 5 ? Math.min(5, (r.a * r.n) / 25) : 0, n: r.n, raw: r.a };
}
function starHTML(avg) {
  const v = Math.max(0, Math.min(5, +avg || 0));
  const S = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + STAR_PATH + '"/></svg>';
  let h = "";
  for (let i = 0; i < 5; i++) {
    const f = Math.max(0, Math.min(1, v - i));
    h += '<span class="st"><span class="st-b">' + S + '</span><span class="st-f" style="width:' + (f * 100).toFixed(1) + '%">' + S + "</span></span>";
  }
  return '<span class="stars" role="img" aria-label="' + v.toFixed(1) + ' out of 5">' + h + "</span>";
}
async function rtLoad(ids) {
  if (!sb || !MIXO.user) return;
  const now = Date.now();
  const need = [...new Set(ids)].filter((id) => id && id !== "me-preview" && id !== meId() && !RT.pend.has(id) && !(RT.map.has(id) && now - RT.map.get(id).t < 60000));
  if (!need.length) return;
  need.forEach((id) => RT.pend.add(id));
  try {
    const r = await sb.from("profiles").select("id,rating_avg,rating_count").in("id", need);
    if (!r.error) (r.data || []).forEach((row) => RT.map.set(row.id, { a: +row.rating_avg || 0, n: +row.rating_count || 0, t: Date.now() }));
  } catch (e) {}
  need.forEach((id) => { if (!RT.map.has(id)) RT.map.set(id, { a: 0, n: 0, t: Date.now() }); RT.pend.delete(id); });
  rtPaint();
}
function rtPaint() {
  $$("#cxDeck .pc-rate").forEach((el) => { el.innerHTML = starHTML(ratingOf(el.dataset.rid).a); });
  const pd = $("#pdSheet");
  if (pd && !pd.classList.contains("hidden") && pd.dataset.uid) pdRating(pd.dataset.uid);
}

// the little arrow only shows when the bio is too long for the card
var PC_ARROW_ALWAYS = true;
function pcMore(root) {
  (root || document).querySelectorAll(".pc2").forEach((c) => {
    const t = c.querySelector(".pc-intro"), u = c.querySelector(".pc-up");
    if (!t || !u) return;
    let over;
    if (PC_ARROW_ALWAYS) over = true;
    else if (t.offsetParent !== null && t.clientHeight) over = t.scrollHeight > t.clientHeight + 1;
    else over = (t.textContent || "").length > 52;     // card not on screen yet: guess by length
    u.classList.toggle("hidden", !over);
  });
}

function personCard(m, idx) {
  const passed = CX.passed.has(m.id);
  const r = ratingOf(m.id);
  const name = esc(m.n || m.u || "User");
  return `<article class="pc pc2${passed ? " passed" : ""}" data-id="${esc(m.id)}" data-i="${idx}">
    <button type="button" class="pc-up" data-a="more" aria-label="Full profile">${svgI("up")}</button>
    <div class="pc-pic cx-ring fr" data-frame="${esc(m.f || "neon")}"><span class="cx-av">${m.a ? `<img src="${esc(m.a)}" alt="">` : esc((m.n || "?")[0].toUpperCase())}</span></div>
    <div class="pc-body">
      <div class="pc-name"><span>${name}</span>${m.p ? crownHTML("in") : ""}</div>
      <div class="pc-rate" data-rid="${esc(m.id)}">${starHTML(r.a)}</div>
      <i class="pc-line"></i>
      <p class="pc-intro">${(m.t || m.b) ? esc(m.t || m.b) : ""}</p>
    </div>
    <button type="button" class="pc-call" data-a="call">${cxCallLabel(m)}</button></article>`;
}

// ---------- FULL PROFILE: opens from the arrow on a card ----------
var PD_ICO = {
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/></svg>',
  lang: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 6h9M8 4v2M5.5 6c.5 4 3.5 7 6.5 8.5M11 6c-.5 3-3 6-6.5 8M12.5 20l4-9 4 9M14 17h5"/></svg>',
  heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20s-8-4.8-8-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.8C20 15.2 12 20 12 20z"/></svg>',
  crown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5 8 12.5l4-7 4 7 4.5-4-1.8 10H5.3z"/><path d="M5.6 21h12.8"/></svg>',
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-4.5 3.5V17H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
};
var pdCur = null;
function pdEnsure() {
  let pd = $("#pdSheet");
  if (pd) return pd;
  pd = document.createElement("div");
  pd.id = "pdSheet"; pd.className = "pd hidden"; pd.setAttribute("role", "dialog"); pd.setAttribute("aria-modal", "true");
  pd.innerHTML = '<div class="pd-aur"><i></i><i></i></div><div class="pd-panel"><div class="pd-in" id="pdIn"></div></div>';
  document.body.appendChild(pd);
  pd.addEventListener("click", async (e) => {
    if (e.target.closest(".pd-x") || e.target === pd) return pdClose();
    const m = pdCur;
    if (!m) return;
    if (e.target.closest(".pd-msg")) {
      pdClose();
      return openChat({ id: m.id, username: m.u || "", display_name: m.n || "", avatar_url: m.a || "" });
    }
    if (e.target.closest(".pd-req")) {
      pdClose();
      const b = document.querySelector('#cxDeck .pc[data-id="' + (window.CSS && CSS.escape ? CSS.escape(m.id) : m.id) + '"] .pc-call');
      if (b) b.click();
    }
  });
  return pd;
}
function pdClose() {
  const pd = $("#pdSheet");
  if (!pd) return;
  pd.classList.remove("in");
  setTimeout(() => { if (!pd.classList.contains("in")) pd.classList.add("hidden"); }, 260);
}
function pdRating(uid) {
  const box = $("#pdRate");
  if (!box || !pdCur) return;
  const r = ratingOf(uid);
  box.innerHTML = `<div class="pd-rnum">${r.n >= 5 ? r.a.toFixed(1) : "New"}</div><div class="pd-rmid">${starHTML(r.a)}<span>${r.n >= 5 ? fmt(r.n) + " ratings" : r.n ? "Collecting ratings" : "No ratings yet"}</span></div>`;
}
function pdOpen(m) {
  if (!m) return;
  const pd = pdEnsure();
  pdCur = m;
  pd.dataset.uid = m.id;
  const mine = m.id === "me-preview" || (MIXO.user && m.id === meId());
  const earth = !m.c || m.c === "Earth" || m.c === "None";
  const tiles = [];
  if (!earth) tiles.push(["pin", "Country", esc(m.c)]);
  if (m.l) tiles.push(["lang", "Language", esc(langName(m.l))]);
  if (m.k && LOOKING[m.k]) tiles.push(["heart", "Here for", esc(LOOKING[m.k])]);
  if (m.p) tiles.push(["crown", "Member", "Premium"]);
  const ints = (m.i || []).map(intChip).join("");
  let n = 0;
  const a = () => ` pd-a" style="--i:${n++}`;
  pd.querySelector("#pdIn").innerHTML =
    `<button type="button" class="pd-x" aria-label="Close">${PD_ICO.down}</button>
    <div class="pd-hero">
      <div class="pd-pic cx-ring fr" data-frame="${esc(m.f || "neon")}"><span class="cx-av">${m.a ? `<img src="${esc(m.a)}" alt="">` : esc((m.n || "?")[0].toUpperCase())}</span></div>
      <h2 class="pd-name${a()}"><span>${esc(m.n || m.u || "User")}</span>${m.p ? crownHTML("in") : ""}</h2>
      ${m.u ? `<p class="pd-user${a()}">@${esc(m.u)}</p>` : ""}
    </div>
    <div class="pd-rate${a()}" id="pdRate"></div>
    ${(m.t || m.b) ? `<blockquote class="pd-bio${a()}">${esc(m.t || m.b)}</blockquote>` : ""}
    ${tiles.length ? `<div class="pd-tiles${tiles.length === 1 ? " one" : ""}">${tiles.map((t) => `<div class="pd-tile${a()}"><span class="pd-ti">${PD_ICO[t[0]]}</span><span class="pd-tt"><em>${t[1]}</em><b>${t[2]}</b></span></div>`).join("")}</div>` : ""}
    ${ints ? `<div class="pd-sec${a()}"><h4>Interests</h4><div class="pd-chips">${ints}</div></div>` : ""}
    ${mine ? "" : `<div class="pd-act${a()}"><button type="button" class="pd-msg">${PD_ICO.chat}<span>Message</span></button><button type="button" class="pd-req"><span>REQUEST</span></button></div>`}`;
  paintFrame(pd.querySelector(".pd-pic"), m.f, !!m.p);
  pdRating(m.id);
  if (!mine) rtLoad([m.id]);
  pd.querySelector(".pd-panel").scrollTop = 0;
  pd.classList.remove("hidden");
  void pd.offsetWidth;
  pd.classList.add("in");
}

// ---------- RATE A CALL (after a call that really happened) ----------
var RATE_WORDS = ["", "Poor", "Not great", "Okay", "Good", "Amazing"];
function rateEnsure() {
  let s = $("#rtSheet");
  if (s) return s;
  s = document.createElement("div");
  s.id = "rtSheet"; s.className = "rt hidden";
  s.innerHTML = '<div class="rt-card"><div class="rt-av cx-ring fr" data-frame="neon"><span class="cx-av" id="rtAv"></span></div>' +
    '<h3 id="rtTitle">How was your call?</h3><p id="rtWord" class="rt-word">Tap a star</p>' +
    '<div class="rt-stars" id="rtStars">' + [1, 2, 3, 4, 5].map((i) => '<button type="button" data-s="' + i + '" aria-label="' + i + ' star"><svg viewBox="0 0 24 24"><path d="' + STAR_PATH + '"/></svg></button>').join("") + "</div>" +
    '<button type="button" class="rt-go" id="rtGo" disabled>SEND RATING</button><button type="button" class="rt-skip" id="rtSkip">Skip</button></div>';
  document.body.appendChild(s);
  const paint = (v) => {
    $$("#rtStars button", s).forEach((b) => b.classList.toggle("on", +b.dataset.s <= v));
    $("#rtWord").textContent = v ? RATE_WORDS[v] : "Tap a star";
  };
  s._v = 0;
  $("#rtStars", s).addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    s._v = +b.dataset.s; paint(s._v); $("#rtGo").disabled = false;
  });
  const close = () => { s.classList.remove("in"); setTimeout(() => s.classList.add("hidden"), 220); };
  $("#rtSkip").onclick = close;
  $("#rtGo").onclick = async () => {
    if (!s._v || !s._peer || !sb || !MIXO.user) return close();
    const btn = $("#rtGo"); btn.disabled = true;
    try {
      const r = await sb.from("call_ratings").insert({ call_id: String(s._call || ""), rater_id: meId(), ratee_id: s._peer, stars: s._v });
      if (r.error) throw r.error;
      RT.map.delete(s._peer);
      toast("Thanks for rating!");
    } catch (err) {
      toast(err && err.code === "23505" ? "You already rated this call." : "Couldn't send your rating. Try again later.");
    }
    close();
  };
  return s;
}
async function rateOpen(peerId, callId) {
  if (!sb || !MIXO.user || !peerId || peerId === meId()) return;
  const s = rateEnsure();
  let prof = {};
  try { const r = await sb.from("profiles").select("id,username,display_name,avatar_url").eq("id", peerId).maybeSingle(); if (r.data) prof = r.data; } catch (e) {}
  s._peer = peerId; s._call = callId; s._v = 0;
  $("#rtTitle").textContent = "How was your call with " + (prof.display_name || prof.username || "them") + "?";
  const av = $("#rtAv");
  av.innerHTML = prof.avatar_url ? '<img alt="" src="' + esc(prof.avatar_url) + '">' : esc(((prof.display_name || prof.username || "?")[0] || "?").toUpperCase());
  $$("#rtStars button", s).forEach((b) => b.classList.remove("on"));
  $("#rtWord").textContent = "Tap a star";
  $("#rtGo").disabled = true;
  s.classList.remove("hidden"); void s.offsetWidth; s.classList.add("in");
}
// "NO ONE IS ONLINE" card: people icon, title in the middle of the card, Notify me button at the bottom
function emptyCard() {
  const on = cxNotifyOn();
  const art = `<svg viewBox="70 38 260 178" aria-hidden="true">
    <defs>
      <linearGradient id="neB" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#46d8ff"/><stop offset="1" stop-color="#2a5bff"/></linearGradient>
      <linearGradient id="neP" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c86bff"/><stop offset="1" stop-color="#5a2bff"/></linearGradient>
      <linearGradient id="neX" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e3d9ff"/><stop offset="1" stop-color="#9a88ff"/></linearGradient>
      <filter id="neG" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    </defs>
    <g filter="url(#neG)">
      <circle cx="262" cy="92" r="35" fill="url(#neP)"/>
      <path d="M212 196 C212 142 238 130 262 130 C290 130 314 144 314 196 Z" fill="url(#neP)"/>
      <circle cx="146" cy="84" r="40" fill="url(#neB)"/>
      <path d="M86 202 C86 142 116 126 146 126 C178 126 208 142 208 202 Z" fill="url(#neB)"/>
      <circle cx="200" cy="162" r="42" fill="rgba(110,90,255,.35)" stroke="url(#neX)" stroke-width="9"/>
      <path d="M170 132 L230 192" stroke="url(#neX)" stroke-width="9" stroke-linecap="round"/>
    </g>
  </svg>`;
  return `<article class="pc noone">
    <span class="pc-up" aria-hidden="true">${svgI("up")}</span>
    <div class="ne-mid">
      <div class="ne-art">${art}</div>
      <h3 class="ne-title">NO ONE IS ONLINE</h3>
    </div>
    <button type="button" class="ne-btn${on ? " on" : ""}" data-a="notify" aria-pressed="${on}">${BELL}<span>${on ? "NOTIFICATION ON" : "NOTIFY ME"}</span></button>
  </article>`;
}
function cxRenderDeck() {
  const box = $("#cxDeck");
  if (!box) return;
  const keep = box.scrollLeft;
  box.innerHTML = CX.deck.length ? CX.deck.map(personCard).join("")
    : emptyCard();
  CX.deck.forEach((m, i) => { const el = box.children[i]; if (el) { const r = el.querySelector(".cx-ring"); paintFrame(r, m.f, !!m.p); } });
  box.scrollLeft = keep;
  pcMore(box);
  rtLoad(CX.deck.map((m) => m.id));
}
try { if (window.ResizeObserver && $("#cxDeck")) new ResizeObserver(() => pcMore($("#cxDeck"))).observe($("#cxDeck")); } catch (e) {}
try { if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => pcMore(document)); } catch (e) {}
// people you swipe past become "passed". Swiping back to one opens Premium.
function cxDeckIndex() {
  const box = $("#cxDeck");
  if (!box || !CX.deck.length) return -1;
  const first = box.children[0], second = box.children[1];
  const step = second ? second.offsetLeft - first.offsetLeft : first.offsetWidth;
  return { i: Math.max(0, Math.min(CX.deck.length - 1, Math.round(box.scrollLeft / Math.max(1, step)))), step };
}
function cxDeckScrolled() {
  const box = $("#cxDeck"), d = cxDeckIndex();
  if (!box || d === -1) return;
  const i = d.i;
  for (let k = 0; k < i; k++) CX.passed.add(CX.deck[k].id);
  CX.far = Math.max(CX.far | 0, i);
  [...box.children].forEach((el) => {
    const passed = CX.passed.has(el.dataset.id);
    el.classList.toggle("passed", passed);
    const m = CX.deck.find((x) => x.id === el.dataset.id), bt = el.querySelector(".pc-call");
    if (m && bt) bt.innerHTML = cxCallLabel(m);
  });
  clearTimeout(CX.backT);
  if (!CX.premium && i < CX.far && CX.passed.has(CX.deck[i].id)) {
    CX.backT = setTimeout(() => {   // wait until the swipe settles
      const n = cxDeckIndex();
      if (n === -1 || CX.premium || !CX.passed.has(CX.deck[n.i].id) || n.i >= CX.far) return;
      openPlans("back");
      box.scrollTo({ left: CX.far * n.step, behavior: "auto" });
    }, 220);
  }
}
async function cxDeckClick(e) {
  const card = e.target.closest(".pc");
  if (!card) return;
  if (e.target.closest('[data-a="more"]')) { const mm = CX.deck.find((x) => x.id === card.dataset.id); return mm && pdOpen(mm); }
  if (e.target.closest('[data-a="notify"]')) return cxNotifyTap();
  const b = e.target.closest('[data-a="call"]');
  if (!b) return;
  const m = CX.deck.find((x) => x.id === card.dataset.id);
  if (!m) return;
  if (CX.passed.has(m.id) && !CX.premium) return openPlans("back");
  if (CX.state !== "idle") return cxCancel();
  if (!sb || !MIXO.user) return toast("Log in to connect.");
  if (call.state !== "idle") return toast("You're already in a call.");
  if (!window.RTCPeerConnection || !navigator.mediaDevices) return toast("Calls aren't supported in this browser.");
  await loadQuota();
  if (!CX.premium && CX.quota && CX.quota.limit && CX.quota.used >= CX.quota.limit) return cxLimitHit();
  CX.tried = new Map(); CX.next = false; CX.t0 = Date.now(); CX.state = "searching";
  cxPaintStart();
  cxCall(m);
}

// ---------- enter / leave the page ----------
function cxInitOnce() {
  if (CX.init || !$("#cxDeck")) return;
  CX.init = true;
  let raf = 0;
  $("#cxDeck").addEventListener("scroll", () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(cxDeckScrolled); }, { passive: true });
  $("#cxDeck").addEventListener("click", cxDeckClick);
}
function connectEnter() {
  if (!CX) return;
  cxInitOnce();
  cxPaintMe(); cxPaintStart(); cxPaintFilters(); cxRenderQuota(); cxDeckSync();
  if (!sb || !MIXO.user) return;
  loadPremium();
  loadQuota();
  loadRecent();
  loadViewCount();
  clearInterval(CX.tick);
  CX.tick = setInterval(() => { if (CX.quota && CX.quota.resets_at && new Date(CX.quota.resets_at) < new Date()) loadQuota(); }, 30000);
  CX.live = true;
  if (CX.ch) { cxTrack(); cxSync(); return; }   // already listening (Notify me): now announce ourselves too
  cxOpenCh();
}
function connectLeave() {
  if (!CX) return;
  clearInterval(CX.tick);
  clearTimeout(CX.searchT);
  CX.next = false;
  if (CX.state === "searching") { CX.state = "idle"; cxPaintStart(); }
  CX.live = false;
  if (CX.ch && cxAppearOn()) { /* "Show my profile" is on: stay visible */ }
  else if (CX.ch && cxNotifyOn()) { try { CX.ch.untrack(); } catch (e) {} }   // stop showing up as online, keep listening for Notify me
  else cxCloseCh();
  CX.all = []; CX.pool = []; CX.deck = []; CX.passed = new Set(); CX.far = 0;
}

// ---------- START TALKING: find someone online and ring them ----------
async function cxStartTap() {
  if (CX.state !== "idle") return cxCancel();
  if (!sb || !MIXO.user) return toast("Log in to connect.");
  if (call.state !== "idle") return toast("You're already in a call.");
  if (!window.RTCPeerConnection || !navigator.mediaDevices) return toast("Calls aren't supported in this browser.");
  await loadQuota();
  if (!CX.premium && CX.quota && CX.quota.limit && CX.quota.used >= CX.quota.limit) return cxLimitHit();
  CX.tried = new Map(); CX.next = true; CX.t0 = Date.now(); CX.state = "searching";
  cxPaintStart();
  cxSearch();
}
function cxCancel() {
  clearTimeout(CX.searchT);
  CX.next = false;
  const wasCalling = CX.state === "calling";
  CX.state = "idle";
  cxPaintStart();
  if (wasCalling && (call.state === "ringing" || call.state === "starting")) callEnd("missed");
}
function cxSearch() {
  clearTimeout(CX.searchT);
  if (CX.state !== "searching" || CX.busy || !CX.next) return;
  if (Date.now() - CX.t0 > 90000) { CX.state = "idle"; cxPaintStart(); return toast("No one is available right now. Try again soon."); }
  const now = Date.now();
  const list = CX.pool.filter((m) => !(CX.tried.get(m.id) > now - 60000))
    .map((m) => ({ m, r: Math.random() })).sort((a, b) => ((b.m.p | 0) - (a.m.p | 0)) || a.r - b.r).map((x) => x.m);   // Premium members are matched first
  if (!list.length) { CX.searchT = setTimeout(cxSearch, 2500); return; }
  cxCall(list[0]);
}
async function cxCall(m) {
  if (CX.busy) return;
  CX.busy = true;
  CX.tried.set(m.id, Date.now());
  call.state = "starting";
  try { await callMic(); }
  catch (e) { call.state = "idle"; CX.busy = false; CX.state = "idle"; cxPaintStart(); return toast("Allow the microphone to make calls."); }
  const r = await sb.rpc("connect_request2", { p_callee: m.id });
  if (r.error) {
    callCleanup(); CX.busy = false;
    const msg = r.error.message || "";
    if (/call_limit/.test(msg)) { CX.state = "idle"; cxPaintStart(); await loadQuota(); return cxLimitHit(); }
    if (/blocked|slow down/i.test(msg) && CX.next) { CX.state = "searching"; cxPaintStart(); CX.searchT = setTimeout(cxSearch, 1500); return; }
    CX.state = "idle"; cxPaintStart();
    return toast(/does not exist|schema cache|could not find/i.test(msg) ? "Run mixo_connect2.sql in Supabase first." : "Couldn't start the call.");
  }
  if (CX.state !== "searching") { // cancelled while we were setting up
    CX.busy = false;
    await sb.from("calls").update({ status: "missed", ended_at: new Date().toISOString() }).eq("id", r.data.call_id);
    return callCleanup();
  }
  CX.state = "calling";
  cxPaintStart();
  CX.quota = Object.assign({}, CX.quota || {}, { limit: r.data.limit, used: r.data.used, resets_at: r.data.resets_at });
  call.id = r.data.call_id; call.peer = m.id; call.role = "caller"; call.state = "ringing";
  inbox.profiles.set(m.id, { id: m.id, username: m.u, display_name: m.n, avatar_url: m.a });
  callShow("out", m.id, { frame: m.f, prem: !!m.p, int: m.i || [], intro: m.t || "", connect: CX.next });
  callStat("Connecting you...");
  if (!CX.next) { call.silent = true; $("#callUI").classList.add("hidden"); cxPaintStart(); }   // the card says REQUEST SENT; the call screen opens when they accept
  sb.rpc("record_card_view", { p_owner: m.id });
  try { await callOffer(); }
  catch (e) { CX.busy = false; toast("Couldn't start the call."); return callEnd("ended"); }
  CX.busy = false;
  call.ring = setTimeout(() => { if (call.state === "ringing") { if (call.silent) toast("No answer."); callEnd("missed"); } }, 20000);
}
// runs from callCleanup: decide what happens after a Connect call stops
function cxAfterCall(prev) {
  if (!CX || CX.state !== "calling") return;
  if (prev === "live") { CX.state = "idle"; cxPaintStart(); loadQuota(); loadRecent(); return; }
  if (CX.next) { CX.state = "searching"; cxPaintStart(); clearTimeout(CX.searchT); CX.searchT = setTimeout(cxSearch, 600); }
  else { CX.state = "idle"; cxPaintStart(); }
}
function cxLimitHit() { openPlans("limit"); }

// skip + rematch: Premium is unlimited, free members get a few a day
function cxSkipAllowed() {
  if (CX.premium) return true;
  const d = new Date().toDateString();
  let s = { d, n: 0 };
  try { const j = JSON.parse(localStorage.getItem("mixo_skips") || "null"); if (j && j.d === d) s = j; } catch (e) {}
  if (s.n >= FREE_SKIPS) return false;
  s.n++;
  try { localStorage.setItem("mixo_skips", JSON.stringify(s)); } catch (e) {}
  return true;
}
$("#clSkip").onclick = () => {
  if (CX.state !== "calling" || call.state !== "ringing") return;
  if (!cxSkipAllowed()) return openPlans("skip");
  CX.next = true;
  callEnd("missed");
};

// ---------- call screen: card strip, frame, crown ----------
function callCard(info) {
  const box = $("#clCard"), av = $(".cl-av");
  av.querySelectorAll(".crown-b").forEach((x) => x.remove());
  av.classList.add("fr");
  paintFrame(av, info && info.frame, !!(info && info.prem));
  if (!info) { box.classList.add("hidden"); return; }
  if (info.prem) av.insertAdjacentHTML("beforeend", crownHTML(""));
  const has = (info.int && info.int.length) || info.intro;
  box.classList.toggle("hidden", !has);
  $("#clChips").innerHTML = (info.int || []).slice(0, 3).map((id) => `<span>${esc(intName(id))}</span>`).join("");
  $("#clIntro").textContent = info.intro ? "\u201c" + info.intro + "\u201d" : "";
}

// ---------- AGORA (real voice) ----------
const callProvider = () => (AGORA.appId && window.AgoraRTC ? "agora" : "webrtc");
async function callMic() {
  if (callProvider() === "agora") ag.track = await AgoraRTC.createMicrophoneAudioTrack({ AEC: true, ANS: true, AGC: true });
  else call.stream = await navigator.mediaDevices.getUserMedia(micOpts);
}
async function callOffer() {
  if (callProvider() === "agora") return agoraJoin();
  makePc();
  const offer = await call.pc.createOffer();
  await call.pc.setLocalDescription(offer);
  await sendSignal("offer", { type: offer.type, sdp: offer.sdp });
}
async function agoraJoin() {
  const AR = window.AgoraRTC;
  try { AR.setLogLevel(3); } catch (e) {}
  const channel = "mixo_" + call.id, client = AR.createClient({ mode: "rtc", codec: "vp8" });
  ag.client = client;
  client.on("user-published", async (user, type) => {
    try { await client.subscribe(user, type); } catch (e) { return; }
    if (type === "audio" && user.audioTrack) { user.audioTrack.play(); callLive(); }
  });
  client.on("user-left", () => { if (ag.client === client && call.state !== "idle") { toast("Call ended."); callEnd("ended"); } });
  client.on("connection-state-change", (cur) => { if (ag.client === client && cur === "DISCONNECTED" && call.state === "live") callEnd("ended"); });
  let token = null;
  if (AGORA.tokenFn) {
    try { const r = await sb.functions.invoke(AGORA.tokenFn, { body: { channel } }); if (r.data && r.data.token) token = r.data.token; } catch (e) {}
  }
  await client.join(AGORA.appId, channel, token, null);
  await client.publish([ag.track]);
}
function agoraLeave() {
  const t = ag.track, c = ag.client;
  ag.track = null; ag.client = null;
  try { if (t) { t.stop(); t.close(); } } catch (e) {}
  try { if (c) c.leave(); } catch (e) {}
}

// ---------- RECENT (clock button, top right) ----------
const agoTxt = (d) => { const a = ago(d); return a === "now" ? "just now" : /^\d+[mhd]$/.test(a) ? a + " ago" : a; };
function recentRow(r) {
  const p = r.p, name = p.display_name || p.username || "User", earth = !p.country || p.country === "Earth" || p.country === "None";
  const fol = social.following.has(r.id), on = online.has(r.id);
  return `<div class="rr" data-u="${esc(r.id)}"><div class="rr-top"><div class="rr-av"><div class="iav">${p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : esc(name[0].toUpperCase())}</div>${on ? "<i></i>" : ""}</div>
    <div class="rr-info"><b><span>${esc(name)}</span>${isPrem(p) ? crownHTML("in") : ""}</b><small>${earth ? "" : svgI("pin") + esc(p.country) + " &middot; "}${agoTxt(r.at)}</small></div></div>
    <div class="rr-act"><button type="button" data-a="msg">${svgI("chat")}Message</button><button type="button" data-a="fol" class="${fol ? "on" : ""}">${svgI(fol ? "check" : "userplus")}${fol ? "Following" : "Follow"}</button><button type="button" data-a="rep" class="rp">${icon("warn")}Report</button><button type="button" data-a="blk" class="bk">${icon("block")}Block</button></div></div>`;
}
function cxRenderRecent() {
  const box = $("#recentAll");
  if (!box || $("#recentSheet").classList.contains("hidden")) return;
  const list = CX.recent.filter((r) => !social.blocked.has(r.id));
  box.innerHTML = list.length ? list.map(recentRow).join("") : (MIXO.user ? emptyArt("No one yet") : '<div class="rr-empty">Log in to meet new people.</div>');
}
async function loadRecent() {
  if (!sb || !MIXO.user) { CX.recent = []; return cxRenderRecent(); }
  const r = await sb.from("calls").select("caller_id,callee_id,answered_at").not("answered_at", "is", null).order("answered_at", { ascending: false }).limit(80);
  if (r.error) { CX.recent = []; return cxRenderRecent(); }
  const seen = new Set(), rows = [];
  for (const c of r.data || []) {
    const id = c.caller_id === meId() ? c.callee_id : c.caller_id;
    if (!id || id === meId() || seen.has(id)) continue;
    seen.add(id); rows.push({ id, at: c.answered_at });
    if (rows.length >= 30) break;
  }
  if (!rows.length) { CX.recent = []; return cxRenderRecent(); }
  const cols = "id,username,display_name,avatar_url,bio,country";
  let pr = await sb.from("profiles").select(cols + ",premium_until").in("id", rows.map((x) => x.id));
  if (pr.error) pr = await sb.from("profiles").select(cols).in("id", rows.map((x) => x.id));
  const map = new Map((pr.data || []).map((p) => [p.id, p]));
  CX.recent = rows.filter((x) => map.has(x.id)).map((x) => Object.assign(x, { p: map.get(x.id) }));
  cxRenderRecent();
}
async function recentClick(e) {
  const b = e.target.closest("[data-a]"), row = e.target.closest(".rr");
  if (!b || !row) return;
  const r = CX.recent.find((x) => x.id === row.dataset.u);
  if (!r) return;
  const p = r.p, a = b.dataset.a;
  if (a === "msg") { $("#recentSheet").classList.add("hidden"); openChat(Object.assign({}, p)); }
  else if (a === "fol") { toggleFollow(p.id, p.username); cxRenderRecent(); }
  else if (a === "rep") openReport({ uid: p.id, user: p.username || "user", type: "user", id: p.id });
  else if (a === "blk") { await blockUserFlow(p.id, p.username || "user"); cxRenderRecent(); }
}
$("#recentAll").addEventListener("click", recentClick);
$("#cxRecentBtn").onclick = () => { $("#recentSheet").classList.remove("hidden"); cxRenderRecent(); };
$("#recentSheet").addEventListener("click", (e) => { if (e.target.id === "recentSheet") $("#recentSheet").classList.add("hidden"); });

// ---------- who viewed your card (Premium) ----------
async function loadViewCount() {
  const r = await sb.rpc("card_view_count");
  if (!r.error && typeof r.data === "number") { CX.views = r.data; $("#cdViewN").textContent = fmt(r.data); }
}
var viewers = [];
async function openViewers() {
  if (!MIXO.user) return toast("Log in to see your viewers.");
  if (!CX.premium) return openPlans("views");
  const body = $("#viewersBody");
  const had = recall(body, "views");
  if (!had) body.innerHTML = '<p class="hint"><i class="mx-spin"></i></p>';
  $("#viewersSheet").classList.remove("hidden");
  const r = await sb.rpc("my_card_viewers");
  if (r.error) { if (!had) body.innerHTML = `<p class="hint">${esc(/does not exist|schema cache|could not find/i.test(r.error.message || "") ? "Run mixo_connect2.sql in Supabase first." : niceError(r.error.message))}</p>`; return; }
  const list = r.data || [];
  viewers = list;
  const html = list.length ? viewers.map((v, i) => `<button type="button" class="lrow" data-i="${i}"><div class="lav" data-av="${esc(v.avatar_url || "")}"></div><div class="ltx"><b>${esc(v.display_name || v.username)}</b><span>@${esc(v.username)} &middot; ${agoTxt(v.viewed_at)}</span></div></button>`).join("")
    : '<p class="hint">No views yet.<br>They show up when someone meets you.</p>';
  put(body, "views", html, () => { viewers = list; $$("#viewersBody .lav").forEach((el, i) => setAv(el, list[i].avatar_url, list[i].username)); });
}
$("#viewersSheet").addEventListener("click", (e) => {
  if (e.target.id === "viewersSheet") return $("#viewersSheet").classList.add("hidden");
  const row = e.target.closest(".lrow");
  if (!row) return;
  const v = viewers[+row.dataset.i];
  $("#viewersSheet").classList.add("hidden");
  openCreator({ uid: v.viewer_id, user: v.username, name: v.display_name || v.username, avatar: v.avatar_url, bio: "", country: "", profile: { following: 0, followers: 0, likes: 0 } });
});
$("#cdViews").onclick = openViewers;

// ---------- filters ----------
var FS = { scope: "earth", countries: new Set(), langs: new Set(), interests: new Set(), tab: "country", q: "" };
function openFilter() {
  if (!MIXO.user) return toast("Log in to use filters.");
  if (!CX.premium) return openPlans("filter");
  FS.scope = CX.filt.scope; FS.countries = new Set(CX.filt.countries); FS.langs = new Set(CX.filt.langs); FS.interests = new Set(CX.filt.interests);
  FS.tab = "country"; FS.q = "";
  $("#fsSearch").value = "";
  renderFilter();
  $("#cxSheet").classList.remove("hidden");
}
function fsItems() {
  const q = FS.q.trim().toLowerCase();
  if (FS.tab === "country") return [...CC.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([n, c]) => [n, n, c]).filter((x) => !q || x[1].toLowerCase().includes(q));
  if (FS.tab === "lang") return LANG_CODES.map((c) => [c, langName(c), c.toUpperCase()]).sort((a, b) => a[1].localeCompare(b[1])).filter((x) => !q || x[1].toLowerCase().includes(q));
  return INTERESTS.map((i) => [i[0], i[1], null]).filter((x) => !q || x[1].toLowerCase().includes(q));
}
const fsSet = () => (FS.tab === "country" ? FS.countries : FS.tab === "lang" ? FS.langs : FS.interests);
function fsCount() {
  const n = FS.countries.size + FS.langs.size + FS.interests.size;
  $("#fsSel").textContent = n ? n + " selected" : "Anyone";
}
function renderFilter() {
  $$("#fsScope button").forEach((b) => b.classList.toggle("on", b.dataset.s === FS.scope));
  $$("#fsTabs button").forEach((b) => b.classList.toggle("on", b.dataset.t === FS.tab));
  const set = fsSet();
  $("#fsList").innerHTML = fsItems().map((x) => `<button type="button" class="fs-row${set.has(x[0]) ? " on" : ""}" data-k="${esc(x[0])}">${x[2] === null ? svgI(x[0]) : `<span class="fs-fl">${esc(x[2])}</span>`}<span>${esc(x[1])}</span>${svgI("check")}</button>`).join("") || '<p class="fs-none">Nothing found</p>';
  fsCount();
}
$("#fsScope").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { FS.scope = b.dataset.s; renderFilter(); } });
$("#fsTabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { FS.tab = b.dataset.t; FS.q = ""; $("#fsSearch").value = ""; renderFilter(); } });
$("#fsList").addEventListener("click", (e) => {
  const b = e.target.closest(".fs-row");
  if (!b) return;
  const set = fsSet(), k = b.dataset.k;
  set.has(k) ? set.delete(k) : set.add(k);
  b.classList.toggle("on", set.has(k));
  fsCount();
});
$("#fsSearch").addEventListener("input", (e) => { FS.q = e.target.value; renderFilter(); });
$("#fsClear").onclick = () => { FS.countries.clear(); FS.langs.clear(); FS.interests.clear(); renderFilter(); };
$("#fsApply").onclick = () => {
  CX.filt = { scope: FS.scope, countries: [...FS.countries], langs: [...FS.langs], interests: [...FS.interests] };
  try { localStorage.setItem("mixo_cx_filter2", JSON.stringify(CX.filt)); } catch (e) {}
  $("#cxSheet").classList.add("hidden");
  cxApply();
};
$("#cxSheet").addEventListener("click", (e) => { if (e.target.id === "cxSheet") $("#cxSheet").classList.add("hidden"); });
$("#cxFilters").addEventListener("click", (e) => {
  const s = e.target.closest("[data-scope]");
  if (s) {
    CX.filt.countries = []; CX.filt.langs = []; CX.filt.interests = [];
    CX.filt.scope = s.dataset.scope;
    $$("#cxFilters [data-scope]").forEach((b) => b.classList.toggle("on", b === s));
    try { localStorage.setItem("mixo_cx_filter2", JSON.stringify(CX.filt)); } catch (err) {}
    return cxApply();
  }
  if (e.target.closest("#cxFPrem")) openFilter();
});

// ---------- EDIT CARD (tap your circle, top right) ----------
var CD = { int: [], look: "chat", frame: "neon", country: "real", tab: "p" };
function cdPaintTop() {
  const p = MIXO.profile || {};
  setAv($("#cdAv"), p.avatar_url, p.display_name || p.username);
  paintFrame($("#cdRing"), CD.frame, CX.premium);
}
function cdPaintChips() {
  $("#cdInts").innerHTML = INTERESTS.map((i) => `<button type="button" class="it${CD.int.includes(i[0]) ? " on" : ""}${!CD.int.includes(i[0]) && CD.int.length >= MAX_INTERESTS ? " dis" : ""}" data-k="${i[0]}">${svgI(i[0])}${esc(i[1])}</button>`).join("");
  $("#cdIntN").textContent = CD.int.length + "/" + MAX_INTERESTS;
}
function cdPaintFrames() {
  $("#cdFrames").innerHTML = FRAMES.map((f) => `<button type="button" class="fb fr${f.premium && !CX.premium ? " lock" : ""}${CD.frame === f.id ? " sel" : ""}" data-id="${f.id}" data-frame="${f.id}" data-anim="${f.anim === "static" ? "" : f.anim}" aria-label="${f.name}"><i></i>${f.premium ? svgI("crown") : ""}</button>`).join("");
}
function cdPaintCountry() {
  const real = (MIXO.profile || {}).real_country;
  $("#cdReal").textContent = real || "Not found yet";
  $('#cdCountry [data-v="real"]').disabled = !real;
  if (!real) CD.country = "none";
  $$("#cdCountry button").forEach((b) => b.classList.toggle("on", b.dataset.v === CD.country));
}
function cdTab(t) {
  CD.tab = t;
  $$("#cdTabs button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
  $$("#cardForm .cd-pane").forEach((p) => p.classList.toggle("hidden", p.dataset.p !== t));
}
function openCard() {
  if (!MIXO.user) return toast("Log in with your account to edit your card");
  const p = MIXO.profile || {}, c = cardOf(p);
  CD = { int: c.int.slice(), look: c.look, frame: c.frame, country: (p.country === "Earth" || p.country === "None") ? "none" : "real", tab: "p" };
  if (!CX.premium && (FRAMES.find((f) => f.id === CD.frame) || {}).premium) CD.frame = "neon";
  $("#cdName").value = p.display_name || "";
  $("#cdIntro").value = c.intro;
  $("#cdIntroN").textContent = c.intro.split(/\s+/).filter(Boolean).length + "/100 words";
  $("#cdViewN").textContent = fmt(CX.views || 0);
  const sel = $("#cdLang");
  sel.innerHTML = LANG_CODES.map((l) => `<option value="${l}">${esc(langName(l))}</option>`).join("");
  const want = c.lang || myLang();
  sel.value = LANG_CODES.includes(want) ? want : "en";
  $$("#cdLook button").forEach((b) => b.classList.toggle("on", b.dataset.v === CD.look));
  cdPaintTop(); cdPaintChips(); cdPaintFrames(); cdPaintCountry(); cdTab("p");
  $("#cdMsg").textContent = "";
  $("#cardSheet").classList.remove("hidden");
}
function closeCard() { $("#cardSheet").classList.add("hidden"); }
$("#cxRing").onclick = openCard;

// ---------- VIEW CARD: your card exactly the way other people see it ----------
try { (function () {
  const sheet = $("#cardSheet");
  const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3.2"/></svg>';
  const tab = document.createElement("button");
  tab.type = "button"; tab.id = "cdViewTab"; tab.className = "cd-viewtab";
  tab.innerHTML = '<span class="vt-eye">' + EYE + '</span><b>View card</b><svg class="vt-ch" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>';
  sheet.appendChild(tab);
  const pv = document.createElement("div");
  pv.id = "cardPv"; pv.className = "cvw hidden";
  pv.innerHTML = '<div class="cvw-aur"><i></i><i></i><i></i></div><div class="cvw-sp"><i></i><i></i><i></i><i></i><i></i><i></i></div>' +
    '<header class="cvw-top"><button type="button" class="cvw-x" aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m15 5-7 7 7 7"/></svg></button>' +
    '</header>' +
    '<div class="cvw-stage"><div class="cvw-ring"></div><div class="cvw-tilt" id="cvwTilt"><div class="cx-deck cvw-deck" id="cvwDeck"></div><span class="cvw-shine"></span></div></div>' +
    '<div class="cvw-ap"><button type="button" class="cvw-row" id="cvwRow" role="switch" aria-checked="false"><span class="cvw-ic"><svg class="x feet"><use href="#x-feet"/></svg></span><b>Show my profile</b><span class="cvw-sw"><i></i></span></button>' +
    '<button type="button" class="cvw-q" id="cvwQ" aria-label="What is this?" aria-expanded="false">?</button>' +
    '<div class="cvw-info" id="cvwInfo"><div class="cvw-in"><h4><span></span>How it works</h4><p><i class="on"></i><span><b>On</b> People in Connect can see your card, even when you are on another page of the app.</span></p><p><i></i><span><b>Off</b> They see your card only while you are on Connect.</span></p></div></div></div>' +
    '';
  document.body.appendChild(pv);

  const model = () => {
    const p = MIXO.profile || {}, real = p.real_country;
    const fr = (FRAMES.find((f) => f.id === CD.frame) || {}).premium && !CX.premium ? "neon" : CD.frame;
    return { id: "me-preview", n: $("#cdName").value.trim() || p.display_name || p.username || "You", u: p.username || "", a: p.avatar_url || "",
      c: CD.country === "none" || !real ? "None" : real, i: CD.int.slice(), t: $("#cdIntro").value.trim().slice(0, 1200), f: fr, p: CX.premium ? 1 : 0, l: $("#cdLang").value, k: CD.look,
      bn: CD.banner === undefined ? cardOf(p).banner : CD.banner };
  };
  const render = () => {
    const m = model(), deck = $("#cvwDeck");
    deck.innerHTML = personCard(m, 0);
    const c = deck.firstElementChild;
    paintFrame(c.querySelector(".cx-ring"), m.f, !!m.p);
    const call = c.querySelector(".pc-call"); if (call) call.innerHTML = "REQUEST";
    c.classList.remove("passed");
  };
  const place = () => {
    const panel = $("#cardForm");
    if (!panel || sheet.classList.contains("hidden")) return;
    tab.style.bottom = Math.min(panel.offsetHeight - 1, Math.max(80, window.innerHeight - 100)) + "px";
  };
  if (window.ResizeObserver) new ResizeObserver(place).observe($("#cardForm"));
  new MutationObserver(() => { requestAnimationFrame(place); }).observe(sheet, { attributes: true, attributeFilter: ["class"] });
  window.addEventListener("resize", place);
  const row = $("#cvwRow", pv), qb = $("#cvwQ", pv), info = $("#cvwInfo", pv);
  const paintAp = () => { const on = cxAppearOn(); row.classList.toggle("on", on); row.setAttribute("aria-checked", on ? "true" : "false"); };
  row.onclick = () => { cxAppearTap(); paintAp(); };
  qb.onclick = () => { const o = info.classList.toggle("open"); qb.classList.toggle("on", o); qb.setAttribute("aria-expanded", o ? "true" : "false"); };
  tab.onclick = () => { render(); paintAp(); info.classList.remove("open"); qb.classList.remove("on"); pv.classList.remove("hidden"); void pv.offsetWidth; pv.classList.add("in"); pcMore(pv); };
  const close = () => { pv.classList.remove("in"); setTimeout(() => pv.classList.add("hidden"), 220); };
  $(".cvw-x", pv).onclick = close;
  pv.addEventListener("click", (e) => {
    const up = e.target.closest(".pc-up");
    if (up) pdOpen(model());
  });
  // the card leans a little where you touch it
  const tilt = $("#cvwTilt");
  const lean = (e) => { const r = tilt.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width - .5), y = ((e.clientY - r.top) / r.height - .5); tilt.style.transform = "perspective(900px) rotateY(" + (x * 14).toFixed(1) + "deg) rotateX(" + (-y * 12).toFixed(1) + "deg)"; };
  tilt.addEventListener("pointermove", lean);
  tilt.addEventListener("pointerdown", lean);
  ["pointerup", "pointercancel", "pointerleave"].forEach((n) => tilt.addEventListener(n, () => { tilt.style.transform = ""; }));
})(); } catch (e) {}
$("#cdTabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) cdTab(b.dataset.t); });
$("#cdCancel").onclick = closeCard;
$("#cardSheet").addEventListener("click", (e) => { if (e.target.id === "cardSheet") closeCard(); });
$("#cdCountry").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b || b.disabled) return; CD.country = b.dataset.v; cdPaintCountry(); });
$("#cdLook").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; CD.look = b.dataset.v; $$("#cdLook button").forEach((x) => x.classList.toggle("on", x === b)); });
$("#cdInts").addEventListener("click", (e) => {
  const b = e.target.closest(".it");
  if (!b) return;
  const k = b.dataset.k, i = CD.int.indexOf(k);
  if (i > -1) CD.int.splice(i, 1);
  else if (CD.int.length >= MAX_INTERESTS) return toast("Pick up to " + MAX_INTERESTS + " interests");
  else CD.int.push(k);
  cdPaintChips();
});
$("#cdIntro").addEventListener("input", (e) => { const w = e.target.value.match(/\S+\s*/g) || []; if (w.length > 100) e.target.value = w.slice(0, 100).join("").trim(); $("#cdIntroN").textContent = Math.min(w.length, 100) + "/100 words"; });
$("#cdFrames").addEventListener("click", (e) => {
  const b = e.target.closest(".fb");
  if (!b) return;
  const f = FRAMES.find((x) => x.id === b.dataset.id);
  if (f.premium && !CX.premium) return openPlans("frame");
  CD.frame = f.id;
  cdPaintFrames(); cdPaintTop();
});
$("#cdPhotoBtn").onclick = () => $("#cdPhotoIn").click();
$("#cdPhotoIn").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const blob = await openCropper(file, "avatar");
    if (!blob) return;
    $("#cdMsg").textContent = "Uploading photo...";
    await uploadPicture(blob, "avatar");
    $("#cdMsg").textContent = "";
    cdPaintTop();
  } catch (err) { $("#cdMsg").textContent = niceError(err.message); }
};
$("#cardForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("#cdMsg"), btn = $("#cdSave");
  const display_name = $("#cdName").value.trim();
  if (!display_name) { cdTab("p"); msg.textContent = "Enter a display name."; return; }
  btn.disabled = true; msg.textContent = "Saving...";
  try {
    const frame = (FRAMES.find((f) => f.id === CD.frame) || {}).premium && !CX.premium ? "neon" : CD.frame;
    const card = { int: CD.int, look: CD.look, intro: $("#cdIntro").value.trim().slice(0, 1200), frame, lang: $("#cdLang").value, banner: CD.banner === undefined ? cardOf(MIXO.profile).banner : CD.banner };
    const upd = { display_name, connect_card: card };
    const real = (MIXO.profile || {}).real_country;
    if (CD.country === "none") upd.country = "None"; else if (real) upd.country = real;
    const { data, error } = await sb.from("profiles").update(upd).eq("id", meId()).select().single();
    if (error) throw error;
    MIXO.profile = data;
    fillProfile(); cxRetrack();
    closeCard();
    toast("Card saved");
  } catch (err) {
    msg.textContent = /connect_card/.test(err.message || "") ? "Run mixo_connect2.sql in Supabase first." : niceError(err.message);
  } finally { btn.disabled = false; }
});

// ---------- Premium screen ----------
const PL_ICON = { weekly: svgI("bolt"), monthly: svgI("globe"), yearly: svgI("globe") };
const PL_WHY = {
  filter: "Any country, language or interest is Premium",
  skip: "Free members get " + FREE_SKIPS + " skips a day",
  frame: "Animated frames are Premium",
  views: "Seeing who viewed you is Premium",
  back: "Calling people you passed is Premium",
};
function openPlans(why) {
  const st = $("#plStatus");
  let msg = "";
  if (CX.premium && CX.until) msg = "Premium until " + new Date(CX.until).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  else if (PL_WHY[why]) msg = PL_WHY[why];
  st.textContent = msg;
  st.classList.toggle("hidden", !msg);
  plansRender();
  $("#plans").scrollTop = 0;
  $("#plans").classList.remove("hidden");
}
function plansRender() {
  $("#plCards").innerHTML = PLANS.map((p) =>
    `<button type="button" class="pl-card${p.id === PL.sel ? " on" : ""}" data-id="${p.id}">${p.badge ? `<span class="pl-badge">${p.badge}</span>` : ""}<span class="pl-tick">${svgI("check")}</span>${PL_ICON[p.id]}<b class="n">${p.name}</b><b class="p">$${p.price}</b>${p.id === "yearly" ? `<small>${p.sub}</small>` : ""}${p.save ? `<span class="pl-save">${p.save}</span>` : ""}${p.id === "weekly" ? `<small>${p.sub}</small>` : ""}${p.note ? `<small>${p.note}</small>` : ""}</button>`
  ).join("");
  const p = PLANS.find((x) => x.id === PL.sel);
  $("#plGo").textContent = (CX.premium ? "EXTEND WITH " : "CONTINUE WITH ") + p.name.toUpperCase();
}
$("#plCards").addEventListener("click", (e) => {
  const b = e.target.closest(".pl-card");
  if (!b) return;
  PL.sel = b.dataset.id;
  plansRender();
});
$("#plClose").onclick = () => $("#plans").classList.add("hidden");
$("#plGo").onclick = () => {
  if (!MIXO.user) return toast("Log in to get Premium.");
  const link = PAY_LINKS[PL.sel];
  if (!link) return toast("Payments aren't connected yet.");
  location.href = link + (link.includes("?") ? "&" : "?") + "reference_id=" + encodeURIComponent(meId());
};

$("#cxPrem").onclick = () => openPlans();
$("#cxUpgrade").onclick = () => openPlans("limit");


// ============ CHAT MENU (three dots in a chat): report, block, mute messages, mute calls, pin to top ============
function cpAll() { try { return JSON.parse(localStorage.getItem("mixo_cp") || "{}") || {}; } catch (e) { return {}; } }
function cpGet(uid) { return cpAll()[uid] || {}; }
function cpSet(uid, k, v) { const all = cpAll(), o = all[uid] || {}; if (v) o[k] = 1; else delete o[k]; if (Object.keys(o).length) all[uid] = o; else delete all[uid]; try { localStorage.setItem("mixo_cp", JSON.stringify(all)); } catch (e) {} }
let cpCtx = null;
function cpPaint() {
  if (!cpCtx) return;
  const s = cpGet(cpCtx.uid), blocked = isBlocked(cpCtx.uid), user = cpCtx.user || "user";
  const tg = (k, on) => `<button type="button" class="tgl ${on ? "on" : ""}" data-t="${k}" role="switch" aria-checked="${!!on}"></button>`;
  $("#cpBody").innerHTML = `
    <button type="button" class="cprow" data-a="report">${ni("flag")}<i class="cpv"></i><span>Report</span>${ni("chev", "cpc")}</button>
    <button type="button" class="cprow red" data-a="block">${ni("block")}<i class="cpv"></i><span>${blocked ? "Unblock" : "Block"}</span>${ni("chev", "cpc")}</button>
    <div class="cprow" data-r="m">${ni("mutechat")}<i class="cpv"></i><span>Mute messages</span>${tg("m", s.m)}</div>
    <div class="cprow" data-r="c">${ni("mutecall")}<i class="cpv"></i><span>Mute calls</span>${tg("c", s.c)}</div>
    <div class="cprow" data-r="p">${ni("pinpush")}<i class="cpv"></i><span>Pin to top</span>${tg("p", s.p)}</div>
    <button type="button" class="cprow cancel" data-a="x"><span>Cancel</span></button>`;
}
function openChatMenu() {
  if (!MIXO.user || !sb) return toast("Log in with a real account first.");
  if (!chat.uid || chat.uid === meId()) return;
  cpCtx = { uid: chat.uid, user: (chat.user || {}).username };
  cpPaint();
  $("#cpSheet").classList.remove("hidden");
}
$("#chatMore").onclick = openChatMenu;
$("#cpSheet").addEventListener("click", (e) => {
  const sh = $("#cpSheet");
  if (e.target === sh) return sh.classList.add("hidden");
  const c = cpCtx; if (!c) return;
  const t = e.target.closest("[data-t]"), row = e.target.closest("[data-r]");
  if (t || row) {
    const k = (t || row).dataset.t || row.dataset.r, on = !cpGet(c.uid)[k];
    cpSet(c.uid, k, on); cpPaint(); renderInbox();
    toast(({ m: on ? "Messages muted" : "Messages unmuted", c: on ? "Calls muted" : "Calls unmuted", p: on ? "Pinned to top" : "Unpinned" })[k]);
    return;
  }
  const b = e.target.closest("[data-a]"); if (!b) return;
  sh.classList.add("hidden");
  const user = c.user || "user";
  if (b.dataset.a === "report") openReport({ uid: c.uid, user, type: "user", id: c.uid });
  else if (b.dataset.a === "block") isBlocked(c.uid) ? unblockUser(c.uid, user) : blockUserFlow(c.uid, user);
});

// ============ open the story you replied to ============
function openStoryRef(id, uid) {
  let gi = -1, ii = 0;
  if (id) ST.groups.forEach((g, i) => g.items.forEach((s, k) => { if (String(s.id) === String(id)) { gi = i; ii = k; } }));
  if (gi < 0 && uid) { gi = ST.groups.findIndex((g) => g.uid === uid); ii = 0; }
  if (gi < 0) return toast("That story isn't available anymore.");
  ST.gi = gi; ST.i = ii; pauseAll();
  $("#stView").classList.remove("hidden");
  stShow();
}

// ============ SETTINGS: all the pages behind the Settings screen ============
const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
const sErr = (e) => { const m = (e && e.message) || ""; return /does not exist|schema cache|could not find|column|policy/i.test(m) ? "Run mixo_settings.sql in Supabase first." : m || "Something went wrong."; };
const settingsOpen = () => !$("#settingsPg").classList.contains("hidden");
function openSettings() {
  $("#settingsPg").classList.remove("hidden");
}
$("#setBtn").onclick = openSettings;
$("#stBack").onclick = () => $("#settingsPg").classList.add("hidden");
$("#subBack").onclick = () => $("#setSub").classList.add("hidden");
$("#stLogout").onclick = () => $("#logoutBtn").onclick();
function sub(title, html, mount, ico, cls) {
  const pg = $("#setSub");
  pg.className = "stpg nsub " + (cls || "");
  $("#subTitle").textContent = title;
  $("#subLogo").innerHTML = ni(ico || "user");
  $("#subBody").innerHTML = html;
  pg.classList.remove("hidden");
  pg.scrollTop = 0;
  if (mount) mount($("#subBody"));
}
const toggleHTML = (id, on, label, note) => `<div class="strow"><div>${label}${note ? `<small>${note}</small>` : ""}</div><button type="button" class="tgl ${on ? "on" : ""}" id="${id}" aria-label="${label}"></button></div>`;
async function saveProfile(patch) {
  const r = await sb.from("profiles").update(patch).eq("id", meId()).select().single();
  if (r.error) { toast(sErr(r.error)); return false; }
  MIXO.profile = r.data;
  return true;
}
const PG = {};

// ----- Security And Permissions -----
const PERMS = [["camera", "Camera"], ["microphone", "Microphone"], ["geolocation", "Location"], ["notifications", "Notifications"]];
async function permState(n) {
  try {
    if (n === "notifications" && "Notification" in window) return Notification.permission === "default" ? "prompt" : Notification.permission;
    return (await navigator.permissions.query({ name: n })).state;
  } catch (e) { return "unknown"; }
}
async function permAsk(n) {
  try {
    if (n === "camera" || n === "microphone") { const s = await navigator.mediaDevices.getUserMedia(n === "camera" ? { video: true } : { audio: true }); s.getTracks().forEach((t) => t.stop()); }
    else if (n === "geolocation") await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 8000 }));
    else if ("Notification" in window) await Notification.requestPermission();
  } catch (e) {}
}
// ===== new look for every settings page =====
const NIC = {
  lock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/><circle cx="12" cy="16" r="1.2"/>',
  shieldlock: '<path d="M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6z"/><rect x="9" y="10.5" width="6" height="5" rx="1"/><path d="M10.2 10.5V9.2a1.8 1.8 0 0 1 3.6 0v1.3"/>',
  shield: '<path d="M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6z"/><path d="M9 12l2.2 2.2L15.5 10"/>',
  shielduser: '<path d="M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6z"/><circle cx="12" cy="10" r="2.3"/><path d="M8 16c.6-2 2.2-2.8 4-2.8s3.4.8 4 2.8"/>',
  datasave: '<path d="M12 4v10M8 10.5l4 4 4-4"/><path d="M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15"/>',
  leaf: '<path d="M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6z"/><path d="M9 15c0-4 3-6 6-6 0 4-2 6-6 6zM9 15l3-3"/>',
  camera: '<path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6"/>',
  pin: '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
  bell: '<path d="M6 17v-6a6 6 0 0 1 12 0v6l1.5 2h-15z"/><path d="M10 21h4"/>',
  user: '<circle cx="12" cy="8" r="3.6"/><path d="M5 20c0-4 3.2-6 7-6s7 2 7 6"/>',
  users: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.4"/><path d="M3 19c0-3.4 2.7-5 6-5s6 1.6 6 5M15.5 14.3c3 0 5.5 1.3 5.5 4.7"/>',
  block: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>',
  chat: '<path d="M4 5h16v11H11l-4 4v-4H4z"/><path d="M8 10.5h8"/>',
  help: '<path d="M4 5h16v11H11l-4 4v-4H4z"/><path d="M10 9.5a2 2 0 1 1 3 1.7c-.7.4-1 .8-1 1.5M12 14.5v.2"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  trash: '<path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6"/>',
  db: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3 3 7 3s7-1.3 7-3v-6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.4"/>',
  play: '<path d="M8 5v14l11-7z" fill="currentColor"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.5-5.8L4 8.5M4 4v4.5h4.5M12 8v4.5l3 2"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  broom: '<path d="M14 3l5 5-6 6-5-5zM8 9l-4 8 3 3 8-4"/>',
  flag: '<path d="M6 21V4M6 5h11l-2 4 2 4H6"/>',
  mutechat: '<path d="M4 5h16v11H11l-4 4v-4H4z"/><path d="M3 3l18 18"/>',
  mutecall: '<path d="M5 4l3-1 2 5-2 1.5a11 11 0 0 0 5.5 5.5L15 13l5 2-1 3a2 2 0 0 1-2 1A14 14 0 0 1 4 6a2 2 0 0 1 1-2z"/><path d="M16 3l5 5M21 3l-5 5"/>',
  pinpush: '<path d="M9 3h6l-1 6 3 3v2H7v-2l3-3zM12 14v7"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  login: '<path d="M10 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h4M14 8l4 4-4 4M18 12H9"/>',
};
NIC.logout = '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 8l-4 4 4 4M6 12h10"/>';
NIC.userplus = '<circle cx="10" cy="8" r="3.6"/><path d="M3.5 20c.6-3.6 3.2-5.6 6.5-5.6s5.9 2 6.5 5.6M19 7v6M16 10h6"/>';
const ni = (n, c = "") => `<svg class="ni ${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${NIC[n] || ""}</svg>`;
const nTgl = (id, on, attrs = "") => `<button type="button" class="tgl ${on ? "on" : ""}" id="${id}" ${attrs} role="switch" aria-checked="${!!on}"></button>`;
const nEmpty = (t = "Nothing here yet.") => `<div class="nempty"><div class="nbell">${ni("bell")}<i></i><i></i><i></i></div><b>${t}</b></div>`;

// ----- Security And Permissions (no ring around the logo) -----
PG.security = () => sub("Security and Permissions", `
  <div class="ncard"><div class="nhd">${ni("lock")}<b>Change password</b></div>
    <label class="nin">${ni("lock")}<input id="pwOld" type="password" placeholder="Old password" autocomplete="current-password"></label>
    <label class="nin">${ni("lock")}<input id="pwNew" type="password" placeholder="New password" autocomplete="new-password"></label>
    <button type="button" class="nbig" id="pwSave">Update password</button><p class="stmsg" id="pwMsg"></p></div>
  <div class="ncard"><div class="nhd">${ni("shield")}<b>Permissions</b></div><div id="permList"></div></div>
  <div class="ncard"><div class="nhd">${ni("users")}<b>Devices</b></div><button type="button" class="nline" id="outAll">Log out of all devices</button></div>
  <div class="ncard"><button type="button" class="nline danger" id="delAcc">Delete my account</button></div>`, () => {
  const ICO = { camera: "camera", microphone: "mic", geolocation: "pin", notifications: "bell" };
  const paint = async () => {
    let html = "";
    for (const [k, label] of PERMS) { const s = await permState(k); html += `<div class="nrow">${ni(ICO[k])}<span>${label}</span>${nTgl("pm-" + k, s === "granted", `data-perm="${k}"`)}</div>`; }
    $("#permList").innerHTML = html;
  };
  paint();
  $("#permList").onclick = async (e) => {
    const t = e.target.closest("[data-perm]"); if (!t) return;
    if (t.classList.contains("on")) return toast("To turn this off, use your phone's Settings for this app or browser.");
    await permAsk(t.dataset.perm); paint();
  };
  $("#pwSave").onclick = async () => {
    const o = $("#pwOld").value, a = $("#pwNew").value, m = $("#pwMsg");
    m.style.color = "#ff9db0";
    if (!o) return (m.textContent = "Type your old password.");
    if (a.length < 6) return (m.textContent = "Use at least 6 characters.");
    if (a === o) return (m.textContent = "The new password must be different.");
    m.textContent = "...";
    const chk = await sb.auth.signInWithPassword({ email: MIXO.user.email, password: o });
    if (chk.error) return (m.textContent = "Your old password is wrong.");
    const r = await sb.auth.updateUser({ password: a });
    if (r.error) return (m.textContent = r.error.message);
    sb.rpc("log_account", { p_event: "Changed password" }); logLocal("Changed password");
    $("#pwOld").value = $("#pwNew").value = ""; m.style.color = "#7fe0a0"; m.textContent = "Password updated.";
  };
  $("#outAll").onclick = async () => {
    if (!(await confirmBox("Log out everywhere?", "You'll be logged out on every phone and browser.", "Log out"))) return;
    LS.set("mixo_accts", LS.get("mixo_accts", []).filter((a) => a.id !== meId()));
    await sb.auth.signOut({ scope: "global" });
    location.reload();
  };
  $("#delAcc").onclick = () => $("#setDelete").onclick();
}, "shieldlock");

// ----- Share Profile: unique link + unique QR code -----
PG.share = () => {
  const u = (MIXO.profile || {}).username;
  if (!u) return toast("Set a username first.");
  const link = location.href.split("#")[0] + "#u=" + encodeURIComponent(u);
  sub("Share Profile", `<div class="scard"><div class="qrbox" id="qrBox"></div><p class="shl">@${esc(u)}</p><p class="shl" style="font-size:12px">${esc(link)}</p>
    <button type="button" class="pbtn main" id="shCopy">Copy link</button><button type="button" class="pbtn line" id="shShare">Share</button></div>`, () => {
    try { const q = qrcode(0, "M"); q.addData(link); q.make(); $("#qrBox").innerHTML = q.createSvgTag(6, 2); }
    catch (e) { $("#qrBox").textContent = "QR code unavailable."; }
    $("#shCopy").onclick = async () => { try { await navigator.clipboard.writeText(link); toast("Link copied"); } catch (e) { toast("Couldn't copy the link."); } };
    $("#shShare").onclick = async () => { try { if (navigator.share) await navigator.share({ title: "MIXO", text: "Follow me on MIXO", url: link }); else { await navigator.clipboard.writeText(link); toast("Link copied"); } } catch (e) {} };
  });
};
function closeOverlays() {
  ["#comSheet", "#viewSheet", "#listSheet", "#actSheet"].forEach((s) => $(s).classList.add("hidden"));
  try { if (typeof closeVidCard === "function") closeVidCard(); } catch (e) {}
}
async function openUserById(id) {
  if (!id || !sb) return;
  closeOverlays();
  if (id === meId()) return go("profile");
  let p = inbox.profiles.get(id);
  if (!p || p.bio === undefined) {
    const r = await sb.from("profiles").select("id,username,display_name,avatar_url,bio,country").eq("id", id).maybeSingle();
    if (!r.data) return toast("That profile doesn't exist.");
    p = r.data; inbox.profiles.set(id, p);
  }
  openCreator({ uid: p.id, user: p.username, name: p.display_name || p.username, avatar: p.avatar_url, bio: p.bio || "", country: p.country || "", profile: { following: 0, followers: 0, likes: 0 } });
}
async function openUserByName(name) {
  const r = await sb.from("profiles").select("id,username,display_name,avatar_url,bio,country").eq("username", name).maybeSingle();
  if (!r.data) return toast("That profile doesn't exist.");
  const p = r.data;
  if (p.id === meId()) return go("profile");
  openCreator({ uid: p.id, user: p.username, name: p.display_name || p.username, avatar: p.avatar_url, bio: p.bio || "", country: p.country || "", profile: { following: 0, followers: 0, likes: 0 } });
}
function openFromHash() {
  if (!MIXO.user) return;
  let m = location.hash.match(/^#post=(.+)$/);
  if (m) { history.replaceState(null, "", location.href.split("#")[0]); return openPostView(decodeURIComponent(m[1])); }
  m = location.hash.match(/^#u=(.+)$/);
  if (m) { history.replaceState(null, "", location.href.split("#")[0]); openUserByName(decodeURIComponent(m[1])); }
}

// ----- Private Account -----
PG.private = () => sub("Private account", `<div class="ncard glow"><div class="nrow big">${ni("lock", "lg")}<i class="nvr"></i><span>Private account</span>${nTgl("prvT", !!(MIXO.profile || {}).is_private)}</div><hr class="nhr"><p class="ntxt">When your account is private, only people who follow you can see your videos, topics and photos. Everyone else sees that the account is private.</p></div>`, () => {
  $("#prvT").onclick = async () => {
    const on = !$("#prvT").classList.contains("on");
    if (await saveProfile({ is_private: on })) $("#prvT").classList.toggle("on", on);
  };
}, "lock");

// ----- Activity Center: watch history + account history -----
let devModel = "";
try { if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) navigator.userAgentData.getHighEntropyValues(["model", "platformVersion"]).then((h) => { devModel = h.model || ""; }).catch(() => {}); } catch (e) {}
const devName = () => {
  const u = navigator.userAgent;
  const iosV = (u.match(/OS (\d+)[_\d]*/) || [])[1], andV = (u.match(/Android (\d+)/) || [])[1];
  const os = /iPhone/.test(u) ? "iPhone" + (iosV ? " · iOS " + iosV : "") : /iPad/.test(u) ? "iPad" + (iosV ? " · iPadOS " + iosV : "") : /Android/.test(u) ? (devModel || "Android phone") + (andV ? " · Android " + andV : "") : /Windows/.test(u) ? "Windows PC" : /Mac/.test(u) ? "Mac" : /Linux/.test(u) ? "Linux PC" : "Device";
  const br = /CriOS|Chrome/.test(u) ? "Chrome" : /FxiOS|Firefox/.test(u) ? "Firefox" : /EdgiOS|Edg\//.test(u) ? "Edge" : /Safari/.test(u) ? "Safari" : "Browser";
  return os + " · " + br;
};
// where the person is: city and country (exact place if location is allowed, otherwise from the network)
let placeCache = LS.get("mixo_place", "");
async function findPlace() {
  try {
    const pos = await getPosition();
    const r = await fetch("https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=" + pos.coords.latitude + "&longitude=" + pos.coords.longitude + "&localityLanguage=en");
    const j = await r.json();
    const p = [j.locality || j.city, j.principalSubdivision, j.countryName].filter(Boolean);
    if (p.length) return p.filter((x, i) => p.indexOf(x) === i).join(", ");
  } catch (e) {}
  try {
    const r = await fetch("https://ipapi.co/json/");
    const j = await r.json();
    const p = [j.city, j.region, j.country_name].filter(Boolean);
    if (p.length) return p.filter((x, i) => p.indexOf(x) === i).join(", ");
  } catch (e) {}
  return "";
}
async function logLocal(e, quick) {
  const id = meId(); if (!id) return;
  const entry = { e, d: devName(), l: placeCache, n: (MIXO.profile || {}).username || "", u: id, t: Date.now() };
  const save = () => { const l = LS.get("mixo_hist", []); l.unshift(entry); LS.set("mixo_hist", l.slice(0, 100)); };
  if (quick) { save(); return; }
  const p = await Promise.race([findPlace(), new Promise((r) => setTimeout(() => r(""), 6000))]);
  if (p) { placeCache = p; LS.set("mixo_place", p); entry.l = p; }
  save();
}
PG.activity = () => sub("Activity center", `<div class="nseg"><button type="button" class="on" data-t="w">${ni("play")}<span>Watch history</span></button><button type="button" data-t="a">${ni("history")}<span>Account history</span></button></div><div id="actBody2"></div>`, () => {
  const show = async (t) => {
    $$(".nseg button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
    const box = $("#actBody2");
    box.innerHTML = '<p class="stp c">...</p>';
    if (t === "w") {
      const me = meId();
      const local = LS.get("mixo_watch_" + me, []);
      const r = await sb.from("watch_history").select("post_id,watched_at").order("watched_at", { ascending: false }).limit(60);
      const srv = r.error ? [] : r.data.map((x) => ({ id: String(x.post_id), t: +new Date(x.watched_at) }));
      const seen = new Set(), all = [...srv, ...local].sort((a, b) => b.t - a.t).filter((x) => !seen.has(x.id) && seen.add(x.id)).slice(0, 60);
      if (!all.length) return (box.innerHTML = nEmpty());
      const ids = all.map((x) => x.id);
      let list = [];
      try { list = await queryPosts((q) => q.in("id", ids)); } catch (e) {}
      list = list.filter((p) => p.type === "video" || p.img);
      list.sort((a, b) => ids.indexOf(String(a.id)) - ids.indexOf(String(b.id)));
      if (!list.length) return (box.innerHTML = nEmpty());
      box.innerHTML = '<button type="button" class="nline danger" id="clrW">Clear watch history</button><div class="pgrid">' + list.map(videoTile).join("") + "</div>";
      $("#clrW").onclick = async () => {
        if (!(await confirmBox("Clear watch history?", "Your watch history will be deleted.", "Clear"))) return;
        await sb.rpc("clear_watch"); LS.set("mixo_watch_" + me, []); logWatchSeen.clear(); toast("Watch history cleared"); show("w");
      };
    } else {
      const me = meId();
      const keep = /^(Logged in|Logged out|Signed up)/;
      const loc = LS.get("mixo_hist", []).filter((x) => x.u === me && keep.test(x.e)).map((x) => ({ e: x.e, d: x.d, l: x.l, t: x.t }));
      const r = await sb.from("account_history").select("event,detail,created_at").order("created_at", { ascending: false }).limit(100);
      const srv = r.error ? [] : r.data.filter((x) => keep.test(x.event)).map((x) => ({ e: x.event, d: "Another device", l: "", t: +new Date(x.created_at) }))
        .filter((s) => !loc.some((l) => Math.abs(l.t - s.t) < 90000 && s.e.slice(0, 6) === l.e.slice(0, 6)));
      const all = [...loc, ...srv].sort((a, b) => b.t - a.t);
      const IC = { "Logged in": "login", "Logged out": "logout", "Signed up": "userplus" };
      box.innerHTML = all.length ? '<div class="alist">' + all.map((x) => { const k = x.e.match(keep)[0]; return `<div class="aev ${k.replace(" ", "")}"><i class="aic">${ni(IC[k])}</i><div class="atx"><b>${k}</b><span>${esc(x.d || "")}</span>${x.l ? `<em>${ni("pin")}${esc(x.l)}</em>` : ""}</div><small>${esc(new Date(x.t).toLocaleDateString([], { month: "short", day: "numeric" }))}<br>${esc(new Date(x.t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}</small></div>`; }).join("") + "</div>" : nEmpty();
    }
  };
  $(".nseg").onclick = (e) => { const b = e.target.closest("button"); if (b) show(b.dataset.t); };
  $("#actBody2").onclick = (e) => { const t = e.target.closest(".pt"); if (!t) return; openVidCard(t.dataset.id, gridIds("#actBody2 .pt")); };
  show("w");
}, "history");


const logWatchSeen = new Set();
function logWatch(id) {
  id = String(id);
  const p = postCache.get(id);
  if (!sb || !MIXO.user || !p || p.uid === meId() || (p.type && p.type !== "video") || logWatchSeen.has(id)) return;
  logWatchSeen.add(id);
  { const k = "mixo_watch_" + meId(), l = LS.get(k, []).filter((x) => x.id !== id); l.unshift({ id, t: Date.now() }); LS.set(k, l.slice(0, 100)); }
  sb.rpc("log_watch", { p_post: id });
}
{ const _rv = recordView; recordView = function (id) { logWatch(id); return _rv(id); }; }

// ----- Audience Control -----
PG.audience = () => {
  const p = MIXO.profile || {};
  const IC = { everyone: "users", following: "user", nobody: "block" };
  const opts = (k, cur) => [["everyone", "Everyone"], ["following", "People I follow"], ["nobody", "No one"]].map(([v, t]) => `<button type="button" class="nopt ${cur === v ? "on" : ""}" data-k="${k}" data-v="${v}">${ni(IC[v])}<span>${t}</span>${ni("check", "ck")}</button>`).join("");
  sub("Audience control", `<div class="ncard"><div class="nhd">${ni("chat")}<b>Who can message you</b></div>${opts("dm_privacy", p.dm_privacy || "everyone")}</div><div class="ncard"><div class="nhd">${ni("chat")}<b>Who can comment on your posts</b></div>${opts("comment_privacy", p.comment_privacy || "everyone")}</div>`, (b) => {
    b.onclick = async (e) => {
      const o = e.target.closest(".nopt");
      if (!o) return;
      if (await saveProfile({ [o.dataset.k]: o.dataset.v })) $$(`.nopt[data-k="${o.dataset.k}"]`).forEach((x) => x.classList.toggle("on", x === o));
    };
  }, "shielduser");
};

// ----- Free Up Space -----
const fmtMB = (b) => b >= 1073741824 ? (b / 1073741824).toFixed(2) + " GB" : (b / 1048576).toFixed(1) + " MB";
// bytes downloaded since the app opened (only counts files the browser reports sizes for)
const NETB = { n: 0 };
try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { NETB.n += e.transferSize || e.encodedBodySize || 0; })).observe({ type: "resource", buffered: true }); } catch (e) {}
PG.space = () => sub("Free up space", `<div class="ncard">
  <div class="sptiles"><div class="sptile">${ni("db")}<b id="spUse">...</b><span>Saved here</span></div><div class="sptile">${ni("datasave")}<b id="spNet">...</b><span>This session</span></div></div>
  <button type="button" class="nbig wide" id="spClear">${ni("trash")}<span>Clear cache</span></button><p class="stmsg" id="spMsg" style="color:#7fe0a0"></p></div>
  <div class="ninfo">${ni("info", "ring")}<p>Clearing the cache removes temporary files like downloaded thumbnails. You stay logged in and keep your posts and messages.</p></div>`, () => {
  const paint = async () => {
    try { const e = await navigator.storage.estimate(); $("#spUse").textContent = fmtMB(e.usage || 0); } catch (er) { $("#spUse").textContent = "Unknown"; }
    $("#spNet").textContent = NETB.n ? fmtMB(NETB.n) : "Not available";
  };
  paint();
  $("#spClear").onclick = async () => {
    let before = 0;
    try { before = (await navigator.storage.estimate()).usage; } catch (e) {}
    try { if (window.caches) for (const k of await caches.keys()) await caches.delete(k); } catch (e) {}
    try { sessionStorage.clear(); signed.clear(); MXBUF.clear(); } catch (e) {}
    await paint();
    let after = before;
    try { after = (await navigator.storage.estimate()).usage; } catch (e) {}
    const freed = Math.max(0, before - after);
    $("#spMsg").textContent = freed ? "Cleared " + fmtMB(freed) : "Cache cleared";
  };
}, "trash", "space");

// ----- Save Data -----
const dsOn = () => LS.get("mixo_ds", false);
function dsApply() { document.documentElement.classList.toggle("datasaver", dsOn()); if (dsOn()) $$("video").forEach((v) => { v.preload = "none"; }); }
PG.data = () => sub("Save data", `<div class="ncard glow">
  <div class="nrow big">${ni("datasave", "lg")}<i class="nvr"></i><span id="dsState">${dsOn() ? "Save data is on" : "Save data is off"}</span>${nTgl("dsT", dsOn())}</div>
  <hr class="nhr"><p class="ntxt">Uses less mobile data while you scroll and watch.</p></div>
  <div class="ncard"><div class="nlist">
    <div class="nli">${ni("play")}<p><b>Videos wait for you</b>Nothing downloads until you press play.</p></div>
    <div class="nli">${ni("history")}<p><b>No background loading</b>The next video and story are not fetched ahead of time.</p></div>
    <div class="nli">${ni("info")}<p><b>Lighter previews</b>Thumbnails may load a little slower.</p></div>
  </div></div>`, () => {
  $("#dsT").onclick = () => { LS.set("mixo_ds", !dsOn()); $("#dsT").classList.toggle("on", dsOn()); $("#dsState").textContent = dsOn() ? "Save data is on" : "Save data is off"; dsApply(); };
}, "datasave");
new MutationObserver((ms) => { if (!dsOn()) return; ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) { if (n.tagName === "VIDEO") n.preload = "none"; n.querySelectorAll && n.querySelectorAll("video").forEach((v) => { v.preload = "none"; }); } })); }).observe(document.body, { childList: true, subtree: true });
dsApply();

// ----- Help Center -----
const FAQ = [
  ["How do I post a video?", "Tap the + button, choose Video, record or upload a clip, add a caption and tap Post."],
  ["How do I change my name or photo?", "Open Profile, tap Edit profile and change your display name, bio or photo."],
  ["Why can't I send more messages?", "Until someone accepts your message request you can send one message. After they accept you can chat freely."],
  ["How do I block or report someone?", "Open their profile or post, tap the three dots and choose Block or Report."],
  ["How do voice calls work?", "Open a chat with someone who accepted you and is online, then tap the phone button."],
  ["How do I make my account private?", "Settings > Private Account. Only people who follow you will see your posts."],
  ["How do I delete my account?", "Settings > Security And Permissions > Delete my account. This cannot be undone."],
];
// ----- Help Center -----
PG.help = () => sub("Help center", `<div class="ncard glow"><div class="nhd"><b>Frequently asked questions</b></div>${FAQ.map(([q, a]) => `<details class="nfaq"><summary>${q}</summary><p>${a}</p></details>`).join("")}</div>
  <div class="ncard glow"><div class="nhd"><b>Contact us</b></div><textarea class="nta" id="supTxt" rows="3" maxlength="1500" placeholder="Describe your problem"></textarea><button type="button" class="nbig hot" id="supSend">Send message</button><p class="stmsg" id="supMsg"></p></div>`, () => {
  $("#supSend").onclick = async () => {
    const t = $("#supTxt").value.trim(), m = $("#supMsg");
    if (!t) return;
    const r = await sb.rpc("send_support", { p_message: t });
    if (r.error) { m.style.color = "#ff9db0"; return (m.textContent = sErr(r.error)); }
    $("#supTxt").value = ""; m.style.color = "#7fe0a0"; m.textContent = "Thanks! We'll look into it.";
  };
}, "help");

// ----- Terms And Policies -----
PG.terms = () => sub("Terms and policies", `<div class="ncard glow big">
  <details class="nfaq open" open><summary>Terms of Service</summary><p>By using MIXO you agree to these terms. You must be at least 13 years old. You are responsible for your account and everything you post. Don't post anything illegal, hateful, sexual involving minors, violent, or that infringes someone else's rights. You keep ownership of your content and give MIXO permission to show it in the app. We may remove content or accounts that break these rules. The app is provided as is and features may change.</p></details>
  <details class="nfaq open" open><summary>Privacy Policy</summary><p>We store the information you give us (email, username, profile, posts, comments, messages) and basic usage like which videos you watch, so the app can work. Your country is detected from your location only to show it on your profile; we don't keep your coordinates. You can make your account private, block people, download your data and delete your account at any time in Settings. We don't sell your personal data.</p></details>
  <details class="nfaq open" open><summary>Community Guidelines</summary><p>Be kind. No bullying, threats or harassment. No nudity or sexual content. No spam, scams or fake accounts. Don't share other people's private information. Report anything that breaks these rules with the three-dot menu so we can review it.</p></details></div>`, null, "help");

// ----- Privacy Center -----
async function exportData() {
  const me = meId(), own = (t, c) => sb.from(t).select("*").eq(c, me);
  const [p, po, c, f, b] = await Promise.all([sb.from("profiles").select("*").eq("id", me), own("posts", "user_id"), own("post_comments", "user_id"), sb.from("follows").select("*").or(`follower_id.eq.${me},following_id.eq.${me}`), own("blocks", "blocker_id")]);
  const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), profile: p.data, posts: po.data, comments: c.data, follows: f.data, blocked: b.data }, null, 2)], { type: "application/json" });
  const file = new File([blob], "mixo-data.json", { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === "AbortError") return; } }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "mixo-data.json"; document.body.appendChild(a); a.click(); a.remove();
}
PG.privacy = () => {
  const nb = social.blocked ? social.blocked.size : 0;
  sub("Privacy center", `<button type="button" class="npill" data-go="blk">${ni("block", "c1")}<span>Blocked accounts</span>${ni("chev")}</button>
  <button type="button" class="npill" data-go="aud">${ni("users", "c2")}<span>Audience Control</span>${ni("chev")}</button>
  <button type="button" class="npill" data-go="exp">${ni("download", "c3")}<span>Download my data</span>${ni("chev")}</button>
  <button type="button" class="npill" data-go="clr">${ni("broom", "c4")}<span>Clear watch history</span>${ni("chev")}</button>
  <button type="button" class="ncard center" data-go="blk" style="margin-top:34px"><b>Blocked accounts</b><span>${nb ? nb + (nb === 1 ? " blocked account" : " blocked accounts") + ". Tap to manage." : "You haven't blocked anyone."}</span></button>`, (b) => {
    b.onclick = async (e) => {
      const r = e.target.closest("[data-go]");
      if (!r) return;
      const g = r.dataset.go;
      if (g === "blk") $("#setBlocked").onclick();
      else if (g === "aud") PG.audience();
      else if (g === "exp") { toast("Preparing your data..."); await exportData(); }
      else if (g === "clr" && (await confirmBox("Clear history?", "Your watch history will be deleted.", "Clear"))) { await sb.rpc("clear_watch"); LS.set("mixo_watch_" + meId(), []); logWatchSeen.clear(); toast("Watch history cleared"); }
    };
  }, "lock");
};

// ----- Switch Account -----
async function saveAcct() {
  if (!sb || !MIXO.user) return;
  const s = (await sb.auth.getSession()).data.session;
  if (!s) return;
  const pr = MIXO.profile || {};
  const list = LS.get("mixo_accts", []).filter((a) => a.id !== s.user.id);
  list.unshift({ id: s.user.id, email: s.user.email, name: pr.username || s.user.email, avatar: pr.avatar_url || "", at: s.access_token, rt: s.refresh_token });
  LS.set("mixo_accts", list.slice(0, 5));
}
if (sb) sb.auth.onAuthStateChange((e, s) => { if (s) setTimeout(saveAcct, 0); });
function acctForget() {   // only forget the session on this phone; never sign it out on the server (that kills the saved login)
  try { Object.keys(localStorage).filter((k) => /^sb-.*-auth-token/.test(k)).forEach((k) => localStorage.removeItem(k)); } catch (e) {}
}
PG.switch = () => {
  const list = LS.get("mixo_accts", []);
  sub("Switch Account", `<div class="scard">${list.map((a) => `<button type="button" class="arow" data-id="${esc(a.id)}"><div class="iav"></div><div>@${esc(a.name)}<small>${a.id === meId() ? "Current" : esc(a.email || "")}</small></div></button>`).join("") || '<p class="stp">...</p>'}</div><button type="button" class="pbtn main" id="addAcct" style="width:100%">Add account</button>`, (b) => {
    $$(".arow .iav", b).forEach((el, i) => setAv(el, list[i].avatar, list[i].name));
    let busy = false;
    b.onclick = async (e) => {
      if (busy) return;
      const a = e.target.closest(".arow");
      if (a) {
        const acc = list.find((x) => x.id === a.dataset.id);
        if (!acc || acc.id === meId()) return;
        busy = true; a.classList.add("busy"); toast("Switching...");
        try {
          await saveAcct();
          const r = await sb.auth.setSession({ access_token: acc.at, refresh_token: acc.rt });
          if (r.error || !r.data || !r.data.session) {
            LS.set("mixo_accts", LS.get("mixo_accts", []).filter((x) => x.id !== acc.id));
            toast("Please log in to @" + acc.name + " again.");
            acctForget();
            return setTimeout(() => location.reload(), 600);
          }
          const s = r.data.session;
          LS.set("mixo_accts", LS.get("mixo_accts", []).map((x) => (x.id === acc.id ? Object.assign({}, x, { at: s.access_token, rt: s.refresh_token }) : x)));
          setTimeout(() => location.reload(), 150);
        } catch (err) { busy = false; a.classList.remove("busy"); toast("Couldn't switch. Try again."); }
        return;
      }
      if (e.target.closest("#addAcct")) { busy = true; await saveAcct(); acctForget(); setTimeout(() => location.reload(), 150); }
    };
  });
};
{ const _lo = $("#logoutBtn").onclick; $("#logoutBtn").onclick = async () => {
  const id = MIXO.user && MIXO.user.id;
  if (id) LS.set("mixo_accts", LS.get("mixo_accts", []).filter((a) => a.id !== id));
  $("#settingsPg").classList.add("hidden"); $("#setSub").classList.add("hidden");
  return _lo();
}; }
let lastUid = null;
setInterval(() => {
  const id = MIXO.user && MIXO.user.id;
  if (id && id !== lastUid) { lastUid = id; saveAcct(); if (!sessionStorage.getItem("mixo_login_" + id)) { sessionStorage.setItem("mixo_login_" + id, "1"); { const ev = window.__signedUp ? "Signed up" : "Logged in"; window.__signedUp = false; sb.rpc("log_account", { p_event: ev }); logLocal(ev); } } }
  if (!id) lastUid = null;
}, 1500);

// ----- Language -----
const LANGS = [["en", "English"], ["es", "Español"], ["fr", "Français"], ["pt", "Português"], ["de", "Deutsch"], ["ar", "العربية"]];
const ROWS = [["Home", "Inicio", "Accueil", "Início", "Start", "الرئيسية"], ["Inbox", "Bandeja", "Messages", "Caixa de entrada", "Posteingang", "الوارد"], ["Explore", "Explorar", "Explorer", "Explorar", "Entdecken", "استكشاف"], ["Connect", "Conectar", "Connecter", "Conectar", "Verbinden", "تواصل"], ["Profile", "Perfil", "Profil", "Perfil", "Profil", "الملف الشخصي"], ["Settings", "Ajustes", "Paramètres", "Configurações", "Einstellungen", "الإعدادات"], ["SETTINGS", "AJUSTES", "PARAMÈTRES", "CONFIGURAÇÕES", "EINSTELLUNGEN", "الإعدادات"], ["Security And Permissions", "Seguridad y permisos", "Sécurité et autorisations", "Segurança e permissões", "Sicherheit und Berechtigungen", "الأمان والأذونات"], ["Share Profile", "Compartir perfil", "Partager le profil", "Compartilhar perfil", "Profil teilen", "مشاركة الملف"], ["Private Account", "Cuenta privada", "Compte privé", "Conta privada", "Privates Konto", "حساب خاص"], ["Activity Center", "Centro de actividad", "Centre d'activité", "Central de atividades", "Aktivitätszentrum", "مركز النشاط"], ["Audience Control", "Control de audiencia", "Contrôle de l'audience", "Controle de público", "Zielgruppenkontrolle", "التحكم بالجمهور"], ["Free Up Space", "Liberar espacio", "Libérer de l'espace", "Liberar espaço", "Speicher freigeben", "تحرير المساحة"], ["Save Data", "Ahorro de datos", "Économie de données", "Economia de dados", "Datensparen", "توفير البيانات"], ["Help Center", "Centro de ayuda", "Centre d'aide", "Central de ajuda", "Hilfezentrum", "مركز المساعدة"], ["Terms And Policies", "Términos y políticas", "Conditions et politiques", "Termos e políticas", "Bedingungen und Richtlinien", "الشروط والسياسات"], ["Privacy Center", "Centro de privacidad", "Centre de confidentialité", "Central de privacidade", "Datenschutzzentrum", "مركز الخصوصية"], ["Switch Account", "Cambiar de cuenta", "Changer de compte", "Trocar de conta", "Konto wechseln", "تبديل الحساب"], ["Log Out", "Cerrar sesión", "Se déconnecter", "Sair", "Abmelden", "تسجيل الخروج"], ["Log out", "Cerrar sesión", "Se déconnecter", "Sair", "Abmelden", "تسجيل الخروج"], ["Log in", "Iniciar sesión", "Se connecter", "Entrar", "Anmelden", "تسجيل الدخول"], ["Sign up", "Registrarse", "S'inscrire", "Cadastrar", "Registrieren", "إنشاء حساب"], ["Create account", "Crear cuenta", "Créer un compte", "Criar conta", "Konto erstellen", "إنشاء حساب"], ["Edit profile", "Editar perfil", "Modifier le profil", "Editar perfil", "Profil bearbeiten", "تعديل الملف"], ["Follow", "Seguir", "Suivre", "Seguir", "Folgen", "متابعة"], ["Following", "Siguiendo", "Abonné", "Seguindo", "Folge ich", "تتابعه"], ["Followers", "Seguidores", "Abonnés", "Seguidores", "Follower", "المتابعون"], ["Likes", "Me gusta", "J'aime", "Curtidas", "Likes", "الإعجابات"], ["Message", "Mensaje", "Message", "Mensagem", "Nachricht", "رسالة"], ["Messages", "Mensajes", "Messages", "Mensagens", "Nachrichten", "الرسائل"], ["Requests", "Solicitudes", "Demandes", "Pedidos", "Anfragen", "الطلبات"], ["Message...", "Mensaje...", "Message...", "Mensagem...", "Nachricht...", "رسالة..."], ["Videos", "Vídeos", "Vidéos", "Vídeos", "Videos", "فيديوهات"], ["Topics", "Temas", "Sujets", "Tópicos", "Themen", "مواضيع"], ["Photos", "Fotos", "Photos", "Fotos", "Fotos", "صور"], ["Pictures", "Imágenes", "Images", "Imagens", "Bilder", "صور"], ["Saved", "Guardados", "Enregistrés", "Salvos", "Gespeichert", "المحفوظات"], ["Trending", "Tendencias", "Tendances", "Em alta", "Trends", "الرائج"], ["Email", "Correo", "E-mail", "E-mail", "E-Mail", "البريد الإلكتروني"], ["Password", "Contraseña", "Mot de passe", "Senha", "Passwort", "كلمة المرور"], ["Username", "Usuario", "Nom d'utilisateur", "Nome de usuário", "Benutzername", "اسم المستخدم"], ["Display name", "Nombre visible", "Nom affiché", "Nome de exibição", "Anzeigename", "الاسم المعروض"], ["Your name", "Tu nombre", "Votre nom", "Seu nome", "Dein Name", "اسمك"], ["Bio", "Biografía", "Bio", "Bio", "Bio", "النبذة"], ["Add a bio", "Añade una biografía", "Ajouter une bio", "Adicionar bio", "Bio hinzufügen", "أضف نبذة"], ["Country", "País", "Pays", "País", "Land", "البلد"], ["Earth", "Tierra", "Terre", "Terra", "Erde", "الأرض"], ["Forgot password?", "¿Olvidaste tu contraseña?", "Mot de passe oublié ?", "Esqueceu a senha?", "Passwort vergessen?", "نسيت كلمة المرور؟"], ["Back to log in", "Volver a iniciar sesión", "Retour à la connexion", "Voltar ao login", "Zurück zur Anmeldung", "العودة لتسجيل الدخول"], ["Send reset link", "Enviar enlace", "Envoyer le lien", "Enviar link", "Link senden", "إرسال الرابط"], ["Show password", "Mostrar contraseña", "Afficher", "Mostrar senha", "Passwort zeigen", "إظهار كلمة المرور"], ["Cancel", "Cancelar", "Annuler", "Cancelar", "Abbrechen", "إلغاء"], ["Close", "Cerrar", "Fermer", "Fechar", "Schließen", "إغلاق"], ["Save", "Guardar", "Enregistrer", "Salvar", "Speichern", "حفظ"], ["Delete", "Eliminar", "Supprimer", "Excluir", "Löschen", "حذف"], ["Post", "Publicar", "Publier", "Publicar", "Posten", "نشر"], ["Send", "Enviar", "Envoyer", "Enviar", "Senden", "إرسال"], ["Next", "Siguiente", "Suivant", "Próximo", "Weiter", "التالي"], ["Back", "Atrás", "Retour", "Voltar", "Zurück", "رجوع"], ["Skip", "Omitir", "Passer", "Pular", "Überspringen", "تخطي"], ["Search", "Buscar", "Rechercher", "Buscar", "Suchen", "بحث"], ["Create", "Crear", "Créer", "Criar", "Erstellen", "إنشاء"], ["Upload", "Subir", "Importer", "Enviar", "Hochladen", "رفع"], ["Retake", "Repetir", "Reprendre", "Refazer", "Wiederholen", "إعادة"], ["Record", "Grabar", "Enregistrer", "Gravar", "Aufnehmen", "تسجيل"], ["Flip", "Girar", "Inverser", "Virar", "Wechseln", "قلب"], ["Timer", "Temporizador", "Minuteur", "Timer", "Timer", "المؤقت"], ["Comments", "Comentarios", "Commentaires", "Comentários", "Kommentare", "التعليقات"], ["Add a comment...", "Añade un comentario...", "Ajouter un commentaire...", "Adicionar comentário...", "Kommentar hinzufügen...", "أضف تعليقًا..."], ["Reply", "Responder", "Répondre", "Responder", "Antworten", "رد"], ["Reply with video", "Responder con vídeo", "Répondre en vidéo", "Responder com vídeo", "Mit Video antworten", "رد بفيديو"], ["Accept", "Aceptar", "Accepter", "Aceitar", "Annehmen", "قبول"], ["Reject", "Rechazar", "Refuser", "Recusar", "Ablehnen", "رفض"], ["Decline", "Rechazar", "Refuser", "Recusar", "Ablehnen", "رفض"], ["Answer", "Contestar", "Répondre", "Atender", "Annehmen", "رد"], ["Call", "Llamar", "Appeler", "Ligar", "Anrufen", "اتصال"], ["Calling...", "Llamando...", "Appel...", "Chamando...", "Anruf...", "جارٍ الاتصال..."], ["Mute", "Silenciar", "Muet", "Silenciar", "Stumm", "كتم"], ["Online", "En línea", "En ligne", "Online", "Online", "متصل"], ["Report", "Reportar", "Signaler", "Denunciar", "Melden", "إبلاغ"], ["Send report", "Enviar reporte", "Envoyer le signalement", "Enviar denúncia", "Meldung senden", "إرسال البلاغ"], ["Blocked accounts", "Cuentas bloqueadas", "Comptes bloqués", "Contas bloqueadas", "Gesperrte Konten", "الحسابات المحظورة"], ["Delete my account", "Eliminar mi cuenta", "Supprimer mon compte", "Excluir minha conta", "Mein Konto löschen", "حذف حسابي"], ["Language", "Idioma", "Langue", "Idioma", "Sprache", "اللغة"], ["Premium", "Premium", "Premium", "Premium", "Premium", "بريميوم"], ["Upgrade", "Mejorar", "Améliorer", "Atualizar", "Upgrade", "ترقية"], ["Recent", "Recientes", "Récents", "Recentes", "Zuletzt", "الأخيرة"], ["Filters", "Filtros", "Filtres", "Filtros", "Filter", "الفلاتر"], ["Friends", "Amigos", "Amis", "Amigos", "Freunde", "أصدقاء"], ["Interests", "Intereses", "Centres d'intérêt", "Interesses", "Interessen", "الاهتمامات"], ["Your card", "Tu tarjeta", "Votre carte", "Seu cartão", "Deine Karte", "بطاقتك"], ["Edit your card", "Edita tu tarjeta", "Modifier votre carte", "Editar seu cartão", "Karte bearbeiten", "عدّل بطاقتك"], ["Save card", "Guardar tarjeta", "Enregistrer la carte", "Salvar cartão", "Karte speichern", "حفظ البطاقة"], ["Anyone", "Cualquiera", "Tout le monde", "Qualquer pessoa", "Jeder", "أي شخص"], ["Story", "Historia", "Story", "Story", "Story", "قصة"], ["Your Story", "Tu historia", "Votre story", "Seu story", "Deine Story", "قصتك"], ["Add to Story", "Añadir a historia", "Ajouter à la story", "Adicionar ao story", "Zur Story hinzufügen", "أضف إلى القصة"], ["Original sound", "Sonido original", "Son original", "Som original", "Originalton", "الصوت الأصلي"], ["Video", "Vídeo", "Vidéo", "Vídeo", "Video", "فيديو"], ["Topic", "Tema", "Sujet", "Tópico", "Thema", "موضوع"], ["Preview", "Vista previa", "Aperçu", "Pré-visualização", "Vorschau", "معاينة"], ["Unlimited connects", "Conexiones ilimitadas", "Connexions illimitées", "Conexões ilimitadas", "Unbegrenzte Verbindungen", "اتصالات غير محدودة"], ["Cancel anytime.", "Cancela cuando quieras.", "Annulez à tout moment.", "Cancele quando quiser.", "Jederzeit kündbar.", "يمكنك الإلغاء في أي وقت."], ["CONTINUE", "CONTINUAR", "CONTINUER", "CONTINUAR", "WEITER", "متابعة"], ["Change password", "Cambiar contraseña", "Changer le mot de passe", "Alterar senha", "Passwort ändern", "تغيير كلمة المرور"], ["New password", "Nueva contraseña", "Nouveau mot de passe", "Nova senha", "Neues Passwort", "كلمة مرور جديدة"], ["Repeat new password", "Repite la contraseña", "Répétez le mot de passe", "Repita a senha", "Passwort wiederholen", "أعد كلمة المرور"], ["Update password", "Actualizar contraseña", "Mettre à jour", "Atualizar senha", "Passwort aktualisieren", "تحديث كلمة المرور"], ["Permissions", "Permisos", "Autorisations", "Permissões", "Berechtigungen", "الأذونات"], ["Camera", "Cámara", "Caméra", "Câmera", "Kamera", "الكاميرا"], ["Microphone", "Micrófono", "Microphone", "Microfone", "Mikrofon", "الميكروفون"], ["Location", "Ubicación", "Localisation", "Localização", "Standort", "الموقع"], ["Notifications", "Notificaciones", "Notifications", "Notificações", "Mitteilungen", "الإشعارات"], ["Allow", "Permitir", "Autoriser", "Permitir", "Erlauben", "السماح"], ["Allowed", "Permitido", "Autorisé", "Permitido", "Erlaubt", "مسموح"], ["Blocked", "Bloqueado", "Bloqué", "Bloqueado", "Blockiert", "محظور"], ["Not asked yet", "Aún no solicitado", "Pas encore demandé", "Ainda não solicitado", "Noch nicht gefragt", "لم يُطلب بعد"], ["Unknown", "Desconocido", "Inconnu", "Desconhecido", "Unbekannt", "غير معروف"], ["Devices", "Dispositivos", "Appareils", "Dispositivos", "Geräte", "الأجهزة"], ["Log out of all devices", "Cerrar sesión en todos los dispositivos", "Se déconnecter partout", "Sair de todos os dispositivos", "Auf allen Geräten abmelden", "تسجيل الخروج من كل الأجهزة"], ["Copy link", "Copiar enlace", "Copier le lien", "Copiar link", "Link kopieren", "نسخ الرابط"], ["Share", "Compartir", "Partager", "Compartilhar", "Teilen", "مشاركة"], ["Link copied", "Enlace copiado", "Lien copié", "Link copiado", "Link kopiert", "تم نسخ الرابط"], ["Watch History", "Historial de reproducción", "Historique de visionnage", "Histórico de vídeos", "Wiedergabeverlauf", "سجل المشاهدة"], ["Account History", "Historial de la cuenta", "Historique du compte", "Histórico da conta", "Kontoverlauf", "سجل الحساب"], ["Clear history", "Borrar historial", "Effacer l'historique", "Limpar histórico", "Verlauf löschen", "مسح السجل"], ["Nothing here yet.", "Nada por aquí todavía.", "Rien ici pour l'instant.", "Nada aqui ainda.", "Noch nichts hier.", "لا شيء هنا بعد."], ["Who can message you", "Quién puede escribirte", "Qui peut vous écrire", "Quem pode enviar mensagem", "Wer dir schreiben darf", "من يمكنه مراسلتك"], ["Who can comment on your posts", "Quién puede comentar", "Qui peut commenter", "Quem pode comentar", "Wer kommentieren darf", "من يمكنه التعليق"], ["Everyone", "Todos", "Tout le monde", "Todos", "Alle", "الجميع"], ["People I follow", "Personas que sigo", "Personnes que je suis", "Pessoas que sigo", "Personen, denen ich folge", "من أتابعهم"], ["No one", "Nadie", "Personne", "Ninguém", "Niemand", "لا أحد"], ["Storage used", "Almacenamiento usado", "Stockage utilisé", "Armazenamento usado", "Belegter Speicher", "المساحة المستخدمة"], ["Clear cache", "Borrar caché", "Vider le cache", "Limpar cache", "Cache leeren", "مسح الذاكرة المؤقتة"], ["Data saver", "Ahorro de datos", "Économiseur de données", "Economia de dados", "Datensparer", "موفر البيانات"], ["Frequently asked questions", "Preguntas frecuentes", "Questions fréquentes", "Perguntas frequentes", "Häufige Fragen", "الأسئلة الشائعة"], ["Contact us", "Contáctanos", "Nous contacter", "Fale conosco", "Kontakt", "اتصل بنا"], ["Send message", "Enviar mensaje", "Envoyer le message", "Enviar mensagem", "Nachricht senden", "إرسال الرسالة"], ["Terms of Service", "Términos de servicio", "Conditions d'utilisation", "Termos de serviço", "Nutzungsbedingungen", "شروط الخدمة"], ["Privacy Policy", "Política de privacidad", "Politique de confidentialité", "Política de privacidade", "Datenschutzrichtlinie", "سياسة الخصوصية"], ["Community Guidelines", "Normas de la comunidad", "Règles de la communauté", "Diretrizes da comunidade", "Community-Richtlinien", "إرشادات المجتمع"], ["Add account", "Añadir cuenta", "Ajouter un compte", "Adicionar conta", "Konto hinzufügen", "إضافة حساب"], ["Current", "Actual", "Actuel", "Atual", "Aktuell", "الحالي"], ["Download my data", "Descargar mis datos", "Télécharger mes données", "Baixar meus dados", "Meine Daten herunterladen", "تنزيل بياناتي"], ["Clear watch history", "Borrar historial", "Effacer l'historique", "Limpar histórico", "Verlauf löschen", "مسح سجل المشاهدة"], ["now", "ahora", "maintenant", "agora", "jetzt", "الآن"], ["just now", "justo ahora", "à l'instant", "agora mesmo", "gerade eben", "الآن"]];
const DICT = {};
LANGS.slice(1).forEach(([c], i) => { DICT[c] = {}; ROWS.forEach((r) => { DICT[c][r[0]] = r[i + 1]; }); });
let LANG = LS.get("mixo_lang", "en");
const trDone = new WeakMap();
function trVal(en) { if (LANG === "en") return en; const k = en.trim(), t = DICT[LANG] && DICT[LANG][k]; return t ? en.replace(k, t) : en; }
function trApply(root) {
  const w = document.createTreeWalker(root || document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) {
    const pn = n.parentNode && n.parentNode.nodeName;
    if (pn === "SCRIPT" || pn === "STYLE" || pn === "TEXTAREA") continue;
    const rec = trDone.get(n);
    const en = rec && n.nodeValue === rec.out ? rec.en : n.nodeValue;
    if (!en.trim()) continue;
    const out = trVal(en);
    if (out !== n.nodeValue) n.nodeValue = out;
    trDone.set(n, { en, out });
  }
  (root && root.querySelectorAll ? root : document).querySelectorAll("[placeholder],[aria-label],[title]").forEach((el) => {
    ["placeholder", "aria-label", "title"].forEach((a) => {
      const cur = el.getAttribute(a);
      if (cur === null) return;
      const key = "data-en-" + a, okey = "data-tr-" + a;
      let en = el.getAttribute(key);
      if (en === null || el.getAttribute(okey) !== cur) { en = cur; el.setAttribute(key, en); }   // new text written by the app = new English original
      const out = trVal(en);
      if (out !== cur) el.setAttribute(a, out);
      el.setAttribute(okey, out);
    });
  });
}
function setLang(c) {
  LANG = c; LS.set("mixo_lang", c);
  document.documentElement.lang = c;
  trApply(document.body);
}
let trTimer = 0;
new MutationObserver(() => { if (LANG === "en") return; clearTimeout(trTimer); trTimer = setTimeout(() => trApply(document.body), 60); }).observe(document.body, { childList: true, subtree: true, characterData: true });
const FLAGS = {
  en: '<rect width="34" height="24" fill="#fff"/><rect y="0.00" width="34" height="1.85" fill="#b22234"/><rect y="3.69" width="34" height="1.85" fill="#b22234"/><rect y="7.38" width="34" height="1.85" fill="#b22234"/><rect y="11.08" width="34" height="1.85" fill="#b22234"/><rect y="14.77" width="34" height="1.85" fill="#b22234"/><rect y="18.46" width="34" height="1.85" fill="#b22234"/><rect y="22.15" width="34" height="1.85" fill="#b22234"/><rect width="15" height="12.92" fill="#3c3b6e"/><circle cx="2.2" cy="2.2" r=".55" fill="#fff"/><circle cx="5.1" cy="2.2" r=".55" fill="#fff"/><circle cx="8.0" cy="2.2" r=".55" fill="#fff"/><circle cx="10.9" cy="2.2" r=".55" fill="#fff"/><circle cx="13.8" cy="2.2" r=".55" fill="#fff"/><circle cx="2.2" cy="5.1" r=".55" fill="#fff"/><circle cx="5.1" cy="5.1" r=".55" fill="#fff"/><circle cx="8.0" cy="5.1" r=".55" fill="#fff"/><circle cx="10.9" cy="5.1" r=".55" fill="#fff"/><circle cx="13.8" cy="5.1" r=".55" fill="#fff"/><circle cx="2.2" cy="8.0" r=".55" fill="#fff"/><circle cx="5.1" cy="8.0" r=".55" fill="#fff"/><circle cx="8.0" cy="8.0" r=".55" fill="#fff"/><circle cx="10.9" cy="8.0" r=".55" fill="#fff"/><circle cx="13.8" cy="8.0" r=".55" fill="#fff"/><circle cx="2.2" cy="10.9" r=".55" fill="#fff"/><circle cx="5.1" cy="10.9" r=".55" fill="#fff"/><circle cx="8.0" cy="10.9" r=".55" fill="#fff"/><circle cx="10.9" cy="10.9" r=".55" fill="#fff"/><circle cx="13.8" cy="10.9" r=".55" fill="#fff"/>',
  es: '<rect width="34" height="24" fill="#c60b1e"/><rect y="6" width="34" height="12" fill="#ffc400"/>',
  fr: '<rect width="34" height="24" fill="#fff"/><rect width="11.4" height="24" fill="#0055a4"/><rect x="22.6" width="11.4" height="24" fill="#ef4135"/>',
  pt: '<rect width="34" height="24" fill="#ff0000"/><rect width="13.6" height="24" fill="#046a38"/><circle cx="13.6" cy="12" r="4.4" fill="#ffd500"/>',
  de: '<rect width="34" height="8" fill="#000"/><rect y="8" width="34" height="8" fill="#dd0000"/><rect y="16" width="34" height="8" fill="#ffce00"/>',
  ar: '<rect width="34" height="24" fill="#006c35"/><path d="M8 9h18M10 12h14M9 17h16" stroke="#fff" stroke-width="1.6" stroke-linecap="round" fill="none"/>',
};
PG.language = () => sub("Language", `<div class="ncard glow">${LANGS.map(([c, n]) => `<button type="button" class="nopt ${LANG === c ? "on" : ""}" data-c="${c}"><svg class="flg" viewBox="0 0 34 24">${FLAGS[c] || ""}</svg><span>${n}</span>${ni("check", "ck")}</button>`).join("")}</div>`, (b) => {
  b.insertAdjacentHTML("beforeend", `<div class="ncard trcard"><div class="nrow big"><div class="nstat"><b>Translate posts and comments</b><span>Shows everything in your language. Tap See original to switch back.</span></div>${nTgl("trAuto", trAutoOn())}</div></div>`);
  $("#trAuto").onclick = () => { const on = !$("#trAuto").classList.contains("on"); $("#trAuto").classList.toggle("on", on); LS.set("mixo_trauto", on); trReset(); };
  b.onclick = (e) => { const o = e.target.closest(".nopt"); if (!o) return; setLang(o.dataset.c); trReset(); $$(".nopt", b).forEach((x) => x.classList.toggle("on", x === o)); };
}, "globe");

// ---------- translate what people write (posts, topics, comments, bios, stories) with "See original" ----------
const trAutoOn = () => LS.get("mixo_trauto", true) !== false;
const TRC = LS.get("mixo_trc", {});
let trQ = 0;
async function trFetch(text, tl) {
  const key = tl + "|" + text;
  if (TRC[key]) return TRC[key];
  const r = await fetch("https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=" + tl + "&dt=t&q=" + encodeURIComponent(text.slice(0, 900)));
  const j = await r.json();
  const out = { t: (j[0] || []).map((x) => x[0]).join(""), s: j[2] || "" };
  TRC[key] = out;
  const ks = Object.keys(TRC); if (ks.length > 250) delete TRC[ks[0]];
  LS.set("mixo_trc", TRC);
  return out;
}
const TR_SEL = ".cap, .topic p, .cmt p, #pBio, #cBio, #stvCap";
const trOrig = new WeakMap();
async function trElement(el) {
  if (!trAutoOn() || el.dataset.trd === "1") return;
  const text = (trOrig.get(el) || { txt: el.textContent }).txt.trim();
  if (text.length < 3 || !/\p{L}/u.test(text) || el.classList.contains("hint")) return;
  el.dataset.trd = "1";
  while (trQ >= 3) await new Promise((r) => setTimeout(r, 250));
  trQ++;
  try {
    const res = await trFetch(text, LANG);
    if (!res.t || res.s === LANG || res.t.trim() === text) return;
    trOrig.set(el, { html: el.innerHTML, txt: text, tr: res.t });
    el.innerHTML = md(res.t);
    const b = document.createElement("button");
    b.type = "button"; b.className = "trtog"; b.textContent = "See original";
    b.onclick = (e) => {
      e.stopPropagation();
      const o = trOrig.get(el), showing = b.textContent === "See original";
      el.innerHTML = showing ? o.html : md(o.tr);
      b.textContent = showing ? "See translation" : "See original";
    };
    el.after(b);
  } catch (e) { el.dataset.trd = ""; } finally { trQ--; }
}
const trIo = "IntersectionObserver" in window ? new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) { trIo.unobserve(en.target); trElement(en.target); } })) : null;
function trScan(root) {
  if (!trIo) return;
  const list = root.matches && root.matches(TR_SEL) ? [root] : [];
  if (root.querySelectorAll) root.querySelectorAll(TR_SEL).forEach((x) => list.push(x));
  list.forEach((x) => { if (x.dataset.trd !== "1" && x.dataset.tro !== "1") { x.dataset.tro = "1"; trIo.observe(x); } });
}
new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) trScan(n); }))).observe(document.body, { childList: true, subtree: true });
trScan(document.body);
function trReset() {
  $$(".trtog").forEach((b) => b.remove());
  $$("[data-trd]").forEach((x) => { const o = trOrig.get(x); if (o) x.innerHTML = o.html; x.dataset.trd = ""; x.dataset.tro = ""; trScan(x); });
}

if (LANG !== "en") { document.documentElement.lang = LANG; trApply(document.body); }

$("#settingsPg").addEventListener("click", (e) => {
  const r = e.target.closest("[data-pg]");
  if (!r || !PG[r.dataset.pg]) return;
  if (!MIXO.user && r.dataset.pg !== "appearance") return alert("Log in to use this. Appearance works in preview.");
  PG[r.dataset.pg]();
});

// ============ NO INTERNET CONNECTION SCREEN ============
(function () {
  const el = $("#offline"), btn = $("#offRetry");
  let since = 0, cd = 8, tick = 0, busy = false;
  const t12 = (d) => new Date(d).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const kind = () => { const c = navigator.connection; if (!c) return "Unknown"; return c.type === "wifi" ? "Wi-Fi" : c.type === "cellular" ? "Mobile data" : (c.effectiveType || "").toUpperCase() || "Unknown"; };
  function paint() {
    const mins = Math.max(0, Math.round((Date.now() - since) / 60000));
    $("#offSince").textContent = t12(since) + (mins ? " (" + mins + " min ago)" : " (just now)");
    $("#offNet").textContent = "No network found";
    $("#offKind").textContent = kind();
    $("#offAuto").textContent = busy ? "Checking..." : "Trying again in " + cd + "s";
  }
  const show = () => {
    if (el.classList.contains("hidden")) { since = Date.now(); cd = 8; el.classList.remove("hidden"); try { pauseAll(); } catch (e) {} clearInterval(tick); tick = setInterval(loop, 1000); }
    paint();
  };
  const hide = () => { el.classList.add("hidden"); clearInterval(tick); };
  // Only "no network at all" counts (mobile data / Wi-Fi off, airplane mode).
  // A slow or weak signal never shows this screen.
  async function reachable() { return navigator.onLine; }
  async function recover() {
    hide(); toast("You're back online");
    if (sb && MIXO.user) { try { renderFeed(); loadStories(); refreshInbox(); } catch (e) {} }
  }
  async function check(manual) {
    if (busy) return; busy = true; paint();
    if (manual) btn.textContent = "...";
    const ok = await reachable();
    busy = false; btn.textContent = "RETRY"; cd = 8;
    if (ok) return recover();
    if (manual) { el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake"); }
    paint();
  }
  function loop() { if (busy) return; cd--; if (cd <= 0) return check(false); paint(); }
  window.addEventListener("offline", show);
  window.addEventListener("online", () => { if (!el.classList.contains("hidden")) check(false); });
  btn.addEventListener("click", () => check(true));
  $("#offReload").addEventListener("click", () => location.reload());
  // phones sometimes miss the offline event: look every 20 seconds while the app is open
  setInterval(() => { if (el.classList.contains("hidden") && !document.hidden && !navigator.onLine) show(); }, 5000);
  if (!navigator.onLine) show();
})();

// ---------- save egress: thumbnails and pictures load only when they are about to be seen ----------
const tileIo = "IntersectionObserver" in window ? new IntersectionObserver((es) => es.forEach((en) => {
  if (!en.isIntersecting) return;
  const v = en.target;
  tileIo.unobserve(v);
  if (v.dataset.src) { v.src = v.dataset.src; v.removeAttribute("data-src"); }
}), { rootMargin: "400px" }) : null;
function lazyTile(v) {
  if (!tileIo || v.dataset.lazy || !v.matches(".pt video, video.athumb, .snt video")) return;
  const s = v.getAttribute("src");
  if (!s || /^(blob|data):/.test(s)) return;
  v.dataset.lazy = "1"; v.dataset.src = s; v.removeAttribute("src"); v.preload = "none";
  tileIo.observe(v);
}
function lazyPics(root) {
  const list = root.tagName === "IMG" ? [root] : (root.querySelectorAll ? root.querySelectorAll("img") : []);
  list.forEach((im) => { if (!im.dataset.eager && !im.getAttribute("loading")) { im.loading = "lazy"; im.decoding = "async"; } });
}
new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
  if (n.nodeType !== 1) return;
  if (n.tagName === "VIDEO") lazyTile(n); else if (n.querySelectorAll) n.querySelectorAll("video").forEach(lazyTile);
  lazyPics(n);
}))).observe(document.body, { childList: true, subtree: true });


// the home feed only plays while the Home page is open
document.addEventListener("play", (e) => {
  const v = e.target;
  if (v && v.matches && v.matches("#feed video.vid") && (!$("#home").classList.contains("on") || document.querySelector("#lvHub:not(.hidden),#lvSetup:not(.hidden),#lvRoom:not(.hidden)"))) v.pause();
}, true);

function trFresh(el) {
  const n = el && el.nextElementSibling;
  if (n && n.classList.contains("trtog")) n.remove();
  if (el) { el.dataset.trd = ""; el.dataset.tro = ""; if (typeof trScan === "function" && typeof trIo !== "undefined") trScan(el); }
}

/* MIXO patch: load AFTER app.js */
(() => {
  const ic = (id, c = "ic") => `<svg class="${c}"><use href="#${id}"/></svg>`;
  const meKey = (k) => k + "_" + (typeof meId === "function" ? meId() : "guest");

  // ---------- 1. Faster videos ----------
  try { if (sb && sb.supabaseUrl) { const l = document.createElement("link"); l.rel = "preconnect"; l.href = sb.supabaseUrl; l.crossOrigin = ""; document.head.appendChild(l); } } catch (e) {}
  const feed = $("#feed");
  let wt;
  const warm = () => {
    if (typeof hardSaver === "function" && hardSaver()) return;
    const clips = [...feed.querySelectorAll(".clip")];
    const a = clips.findIndex((c) => { const r = c.getBoundingClientRect(); return r.bottom > r.height * 0.4; });
    [a, a + 1, a + 2].forEach((i) => { const v = clips[i] && clips[i].querySelector("video.vid"); if (v && v.preload !== "auto") v.preload = "auto"; });
  };
  feed.addEventListener("scroll", () => { clearTimeout(wt); wt = setTimeout(warm, 60); }, { passive: true });
  const buf = (e, on) => { const c = e.target.closest && e.target.closest(".clip"); if (c && e.target.tagName === "VIDEO") c.classList.toggle("buf", on); };
  ["waiting", "loadstart", "stalled"].forEach((n) => feed.addEventListener(n, (e) => buf(e, true), true));
  ["playing", "canplay", "loadeddata"].forEach((n) => feed.addEventListener(n, (e) => buf(e, false), true));

  // ---------- 2. Loading overlay for login / sign up ----------
  const lo = document.createElement("div");
  lo.id = "authLoad"; lo.className = "hidden";
  lo.innerHTML = '<div class="al-box"><i class="al-spin"></i></div>';
  document.body.appendChild(lo);
  const _handleAuth = handleAuth;
  handleAuth = async function (id, form) {
    lo.classList.remove("hidden");
    const b = $(".btn", form); if (b) b.classList.add("busy");
    try { await _handleAuth(id, form); } finally { lo.classList.add("hidden"); if (b) b.classList.remove("busy"); }
  };

  // ---------- 3. Interests (pick 5+) and feed ranking ----------
  const INT = {
    gaming: ["gaming", "game", "gamer", "fortnite", "minecraft", "roblox", "xbox", "ps5", "esports"],
    music: ["music", "song", "singer", "beat", "rap", "afrobeat", "dj", "guitar", "cover"],
    adventures: ["adventure", "hike", "hiking", "camping", "climb", "explore", "outdoor"],
    movies: ["movie", "film", "cinema", "series", "netflix", "actor", "trailer"],
    sports: ["sport", "football", "soccer", "basketball", "nba", "goal", "match", "gym"],
    fitness: ["fitness", "workout", "gym", "abs", "training", "health", "yoga"],
    travel: ["travel", "trip", "vacation", "flight", "tourist", "holiday"],
    food: ["food", "foodie", "eat", "restaurant", "snack", "recipe"],
    art: ["art", "drawing", "paint", "sketch", "design", "artist"],
    tech: ["tech", "coding", "code", "ai", "phone", "gadget", "software", "app"],
    books: ["book", "books", "reading", "novel", "author", "study"],
    anime: ["anime", "manga", "naruto", "onepiece", "otaku", "cosplay"],
    fashion: ["fashion", "outfit", "style", "ootd", "wear", "makeup", "beauty"],
    pets: ["pet", "dog", "cat", "puppy", "kitten", "animals"],
    photography: ["photo", "photography", "camera", "portrait", "shoot"],
    cars: ["car", "cars", "auto", "drift", "supercar", "engine"],
    comedy: ["comedy", "funny", "joke", "meme", "skit", "lol"],
    dance: ["dance", "dancing", "choreo", "tiktokdance", "moves"],
    science: ["science", "space", "physics", "nature", "experiment", "nasa"],
    languages: ["language", "english", "learn", "spanish", "french", "accent"],
    business: ["business", "money", "hustle", "entrepreneur", "startup", "invest"],
    cooking: ["cooking", "cook", "chef", "baking", "kitchen", "meal"],
    nature: ["nature", "forest", "ocean", "garden", "wildlife", "sunset"],
    spirituality: ["faith", "prayer", "god", "meditation", "mindset", "peace"]
  };
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  const getInts = () => LS.get(meKey("mixo_ints"), []);
  const textOf = (v) => ((v.caption || v.text || "") + " " + ((v.tags && v.tags.join && v.tags.join(" ")) || "")).toLowerCase();
  const score = (v, ints) => {
    const t = textOf(v), tags = (t.match(/#[\p{L}\p{N}_]+/gu) || []).map((x) => x.slice(1));
    const words = new Set(t.replace(/[^\p{L}\p{N}_\s]/gu, " ").split(/\s+/));
    let s = 0;
    ints.forEach((k) => (INT[k] || []).forEach((kw) => { if (tags.includes(kw) || tags.includes(k)) s += 3; else if (words.has(kw)) s += 1; }));
    return s;
  };
  const rankFeed = () => {
    const ints = getInts();
    if (!ints.length || !Array.isArray(videos) || !videos.length) return;
    const sc = new Map(videos.map((v) => [String(v.id), score(v, ints)]));
    if (![...sc.values()].some((n) => n > 0)) return; // nothing matches yet: keep the normal feed
    const idx = new Map(videos.map((v, i) => [String(v.id), i]));
    videos.sort((a, b) => (sc.get(String(b.id)) - sc.get(String(a.id))) || (idx.get(String(a.id)) - idx.get(String(b.id))));
    const nodes = videos.map((v) => feed.querySelector(`.clip[data-id="${CSS.escape(String(v.id))}"]`)).filter(Boolean);
    if (nodes.length) { nodes.forEach((n) => feed.appendChild(n)); feed.scrollTop = 0; }
  };
  const _renderFeed = renderFeed;
  renderFeed = async function () { await _renderFeed.apply(this, arguments); try { rankFeed(); } catch (e) {} };

  const ip = document.createElement("div");
  ip.id = "intPick"; ip.className = "hidden";
  document.body.appendChild(ip);
  function showInterests(fromSettings) {
    const sel = new Set(getInts());
    ip.innerHTML = `<div class="ip-in"><h2>What do you like?</h2><p>Pick at least 5. Your feed will be built around them.</p>
      <div class="ip-grid">${Object.keys(INT).map((k) => `<button type="button" class="ip-chip${sel.has(k) ? " on" : ""}" data-k="${k}">${ic("x-" + k, "x")}<span>${cap(k)}</span></button>`).join("")}</div></div>
      <div class="ip-foot"><button type="button" class="btn ip-go" disabled>Pick 5 more</button></div>`;
    ip.classList.remove("hidden");
    const go = $(".ip-go", ip);
    const upd = () => { const n = sel.size; go.disabled = n < 5; go.textContent = n < 5 ? `Pick ${5 - n} more` : `Continue (${n} picked)`; };
    upd();
    ip.onclick = (e) => {
      const c = e.target.closest(".ip-chip");
      if (c) { const k = c.dataset.k; sel.has(k) ? sel.delete(k) : sel.add(k); c.classList.toggle("on", sel.has(k)); upd(); return; }
      if (e.target.closest(".ip-go") && sel.size >= 5) {
        LS.set(meKey("mixo_ints"), [...sel]);
        try { sb.auth.updateUser({ data: { interests: [...sel] } }); } catch (er) {}
        ip.classList.add("hidden"); renderFeed(); toast("Your feed is ready");
      }
    };
  }
  window.mixoPickInterests = showInterests;
  const _enter = enterApp;
  enterApp = function () {
    _enter.apply(this, arguments);
    setTimeout(maybeInts, 600);
  };
  let intShown = false;
  function maybeInts() {
    if (intShown || !MIXO.user || $("#app").classList.contains("hidden")) return;
    if (!(Date.now() - new Date(MIXO.user.created_at || 0).getTime() < 24 * 3600e3)) return;   // only right after creating an account, never on sign in
    const md = (MIXO.user.user_metadata || {}).interests;
    if (!getInts().length && Array.isArray(md) && md.length >= 5) LS.set(meKey("mixo_ints"), md);
    if (getInts().length >= 5) return;
    intShown = true; showInterests();
  }
  setInterval(maybeInts, 1500);

  // ---------- 4. Free up space ----------
  const sizeLS = () => { let n = 0; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += (k.length + (localStorage.getItem(k) || "").length) * 2; } } catch (e) {} return n; };
  PG.space = () => sub("Free up space", `<div class="ncard">
    <div class="sp-bar"><i id="spFill"></i></div><p class="sp-sub" id="spSub">Checking...</p>
    <div class="sptiles"><div class="sptile"><b id="spUse">...</b><span>Used by MIXO</span></div><div class="sptile"><b id="spLs">...</b><span>Saved settings</span></div></div>
    <button type="button" class="nbig wide" id="spClear">${ic("i-trash")}<span>Clear cache</span></button>
    <button type="button" class="nbig wide sp-alt" id="spSearch">${ic("i-clock")}<span>Clear search history</span></button>
    <p class="stmsg" id="spMsg" style="color:#7fe0a0"></p></div>
    <div class="ninfo"><p>Clearing the cache removes temporary files like thumbnails and loaded videos. You stay logged in and keep your posts, messages and interests.</p></div>`, () => {
    const paint = async () => {
      try {
        const e = await navigator.storage.estimate();
        $("#spUse").textContent = fmtMB(e.usage || 0);
        $("#spFill").style.width = Math.max(2, Math.min(100, ((e.usage || 0) / (e.quota || 1)) * 100)) + "%";
        $("#spSub").textContent = fmtMB(e.usage || 0) + " of " + fmtMB(e.quota || 0) + " available on this device";
      } catch (er) { $("#spUse").textContent = "Unknown"; $("#spSub").textContent = "Storage info not supported by this browser"; }
      $("#spLs").textContent = fmtMB(sizeLS());
    };
    paint();
    $("#spClear").onclick = async () => {
      const b = $("#spClear"); b.classList.add("busy"); b.disabled = true;
      let before = 0, after = 0;
      try { before = (await navigator.storage.estimate()).usage || 0; } catch (e) {}
      try { if (window.caches) for (const k of await caches.keys()) await caches.delete(k); } catch (e) {}
      try { sessionStorage.clear(); signed.clear(); MXBUF.clear(); } catch (e) {}
      try { $$("video").forEach((v) => { if (!v.closest(".clip") || !v.isConnected) return; const r = v.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) { v.preload = "metadata"; } }); } catch (e) {}
      await new Promise((r) => setTimeout(r, 700));
      await paint();
      try { after = (await navigator.storage.estimate()).usage || 0; } catch (e) {}
      const freed = Math.max(0, before - after);
      $("#spMsg").textContent = freed > 1024 ? "Freed " + fmtMB(freed) : "Cache cleared. Nothing left to remove.";
      b.classList.remove("busy"); b.disabled = false; toast("Cache cleared");
    };
    $("#spSearch").onclick = () => { LS.set(meKey("mixo_recent_search"), []); $("#spMsg").textContent = "Search history cleared"; };
  }, "trash", "space");

  // ---------- 5. Blocked accounts ----------
  const blkEmpty = '<div class="blk-empty"><i>' + ic("i-shield", "x") + '</i><b>No blocked accounts</b></div>';
  const blkBody = $("#blkBody");
  new MutationObserver(() => {
    const h = blkBody.querySelector("p.hint");
    if (h && /haven't blocked/i.test(h.textContent)) blkBody.innerHTML = blkEmpty;
  }).observe(blkBody, { childList: true });
  $("#setBlocked").onclick = async () => {
    $("#setSheet").classList.add("hidden");
    const had = recall(blkBody, "blk");
    if (!had) blkBody.innerHTML = '<div class="blk-load"><i class="al-spin"></i></div>';
    $("#blkSheet").classList.remove("hidden");
    const r = await sb.from("blocks").select("blocked_id").eq("blocker_id", meId());
    if (r.error) { if (!had) blkBody.innerHTML = `<p class="hint">${esc(safeErr(r.error))}</p>`; return; }
    const ids = r.data.map((x) => x.blocked_id);
    if (!ids.length) { put(blkBody, "blk", blkEmpty); return; }
    const pr = await sb.from("profiles").select("id,username,display_name,avatar_url").in("id", ids);
    const list = pr.data || [];
    put(blkBody, "blk", `<p class="blk-count">${list.length} blocked</p>` + list.map((p) => `<div class="lrow blk-row"><div class="lav" data-av="${esc(p.avatar_url || "")}"></div><div class="ltx"><b>${esc(p.display_name || p.username)}</b><span>@${esc(p.username)}</span></div><button type="button" class="blk-un" data-u="${esc(p.id)}" data-n="${esc(p.username)}">Unblock</button></div>`).join(""), () => $$("#blkBody .lav").forEach((el, i) => setAv(el, list[i].avatar_url, list[i].username)));
  };
  const _priv = PG.privacy;
  PG.privacy = function () {
    _priv.apply(this, arguments);
    const c = document.querySelector('.ncard.center[data-go="blk"]');
    if (c) { const n = social.blocked ? social.blocked.size : 0; c.classList.add("blk-sum"); c.innerHTML = `<i>${ic("i-shield", "x")}</i><div><b>Blocked accounts</b><span>${n ? n + (n === 1 ? " account blocked" : " accounts blocked") : "You haven't blocked anyone"}</span></div>${ic("s-chev", "ic chev")}`; }
  };

  // ---------- 6. Empty profile tabs ----------
  const EMP = [["i-video", "videos"], ["i-topic", "topics"], ["i-image", "photos"], ["i-save", "saved posts"]];
  const fixEmpty = () => {
    const g = $("#pGrid"); if (!g) return;
    const e = g.querySelector(".pempty");
    if (!e || e.dataset.done || !/^No\s/i.test(e.textContent)) return;
    const t = [...$$("#pTabs button")].findIndex((b) => b.classList.contains("on"));
    const [icn, word] = EMP[t < 0 ? 0 : t];
    e.dataset.done = 1; e.classList.add("emp2");
    e.innerHTML = `<i>${ic(icn, "x")}</i><b>You haven't posted anything yet</b>`;
    if (t === 3) e.querySelector("b").textContent = "Nothing saved yet";
  };
  new MutationObserver(fixEmpty).observe($("#pGrid"), { childList: true });

  // ---------- 7. Profile: viewers + share ----------
  const prof = $("#profile");
  const bar = document.createElement("div");
  bar.className = "pb-actions";
  bar.innerHTML = `<button type="button" id="pbViews" class="pb-eye" aria-label="Profile viewers"><svg class="x feet"><use href="#x-feet"/></svg><b id="pbCount" class="hidden">0</b></button><button type="button" id="pbShare" aria-label="Share your profile">${ic("i-share")}</button>`;
  prof.insertBefore(bar, prof.firstChild);
  $("#pbShare").onclick = () => { try { PG.share(); } catch (e) { navigator.clipboard && navigator.clipboard.writeText(location.href); toast("Link copied"); } };
  const vs = document.createElement("div");
  vs.id = "pvSheet"; vs.className = "sheet hidden";
  vs.innerHTML = '<div class="panel lpanel pvp"><div class="pv-grip"></div><div id="pvBody"></div></div>';
  document.body.appendChild(vs);
  vs.addEventListener("click", (e) => { if (e.target === vs) vs.classList.add("hidden"); });
  $("#pbViews").onclick = async () => {
    if (!MIXO.user) return toast("Log in first.");
    localStorage.setItem("mixoViewsSeen", new Date().toISOString()); $("#pbCount").classList.add("hidden");
    const body = $("#pvBody");
    body.innerHTML = '<div class="blk-load"><i class="al-spin"></i></div>'; vs.classList.remove("hidden");
    let rows = [];
    try {
      const r = await sb.from("profile_views").select("viewer_id,created_at").eq("profile_id", meId()).order("created_at", { ascending: false }).limit(40);
      if (!r.error && r.data.length) {
        const ids = [...new Set(r.data.map((x) => x.viewer_id))];
        const pr = await sb.from("profiles").select("id,username,display_name,avatar_url").in("id", ids);
        const m = new Map((pr.data || []).map((p) => [p.id, p]));
        rows = r.data.map((x) => ({ p: m.get(x.viewer_id), at: x.created_at })).filter((x) => x.p);
      }
    } catch (e) {}
    if (!rows.length) { body.innerHTML = '<div class="blk-empty"><i>' + '<svg class="x"><use href="#x-feet"/></svg></i><b>No profile views yet</b></div>'; return; }
    body.innerHTML = rows.map((x) => `<div class="lrow blk-row" data-uid="${esc(x.p.id)}"><div class="lav"></div><div class="ltx"><b>${esc(x.p.display_name || x.p.username)}</b><span>@${esc(x.p.username)} &middot; ${agoTxt(x.at)}</span></div></div>`).join("");
    $$("#pvBody .lav").forEach((el, i) => setAv(el, rows[i].p.avatar_url, rows[i].p.username));
  };
  const eyeCount = async () => { try { if (!MIXO.user) return; const r = await sb.from("profile_views").select("id", { count: "exact", head: true }).eq("profile_id", meId()).gt("created_at", localStorage.getItem("mixoViewsSeen") || "1970-01-01"); if (!r.error) { const c = $("#pbCount"), n = r.count || 0; c.textContent = n > 99 ? "99+" : n > 9 ? "9+" : n; c.classList.toggle("hidden", !n); } } catch (e) {} };
  setTimeout(eyeCount, 3000); setInterval(eyeCount, 60000);
  $("#pvBody").addEventListener("click", (e) => { const r = e.target.closest("[data-uid]"); if (r) { vs.classList.add("hidden"); openUserById(r.dataset.uid); } });
  // record a view when you open someone else's profile (needs the profile_views table)
  const _ouid = openUserById;
  openUserById = async function (id) {
    try { if (MIXO.user && id && id !== meId()) sb.from("profile_views").insert({ viewer_id: meId(), profile_id: id }).then(() => {}, () => {}); } catch (e) {}
    return _ouid.apply(this, arguments);
  };

  // ---------- 8. Search ----------
  const RS = () => LS.get(meKey("mixo_recent_search"), []);
  const addRS = (q) => LS.set(meKey("mixo_recent_search"), [q, ...RS().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 10));
  const TABS = ["Top", "Trending", "Accounts", "Sounds", "Live", "Videos", "Topics", "Photos"];
  const sr = document.createElement("div");
  sr.id = "mxSearch"; sr.className = "hidden";
  sr.innerHTML = `<div class="sr-top"><button type="button" class="sr-back" aria-label="Back">${ic("i-back")}</button><div class="sr-field">${ic("i-search")}<input id="srIn" type="search" placeholder="Search" autocomplete="off" enterkeyhint="search"><button type="button" class="sr-x hidden" aria-label="Clear">${ic("i-x")}</button></div></div>
    <div class="sr-tabs hidden" id="srTabs">${TABS.map((t, i) => `<button type="button" class="${i ? "" : "on"}">${t}</button>`).join("")}</div><div class="sr-body" id="srBody"></div>`;
  document.body.appendChild(sr);
  // search glyph (no letters)
  const sym = document.createElementNS("http://www.w3.org/2000/svg", "symbol");
  sym.id = "i-search"; sym.setAttribute("viewBox", "0 0 24 24");
  sym.innerHTML = '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>';
  document.querySelector("svg defs, svg").appendChild(sym);

  const inp = $("#srIn"), body = $("#srBody"), tabs = $("#srTabs");
  let cur = "", tab = 0;
  const pool = () => {
    const out = new Map();
    (typeof videos !== "undefined" ? videos : []).forEach((v) => { const t = (v.caption || v.text || ""); (t.match(/#[\p{L}\p{N}_]+/gu) || []).forEach((h) => out.set(h.toLowerCase(), (out.get(h.toLowerCase()) || 0) + 1)); });
    return out;
  };
  const defaults = ["funny", "dance", "music", "gaming", "travel", "food", "fitness", "anime", "comedy", "football"];
  const wordPool = () => {
    const m = new Map();
    (typeof videos !== "undefined" ? videos : []).forEach((v) => { ((v.caption || v.text || "").match(/[\p{L}\p{N}_]{3,}/gu) || []).forEach((w) => { w = w.toLowerCase(); m.set(w, (m.get(w) || 0) + 1); }); });
    return m;
  };
  const suggestFor = (q) => {
    const ql = q.toLowerCase().replace(/^[#@]/, "");
    const wp = wordPool();
    const words = [...wp.keys()].sort((a, b) => wp.get(b) - wp.get(a)).concat(defaults, Object.keys(INT));
    const names = (typeof videos !== "undefined" ? videos : []).map((v) => v.user && "@" + v.user).filter(Boolean);
    const all = [...new Set([...words, ...names])];
    const hit = all.filter((s) => s.replace(/^@/, "").includes(ql)).sort((a, b) => (b.replace(/^@/, "").startsWith(ql) ? 1 : 0) - (a.replace(/^@/, "").startsWith(ql) ? 1 : 0));
    return [q, ...hit.filter((s) => s.toLowerCase() !== q.toLowerCase())].slice(0, 8);
  };
  const hl = (s, q) => { const i = s.toLowerCase().indexOf(q.toLowerCase().replace(/^[#@]/, "")); const k = q.replace(/^[#@]/, "").length; return i < 0 || !k ? esc(s) : esc(s.slice(0, i)) + "<b>" + esc(s.slice(i, i + k)) + "</b>" + esc(s.slice(i + k)); };
  const home = () => {
    tabs.classList.add("hidden");
    const rs = RS(), ints = getInts().map((k) => String(k));
    const wp = wordPool(), trend = [...wp.entries()].filter((x) => x[1] > 1).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
    const sug = [...new Set([...trend, ...ints, ...defaults])].slice(0, 8);
    body.innerHTML = (rs.length ? `<div class="sr-h"><b>Recent searches</b><button type="button" data-clr="1">Clear all</button></div>${rs.map((q) => `<div class="sr-row" data-q="${esc(q)}">${ic("i-clock")}<span>${esc(q)}</span><button type="button" data-rm="${esc(q)}" aria-label="Remove">${ic("i-x")}</button></div>`).join("")}` : "") +
      `<div class="sr-h"><b>Suggested for you</b></div><div class="sr-chips">${sug.map((s) => `<button type="button" data-q="${esc(s)}">${esc(s)}</button>`).join("")}</div>`;
  };
  const typing = (q) => { tabs.classList.add("hidden"); body.innerHTML = suggestFor(q).map((s) => `<div class="sr-row" data-q="${esc(s)}">${ic("i-search")}<span>${hl(s, q)}</span></div>`).join(""); };
  const tile = (p, rank) => {
    const t = p.type;
    const inner = t === "video" ? `<video src="${esc(String(p.img || "").split("#")[0])}#t=0.1"${fxStyle(p.img)} muted playsinline preload="metadata"></video>` : t === "photo" ? `<img src="${esc(p.img)}" alt="" loading="lazy">` : `<p>${esc((p.text || "").slice(0, 90))}</p>`;
    const mute = t === "video" ? `<button type="button" class="sr-mute" aria-label="Sound">${SPK_OFF}</button>` : "";
    const extra = mute + (rank ? `<span class="sr-rk">${rank}</span><span class="sr-vw">${icon("play")}${fmt(p.views || 0)}</span>` : "");
    return `<div class="sr-t ${t}" data-id="${esc(p.id)}">${inner}${extra}</div>`;
  };
  const empty = (m, sub) => emptyArt(m, sub || "Try a different word.");
  const esq = (s) => s.replace(/[%,()*\\]/g, " ").trim();
  async function run(q) {
    cur = q; const term = esq(q.replace(/^[#@]/, ""));
    inp.value = q; $(".sr-x", sr).classList.remove("hidden"); tabs.classList.remove("hidden");
    const key = "sr:" + tab + ":" + q, had = recall(body, key);
    if (!had) body.innerHTML = '<div class="blk-load"><i class="al-spin"></i></div>';
    const name = TABS[tab], like = "%" + term + "%";
    const posts = async (type) => (await queryPosts((x) => { let y = x.ilike("caption", like); if (type) y = y.eq("type", type); return y.order("created_at", { ascending: false }).limit(36); }));
    try {
      let h = "";
      if (name === "Accounts") {
        const r = await sb.from("profiles").select("id,username,display_name,avatar_url").or(`username.ilike.${like},display_name.ilike.${like}`).limit(30);
        const l = (r.data || []).filter((p) => !(social.blocked && social.blocked.has(p.id)));
        h = l.length ? l.map((p) => `<div class="lrow blk-row" data-uid="${esc(p.id)}"><div class="lav"></div><div class="ltx"><b>${esc(p.display_name || p.username)}</b><span>@${esc(p.username)}</span></div></div>`).join("") : empty("No accounts found", "Check the spelling or try a username.");
        put(body, key, h, () => $$("#srBody .lav").forEach((el, i) => setAv(el, l[i].avatar_url, l[i].username))); return;
      }
      if (name === "Live") { put(body, key, empty("No one is live right now", "Come back soon. Creators go live all the time.")); return; }
      if (name === "Trending") {
        const l = await queryPosts((x) => { let y = x.eq("type", "video"); if (term) y = y.ilike("caption", like); return y.order("created_at", { ascending: false }).limit(150); });
        const score = (p) => (p.likes || 0) * 5 + (p.comments || 0) * 8 + (p.views || 0);
        const top = l.slice().sort((a, b) => score(b) - score(a)).slice(0, 30), tids = top.map((p) => p.id);
        put(body, key, top.length ? `<div class="sr-grid two">${top.map((p, i) => tile(p, i + 1)).join("")}</div>` : empty("Nothing trending yet", "Videos will show up here as they take off."), () => { body._ids = tids; });
        body._ids = tids; return;
      }
      if (name === "Sounds") {
        const l = await posts("video");
        put(body, key, l.length ? l.map((p) => `<div class="sr-row" data-id="${esc(p.id)}">${ic("i-music")}<span>Original sound<small>${esc((p.text || "").slice(0, 40))}</small></span></div>`).join("") : empty("No sounds found", "Try another word.")); return;
      }
      const type = { Videos: "video", Topics: "topic", Photos: "photo" }[name];
      const l = await posts(type);
      const ids = l.map((p) => p.id);
      put(body, key, l.length ? `<div class="sr-grid${name === "Top" ? " two" : ""}">${l.map((p) => tile(p)).join("")}</div>` : empty("No results for \"" + esc(q) + "\"", "Try another word or check the spelling."), () => { body._ids = ids; });
      body._ids = ids;
    } catch (e) { if (!had) body.innerHTML = empty("Couldn't search right now", "Check your connection and try again."); }
  }
  const submit = (q) => { q = (q || inp.value).trim(); if (!q) return; addRS(q); tab = 0; $$("#srTabs button").forEach((b, i) => b.classList.toggle("on", i === 0)); run(q); inp.blur(); };
  // results play like TikTok: the top video plays on its own (no sound), the next one plays as you scroll
  let prevOn = true, prevRaf = 0;
  try {
  const pickPreview = () => {
    prevRaf = 0;
    const vs = $$("#srBody .sr-t.video video");
    if (!vs.length) return;
    let pick = null;
    if (prevOn && !sr.classList.contains("hidden") && !sr.classList.contains("lowz") && !document.hidden) {
      const br = body.getBoundingClientRect();
      for (const v of vs) { const r = v.getBoundingClientRect(); if (r.height > 0 && r.top >= br.top - 4 && r.bottom <= br.bottom + 4) { pick = v; break; } }
      if (!pick) { let best = 0; for (const v of vs) { const r = v.getBoundingClientRect(), o = Math.min(r.bottom, br.bottom) - Math.max(r.top, br.top); if (o > best) { best = o; pick = v; } } }
    }
    vs.forEach((v) => {
      if (v === pick) { if (v.paused) { v.muted = TABS[tab] !== "Top"; v.loop = true; v.preload = "auto"; v.play().catch(() => { v.muted = true; v.play().catch(() => {}); }); } }
      else if (!v.paused) v.pause();
    });
  };
  const schedPreview = () => { if (!prevRaf) prevRaf = requestAnimationFrame(pickPreview); };
  body.addEventListener("scroll", schedPreview, { passive: true });
  new MutationObserver(() => setTimeout(schedPreview, 80)).observe(body, { childList: true, subtree: true });
  new MutationObserver(schedPreview).observe(sr, { attributes: true, attributeFilter: ["class"] });
  window.mixoSrPause = () => { prevOn = false; pickPreview(); };
  window.mixoSrPlay = () => { prevOn = true; schedPreview(); };
  } catch (e) {}
  // Home goes quiet while search is open, and picks up again when you come back
  const resumeHome = () => { try { if ($("#home").classList.contains("on") && MIXO.current && $("#vcSheet").classList.contains("hidden") && sr.classList.contains("hidden")) MIXO.current.play().catch(() => {}); } catch (e) {} };
  window.mixoOpenSearch = () => { try { pauseAll(); } catch (e) {} sr.classList.remove("hidden"); inp.value = ""; $(".sr-x", sr).classList.add("hidden"); home(); setTimeout(() => inp.focus(), 80); };
  $(".sr-back", sr).onclick = () => { sr.classList.add("hidden"); inp.blur(); resumeHome(); };
  $(".sr-x", sr).onclick = () => { inp.value = ""; $(".sr-x", sr).classList.add("hidden"); home(); inp.focus(); };
  inp.addEventListener("input", () => { const q = inp.value.trim(); $(".sr-x", sr).classList.toggle("hidden", !q); q ? typing(q) : home(); });
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
  tabs.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; tab = [...tabs.children].indexOf(b); [...tabs.children].forEach((x) => x.classList.toggle("on", x === b)); b.scrollIntoView({ inline: "center", block: "nearest" }); run(cur); };
  body.onclick = (e) => {
    const rm = e.target.closest("[data-rm]"); if (rm) { LS.set(meKey("mixo_recent_search"), RS().filter((x) => x !== rm.dataset.rm)); home(); return; }
    if (e.target.closest("[data-clr]")) { LS.set(meKey("mixo_recent_search"), []); home(); return; }
    const u = e.target.closest("[data-uid]"); if (u) { sr.classList.add("hidden"); openUserById(u.dataset.uid); return; }
    const q = e.target.closest("[data-q]"); if (q) { submit(q.dataset.q); return; }
    const t = e.target.closest("[data-id]");
    if (t) {
      try { openVidCard(t.dataset.id, body._ids || [t.dataset.id]); } catch (er) {}
    }
  };
  // Home buttons: fixed on the page, not inside each video
  const htop = document.createElement("div");
  htop.className = "htop";
  htop.innerHTML = `<button type="button" aria-label="Live"><svg viewBox="0 0 24 24" fill="none" stroke="#ff4f6d" stroke-width="2" stroke-linecap="round"><path d="M7.9 8a5.9 5.9 0 0 0 0 8M16.1 8a5.9 5.9 0 0 1 0 8M4.7 5a10 10 0 0 0 0 14M19.3 5a10 10 0 0 1 0 14"/><circle cx="12" cy="12" r="1.8" fill="#ff4f6d"/></svg></button><button type="button" aria-label="Search">${ic("i-search")}</button>`;
  $("#home").appendChild(htop);
  htop.lastChild.onclick = () => mixoOpenSearch();
  htop.firstChild.onclick = () => window.mixoOpenLive && window.mixoOpenLive();
  const addSearch = (clip) => {
    if (clip.querySelector(".clip-search")) return;
    const b = document.createElement("button");
    b.type = "button"; b.className = "clip-search"; b.setAttribute("aria-label", "Search"); b.innerHTML = ic("i-search");
    const more = clip.querySelector(".more");
    clip.appendChild(b);
    requestAnimationFrame(() => { if (more) { const cs = getComputedStyle(more); b.style.top = cs.top; b.style.right = (parseFloat(cs.right) + (more.offsetWidth || 38) + 8) + "px"; } });
  };
  const scan = () => $$("#feed .clip, .vcard .clip").forEach(addSearch);
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  scan();
  let lastS = 0;
  const hitS = (e) => e.target.closest && e.target.closest(".clip-search");
  ["pointerdown", "touchstart", "mousedown"].forEach((n) => document.addEventListener(n, (e) => { if (hitS(e)) e.stopPropagation(); }, true));
  ["pointerup", "touchend"].forEach((n) => document.addEventListener(n, (e) => { if (hitS(e) && Date.now() - lastS > 500) { lastS = Date.now(); e.stopPropagation(); e.preventDefault(); mixoOpenSearch(); } }, true));
  document.addEventListener("click", (e) => { if (hitS(e)) { e.stopPropagation(); if (Date.now() - lastS > 500) { lastS = Date.now(); mixoOpenSearch(); } } }, true);

  // ---------- Plans: simpler icons, no "cheaper" text ----------
  const pi = (d) => `<svg class="x pl-ic" viewBox="0 0 24 24">${d}</svg>`;
  PL_ICON.weekly = pi('<path d="M13 3 6 13.5h5L10 21l8-10.5h-5z"/>');
  PL_ICON.monthly = pi('<rect x="4" y="5.5" width="16" height="14" rx="3.5"/><path d="M4 10h16M8.5 3.5v3M15.5 3.5v3"/>');
  PL_ICON.yearly = pi('<path d="M12 3.5l2.4 5.6 6.1.5-4.6 4 1.4 6-5.3-3.2L6.7 19.6l1.4-6-4.6-4 6.1-.5z"/>');
  try { PLANS.forEach((p) => { p.sub = ""; p.save = ""; }); plansRender(); } catch (e) {}

  // ---------- Share: Telegram-style animated QR ----------
  const _share = PG.share;
  PG.share = function () {
    _share.apply(this, arguments);
    try {
      const box = $("#qrBox"); if (!box || !box.querySelector("svg")) return;
      const u = (MIXO.profile || {}).username, link = location.href.split("#")[0] + "#u=" + encodeURIComponent(u);
      const q = qrcode(0, "H"); q.addData(link); q.make();
      const n = q.getModuleCount(), S = 10, W = (n + 2) * S, mid = n / 2, hole = Math.max(5, Math.round(n * 0.22));
      const fin = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
      let dots = "";
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        if (!q.isDark(r, c) || fin(r, c) || (Math.abs(r - mid + .5) < hole / 2 + 1 && Math.abs(c - mid + .5) < hole / 2 + 1)) continue;
        const d = Math.round(Math.hypot(r - mid, c - mid) * 28);
        dots += `<circle class="qd" cx="${(c + 1.5) * S}" cy="${(r + 1.5) * S}" r="${S * .46}" style="animation-delay:${d}ms"/>`;
      }
      const eye = (r, c) => { const x = (c + 1) * S, y = (r + 1) * S; return `<g class="qe"><rect x="${x}" y="${y}" width="${7 * S}" height="${7 * S}" rx="${2.4 * S}" fill="url(#qg)"/><rect x="${x + S}" y="${y + S}" width="${5 * S}" height="${5 * S}" rx="${1.6 * S}" fill="#0a1650"/><rect x="${x + 2 * S}" y="${y + 2 * S}" width="${3 * S}" height="${3 * S}" rx="${S}" fill="url(#qg)"/></g>`; };
      const av = (MIXO.profile || {}).avatar_url, ini = esc((u || "M")[0].toUpperCase());
      box.innerHTML = `<div class="qr-t"><i class="qr-ring"></i><i class="qr-ring r2"></i>
        <svg viewBox="0 0 ${W} ${W}" class="qr-svg"><defs><linearGradient id="qg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#46d3ff"/><stop offset="1" stop-color="#8a5bff"/></linearGradient><linearGradient id="qs" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><clipPath id="qc"><rect width="${W}" height="${W}"/></clipPath></defs>
        <g fill="url(#qg)">${dots}</g>${eye(0, 0)}${eye(0, n - 7)}${eye(n - 7, 0)}
        <rect class="qs" x="-${W}" y="0" width="${W * .6}" height="${W}" fill="url(#qs)" clip-path="url(#qc)"/></svg>
        <div class="qr-av">${av ? `<img src="${esc(av)}" alt="">` : ini}</div></div>`;
    } catch (e) {}
  };
})();

// ============ MIXO LIVE (go live, comments, gifts, wallet, withdraw requests) ============
// Needs app.js loaded first (uses its sb, MIXO, $, $$, icon, esc) and live.sql run in Supabase.
(function () {
  "use strict";
  if (typeof sb === "undefined" || !sb) return;

  const GIFTS = [
    { id: "rose", name: "Rose", coins: 1, e: "🌹" },
    { id: "heart", name: "Heart", coins: 5, e: "❤️" },
    { id: "coffee", name: "Coffee", coins: 10, e: "☕" },
    { id: "crown", name: "Crown", coins: 50, e: "👑" },
    { id: "rocket", name: "Rocket", coins: 100, e: "🚀" },
    { id: "lion", name: "Lion", coins: 500, e: "🦁" },
    { id: "galaxy", name: "Galaxy", coins: 1000, e: "🌌" },
  ];
  const COINI = '<img class="lv-cimg" src="COIN.PNG" alt="">';
  const gift = (id) => GIFTS.find((g) => g.id === id) || GIFTS[0];
  const me = () => (MIXO.user ? MIXO.user.id : null);
  const myName = () => ((MIXO.profile || {}).username || "me");
  const av = (url, name) => (url ? `<img src="${esc(url)}" alt="">` : esc((name || "?")[0].toUpperCase()));
  const agoraOn = () => typeof AGORA !== "undefined" && AGORA.appId && window.AgoraRTC;
  let wallet = { coins: 0, earned: 0 };

  // ---------- build the screens once ----------
  const root = document.createElement("div");
  root.innerHTML = `
  <div id="lvHub" class="lv hidden">
    <div class="lv-top">
      <button type="button" class="lv-ib" id="lvHubBack" aria-label="Back">${icon("back")}</button>
      <h3>Live</h3>
      <button type="button" class="lv-coin" id="lvHubWallet"><img class="lv-cimg" src="COIN.PNG" alt=""> <span class="lvBal">0</span></button>
    </div>
    <div class="lv-list" id="lvList"></div>
    <button type="button" class="lv-go" id="lvGo">Go live</button>
  </div>

  <div id="lvSetup" class="lv lv-studio hidden">
    <div class="lv-stst" id="lvStStage"></div>
    <div class="lv-stmsg hidden" id="lvStMsg"></div>
    <div class="lv-sttop"><button type="button" class="lv-ib" id="lvSetupX" aria-label="Close">${icon("x")}</button><input class="lv-sttl" id="lvTitle" maxlength="60" placeholder="Add a title" autocomplete="off">
      <div class="lv-stside"><button type="button" id="lvStFlip"><i>${icon("flip")}</i><span>Flip</span></button><button type="button" id="lvStFix"><i>⟳</i><span>Fix</span></button></div></div>
    <div class="lv-stbot"><div class="lv-err" id="lvSetupErr"></div><div class="lv-stfx" id="lvStFx"></div>
      <button type="button" class="lv-gobtn" id="lvStart">Go live</button>
      </div>
  </div>

  <div id="lvRoom" class="lv lv-room hidden">
    <div class="lv-stage" id="lvStage"><div class="big" id="lvBig"></div></div>
    <div class="lv-rtop">
      <div class="lv-av ring" id="lvHostAv"></div><b id="lvHostName"></b><span class="lv-livetag"><i></i>LIVE</span>
      <div class="lv-sp"></div>
      <div class="lv-pill">${icon("users")}<span id="lvViewers">0 viewers</span></div>
      <button type="button" class="lv-endbtn hidden" id="lvEnd" aria-label="End live"><svg viewBox="0 0 24 24"><path d="M12 3v8M6.3 6.8a8 8 0 1 0 11.4 0" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button>
      <button type="button" class="lv-ib" id="lvLeave" aria-label="Close">${icon("x")}</button>
    </div>
    <div class="lv-warn hidden" id="lvWarn"></div>
    <div class="lv-prev hidden" id="lvPrev">Preview - viewers can't see you yet</div>
    <div class="lv-chat" id="lvChat"></div>
    <div class="lv-fx" id="lvFx"></div>
    <form class="lv-bar" id="lvForm">
      <div class="lv-pillin"><button type="button" class="lv-emo" id="lvEmo" aria-label="Emoji"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#2a3bb0"/><circle cx="8.6" cy="10" r="1.5" fill="#7fe7ff"/><circle cx="15.4" cy="10" r="1.5" fill="#7fe7ff"/><path d="M7.5 14.2c1 2.2 2.6 3.1 4.5 3.1s3.5-.9 4.5-3.1" fill="none" stroke="#7fe7ff" stroke-width="1.8" stroke-linecap="round"/></svg></button><input id="lvMsg" maxlength="200" placeholder="Say something..." autocomplete="off"><button type="submit" class="lv-snd" aria-label="Send">${icon("send")}</button></div>
      <button type="button" class="lv-ib more hidden" id="lvFxBtn" aria-label="Live tools"><svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="2" fill="#fff"/><circle cx="12" cy="12" r="2" fill="#fff"/><circle cx="12" cy="19" r="2" fill="#fff"/></svg></button>
      <button type="button" class="lv-ib gift" id="lvGiftBtn" aria-label="Gift">${icon("gift")}</button>
    </form>
    <div class="lv-sheet hidden" id="lvMenu"><div class="lv-sh" id="lvMenuBody"></div></div>
    <div class="lv-sheet hidden" id="lvGiftSheet"><div class="lv-sh">
      <div class="lv-grow" style="justify-content:space-between;margin-bottom:12px"><h4 style="margin:0">Send a gift</h4><button type="button" class="lv-coin" id="lvGiftWallet"><img class="lv-cimg" src="COIN.PNG" alt=""> <span class="lvBal">0</span> +</button></div>
      <div class="lv-gifts" id="lvGiftGrid"></div>
      <div class="lv-err" id="lvGiftErr"></div>
      <button type="button" class="lv-btn red" id="lvSendGift">Send</button>
    </div></div>
    <div class="lv-sheet hidden" id="lvFxSheet"><div class="lv-sh"><div class="lv-grow" style="justify-content:space-between;margin-bottom:12px"><h4 style="margin:0">Filters</h4><button type="button" class="lv-coin" id="lvFxFlip">⟳ Fix camera</button></div><div class="lv-fxs" id="lvFxGrid"></div><div class="lv-err" id="lvFxErr"></div></div></div>
    <div class="lv-ended hidden" id="lvEnded"><div class="lv-chk"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></div><h3 id="lvEndedT">Live ended</h3><p id="lvEndedP"></p>
      <div class="lv-eb" id="lvEndedBtns"><button type="button" id="lvEI"><i>${icon("bolt")}</i>View insights<s>›</s></button><button type="button" id="lvEA"><i>${icon("video")}</i>Go live again<s>›</s></button><button type="button" id="lvES"><i>${icon("share")}</i>Share recap<s>›</s></button><button type="button" id="lvEG"><i>${icon("gift")}</i>View your gifts<s>›</s></button></div>
      <button type="button" class="lv-btn" id="lvEndedOk">Close</button></div>
  </div>

  <div id="lvWallet" class="lv-sheet hidden" style="position:fixed;z-index:5100"><div class="lv-sh">
    <div class="lv-head"><svg class="mx-logo" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="12" width="36" height="28" rx="8"/><path d="M42 21H31a5 5 0 000 10h11M12 12l20-6 3 6"/></svg><h4>My wallet</h4></div>
    <div class="lv-bal"><div><small>Coins to spend</small><b class="lvBal">0</b></div><div><small>Earned from gifts</small><b id="lvEarned">0</b></div></div>
    <button type="button" class="lv-btn" id="lvFree">Get 50 free coins</button>
    <div class="lv-err" id="lvWErr"></div>
    <h4 style="margin-top:6px">Withdraw earnings</h4>
    <input class="lv-in" id="lvWAmt" type="number" inputmode="numeric" min="1000" placeholder="Amount (minimum 1000)">
    <input class="lv-in" id="lvWMethod" maxlength="40" placeholder="Method (PayPal, bank, ...)">
    <input class="lv-in" id="lvWDet" maxlength="200" placeholder="Your PayPal email or account details">
    <div class="lv-err" id="lvWErr2"></div>
    <button type="button" class="lv-btn red" id="lvWSend">Request withdrawal</button>
    <div class="lv-hist" id="lvWHist"></div>
    <button type="button" class="lv-btn ghost" id="lvWX" style="margin-top:14px">Close</button>
  </div></div>`;
  root.insertAdjacentHTML("beforeend", '<svg width="0" height="0" style="position:absolute"><defs><linearGradient id="lvhg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8aa2ff"/><stop offset="1" stop-color="#a45cff"/></linearGradient></defs></svg>');
  [...root.children].forEach((n) => document.body.appendChild(n));
  const $id = (i) => document.getElementById(i);
  const say = (id, m, ok) => { const e = $id(id); if (!e) return; e.textContent = m || ""; e.classList.toggle("lv-ok", !!ok); };
  const errMsg = (e) => (e && e.message ? e.message : "Something went wrong. Try again.");
  const setBal = () => { $$(".lvBal").forEach((e) => (e.textContent = wallet.coins)); $id("lvEarned").textContent = wallet.earned; };

  async function loadWallet() {
    try { const { data } = await sb.rpc("my_wallet"); if (data) { wallet = data; setBal(); } } catch (e) {}
  }

  // ---------- the live logo on every video, left of the search icon ----------
  const LOGO = `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="lvg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8a3a"/><stop offset="1" stop-color="#ff2e63"/></linearGradient></defs>
    <g class="lva" fill="none" stroke="url(#lvg)" stroke-width="2" stroke-linecap="round"><path d="M7.9 8a5.9 5.9 0 0 0 0 8M16.1 8a5.9 5.9 0 0 1 0 8M4.7 5a10 10 0 0 0 0 14M19.3 5a10 10 0 0 1 0 14"/></g>
    <circle class="lvd" cx="12" cy="12" r="2.7" fill="url(#lvg)"/></svg>`;
  const addLive = (clip) => {
    if (clip.querySelector(".clip-live")) return;
    const b = document.createElement("button");
    b.type = "button"; b.className = "clip-live"; b.setAttribute("aria-label", "Live"); b.innerHTML = LOGO;
    clip.appendChild(b);
    const place = () => {
      const s = clip.querySelector(".clip-search");
      if (!s) return;
      const cs = getComputedStyle(s);
      b.style.top = cs.top; b.style.right = (parseFloat(cs.right) + (s.offsetWidth || 38) + 8) + "px";
    };
    requestAnimationFrame(() => requestAnimationFrame(place)); setTimeout(place, 250);
  };
  const scan = () => $$("#feed .clip").forEach(addLive);
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  scan();
  let lastT = 0;
  const hit = (e) => e.target.closest && e.target.closest(".clip-live");
  ["pointerdown", "touchstart", "mousedown"].forEach((n) => document.addEventListener(n, (e) => { if (hit(e)) e.stopPropagation(); }, true));
  const tap = (e) => { if (!hit(e)) return; e.stopPropagation(); e.preventDefault(); if (Date.now() - lastT > 500) { lastT = Date.now(); openHub(); } };
  ["pointerup", "touchend", "click"].forEach((n) => document.addEventListener(n, tap, true));

  // ---------- hub: who is live now ----------
  let hubTimer = 0;
  async function loadList() {
    const box = $id("lvList");
    try {
      const since = new Date(Date.now() - 12 * 3600e3).toISOString();
      const { data, error } = await sb.from("lives").select("id,title,host_id,started_at,profiles:host_id(username,display_name,avatar_url)").eq("status", "live").gte("started_at", since).order("started_at", { ascending: false }).limit(40);
      if (error) throw error;
      if (!data.length) { box.innerHTML = `<div class="lv-hero"><div class="lv-orb"><svg class="mx-logo" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M17 6l7 7 7-7"/><rect x="6" y="13" width="36" height="28" rx="10"/><path d="M20 21l11 6-11 6z" fill="currentColor"/></svg></div><h2>No one is live right now. Be the first!</h2><p>Start a live stream and connect with viewers in real time</p><h5>✦ Trending lives</h5><div class="lv-two"><div>${icon("video")}<b>No lives yet</b><span>Check back soon</span></div><div>${icon("users")}<b>No trends right now</b><span>New streams will appear here</span></div></div></div>`; return; }
      keep(box, data.map((l) => {
        const p = l.profiles || {}, nm = p.display_name || p.username || "user";
        return `<button type="button" class="lv-card" data-id="${l.id}">${p.avatar_url ? `<img class="bg" src="${esc(p.avatar_url)}" alt="">` : ""}<span class="tag"><i></i>LIVE</span><div class="inf"><b>${esc(nm)}</b><span>${esc(l.title || "@" + (p.username || ""))}</span></div></button>`;
      }).join(""), () => $$(".lv-card", box).forEach((c, i) => (c.onclick = () => joinLive(data[i]))));
    } catch (e) {
      box.innerHTML = `<div class="lv-empty">${/relation|schema cache|does not exist/i.test(errMsg(e)) ? "Live isn't set up yet. Run live.sql in Supabase first." : "Couldn't load lives. Check your internet."}</div>`;
    }
  }
  function openHub() {
    try { pauseAll(); killMedia("#lvRoom"); } catch (e) {}
    $id("lvHub").classList.remove("hidden");
    loadList(); loadWallet();
    clearInterval(hubTimer); hubTimer = setInterval(loadList, 15000);
  }
  function closeHub() { $id("lvHub").classList.add("hidden"); clearInterval(hubTimer); try { if ($("#home").classList.contains("on") && MIXO.current && $id("lvRoom").classList.contains("hidden") && $id("lvSetup").classList.contains("hidden")) MIXO.current.play().catch(() => {}); } catch (e) {} }
  $id("lvHubBack").onclick = closeHub;
  $id("lvHubWallet").onclick = openWallet;
  $id("lvGo").onclick = () => { say("lvSetupErr", ""); $id("lvSetup").classList.remove("hidden"); setTimeout(() => $id("lvTitle").focus(), 80); };
  $id("lvSetupX").onclick = () => $id("lvSetup").classList.add("hidden");

  // ---------- the room ----------
  let R = null;   // current room state
  const seen = new Set();

  function setHeader(host) {
    $id("lvHostAv").innerHTML = av(host.avatar_url, host.username);
    $id("lvHostName").textContent = host.display_name || host.username || "";
    $id("lvBig").innerHTML = av(host.avatar_url, host.username);
  }
  function warn(m) { const w = $id("lvWarn"); w.textContent = m || ""; w.classList.toggle("hidden", !m); }

  function relayout() { const st = $id("lvStage"); st.classList.toggle("multi", st.querySelectorAll(".lv-tile").length > 1); }
  function tile(id, el) {
    let t = $id(id);
    if (!t) { t = document.createElement("div"); t.className = "lv-tile"; t.id = id; $id("lvStage").appendChild(t); }
    if (el && el.parentNode !== t) t.appendChild(el);
    relayout(); return t;
  }
  async function agoraStart(role, id, media) {
    const AR = window.AgoraRTC; try { AR.setLogLevel(3); } catch (e) {}
    const client = AR.createClient({ mode: "live", codec: "vp8" });
    R.client = client;
    await client.setClientRole(role);
    const stage = $id("lvStage");
    client.on("user-published", async (user, type) => {
      await client.subscribe(user, type);
      if (type === "video") { const t = tile("lvT" + user.uid); user.videoTrack.play(t, { fit: "contain" }); $id("lvBig").classList.add("hidden"); }
      if (type === "audio") user.audioTrack.play();
    });
    client.on("user-unpublished", (user, type) => { if (type === "video") { const t = $id("lvT" + user.uid); if (t) t.remove(); relayout(); } });
    let token = null;
    if (AGORA.tokenFn) { try { const r = await sb.functions.invoke(AGORA.tokenFn, { body: { channel: "live_" + id } }); if (r.data && r.data.token) token = r.data.token; } catch (e) {} }
    await client.join(AGORA.appId, "live_" + id, token, null);
    if (role === "host" && media) {
      R.tracks = media;
      if (R.fx) tile("lvT0", R.fx.canvas); else { const v = tile("lvT0"); media[1].play(v); }
      $id("lvBig").classList.add("hidden");
      await client.publish(media);
    }
  }

  async function openRoom(live, host, isHost, media, fx) {
    R = { id: live.id, hostId: live.host_id, isHost, earned: 0, sel: null, fxN: 0, fx: fx || null, t0: Date.now(), peak: 0, muted: new Set(), commenters: new Map(), iMuted: false };
    seen.clear();
    $id("lvStage").querySelectorAll("video,canvas,.lv-tile,#lvLocal,#lvRemote").forEach((n) => n.remove());
    $id("lvBig").classList.remove("hidden");
    $id("lvChat").innerHTML = ""; $id("lvFx").innerHTML = ""; $id("lvViewers").textContent = "0 viewers";
    $id("lvEnded").classList.add("hidden"); $id("lvGiftSheet").classList.add("hidden");
    $id("lvEnd").classList.toggle("hidden", !isHost);
    $id("lvGiftBtn").classList.toggle("hidden", isHost); $id("lvFxBtn").classList.toggle("hidden", !isHost); $id("lvPrev").classList.toggle("hidden", !isHost || agoraOn()); $id("lvLeave").classList.toggle("hidden", isHost); $id("lvFxSheet").classList.add("hidden");
    warn("");
    setHeader(host);
    closeHub(); $id("lvSetup").classList.add("hidden");
    $id("lvRoom").classList.remove("hidden");

    // realtime: comments, gifts, live ending, and who is watching
    const ch = sb.channel("live-" + live.id, { config: { presence: { key: me() + "-" + Math.random().toString(36).slice(2, 7) } } });
    R.ch = ch;
    ch.on("postgres_changes", { event: "INSERT", schema: "public", table: "live_comments", filter: "live_id=eq." + live.id }, (p) => addComment(p.new))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "gift_log", filter: "live_id=eq." + live.id }, (p) => onGift(p.new))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "lives", filter: "id=eq." + live.id }, (p) => { if (p.new.status === "ended") liveEnded(); })
      .on("presence", { event: "sync" }, () => { const n = Object.keys(ch.presenceState()).filter((k) => !k.startsWith(R.hostId + "-")).length; $id("lvViewers").textContent = n + " viewers"; if (R) R.peak = Math.max(R.peak, n); })
      .subscribe(async (s) => { if (s === "SUBSCRIBED") await ch.track({ u: myName(), id: me() }); });

    try {
      const { data } = await sb.from("live_comments").select("*").eq("live_id", live.id).order("created_at", { ascending: false }).limit(30);
      (data || []).reverse().forEach(addComment);
    } catch (e) {}

    // video
    if (agoraOn()) {
      try { await agoraStart(isHost ? "host" : "audience", live.id, media); }
      catch (e) { warn("Couldn't start the video: " + errMsg(e)); }
    } else if (isHost && media && media.getVideoTracks) {
      R.stream = media;
      if (R.fx) tile("lvT0", R.fx.canvas); $id("lvBig").classList.add("hidden");
    }
  }

  async function joinLive(l) {
    const p = l.profiles || {};
    openRoom({ id: l.id, host_id: l.host_id }, { username: p.username, display_name: p.display_name, avatar_url: p.avatar_url }, l.host_id === me(), null);
  }

  function cleanupRoom() {
    if (!R) return;
    try { if (R.ch) sb.removeChannel(R.ch); } catch (e) {}
    try { if (R.tracks) R.tracks.forEach((t) => { t.stop(); t.close(); }); } catch (e) {}
    try { if (R.stream) R.stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
    try { if (R.fx) R.fx.stop(); } catch (e) {}
    try { if (R.client) R.client.leave(); } catch (e) {}
    $id("lvStage").querySelectorAll("video,canvas,.lv-tile,#lvLocal,#lvRemote").forEach((n) => n.remove());
    R = null;
  }
  function leaveRoom() { cleanupRoom(); $id("lvRoom").classList.add("hidden"); openHub(); }

  function liveEnded() {
    if (!R || !$id("lvEnded").classList.contains("hidden")) return;
    $id("lvEndedT").textContent = "Live ended";
    $id("lvEndedP").innerHTML = R.isHost ? "You earned " + COINI + " " + R.earned + " coins from gifts." : "Thanks for watching."; $id("lvEndedBtns").classList.toggle("hidden", !R.isHost);
    $id("lvEnded").classList.remove("hidden");
  }
  $id("lvEndedOk").onclick = leaveRoom;
  $id("lvLeave").onclick = async () => { if (R && R.isHost) return $id("lvEnd").click(); leaveRoom(); };
  $id("lvEA").onclick = () => { leaveRoom(); closeHub(); $id("lvGo").click(); };
  $id("lvEG").onclick = openWallet;
  $id("lvES").onclick = () => {
    const text = "I was just live on MIXO. " + R.peak + " peak viewers.";
    if (navigator.share) navigator.share({ text }).catch(() => {});
    else navigator.clipboard.writeText(text).then(() => note("Copied."), () => note("Couldn't share."));
  };
  $id("lvEI").onclick = () => {
    const mins = Math.max(1, Math.round((Date.now() - R.t0) / 60000));
    modSheet('<div class="lv-head"><svg class="mx-logo" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M17 6l7 7 7-7"/><rect x="6" y="13" width="36" height="28" rx="10"/><path d="M20 21l11 6-11 6z" fill="currentColor"/></svg><h4>Live insights</h4></div><div class="lv-stats">' + [[mins, "Minutes"], [R.peak, "Peak viewers"], [R.earned, "Coins"]].map((x) => `<div><b>${x[0]}</b><span>${x[1]}</span></div>`).join("") + "</div>");
  };
  $id("lvFxGrid").innerHTML = (window.LiveFX ? window.LiveFX.list : []).map((f, i) => `<button type="button" class="lv-fxi${i ? "" : " on"}" data-f="${f.id}"><img src="${window.LiveFX.thumb(f.id)}" alt=""><span>${f.name}</span></button>`).join("");
  $id("lvFxBtn").onclick = () => $id("lvFxSheet").classList.remove("hidden");
  $id("lvFxSheet").onclick = (e) => { if (e.target === $id("lvFxSheet")) $id("lvFxSheet").classList.add("hidden"); };
  $id("lvFxFlip").onclick = () => R && R.fx && R.fx.rotate();
  $id("lvFxGrid").onclick = (e) => {
    const b = e.target.closest(".lv-fxi"); if (!b || !R || !R.fx) return;
    $$(".lv-fxi").forEach((x) => x.classList.toggle("on", x === b));
    R.fx.set(b.dataset.f); say("lvFxErr", /^(dog|cat|crown|shades|devil|stache)$/.test(b.dataset.f) ? "Face filters load once (needs internet). Look at the camera." : "");
  };
  let endArm = 0;
  $id("lvEnd").onclick = async () => {
    const b = $id("lvEnd");
    if (!R || !(await confirmBox("End live?", "Are you sure you want to end the live?", "End"))) return;
    try { await sb.from("lives").update({ status: "ended", ended_at: new Date().toISOString() }).eq("id", R.id); } catch (e) {}
    const earned = R.earned;
    try { if (R.ch) sb.removeChannel(R.ch); R.ch = null; } catch (e) {}
    try { if (R.tracks) R.tracks.forEach((t) => { t.stop(); t.close(); }); R.tracks = null; } catch (e) {}
    try { if (R.stream) R.stream.getTracks().forEach((t) => t.stop()); R.stream = null; } catch (e) {}
    try { if (R.fx) { R.fx.stop(); R.fx = null; } } catch (e) {}
    try { if (R.client) R.client.leave(); R.client = null; } catch (e) {}
    $id("lvEndedT").textContent = "Your live has ended";
    $id("lvEndedP").innerHTML = "You earned " + COINI + " " + earned + " coins from gifts."; $id("lvEndedBtns").classList.remove("hidden");
    $id("lvEnded").classList.remove("hidden");
    loadWallet();
  };

  // ---------- start a live ----------
  $id("lvStart").onclick = async () => {
    const btn = $id("lvStart"); btn.disabled = true; say("lvSetupErr", "");
    let media = null;
    try {
      const fx = ST.fx;
      if (!fx) throw new Error(ST.mode === "game" ? "Share your screen first." : "Camera isn't ready yet.");
      if (agoraOn()) {
        let au = null;
        try { au = window.LiveFX.audio(await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false })); } catch (e) { throw new Error("Allow microphone access to go live."); }
        fx.au = au;
        media = [window.AgoraRTC.createCustomAudioTrack({ mediaStreamTrack: au.track }), window.AgoraRTC.createCustomVideoTrack({ mediaStreamTrack: fx.track, encoderConfig: "720p_2" })];
      } else media = fx.stream;
            await sb.rpc("end_my_old_lives");
      const { data, error } = await sb.from("lives").insert({ host_id: me(), title: $id("lvTitle").value.trim() }).select().single();
      if (error) throw error;
      $id("lvTitle").value = "";
      ST.fx = null;
      await openRoom(data, MIXO.profile || { username: myName() }, true, media, fx);
      const past = await sb.from("lives").select("id", { count: "exact", head: true }).eq("host_id", me()).neq("id", data.id);
      const first = !past.error && past.count === 0;
      if (first) addComment({ id: "welcome", username: "mixo_team", avatar_url: "COIN.PNG", body: "your first time going live you can co-host with people to gain more views and more engagements" });
    } catch (e) {
      try { if (media) { if (media.getTracks) media.getTracks().forEach((t) => t.stop()); else media.forEach((t) => { t.stop(); t.close(); }); } } catch (er) {}
      say("lvSetupErr", /relation|schema cache|does not exist/i.test(errMsg(e)) ? "Live isn't set up yet. Run live.sql in Supabase first." : errMsg(e));
    }
    btn.disabled = false;
  };

  // ---------- comments ----------
  function addComment(c) {
    if (!c || seen.has(c.id)) return; seen.add(c.id);
    if (R && c.user_id) { if (R.muted.has(c.user_id)) return; R.commenters.set(c.user_id, { id: c.user_id, name: c.username, avatar: c.avatar_url }); }
    const box = $id("lvChat"), d = document.createElement("div");
    d.className = "lv-cm"; if (c.user_id) d.dataset.u = c.user_id;
    d.innerHTML = `<div class="lv-av${c.username === "mixo_team" ? " team" : ""}">${av(c.avatar_url, c.username)}</div><div class="lv-ct"><b>${c.username === "mixo_team" ? "mixo_team" : "@" + esc(c.username)}</b><p>${esc(c.body)}</p></div>`;
    if (R && !R.isHost) heart();
    box.appendChild(d);
    while (box.children.length > 60) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  }
  $id("lvForm").onsubmit = async (e) => {
    e.preventDefault();
    const inp = $id("lvMsg"), body = inp.value.trim();
    if (!body || !R) return;
    if (R.iMuted) return note("The host muted you.");
    inp.value = "";
    const p = MIXO.profile || {};
    const { data, error } = await sb.from("live_comments").insert({ live_id: R.id, user_id: me(), username: p.username || "user", avatar_url: p.avatar_url || null, body }).select().single();
    if (error) { if (/row-level|violates/i.test(errMsg(error))) liveEnded(); return; }
    addComment(data);
  };

  // ---------- gifts ----------
  $id("lvGiftGrid").innerHTML = GIFTS.map((g) => `<button type="button" class="lv-g" data-g="${g.id}"><em>${g.e}</em><span>${g.name}</span><small>${g.coins}</small></button>`).join("");
  $id("lvGiftGrid").onclick = (e) => {
    const b = e.target.closest(".lv-g"); if (!b) return;
    $$(".lv-g", $id("lvGiftGrid")).forEach((x) => x.classList.toggle("on", x === b));
    R.sel = b.dataset.g; say("lvGiftErr", "");
  };
  $id("lvGiftBtn").onclick = () => { R.sel = null; $$(".lv-g").forEach((x) => x.classList.remove("on")); say("lvGiftErr", ""); $id("lvGiftSheet").classList.remove("hidden"); loadWallet(); };
  $id("lvGiftSheet").onclick = (e) => { if (e.target === $id("lvGiftSheet")) $id("lvGiftSheet").classList.add("hidden"); };
  $id("lvGiftWallet").onclick = openWallet;
  $id("lvSendGift").onclick = async () => {
    if (!R || !R.sel) return say("lvGiftErr", "Pick a gift first.");
    const btn = $id("lvSendGift"); btn.disabled = true;
    const { data, error } = await sb.rpc("send_gift", { p_live: R.id, p_gift: R.sel });
    btn.disabled = false;
    if (error) return say("lvGiftErr", errMsg(error));
    wallet = data; setBal(); say("lvGiftErr", "");
    if (gift(R.sel).coins >= 100) $id("lvGiftSheet").classList.add("hidden");
  };

  function onGift(g) {
    if (!R || seen.has("g" + g.id)) return; seen.add("g" + g.id);
    const t = gift(g.gift_id);
    if (R.isHost) R.earned += g.coins;
    const fx = $id("lvFx");
    // banner
    const b = document.createElement("div");
    b.className = "lv-gb"; b.style.marginBottom = ((R.fxN++ % 3) * 54) + "px";
    b.innerHTML = `<div class="lv-av">${esc((g.sender_name || "?")[0].toUpperCase())}</div><div><b>${esc(g.sender_name)}</b><span>sent ${t.name}</span></div><em>${t.e}</em>`;
    fx.appendChild(b); setTimeout(() => b.remove(), 3300);
    // floating emojis
    const n = g.coins >= 100 ? 0 : Math.min(8, 3 + Math.floor(g.coins / 5));
    for (let i = 0; i < n; i++) {
      const f = document.createElement("span");
      f.className = "lv-fl"; f.textContent = t.e;
      f.style.right = (8 + Math.random() * 60) + "px";
      f.style.setProperty("--dx", (Math.random() * 80 - 40) + "px"); f.style.setProperty("--rot", (Math.random() * 60 - 30) + "deg");
      f.style.animationDelay = (i * 120) + "ms";
      fx.appendChild(f); setTimeout(() => f.remove(), 3200);
    }
    // big gifts: full-screen show
    if (g.coins >= 100) {
      const big = document.createElement("div"); big.className = "lv-bg";
      const cols = ["#ffd24a", "#ff3a5e", "#46d3ff", "#8a5bff", "#fff"];
      let parts = "";
      for (let i = 0; i < 26; i++) { const a = Math.random() * 6.283, r = 90 + Math.random() * 160; parts += `<i class="p" style="--x:${Math.cos(a) * r}px;--y:${Math.sin(a) * r}px;--c:${cols[i % 5]}"></i>`; }
      big.innerHTML = `${parts}<span class="e">${t.e}</span><span class="t">${esc(g.sender_name)} sent ${t.name}!</span>`;
      fx.appendChild(big); setTimeout(() => big.remove(), 3300);
    }
  }

  // ---------- wallet + withdrawals ----------
  async function loadHistory() {
    try {
      const { data } = await sb.from("withdraw_requests").select("amount,status,created_at").order("created_at", { ascending: false }).limit(10);
      $id("lvWHist").innerHTML = (data && data.length) ? "<b>Your requests</b>" + data.map((r) => `<div><span>${new Date(r.created_at).toLocaleDateString()}</span><span>${r.amount} coins</span><span>${r.status}</span></div>`).join("") : "";
    } catch (e) {}
  }
  function openWallet() { say("lvWErr", ""); say("lvWErr2", ""); $id("lvWallet").classList.remove("hidden"); loadWallet(); loadHistory(); }
  $id("lvWX").onclick = () => $id("lvWallet").classList.add("hidden");
  $id("lvWallet").onclick = (e) => { if (e.target === $id("lvWallet")) $id("lvWallet").classList.add("hidden"); };
  $id("lvFree").onclick = async () => {
    const { data, error } = await sb.rpc("claim_free_coins");
    if (error) return say("lvWErr", errMsg(error));
    wallet = data; setBal(); say("lvWErr", "50 coins added!", true);
  };
  $id("lvWSend").onclick = async () => {
    const amt = parseInt($id("lvWAmt").value, 10);
    if (!amt) return say("lvWErr2", "Enter an amount.");
    const btn = $id("lvWSend"); btn.disabled = true;
    const { data, error } = await sb.rpc("request_withdraw", { p_amount: amt, p_method: $id("lvWMethod").value.trim() || "Other", p_details: $id("lvWDet").value.trim() });
    btn.disabled = false;
    if (error) return say("lvWErr2", errMsg(error));
    wallet = data; setBal(); $id("lvWAmt").value = ""; say("lvWErr2", "Request sent. We'll pay you soon.", true); loadHistory();
  };


  // ---------- studio: camera, filters, flip, camera / mobile gaming (before going live) ----------
  const ST = { fx: null, mode: "cam", filter: "original" };
  async function startSource() {
    if (ST.fx) { ST.fx.stop(); ST.fx = null; }
    $id("lvStStage").querySelectorAll("canvas").forEach((n) => n.remove());
    const msg = $id("lvStMsg"), game = ST.mode === "game"; msg.classList.add("hidden");
    ["lvStFx", "lvStFlip", "lvStFix"].forEach((i) => $id(i).classList.toggle("hidden", game));
    try {
      let raw;
      if (game) {
        if (!navigator.mediaDevices.getDisplayMedia) { msg.textContent = "Mobile game streaming can't run in a phone browser. It needs the MIXO app. On a computer you can share your screen here."; msg.classList.remove("hidden"); return; }
        raw = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      } else raw = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1440 }, height: { ideal: 1080 } }, audio: false });
      ST.fx = window.LiveFX.create(raw, { screen: game });
      $id("lvStStage").appendChild(ST.fx.canvas); if (!game) ST.fx.set(ST.filter);
    } catch (e) { msg.textContent = game ? "Screen sharing was cancelled. Tap Mobile gaming to try again." : "Allow camera access to go live."; msg.classList.remove("hidden"); }
  }
  function closeStudio() { if (ST.fx) { ST.fx.stop(); ST.fx = null; } $id("lvSetup").classList.add("hidden"); }
  $id("lvGo").onclick = () => { ST.mode = "cam"; say("lvSetupErr", ""); $id("lvSetup").classList.remove("hidden"); startSource(); };
  $id("lvSetupX").onclick = closeStudio;
  $id("lvStFlip").onclick = () => ST.fx && ST.fx.flip();
  $id("lvStFix").onclick = () => ST.fx && ST.fx.rotate();
  $id("lvStFx").innerHTML = (window.LiveFX ? window.LiveFX.list : []).map((f, i) => `<button type="button" class="lv-fxi${i ? "" : " on"}" data-f="${f.id}"><img src="${window.LiveFX.thumb(f.id)}" alt=""><span>${f.name}</span></button>`).join("");
  $id("lvStFx").onclick = (e) => { const b = e.target.closest(".lv-fxi"); if (!b) return; ST.filter = b.dataset.f; $$("#lvStFx .lv-fxi").forEach((x) => x.classList.toggle("on", x === b)); if (ST.fx) ST.fx.set(ST.filter); };

  // ---------- hearts ----------
  function heart() {
    const f = document.createElement("span"); f.className = "lv-fl lv-ht"; f.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 21s-8-5.3-8-11a4.5 4.5 0 0 1 8-2.7A4.5 4.5 0 0 1 20 10c0 5.7-8 11-8 11z" fill="url(#lvhg)"/></svg>';
    f.style.right = (10 + Math.random() * 40) + "px"; f.style.setProperty("--dx", (Math.random() * 60 - 30) + "px"); f.style.setProperty("--rot", (Math.random() * 40 - 20) + "deg");
    $id("lvFx").appendChild(f); setTimeout(() => f.remove(), 3200);
  }
  let tapAt = 0, streak = false;
  const riseHeart = () => {
    const h = document.createElement("div"); h.className = "lv-rise";
    h.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-love"/></svg>';
    h.style.right = 14 + Math.random() * 36 + "px"; h.style.setProperty("--dx", Math.random() * 40 - 20 + "px");
    $id("lvFx").appendChild(h); setTimeout(() => h.remove(), 2600);
  };
  $id("lvRoom").addEventListener("click", (e) => {
    if (e.target.closest("button,input,form,.lv-sheet,.lv-cm,.lv-ended,.lv-pill,.lv-emos")) return;
    const now = Date.now(), quick = now - tapAt < 400; tapAt = now;
    if (!quick) { streak = false; return; }
    riseHeart(); if (!streak) setTimeout(riseHeart, 120);
    streak = true; tapFeel();
  });
  const emo = document.createElement("div"); emo.className = "lv-emos hidden";
  emo.innerHTML = "😀 😃 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😜 🤪 🤗 🤭 🤔 😐 😏 🙄 😬 😌 😴 🥳 😎 🤓 🥺 😢 😭 😤 😡 🤯 😱 😳 🥵 👍 👎 👏 🙌 🙏 💪 👋 🤝 ✌️ 🤞 👌 🫶 ❤️ 🧡 💛 💚 💙 💜 🖤 💔 💕 💯 🔥 ✨ 🎉 🎁 🌹 👑 💎 ⭐ 👀 💀".split(" ").map((x) => `<span>${x}</span>`).join("");
  $id("lvForm").before(emo);
  $id("lvEmo").onclick = () => emo.classList.toggle("hidden");
  emo.onclick = (e) => { if (e.target.tagName === "SPAN") $id("lvMsg").value += e.target.textContent; };
  $id("lvMsg").addEventListener("focus", () => emo.classList.add("hidden"));

  function modSheet(html) { $id("lvMenuBody").innerHTML = html; $id("lvMenu").classList.remove("hidden"); }
  const modBtn = (act, id, lab) => `<button type="button" data-a="${act}" data-u="${id}">${lab}</button>`;
  $id("lvChat").addEventListener("click", (e) => {
    const row = e.target.closest(".lv-cm"); if (!row) return; e.stopPropagation();
    const id = row.dataset.u; if (!R || !id || id === me()) return;
    const p = R.commenters.get(id); if (!p) return;
    modSheet(`<h4>@${esc(p.name)}</h4><div class="lv-pr">${modBtn("follow", id, "Follow")}${R.isHost ? modBtn("mute", id, R.muted.has(id) ? "Unmute" : "Mute") + modBtn("block", id, BL().has(id) ? "Unblock" : "Block") : ""}</div>`);
  });
  $id("lvViewers").parentElement.addEventListener("click", () => {
    if (!R) return;
    const list = people();
    modSheet("<h4>Watching now</h4>" + (list.map((p) => `<div class="lv-pr"><div class="lv-av">${av(p.avatar, p.name)}</div><b>@${esc(p.name)}</b>${R.isHost ? modBtn("mute", p.id, R.muted.has(p.id) ? "Unmute" : "Mute") + modBtn("block", p.id, BL().has(p.id) ? "Unblock" : "Block") : ""}</div>`).join("") || '<p class="lv-none">No one is here yet.</p>'));
  });

  const liveOpt = document.querySelector('#sheet [data-kind="live"]');
  liveOpt.addEventListener("click", (e) => { e.stopImmediatePropagation(); $id("sheet").classList.add("hidden"); quietFeed(); pauseAll(); $id("lvGo").click(); }, true);

  const hush = new MutationObserver(() => { if (liveOpen()) { killMedia("#lvRoom,#lvSetup,#callUI"); quietFeed(); pauseAll(); } });
  ["lvHub", "lvSetup", "lvRoom"].forEach((i) => hush.observe($id(i), { attributes: true, attributeFilter: ["class"] }));

  // ---------- host tools (the three dots): co-host, voice, effects, mute, block ----------
  const BL = () => { try { return new Set(JSON.parse(localStorage.getItem("mixo_lv_blocked") || "[]")); } catch (e) { return new Set(); } };
  const saveBL = (set) => { try { localStorage.setItem("mixo_lv_blocked", JSON.stringify([...set])); } catch (e) {} };
  const note = (t) => (typeof toast === "function" ? toast(t) : warn(t));
  function people() {
    const m = new Map();
    if (R && R.ch) Object.values(R.ch.presenceState()).forEach((a) => a.forEach((p) => { if (p.id && p.id !== me()) m.set(p.id, { id: p.id, name: p.u || "user" }); }));
    if (R) R.commenters.forEach((v, k) => { if (k !== me()) m.set(k, v); });
    return [...m.values()];
  }
  function sendMod(act, u, on) { try { R.ch.send({ type: "broadcast", event: "mod", payload: { act, u, on } }); } catch (e) {} }
  function peopleRows(act) {
    const list = people(), bl = BL();
    if (!list.length) return '<p class="lv-none">No one is here yet.</p>';
    return list.map((p) => { const on = act === "mute" ? R.muted.has(p.id) : act === "block" ? bl.has(p.id) : false; const lab = act === "cohost" ? "Invite" : act === "mute" ? (on ? "Unmute" : "Mute") : (on ? "Unblock" : "Block");
      return `<div class="lv-pr"><div class="lv-av">${av(p.avatar, p.name)}</div><b>@${esc(p.name)}</b><button type="button" class="${on ? "on" : ""}" data-a="${act}" data-u="${p.id}">${lab}</button></div>`; }).join("");
  }
  function openMenu(view) {
    const b = $id("lvMenuBody"), L = window.LiveFX, au = R && R.fx && R.fx.au; $id("lvMenu").classList.remove("hidden");
    const grid = (arr, k, cur, ico) => `<div class="lv-mg">${arr.map((x) => `<button type="button" class="${cur === x[0] ? "on" : ""}" data-${k}="${x[0]}"><em>${icon(ico || x[1])}</em><span>${x[2]}</span></button>`).join("")}</div>`;
    const back = '<button type="button" class="lv-mb" data-v="">‹ Back</button>';
    if (!view) b.innerHTML = '<div class="lv-head"><svg class="mx-logo" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M8 14h20M36 14h4M8 34h4M20 34h20"/><circle cx="32" cy="14" r="5"/><circle cx="16" cy="34" r="5"/></svg><h4>LIVE TOOLS</h4></div>' + grid([["cohost", "users", "Co-host"], ["voice", "mic", "Voice changer"], ["sfx", "music", "Sound effects"], ["flip", "flip", "Flip camera"]], "v");
    else if (view === "voice") b.innerHTML = back + "<h4>Voice changer</h4>" + (au ? grid(L.voices, "voice", R.voice || "normal", "mic") : '<p class="lv-none">Voice tools need live video connected.</p>');
    else if (view === "sfx") b.innerHTML = back + "<h4>Sound effects</h4>" + (au ? grid(L.sfx, "sfx", null, "music") : '<p class="lv-none">Sound effects need live video connected.</p>');
    else b.innerHTML = back + `<h4>${view === "cohost" ? "Invite a co-host" : view === "mute" ? "Mute people" : "Block people"}</h4><div id="lvPpl">${peopleRows(view)}</div>`;
    b.dataset.view = view || "";
  }
  $id("lvFxBtn").onclick = () => openMenu("");
  $id("lvMenu").onclick = (e) => {
    if (e.target === $id("lvMenu")) return $id("lvMenu").classList.add("hidden");
    const t = e.target.closest("button"); if (!t || !R) return; const d = t.dataset, au = R.fx && R.fx.au;
    if (d.v !== undefined && !t.dataset.a) {
      if (d.v === "filters") { $id("lvMenu").classList.add("hidden"); $id("lvFxSheet").classList.remove("hidden"); } else if (d.v === "flip") { R.fx && R.fx.flip(); $id("lvMenu").classList.add("hidden"); } else openMenu(d.v); return;
    }
    if (d.voice && au) { au.setVoice(d.voice); R.voice = d.voice; openMenu("voice"); return; }
    if (d.sfx && au) { au.sfx(d.sfx); return; }
    if (d.a) {
      if (d.a === "follow") { sb.from("follows").insert({ following_id: d.u }).then((r) => note(r.error && r.error.code !== "23505" ? "Couldn't follow." : "Following.")); return; }
      if (d.a === "cohost") { sendMod("invite", d.u, true); note("Invite sent."); return; }
      if (d.a === "mute") { R.muted.has(d.u) ? R.muted.delete(d.u) : R.muted.add(d.u); sendMod("mute", d.u, R.muted.has(d.u)); }
      if (d.a === "block") { const bl = BL(); bl.has(d.u) ? bl.delete(d.u) : bl.add(d.u); saveBL(bl); sendMod("block", d.u, bl.has(d.u)); }
      $id("lvMenu").classList.add("hidden"); note(t.textContent + "d.");
    }
  };
  function onMod(p) {
    if (!R || !p) return;
    if (p.act === "mute") { p.on ? R.muted.add(p.u) : R.muted.delete(p.u); if (p.u === me()) { R.iMuted = !!p.on; $id("lvMsg").placeholder = p.on ? "The host muted you" : "Say something..."; note(p.on ? "The host muted you." : "You can comment again."); } }
    else if (p.act === "block" && p.on && p.u === me()) { note("The host removed you from this live."); leaveRoom(); }
    else if (p.act === "invite" && p.u === me() && !R.isHost && window.confirm("The host invited you to co-host. Join?")) becomeCohost();
  }
  async function becomeCohost() {
    if (!agoraOn() || !R || !R.client) return note("Co-hosting needs live video connected.");
    try {
      const fx = window.LiveFX.create(await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1440 }, height: { ideal: 1080 } }, audio: false }));
      fx.au = window.LiveFX.audio(await navigator.mediaDevices.getUserMedia({ audio: true, video: false }));
      await R.client.setClientRole("host");
      const tr = [window.AgoraRTC.createCustomAudioTrack({ mediaStreamTrack: fx.au.track }), window.AgoraRTC.createCustomVideoTrack({ mediaStreamTrack: fx.track, encoderConfig: "720p_2" })];
      R.tracks = tr; R.fx = fx; tile("lvTme", fx.canvas); await R.client.publish(tr);
    } catch (e) { note("Couldn't start co-hosting."); }
  }

  setInterval(() => { try { if (["lvHub", "lvSetup", "lvRoom"].some((i) => !$id(i).classList.contains("hidden"))) quietFeed(); } catch (e) {} }, 500);
  window.mixoOpenLive = openHub;
})();
// tap feedback (vibration + soft tick), can be switched off in Settings
const tapOn = () => localStorage.getItem("mixoTapFeel") !== "off";
function tapFeel() {
  if (!tapOn()) return;
  if (navigator.vibrate) navigator.vibrate(12);
  else { const l = document.createElement("label"); l.style.display = "none"; l.innerHTML = '<input type="checkbox" switch>'; document.head.appendChild(l); l.click(); l.remove(); }
  const c = mxCtx(); if (!c) return;
  const o = c.createOscillator(), g = c.createGain(), t = c.currentTime;
  o.frequency.value = 900; g.gain.setValueAtTime(0.08, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.06);
}
// swipe left-to-right = press the back button that is on top
let sw = null;
document.addEventListener("touchstart", (e) => {
  const t = e.touches[0];
  sw = e.touches.length > 1 || e.target.closest("input,textarea,.bw,.swr,#lvRoom,#lvSetup,#callUI,#connect,[id^=crop]") ? null : { x: t.clientX, y: t.clientY, at: Date.now(), el: e.target };
}, { passive: true });
document.addEventListener("touchend", (e) => {
  if (!sw) return;
  const t = e.changedTouches[0], dx = t.clientX - sw.x, dy = Math.abs(t.clientY - sw.y);
  if (dx < 80 || dy > 50 || Date.now() - sw.at > 600) return;
  for (let el = sw.el; el && el !== document.body; el = el.parentElement) if (el.scrollLeft > 0) return;
  const back = [...document.querySelectorAll('[id$="Back"],[aria-label="Back"],#vcClose,#lvHubX')].find((n) => {
    const r = n.getBoundingClientRect(); if (!r.width) return false;
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return top && n.contains(top);
  });
  if (back) back.click();
}, { passive: true });

// ============ NAV: sheets follow your finger ============
(function navFx() {
  if ($("#navCss")) return;
  const st = document.createElement("style"); st.id = "navCss";
  st.textContent = ".fsheet>.panel{transition:height .26s cubic-bezier(.2,.8,.2,1),transform .26s cubic-bezier(.2,.8,.2,1)}.fsheet>.panel.drag{transition:none}" +
    "#sndPick>.lpanel{display:flex;flex-direction:column;height:62dvh;max-height:62dvh}#sndPick>.lpanel.full{height:100dvh;max-height:100dvh;border-radius:0}#sndPick #spBody{flex:1;min-height:0;overflow-y:auto}#sndPick .com-grab{margin:0 0 4px}" +
    ".bw.swb{transition:transform .24s cubic-bezier(.2,.8,.2,1)}";
  document.head.appendChild(st);
  // drag up = grows to full screen, drag down = follows your finger, let go: back to normal or closed
  function fSheet(sheet, scroller) {
    const panel = sheet.querySelector(".panel");
    if (!panel || sheet.classList.contains("fsheet")) return;
    sheet.classList.add("fsheet");
    if (!panel.querySelector(".com-grab")) panel.insertAdjacentHTML("afterbegin", '<div class="com-grab"></div>');
    let d = null;
    const reset = () => { panel.style.height = panel.style.transform = panel.style.maxHeight = ""; };
    function bind(el, inList) {
      el.addEventListener("touchstart", (e) => {
        if (e.touches.length !== 1) return;
        d = { y0: e.touches[0].clientY, h0: panel.offsetHeight, full: panel.classList.contains("full"), t: Date.now(), on: false, dy: 0, top: !inList || scroller.scrollTop <= 0 };
      }, { passive: true });
      el.addEventListener("touchmove", (e) => {
        if (!d) return;
        const dy = e.touches[0].clientY - d.y0; d.dy = dy;
        if (!d.on) {
          if (Math.abs(dy) < 8) return;
          if (inList && (!d.top || dy < 0)) { d = null; return; }   // let the list scroll
          d.on = true; panel.classList.add("drag"); panel.style.maxHeight = "none";
        }
        if (e.cancelable) e.preventDefault();
        panel.style.height = dy < 0 && !d.full ? Math.min(innerHeight, d.h0 - dy) + "px" : d.h0 + "px";
        panel.style.transform = dy > 0 ? "translateY(" + dy + "px)" : "";
      }, { passive: false });
      const end = () => {
        if (!d) return;
        const x = d; d = null;
        if (!x.on) return;
        const v = x.dy / Math.max(1, Date.now() - x.t);
        panel.classList.remove("drag"); void panel.offsetHeight;
        if (x.dy > 110 || v > 0.7) {
          if (x.full) { panel.classList.remove("full"); reset(); }
          else { panel.style.transform = "translateY(100%)"; setTimeout(() => { sheet.classList.add("hidden"); reset(); }, 250); }
        } else if (x.dy < -70 || v < -0.7) { if (!x.full) panel.classList.add("full"); reset(); }
        else reset();
      };
      el.addEventListener("touchend", end, { passive: true });
      el.addEventListener("touchcancel", end, { passive: true });
    }
    panel.querySelectorAll(".com-grab, h3").forEach((el) => bind(el, false));
    if (scroller) bind(scroller, true);
  }
  fSheet($("#comSheet"), $("#comList"));
  fSheet($("#sndPick"), $("#spBody"));
})();

// custom pin artwork (no emoji)
const pinSvg = (slash) => '<svg class="pinart" viewBox="0 0 32 32" aria-hidden="true">' +
  '<g transform="rotate(40 16 16)"><path d="M16 20v10" stroke="#dce8ff" stroke-width="2.2" stroke-linecap="round"/><path d="M11 3h10a1.8 1.8 0 0 1 0 3.6h-1l.8 7c2.7 1 4.4 3 4.700 5.200.1.700-.4 1.200-1.100 1.200H7.600c-.7 0-1.200-.5-1.100-1.200.3-2.200 2-4.200 4.700-5.200l.8-7h-1A1.8 1.8 0 0 1 11 3z" fill="url(#cbg)" stroke="#cfe0ff" stroke-width="1.2" stroke-linejoin="round"/><path d="M14 8l-.5 5" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".75"/></g>' +
  (slash ? '<path d="M5 5l22 22" stroke="#ff6b88" stroke-width="2.8" stroke-linecap="round"/>' : "") + "</svg>";
const PIN_ART = pinSvg(false), PIN_OFF_ART = pinSvg(true);

// ============ PINNED MESSAGE: long-press a message, tap the pin, it shows at the top of the chat ============
// (kept on this phone for now; one pin per chat)
(function pinFx() {
  if ($("#chatPin")) return;
  const st = document.createElement("style"); st.id = "pinCss";
  st.textContent = "#chatPin{flex:none;display:flex;align-items:center;gap:10px;padding:9px 14px;background:rgba(14,28,90,.94);border-bottom:1px solid rgba(120,150,255,.28);position:relative;z-index:3}#chatPin.hidden{display:none}" +
    "#chatPin .pn-tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;text-align:left;color:#fff}#chatPin .pn-tx b{font-size:12px;color:#5db9ff}#chatPin .pn-tx span{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    "#chatPin button{flex:none;width:30px;height:30px;border-radius:50%;font-size:20px;line-height:1;color:#fff;background:rgba(255,255,255,.12)}" +
    ".bw.pn-flash{animation:pnflash 1.1s}@keyframes pnflash{0%,60%{filter:brightness(1.7)}100%{filter:none}}";
  document.head.appendChild(st);
  const bar = document.createElement("div"); bar.id = "chatPin"; bar.className = "hidden";
  bar.innerHTML = PIN_ART + '<div class="pn-tx"><b>Pinned message</b><span></span></div><button type="button" aria-label="Unpin">&times;</button>';
  $("#chatBody").insertAdjacentElement("beforebegin", bar);
  const key = () => "mixo.pin." + (chat.conv ? chat.conv.id : "u" + chat.uid);
  const shared = () => !!(chat.conv && "pin_msg" in chat.conv);
  const get = () => {
    if (shared()) return chat.conv.pin_msg ? { id: String(chat.conv.pin_msg), snip: chat.conv.pin_snip || "Message" } : null;
    try { return JSON.parse(localStorage.getItem(key()) || "null"); } catch (e) { return null; }
  };
  async function put(v) {
    if (shared()) {
      const c = chat.conv, was = [c.pin_msg, c.pin_snip];
      c.pin_msg = v ? v.id : null; c.pin_snip = v ? v.snip : null; paint();
      const r = await sb.rpc("set_pin", { p_conv: c.id, p_msg: v ? String(v.id) : "", p_snip: v ? v.snip : "" });
      if (r.error) { c.pin_msg = was[0]; c.pin_snip = was[1]; paint(); navNote("Couldn't pin: run mixo_pins.sql in Supabase", 6000); }
      return;
    }
    try { v ? localStorage.setItem(key(), JSON.stringify(v)) : localStorage.removeItem(key()); } catch (e) {}
    if (v) navNote("Pinned on this phone only. Run mixo_pins.sql in Supabase so both of you see it", 6000);
  }
  function paint() {
    const p = chat.open ? get() : null;
    if (!p || (chat.conv && boxState().d[chat.conv.id] && !chat.msgs.some((m) => String(m.id) === p.id))) return bar.classList.add("hidden");
    bar.querySelector(".pn-tx span").textContent = p.snip;
    bar.classList.remove("hidden");
  }
  const _rc = renderChat;
  renderChat = function () { const r = _rc.apply(this, arguments); paint(); return r; };
  const _sr = showReactBar;
  showReactBar = function (bw) {
    _sr(bw);
    const rb = $("#reactBar"), on = (get() || {}).id === String(bw.dataset.m);
    rb.insertAdjacentHTML("beforeend", `<button type="button" class="rpin" aria-label="${on ? "Unpin" : "Pin"}">${on ? PIN_OFF_ART : PIN_ART}</button>`);
    const r = bw.getBoundingClientRect(), w = rb.offsetWidth;
    rb.style.left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8) + "px";
  };
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#reactBar .rpin")) return;
    e.stopPropagation(); e.preventDefault();
    const id = rxFor; hideReactBar();
    if ((get() || {}).id === String(id)) put(null);
    else { const m = chat.msgs.find((x) => x.id === id); if (m) put({ id, snip: snipOf(m) || "Message" }); }
    paint();
  }, true);
  bar.addEventListener("click", (e) => {
    if (e.target.closest("button")) { put(null); return paint(); }
    const p = get(), el = p && $('#chatBody .bw[data-m="' + p.id + '"]');
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.remove("pn-flash"); void el.offsetWidth; el.classList.add("pn-flash");
  });
})();


// ============ NAV 2: quiet home audio, swipes between screens, neon sheets ============
function navNote(msg, ms) {
  let n = $("#navNote");
  if (!n) { n = document.createElement("div"); n.id = "navNote"; document.body.appendChild(n); }
  n.textContent = msg; n.classList.add("show"); clearTimeout(navNote.t);
  if (ms) navNote.t = setTimeout(() => n.classList.remove("show"), ms);
}
(function nav2() {
  if ($("#nav2Css")) return;
  const NX = ["#sheet", "#setSheet", "#optSheet", "#listSheet", "#blkSheet", "#viewersSheet"];
  const nx = (suf) => NX.map((x) => x + suf).join(",");
  const st = document.createElement("style"); st.id = "nav2Css";
  st.textContent =
    "#navNote{position:fixed;left:50%;bottom:120px;transform:translateX(-50%);z-index:90;max-width:90%;padding:10px 16px;border-radius:16px;background:rgba(10,30,110,.96);color:#fff;font:700 13px system-ui,sans-serif;text-align:center;display:none}#navNote.show{display:block}" +
    "#authLoad .al-box{background:none!important;border:0!important;box-shadow:none!important;padding:0!important}" +
    "#creator.nxin{animation:nxIn .26s cubic-bezier(.2,.8,.2,1)}@keyframes nxIn{from{transform:translateX(46px);opacity:.3}to{transform:none;opacity:1}}" +
    // neon sheets: same look as the chat menu
    nx("") + "{background:radial-gradient(120% 40% at 0% 0%,rgba(30,90,255,.55),transparent 60%),radial-gradient(90% 40% at 100% 100%,rgba(50,90,255,.55),transparent 65%),rgba(1,4,24,.92);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);align-items:center;justify-content:center}" +
    nx(">.panel") + "{width:min(100vw,456px);box-sizing:border-box;background:none;border:0;box-shadow:none;padding:18px;margin:0;border-radius:0;display:grid;gap:12px;align-content:start;max-height:88dvh;overflow-y:auto;transition:transform .26s cubic-bezier(.2,.8,.2,1),opacity .26s}" +
    nx(">.panel.drag") + "{transition:none}" +
    nx(" h3") + "{margin:0 0 2px;text-align:center;color:#fff;font-size:22px;font-weight:800}" +
    nx(" .opt") + ",.nx-cancel{display:flex;align-items:center;gap:14px;width:100%;min-height:62px;padding:0 20px;border-radius:32px;color:#fff;font-size:20px;font-weight:700;text-align:left;border:1.5px solid #2f7bff;background:linear-gradient(180deg,rgba(20,60,200,.35),rgba(2,8,60,.85));box-shadow:0 0 18px rgba(47,123,255,.55),inset 0 0 14px rgba(47,123,255,.2);margin:0}" +
    nx(" .opt .ic") + "{width:30px;height:30px;flex:none;color:#3fe0d0;stroke:#3fd8e8}" +
    nx(" .opt.danger") + "{color:#ff5a78;border-color:#ff3b6b;background:linear-gradient(90deg,rgba(255,40,90,.28),rgba(2,8,60,.85) 45%);box-shadow:0 0 18px rgba(255,60,100,.5),inset 0 0 14px rgba(255,60,100,.15)}" +
    nx(" .opt.danger .ic") + "{color:#ff5a78;stroke:#ff5a78}" +
    nx(" .lrow") + "{display:flex;align-items:center;gap:14px;width:100%;min-height:68px;padding:8px 18px 8px 12px;border-radius:34px;color:#fff;border:1.5px solid #2f7bff;background:linear-gradient(180deg,rgba(20,60,200,.35),rgba(2,8,60,.85));box-shadow:0 0 18px rgba(47,123,255,.55),inset 0 0 14px rgba(47,123,255,.2);margin:0 0 12px}" +
    ".nx-cancel{justify-content:center;min-height:56px;margin-top:2px}" +
    nx(" .hint") + "{text-align:center;color:#9db4ff}";
  document.head.appendChild(st);

  // --- the home video never makes sound while anything is on top of Home (camera, chat, stories)
  const covered = () => !!document.querySelector("#cam:not(.hidden),#chat:not(.hidden),#stView:not(.hidden)");
  document.addEventListener("play", (e) => { const v = e.target; if (v && v.matches && v.matches("#feed video") && covered()) { v.pause(); quietFeed(); } }, true);
  const mo = new MutationObserver(() => {
    if (covered()) { quietFeed(); pauseAll(); return; }
    const cur = MIXO.current;
    if ($("#home").classList.contains("on") && cur && cur.paused && !cur.closest(".clip").classList.contains("paused")) cur.play().catch(() => {});
  });
  ["#cam", "#chat", "#stView"].forEach((q) => { const el = $(q); if (el) mo.observe(el, { attributes: true, attributeFilter: ["class"] }); });

  // --- swipe a video to the left = open that creator's profile
  const feed = $("#feed");
  let fs = null;
  feed.addEventListener("touchstart", (e) => {
    const clip = e.touches.length === 1 && !e.target.closest("input,textarea") ? e.target.closest(".clip") : null;
    fs = clip ? { clip, x: e.touches[0].clientX, y: e.touches[0].clientY, on: false, dx: 0 } : null;
  }, { passive: true });
  const cr = () => $("#creator");
  feed.addEventListener("touchmove", (e) => {
    if (!fs) return;
    const dx = e.touches[0].clientX - fs.x, dy = Math.abs(e.touches[0].clientY - fs.y);
    if (!fs.on) {
      if (dy > 12 && dy > Math.abs(dx)) { fs = null; return; }
      if (dx > -12 || Math.abs(dx) < dy) return;
      const v = videos.find((x) => x.id == fs.clip.dataset.id) || postCache.get(String(fs.clip.dataset.id));
      if (!v) { fs = null; return; }
      fs.on = true; openCreator(v);
      cr().style.animation = "none"; cr().style.transition = "none";
    }
    e.preventDefault();
    fs.dx = dx; cr().style.transform = "translateX(" + Math.max(0, innerWidth + dx) + "px)";
  }, { passive: false });
  const fEnd = () => {
    if (!fs) return;
    const f = fs; fs = null;
    if (!f.on) return;
    const c = cr(), go2 = f.dx < -innerWidth * 0.3;
    c.style.transition = "transform .2s ease-out";
    c.style.transform = go2 ? "translateX(0)" : "translateX(100%)";
    setTimeout(() => {
      if (!go2) { const back = c.querySelector('[id$="Back"],[aria-label="Back"]'); if (back) back.click(); else c.classList.add("hidden"); }
      c.style.transform = c.style.transition = c.style.animation = "";
    }, 220);
  };
  feed.addEventListener("touchend", fEnd, { passive: true });
  feed.addEventListener("touchcancel", fEnd, { passive: true });

  // --- neon sheets: Cancel button + drag down to close (they follow your finger)
  NX.forEach((q) => {
    const sheet = $(q), panel = sheet && sheet.querySelector(":scope>.panel");
    if (!panel) return;
    panel.insertAdjacentHTML("beforeend", '<button type="button" class="nx-cancel">Cancel</button>');
    panel.querySelector(".nx-cancel").onclick = () => sheet.classList.add("hidden");
    const scroller = (el) => { while (el && el !== panel) { if (el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el; el = el.parentElement; } return panel; };
    let d = null;
    panel.addEventListener("touchstart", (e) => { d = e.touches.length === 1 ? { y0: e.touches[0].clientY, t: Date.now(), on: false, dy: 0, sc: scroller(e.target) } : null; }, { passive: true });
    panel.addEventListener("touchmove", (e) => {
      if (!d) return;
      const dy = e.touches[0].clientY - d.y0; d.dy = dy;
      if (!d.on) { if (Math.abs(dy) < 8) return; if (dy < 0 || d.sc.scrollTop > 0) { d = null; return; } d.on = true; panel.classList.add("drag"); }
      if (e.cancelable) e.preventDefault();
      panel.style.transform = "translateY(" + dy + "px)"; panel.style.opacity = Math.max(0.3, 1 - dy / 520);
    }, { passive: false });
    const end = () => {
      if (!d) return;
      const x = d; d = null;
      if (!x.on) return;
      panel.classList.remove("drag"); void panel.offsetHeight;
      const reset = () => { panel.style.transform = panel.style.opacity = ""; };
      if (x.dy > 110 || x.dy / Math.max(1, Date.now() - x.t) > 0.7) { panel.style.transform = "translateY(100vh)"; panel.style.opacity = "0"; setTimeout(() => { sheet.classList.add("hidden"); reset(); }, 260); }
      else reset();
    };
    panel.addEventListener("touchend", end, { passive: true });
    panel.addEventListener("touchcancel", end, { passive: true });
  });
})();


// ============ round badges in the Inbox list (status / voice / photo) ============
(function badgeCss() {
  if ($("#badgeCss")) return;
  const st = document.createElement("style"); st.id = "badgeCss";
  st.textContent = ".stbadge,.pvbadge{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;margin-right:7px;vertical-align:middle;flex:none}" +
    ".stbadge,.pvbadge{background:linear-gradient(135deg,#2f6bff,#6a3bff);box-shadow:none}.stbadge svg{width:15px;height:15px}" +
    ".pvbadge svg{width:14px;height:14px}";
  document.head.appendChild(st);
})();

// ============ NAV 3: the rest of the sheets get the same neon look ============
(function nav3() {
  if ($("#nav3Css")) return;
  const PILL = "border:1.5px solid #2f7bff;background:linear-gradient(180deg,rgba(20,60,200,.35),rgba(2,8,60,.85));box-shadow:0 0 18px rgba(47,123,255,.55),inset 0 0 14px rgba(47,123,255,.2);color:#fff";
  const BOT = ["#editSheet", "#photoSheet", "#topicSheet", "#cardSheet", "#cxSheet", "#comSheet", "#sndPick"];
  const CEN = ["#reportSheet", "#recentSheet"];
  const st = document.createElement("style"); st.id = "nav3Css";
  st.textContent =
    // bottom sheets that keep their shape: glowing top edge + neon gradient
    BOT.map((x) => x + ">.panel").join(",") + "{background:linear-gradient(180deg,rgba(24,70,210,.32),rgba(2,8,60,.97) 46%)!important;border-top:1.5px solid #2f7bff!important;box-shadow:0 -10px 34px rgba(47,123,255,.5),inset 0 10px 26px rgba(47,123,255,.14)!important}" +
    BOT.join(",") + "{background:rgba(1,4,24,.72);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}" +
    "#sndPick .lrow{display:flex;align-items:center;gap:14px;width:100%;min-height:64px;padding:8px 16px 8px 10px;border-radius:32px;margin:0 0 10px;" + PILL + "}" +
    // report + recent become full neon pages like the chat menu
    CEN.join(",") + "{background:radial-gradient(120% 40% at 0% 0%,rgba(30,90,255,.55),transparent 60%),radial-gradient(90% 40% at 100% 100%,rgba(50,90,255,.55),transparent 65%),rgba(1,4,24,.92);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);align-items:center;justify-content:center}" +
    CEN.map((x) => x + ">.panel").join(",") + "{width:min(100vw,456px);box-sizing:border-box;background:none!important;border:0!important;box-shadow:none!important;padding:18px;margin:0;border-radius:0!important;display:grid;gap:12px;align-content:start;max-height:88dvh;overflow-y:auto;transition:transform .26s cubic-bezier(.2,.8,.2,1),opacity .26s}" +
    CEN.map((x) => x + ">.panel.drag").join(",") + "{transition:none}" +
    CEN.map((x) => x + " h3").join(",") + "{margin:0 0 2px;text-align:center;color:#fff;font-size:22px;font-weight:800}" +
    "#repReasons button{min-height:54px;padding:0 20px;border-radius:30px;font-size:17px;font-weight:700;" + PILL + "}" +
    "#repReasons button.on{border-color:#3fe0d0;box-shadow:0 0 18px rgba(63,224,208,.6),inset 0 0 14px rgba(63,224,208,.2)}" +
    "#recentSheet .rr{border-radius:30px;padding:12px 14px;margin:0 0 12px;" + PILL + "}";
  document.head.appendChild(st);
  // drag down to close (follows the finger); Recent also gets a Cancel pill, Report keeps its own buttons
  CEN.forEach((q) => {
    const sheet = $(q), panel = sheet && sheet.querySelector(":scope>.panel");
    if (!panel) return;
    if (q === "#recentSheet") {
      panel.insertAdjacentHTML("beforeend", '<button type="button" class="nx-cancel">Cancel</button>');
      panel.querySelector(".nx-cancel").onclick = () => sheet.classList.add("hidden");
    }
    const scroller = (el) => { while (el && el !== panel) { if (el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el; el = el.parentElement; } return panel; };
    let d = null;
    panel.addEventListener("touchstart", (e) => { d = e.touches.length === 1 && !e.target.closest("input,textarea") ? { y0: e.touches[0].clientY, t: Date.now(), on: false, dy: 0, sc: scroller(e.target) } : null; }, { passive: true });
    panel.addEventListener("touchmove", (e) => {
      if (!d) return;
      const dy = e.touches[0].clientY - d.y0; d.dy = dy;
      if (!d.on) { if (Math.abs(dy) < 8) return; if (dy < 0 || d.sc.scrollTop > 0) { d = null; return; } d.on = true; panel.classList.add("drag"); }
      if (e.cancelable) e.preventDefault();
      panel.style.transform = "translateY(" + dy + "px)"; panel.style.opacity = Math.max(0.3, 1 - dy / 520);
    }, { passive: false });
    const end = () => {
      if (!d) return;
      const x = d; d = null;
      if (!x.on) return;
      panel.classList.remove("drag"); void panel.offsetHeight;
      const reset = () => { panel.style.transform = panel.style.opacity = ""; };
      if (x.dy > 110 || x.dy / Math.max(1, Date.now() - x.t) > 0.7) { panel.style.transform = "translateY(100vh)"; panel.style.opacity = "0"; setTimeout(() => { sheet.classList.add("hidden"); reset(); }, 260); }
      else reset();
    };
    panel.addEventListener("touchend", end, { passive: true });
    panel.addEventListener("touchcancel", end, { passive: true });
  });
})();

// ============ INBOX: swipe left for Archive / Delete + the Archived page ============
function renderArchive(list, st) {
  const n = list.length, badge = $("#arcN"), body = $("#arcBody");
  if (!badge || !body) return;
  // the number = how many archived PEOPLE sent something unread (5 messages from one person still count as 1)
  const fresh = list.filter((c) => inbox.unread.get(c.id) > 0).length;
  badge.textContent = fresh > 9 ? "9+" : fresh;
  badge.classList.toggle("hidden", !fresh);
  keep(body, n ? list.map((c) => swipeRow(c, st, true)).join("")
    : `<div class="arc-empty"><i>${ARC_ART}</i><b>No archived chats</b></div>`, () => paintRowPics("#arcBody"));
}
(function swipeBox() {
  const btn = document.createElement("button");
  btn.type = "button"; btn.id = "arcBtn"; btn.setAttribute("aria-label", "Archived chats");
  btn.innerHTML = ARC_ART + '<i id="arcN" class="hidden">0</i>';
  $("#inbox").appendChild(btn);
  const pg = document.createElement("div"); pg.id = "arcPg"; pg.className = "hidden";
  pg.innerHTML = '<div class="arc-head"><button type="button" id="arcBack" aria-label="Back">' + icon("back") + '</button><h2>Archived</h2></div>' +
    '<div class="arc-hero"><i>' + ARC_ART + '</i></div><div id="arcBody"></div>';
  $("#app").appendChild(pg);
  btn.onclick = () => { closeRows(); pg.classList.remove("hidden"); renderInbox(); };
  $("#arcBack").onclick = () => { closeRows(); pg.classList.add("hidden"); };
  $$("#nav [data-page]").forEach((b) => b.addEventListener("click", () => pg.classList.add("hidden")));

  const W = 156; // width of the two buttons
  const set = (w, open) => { w.classList.toggle("open", open); const t = w.firstElementChild; t.style.transition = ""; t.style.transform = open ? "translateX(-" + W + "px)" : ""; };
  function closeRows(not) { $$(".swr.open").forEach((w) => { if (w !== not) set(w, false); }); }
  let d = null, moved = 0;
  document.addEventListener("touchstart", (e) => {
    const w = e.touches.length === 1 && e.target.closest(".swr");
    d = w ? { w, x: e.touches[0].clientX, y: e.touches[0].clientY, base: w.classList.contains("open") ? -W : 0, on: false, at: 0 } : null;
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (!d) return;
    const dx = e.touches[0].clientX - d.x, dy = e.touches[0].clientY - d.y;
    if (!d.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { d = null; return; }
      if (Math.abs(dx) < 12) return;
      d.on = true; closeRows(d.w);
    }
    if (e.cancelable) e.preventDefault();
    d.at = Math.max(-W, Math.min(0, d.base + dx));
    const t = d.w.firstElementChild; t.style.transition = "none"; t.style.transform = "translateX(" + d.at + "px)";
  }, { passive: false });
  const end = () => {
    if (!d) return;
    const x = d; d = null;
    if (!x.on) return;
    moved = Date.now();
    set(x.w, x.base ? x.at < -W + 40 : x.at < -50);
  };
  document.addEventListener("touchend", end, { passive: true });
  document.addEventListener("touchcancel", end, { passive: true });

  async function act(w, kind) {
    const c = inbox.convs.find((x) => x.id === w.dataset.c);
    if (!c) return;
    const st = boxState();
    if (kind === "arc") {
      const was = !!st.a[c.id];
      if (was) delete st.a[c.id]; else st.a[c.id] = 1;
      boxSave(st); renderInbox(); toast(was ? "Chat moved back to Inbox" : "Chat archived");
      return;
    }
    const ok = await confirmBox("Delete this chat?", "It is removed for you on this phone. The other person keeps their copy.", "Delete");
    if (!ok) return set(w, false);
    const now = boxState();
    delete now.a[c.id]; now.d[c.id] = c.last_message_at || new Date().toISOString();
    boxSave(now);
    try { localStorage.removeItem("mixo.pin." + c.id); } catch (e) {}
    renderInbox(); toast("Chat deleted");
  }
  // taps: the two buttons, closing an open row, and opening a chat from the Archived page
  document.addEventListener("click", (e) => {
    const w = e.target.closest(".swr");
    if (!w) return closeRows();
    const b = e.target.closest("[data-sw]");
    const stop = () => { e.stopPropagation(); e.preventDefault(); };
    if (b) { stop(); return act(w, b.dataset.sw); }
    if (Date.now() - moved < 350) return stop();
    if (w.classList.contains("open")) { stop(); return set(w, false); }
    if (w.closest("#arcPg")) {
      const c = inbox.convs.find((x) => x.id === w.dataset.c), p = c && inbox.profiles.get(otherOf(c));
      if (!p) return;
      if (e.target.closest(".iav")) { pg.classList.add("hidden"); openUserById(otherOf(c)); }
      else openChat(p);
    }
  }, true);
  renderInbox();
})();
// ---------- video pictures: every video tile shows a picture (like TikTok), even before the video loads ----------
try {
  (function () {
    const SEL = ".pt video, .sr-t video, .snt video, video.athumb";
    const KEY = "mixo_thumbs_v1";
    let store = {}, order = [];
    try { store = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; order = Object.keys(store); } catch (e) { store = {}; order = []; }
    let saveT = 0;
    const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { while (order.length > 60) delete store[order.shift()]; localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { try { localStorage.removeItem(KEY); } catch (x) {} } }, 800); };
    const keyOf = (u) => String(u || "").split("#")[0];
    const waiting = new Map(), queue = []; let busy = 0;
    function make(url) {
      return new Promise((res) => {
        const v = document.createElement("video");
        v.muted = true; v.playsInline = true; v.setAttribute("playsinline", ""); v.crossOrigin = "anonymous"; v.preload = "auto";
        v.style.cssText = "position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none";
        let done = false;
        const end = (d) => { if (done) return; done = true; try { v.pause(); v.removeAttribute("src"); v.load(); v.remove(); } catch (e) {} res(d); };
        const snap = () => {
          if (done || !v.videoWidth) return;
          try {
            const w = 220, h = Math.max(1, Math.round(w * v.videoHeight / v.videoWidth)), c = document.createElement("canvas");
            c.width = w; c.height = h; c.getContext("2d").drawImage(v, 0, 0, w, h);
            end(c.toDataURL("image/jpeg", 0.62));
          } catch (e) { end(null); }
        };
        v.addEventListener("timeupdate", () => { if (v.currentTime > 0.05) snap(); });
        v.addEventListener("seeked", snap);
        v.addEventListener("loadeddata", () => { try { if (v.currentTime === 0) v.currentTime = Math.min(0.3, (v.duration || 1) / 5); } catch (e) {} });
        v.addEventListener("error", () => end(null));
        setTimeout(() => end(null), 12000);
        document.body.appendChild(v);
        v.src = url;
        try { v.load(); const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
      });
    }
    const pump = () => {
      while (busy < 2 && queue.length) {
        const url = queue.shift(); busy++;
        make(url).then((d) => { busy--; if (d) { store[url] = d; order.push(url); save(); } (waiting.get(url) || []).forEach((cb) => cb(d)); waiting.delete(url); pump(); });
      }
    };
    const want = (v) => {
      const url = keyOf(v.getAttribute("src"));
      if (!url) return;
      if (store[url]) { v.poster = store[url]; return; }
      if (!waiting.has(url)) { waiting.set(url, []); queue.push(url); }
      waiting.get(url).push((d) => { if (d) v.poster = d; });
      pump();
    };
    const io = "IntersectionObserver" in window ? new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) { io.unobserve(en.target); want(en.target); } }), { rootMargin: "300px" }) : null;
    let t = 0;
    const scan = () => {
      t = 0;
      document.querySelectorAll(SEL).forEach((v) => {
        if (v.dataset.th) return;
        v.dataset.th = "1";
        if (store[keyOf(v.getAttribute("src"))]) { v.poster = store[keyOf(v.getAttribute("src"))]; return; }
        if (io) io.observe(v); else want(v);
      });
    };
    new MutationObserver(() => { if (!t) t = setTimeout(scan, 200); }).observe(document.body, { childList: true, subtree: true });
    scan();
  })();
} catch (e) {}

// ============ v57: filters, review tools, background posting, video-reply comments, no pinch zoom ============

// ----- no zooming in or out with two fingers -----
["gesturestart", "gesturechange", "gestureend"].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
document.addEventListener("touchmove", (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });

// ----- comments / camera open: Home stays silent, and comes back when they close -----
function resumeAfterHush() {
  if (hushOn()) return;
  if (!$("#vcSheet").classList.contains("hidden")) {
    const l = $("#vcList");
    if (l) { const i = Math.round(l.scrollTop / (l.clientHeight || 1)), v = $$("video.vid", l)[i]; if (v) { v.muted = !MIXO.sound; v.play().catch(() => {}); } }
    return;
  }
  if ($("#home").classList.contains("on") && MIXO.current) MIXO.current.play().catch(() => {});
}
new MutationObserver(() => {
  if (hushOn()) { quietFeed(); $$("#vcCard video").forEach((v) => { try { v.pause(); } catch (e) {} }); }
  else resumeAfterHush();
}).observe($("#comSheet"), { attributes: true, attributeFilter: ["class"] });

// ----- filters: the strip on the camera + on the review screen -----
const FX_IMG = {
  _orig: "data:image/jpeg;base64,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",
  vivid: "data:image/jpeg;base64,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",
  warm: "data:image/jpeg;base64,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",
  cool: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBAUEBAYFBQUGBgYHCQ4JCQgICRINDQoOFRIWFhUSFBQXGiEcFxgfGRQUHScdHyIjJSUlFhwpLCgkKyEkJST/2wBDAQYGBgkICREJCREkGBQYJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCT/wAARCAC0ALQDASIAAhEBAxEB/8QAHAAAAQUBAQEAAAAAAAAAAAAABgADBAUHAggB/8QAQRAAAgECBAMFBgQFAgUEAwAAAQIDBBEABRIhBjFBEyJRYXEHFDKBkbFCocHRFSNS4fBi8RYkJTNygpKy0hdjov/EABsBAAMBAQEBAQAAAAAAAAAAAAMEBQIBAAYH/8QAMREAAQQBAwMBBgYCAwAAAAAAAQACAxEEEiFBBTFRExQiMmFxkTNCgdHh8SOxoaLB/9oADAMBAAIRAxEAPwDFKWgklpHaArPIrG8W+pTt8J69PrjijqRTCoNTG4qCSZWcnUeliPT7YmVGaUEelRKGlhLyLIFujE8r2332/PFGakMqlrKW5sL3t+v1wvC5x+LZBeAOyIYq2AkARkuIwiqe9YEc7Hpv05WwoIp45o+ypmZGBvCBsDuLg9L/AExVwOyaZYURtNtn+IHmB54mNW1Pu4iLJYDVpTmpG9vzwUXazeytMuzaVaZYprUaxONckUSiV1DFiN9tjvzA2wY5lRxcRUFPBkBgXQGnqlnhCSAAXXQFsoBBAJH4vXfL3qllcidCmttQQ90EHw8MX2X1okp4aN2ljYtZGQ20AcvMgc7eWHcefYsdyl5YbIcNioE0yhZTSIyQagxAPO3MctwCev1w2tTqzCIyR23a7qLsATfVY89unriyZp66vME0KhRdTIqhQVHjb9cMZpSvRVcU0bu2l+zc6rXB8T0Hn4YVo3fCbDbaiThXKc4gJbMKnRDqYxJcHUDve+/0xfUGZCRM4poROhpoNJL2Gp+1A208j0A6+WIlQJYKGjNBMyg6mQMbqV5kHl0O3jimbM/df4jOlQAx7OWQ7jk1yAOtj4+AxckmGLCGt5/ZSmReu8l3Hb7qdV1RSVaeelieSG51mNVZrjqTcnbltjuKvzSWP3eBpEisAI0Z2H3AxXUeeVUOfNGqRZhLNAgtKmhlbY3tzO3TyxbJn+bSJMDHFQtFEsul4dJKNexBN/C2+J4nc7ez+gVBkbBQLR+pS/h2bVRu6Tne99l+2+OhwvIDrqGij6ku1z9TitkzfMqmVoZK+o1KLlblbA+lsc/w+aVrvqY+J3++EZMqPwT9SqDMd4HcD6BWr5fktOAJcwRmHMI1/wD4jDXvuR0t+zhmmPiV5/U4r48nkLEHVh5cm0m5U4Cctw+FoCMMYH4nFWeVZnDXTPHTU3Y6F1XYg338sT3ifUzdppJt0G31xCyCi7Grk1gWaO1r+YxZVUqUY7QxalDiMBVuzOSAqr53OL3T5C6AOf8ANRM+MNmIamS6o19QuPAXP74djm7Q2CSHzZbffDCZnDOV7MtdzZVayMT4WJBv8sT6dJJlJaPSeg5nDpdtaSa2zS4RJGbcIB46t8PiAKAFY3HjifHQERBmJJ8tsfDTJENUrGw37xsML+uD2TYgI7qOkaBd0B9cLHaNC66nkjUk7DUOXTCx71Pmven8l59qoII6uWCMySwK9klYDfe97DyvtfHw09OJO2jLNGGBKMfhW+5+WJJy8vFBUoAutLKLjeS5FvLax38cM1+XtTwwiqj7NmGoAEM58rDp4HlzxELT3pMBSak09LO60M5ljZxpVrBiCeW2wt1t444eurF5RrFJYi5tYLf8vDEUQWEhMbCNSLSEfDfle3LE7+GVDmF56qI0tU5RZkkDLex2Yc9iOo+uM1yvdtlGqI5qiaKZJIxPI1tBI2PIfI4uMuzKSlhhlqol0q4JKRgkjkSPMC4+WK7NMpbK64JTVEVYqxrKJIhqBuBceoJtf18McmVKdR7vUyu1iWVxyJ2OOWWHZbDbFooSeKSQVSSRxCRraZG08zsSeV9sOU00TVTPPGXRZUbSdzcem+Bqigk7IpM6rDuQLjuny+o254n6Wm0tNUhFuUBTukkW68vX++C+0mqXmk3Sv4OJK+gmKUxSkj1m5EA1MAbjUW3J6fIYiVZoszqKqrqppGRzqsh31i5JIBtubc8RqbM6SILBmBqke3eYfFzPliVmFHGaaeWKpEdjbSRdwp/qttt+2OTSvkA32C61jAfdG6m5HTmj4qy+eQSrMdfaWXWV/lsVK2Jv3bYLYJ6yj4glSephq+0oPdw/Zi6p2ZNz0IBKC22++1icBfC+Yhc1o6ufspI4pgGPilrED0uflgtq6GrrK2Rpoad5ZBNDZH0I1ltGd7leRN9iLX8MGxpC1tN8oE0Quz4VdDHC6Q170hD1Uasyqw0g7+PL03wT0OTvPB24g0pp1bsDtbApwfFPDmVXl80giRI90YarMtgdJPTcY02CMrwzN8Lv7nJsSAGOg4g9fy5caFj4AAS6jtav9Hijnc4S70LQPPmKQuexopmBGztEdP3xWzVsk0gcqUIIYAd0XHlgFjziv4cphHCIlWfVIO0tJc/De3QeB9eeJU3FeZrRwvAzShmYlmTUrAdN+VsDmw8pwH+S/wBKRIepYrTvHX62tD4TFRXZhUqFaR44NYRQWZtxsB44qeJadeIaWeZctzeUoB2adno3LWvYnni69jebT12b1ST00aMadHuh2I1nnjZaNMmGQU6V6BtSwW6kbiwwvP1XJw2NxXVfck/dG9mxp3e0hpIO1BeP48nzDL+Kaarkpp4XNajaJkKuvesb35+uPRPD+TyBan3h0Z0fRcCw5A7fUYc4p4Ppc1lqJY5liipmjmBEQZjplYhQSdgb77HF1FTxCqzJQxAWRR8XLuDBcPr8mTBR2PP/AB+687pUMcoezt8/oquppFHeLOAdgC1hiteKBO+gQm5APMk4vqqCLZkiDgC+rTf8zivlhkAZrKuxudQ2xdxZC4BT8uMNKrvd9OwVV8tIwsfWRydpBsLcycLFQAKSTuvOVNXV9GYnikUcwjafTn+3hh5Krtg4nm1TMvMIArEb7nn5fbDa0bSORTPHURhgElvoDE7AEHkbnrh5sjeJacvJTyx1CagY2uVJ2sRzuCbH0xN1OA+S407ptKKeaGSeRyjQIDIeh3AAO++1rY5y+CJ2WVJ1iqFqANPQoevy/Xyw7R0sUUVYe2kqpowojWM2LD8RIbewtysed8fIsvlq6tyYzAgTW5OwVbXB9TsB4k+eBuGwpbad1eGjrMiq6d1EY7dbPocONz1I+E7DbxviTU5VQzKTInYys1iLNzO/QeuImRSRER637amkZtcRY3jsRY+ZHP5Y1Tgz2e5rndF/EI8uMtPrusjKDcAjbnzxOmyGtcATQ+6pwxWxZGcu93HZmVFAuwuCu9+e/wCuJlPBTyyx1DhZIF5uwtY2IsenhjRfabwZLQTRO2WS0CyKykaAquwIOxBIvvvgLoqKaKN1qCgWIhhtcKL3O3U9L482UPPuG170NO5CaWhaurAa2FDSwHWjRgB5DyB8bfliaaOleYr2Orsxdrt3f/V5+WID10kksssZezG4Ou2/69MV8uYzQoKeY6Xdi7i/j1JxZYxrQLCSI3NKyely9zf+dIwJJYoWFuXSwAwv4rU0gCJUM6KbqkkL7jy7x52xWPUOyKp4hgjA/AFv8uQsMNSpNEO0jqDUrbutCosfmDjRLfC6GlEvD3EGU0uepWz9lSyNE0UkcSaRcnna3LGwTvBW8H1UtPLHNDJSSgMpuCNJ8MecTm5+CcTqP9QDYJeCuPKnhsT0xaOsoKgEPEm+i4te33GIXWcZ+RCGM/KbVXpsjIpCXcikPVEc9YJqogSIjLF8QIvbZBfwAviPVRFqJUqWZVdjZmJJNhy1D7bYus7rB7vJRGFGpDPHIs4jBJUC221th573xGXK64ZJUywxianEvedAWaRea6hyGxNrb3PXfFWFpkHu77KNMPTJvyjv2D0068RZlO6TKklJGVMl7sNW3Py8Nsa1Lk+Yim7KTNUeFQFQJB2bLbluCbkYzf2M0Oa0FLPVVySxwNCiRGQkbhrtYHpvjUGqhOrJ2mpfXl9MfM9axXSS21fTdJeBAAVSZjVTZVR1cNRWS1bziNUZowLAPcjbnz64k5fV9rUZj2gGppiwB/LETiGaOWn93YkNt3QC17emKxMweKR9Cz94AE6LW287Yf6V0pog37n+P2Qc7P0TUOyIKsSklmJFhtqb9MVkqSubMiqg6awSfOwwyTPKndmjHW7OL4bZb860EA97Qp/K+PoYMfQKUefI9TddFGY3M0S+W+FiOVguQ0tRcH8NuXzGFh3SVP1BedYErWVmLPBDvG0jW0tYgFQRsbXGLWgolracSiSSJmVjDKY9Ak0qQ63JAvYDbfmfHe0r+DIYxmBpEqL0xVY4tx7yrfCVXe9jsTyxK4YyQcRULZWlLWU/u7FaunilYFtR7raCDbcAm/5C2I2schMmEnYFXvs6yyqb3fNFjgqKYajHPBIEmQmytG6/iUeDb2F+uDXM8oo84pnp6uJGWUKruFGvSGDWufMYq+H8ifhiIR00OYRx3JdGUOHPQmzKbjxxZnMe+O1WVbD8UTr/APbF3E6hishEch+qmz9OyXSa2hBma8GQ5BFSNTTRyMxcNqWwktYi/nubnG0eyXjLLsg4drKPNKuCk0N20XbyBdRIsVv6gYAcx9xzSOKOeRwI31rpn0kH/wBUX64r80yugbK6zsq2chKeUqnaRPdtO3UG2wxCz8eJ8hkxXAePtSt4jntiEc7Tf0Wke1jiTK+Iv4UtBU09ZTIsjySRMHEbEDn4kAHbGSe0CVMsycIkivPOQoUWLGMfiI5X329PLDmT5ilJw3SqkiM9TDTSxmRAWBAcnkeV+h535YEuLs2XM83qZJCTDdUiBI1MoG1zyHU8uuI8GPIMjU8/NUnvY2DS0KjoTPKwjiDd8/1cj6YOaD2f/wATjE1Szh2A7pFj9cQ+A8mGZVJlCARxkEACynGuQLBSoALbDc+GLfqA7JSKDkrPv/xTThQpAA8PH1xXz8AQZd3RGERjuw3HzxqRqVbcHYi+I9VTdsjIVBBFsCcPBTIY3kLCs5yCvoncoXJTmSNakdL+XnijVlV7VcYgk6SI1hfGy5pQVOXVcU0CBxy0tsGB5oT59PMYDuKeHEq6WTMqCEMpBLRWsRbmLeIwLXwVl8NbhQMnnDRrSVrB4kkWaKSwNiG3W39JF9vH54Kkz3KuHKJnnFbGzsCw7EDpsPkCf8GMxo6taFtaTvB02uNJ9NwcF+UZ1TV0Qp653bXbTIQQxPkcMxZDoRQScmO2Y2e60Lg3jyLiXMZKSkirEpaenVwZQCNRNug2BF9sGM1aGUlQzN/42BxnXAkaQV1a0DI4Kp3WO/xHa+1j6jBm07yDWmhQdt77eRHjhhkLZQHUhes6G2kr7UTvINiq+pxEse8WIW/X4r47kZVBBYk7WAUi/wA74aV9TXci1+QXp64fjiDRSRlmLza+pIqncyMPMAX+WOnem03Cuvkd/wA8I9ipuFd1/wBTW+QsMJmiIv7tHbwZiR9MGawIDnlMiWI37qeo3vhYTzXbdgvgAbAYWCaELWh2LgXOaihqqXMNM7UjvPp2aZDp1W7UHYbg7C25FuuKzgigr5c5lqajMKmmWng7d5qglRIAyroax+E38b3tjTeDSi1OYQohRNEqqpPTQf2wMcCcQCsqamlljjNQlJVssrd4SKAGW4PK2m1rDlj80z55owz0+zmNP0u+32X6DhY0T/U1iy1xH9omoPeak2pDUTQy1CaipZ+yjYDfmbC/yxM9xmeGaYz6QL6AW1BrE9fQYh0mZVdHDWstbFKsskMEksK9ySNmCkDlba2/ji7zbMnrHamkhhpnpl7NUhHd0jkfU88I9Sy8hjozG9wtreT4/hGxMdji5rmDZx/f/wBQFxJxbUcPcRZHk9RltLKM2UMJmkt2VyBytvzHhiJLnQq+Fa6oqaOkjqpC0CPHGQACm53PS58N/HFd7XanRxBwJWIjNMQsaNewVrx7268/EYpK3NTltFW5RXIoXWCsovvJq5+F7A4swTyekzUSSR9eVNnYwOfQqj9OFE4Xr8sbJaWglWoapki0o4A7rXYbdbeZwN18amOSkF9aO5JtuWsLfTBBwjNRz5TTNULdo5jqlHxWLHa+3ltimz4dh2lWEtdwb/Oxw5FYkcEq86mNtaVwaqZdk0KxjvsBfBAHkmIY3sOeBvhmqWeijZN7WBt+WLOv4hpaAdnPPDGf6Cwv9MbDvKcaBWyuUqIlHO2nEPNuMMuyaHXM+p/wxJuzYqYM4izEWgkBJ5WOBTP6WWnmeomj1Oql7kbDyx0ZBB2WnQirRXDn1VnNLLNXPFRU8ikLAV1sR0PkcQMrkEDLFLISjvYyOLX8GP2OBKiyXO8+qo5KnMEo8vKh7ldLKSOQ1D/PPBxS8MUtBQtHEKmdtGhZZWLEX6j8sdk1bElDjo2ACgPjnhSXL61K+jQRxVDEd07A4HKhESlR3kQsraX7MW0m+xPj1xq5BzPLWy2rQGWDYg/kwwO5rwrFTUuYOSdDQO4UEGwUXB9b7W6Y8JboLJxwLKufZ/UjMKeXvkViqOza+xI5q3iDt5i9xywa0csdVGZWjcFgCQWAIPI3FvK3yxj3s/zB6aq7pZHU6gAbbjf7ahjXqQRTzupZikih9mI58/ni1gOBGnwoOc0g6vKksqAgGnNj11HDbJGbBo7W/wBbC/54+y5ZR35Es23/AHDf74baioIyA0cakm41Hc4qgKUXLntYlJGmHz1MT9zj5/y0hN1gJ8AothzsKWNrqkX/ALemPplQkBYzL0AVeXyONUs2vhrF5KyEDbYC2Fjsot7tTOCf6lUH74WPLib9n87UmY1vvsApURixA3shvvYX8d7eGAbgbMIk41SmQyd73iAh4mQMGjcC1wL9ME3DNYmZZjT1ET0t/d3IMBDqW7Mgm19rnp/vi9S0ma00ssEi9ppmfQ5KliA1hY3FsfJ5mBHOxhBr3a+39r6zD6hJC5472bKraD3yu4QqtMLGoUxFVHM6WB6288SuIs+jpOI6uN5iFcJIoFzzQYIAvZS10kTayljZu8Ct22IPQjpjIvaFkmYxSSZ9S1stTRvpSVZDqkoiB3UawF02sG+R33KGV0vXFGR+VtfYlP4/UgJn2PiN/cD9lN9p5ElHwjXxsjLSzXdiLlVDL3gOu64F+KTHUVtdUw19NUwvI4jspQgAEgkHkd/Hp4YIvZJmVZmT10FbLUVFKlKBHAWKgAuASh5qRq2I63vcYueIvZ5S5nTzS5eWQFXRGTlI19jISdnHW/PbmMa9lIa0j8qVml1OePKynL5TFl4WKSOVI3bUNQ3YgdPK9v8AfEziGnZ8mpyUUMxDuB0Fif1GO+FuE5s+pq6Xt1hnpapgxJurk239SQfpi6zOmanrZaFAtQYVSI2W4+EFjbywy6Mtdq8pOM2DfhU3C2fyRZZUUkM3ZTppjL/0r/UPPp9MV2a1OWUMzSyGerqPiZviIv4+GIcNsv4jdXj7OM9yVQCLK1rn5bH5YOct4WjpNUlLBBUTzG7STMT6bDnjzwAbPZNw6ntod1T8MVWZUmYQV5pJUprq1mtZ1vvbztvjX8wy6GSeOZVBSQfTApLlbZdlbyVkokmYXZjsFUdAPDBZSZhQU+UUyVU19MSnV15csaj078JrQ7Yd1Xf8P5dS1STdgpcG+om5v88XDPTKoOoEgbb4GJ6qh4slSCjjqYOwv2k4BUSHkFB67/bFPX1GZZLULHJMZoibKZNifK/jgD36TYGyMGiqJV3m0f8AzIqaPapQElOkqdQcZ7x3xLKy1VBEOwDkXIO7A2NiPMMf/acH9CZJDHKxsrAMARuMZb7V4o/+JI5EQangDG3UhiMdhAc7dL5LyxhpccLzMKxrka1/mISdyLcvzxs3D9b2yu0ZumldKdQPT54wbLZJnKTQgdpABrA5sOuNb4OdcxoUmV9DRAgEHcj+nz9DinhO0zV5UfMbqhvwjSRtQDle0IFtQtt/nhhpmF7jUR6gYaU1EY1mSKaFhuyKQ2HjEZEDAqVO40m5x9A02oDhS5azC4N/RhthshWsAzXB/px2IU3JLnawtbCWnVrEMRboRvjVLNr4I9W+un+bkfphY77BVuNcnyAwsepeWKcHcSVeR1CUeWVdPHPURO/ayKNEL2ve/Lpb54psz4szLM8wFVVVtTpNyqhm0hv9O+w3+XLFLHUvdiiMWZNPdG4Ft/yxY0tC2ZpTkVUdNSxBe1nkuVhvz25k+Q54+cERd7qrula3datwnxrmGS8P1C9hUTGOPtJS+krCem9tWkjfqQb4KciqY6iajqoe07GcKZXDgoFkPeRwVF/Ag8sY3BO+VwVJos8mgGoOhS4ll08tVuXp0vvhUrcQZnFFUz5hUmMSEzSTzswXbUzc7WsPrg0cEpeGt3XXZcQYS4I4yerk4XqKuHLsrq5lMrxsRIzfyxJcaRawNgBcYl1nHFTkNWrw5dmNTTVMeqZezICk3NiSvMc7jww9k/GWQUWUxLStDmMxXSE1PruB1JB0+p64Zp+Kc9qogtPw7mTAszByShRSdgTtfbrikOjsAA9S9uBf+ki7rT3uJEdb8mv9qg9ndVDBX5zUu6SUs8hlSzAMDqYi4PKwP5Ys3yr36narj96hnlnPazqwRUXcsBvdiQSPLDD5VmoqnzCtp46dyojCxhF1C4u0gXYtYje2+2DyLI4aTKGpVrY2bVqcO6uys3xMetrE7dLYmezFsjmnhURMDE1w5WMcY0bvVmsjuAXCajzKm2kEfT64K/Z/xBDVZc0dQbywdw36W64k+0Gmo4cvWGmMcpWZJHkXm3xbfSxxl1BnD8PZjLKY1btotJVjbu6/udJ+uEJGHcchUIZg0h3BWn8QZqlYjQg9xtifLFLWx1wb3t8yWOBgBpfrblYdTbCy+alrUWpSUPDILq3l+hH3xEquHZS6zyV886LsIjYADyNsINPvU4qveoAtRHw7nlaYpYsoh96KEGatqFskV9uX+58sTqDhN8zrWzTOquaseH4EfZUbqbDa46eF/HFPl9bVLFDS0aNEI9hbdj+mDzJKKoiph24ZRb4Sd/XDTS2tLd1mRtCyoE0Zp49N9hsMZf7QqYvNQVxGxeRL+ItcfY/XGj8R12lhSQ/HIbbdB1OBPjmh7fIdl3iYFfTlgLDpegSt1MIWfZfMA4aNgpfkfBhzHzGDrgfPEine1xf4o7d0sPLzGM2oFJjlivuCCvri4yitFHmCzdoYhIQQwPwODuPr98Og6Xhw4U6tTNJ5XoChqwxDRhDHMutd7gEAX+RBBxIhYEyLYAA9PTAzwvmwq6EAypFJEQ3dHdIJ3IHQWJ26YJFrYmusugv07nPz2x9FjzB7QVByISx1J3Uifh1DzbljlyjC+poz/o2v98c++QRErqjXxGn+2HI6kzMvZysT0AH58vLDNhK0mS4TYtUOepDD9sLEn3uVSbO+5vyI/TCx1eXnuPMkpI1qQqlS2kPNHfURzAHW1xf1wQ5bHm2eSwmOmymJdCaJpFWNZAdhv1I3J8ADfGa1FYkir2cDBwb72t54n0NRP2HbLUQoEO8ckgUj0F97+WJkPpg6QNk+4PA2K1d6vIsneRa+tpq+rKBmkEAREFhsLj9MVGZ+0TLSPd8qjo6mKRD23bQt9ANgRgAzLMoq6csWCrIy6l16tIvuCeuCDinIKHK8oy+pp5Ukn1qHaPkNV7ptzIFr4c9sc1hZGAAEE4zXPDn91zBx5nOXUUdDl84o6aMaUSFALD15nDL8W51mgWGfMallC209oRcDxxSyy01OFMySAHlqNgfoMTKGJ5g/ZUyRq0eoMzfFvsAWPM2t64UdkvIovTDYGA3pV7luaSXo4BK/Zyva5J7++7fUYIslzmoyyrzCWJQZD2cY1gsDqvfn4gWxQcLCZs3WolpG7KhsNLEgEEem/S9vHbBTV0dR/DEeCJg3aDVdSGsoYg2O+9xzxNneQ7W0p6EAt0lRMxzJ8yhrKmQaR21gLWFwALD1F8ZrnhSSpexLaGKDzC/31Y0zOKY0eTjtN3Z2nsvRjso/XGa1sSJWGlZrEG97fC3p4YXYbdaO5tNpQ8pzerywslO4eIm7RN8J8/I+eDfIONaWaVIagOhtbQ+4+RwAywGncpKuhwbjz/thqGp0SKQe8N1f9Dj0kLX7rsM7ozVr0Nl+eZTDAk0YjDEWGkc/nhVPF5UaI7knYC/P5YA8up/e6NJIiVZlB25Yscupmja5tqvuTiaZNOwVkWQiOlpWlJqZjqlfff8ACPDEfPYBUUMsVtiCMTqSQmIKCSeeOKtdYYNzI5Y93Gy4NjusWnp5KGr1AWFj/cfXfEhBFMX1N3JgH7u+lvEeXiME2b5IwqWtHqjc6jtfScQ4OHlWeI6niWWZI+4dQBY2vb1thlsodQ5SboS2zwlw5nNTldXCssitAGt3Tc2OxHj5+WNryatkzKhQ9ujFRz1DXy+IWxmVLwwzGWComendSRfsyw2PP0xOy7KuIMqnM9C0dVAhBOgGx8wP7YoY2S6I9rCn5OM2UbGitUhlMrFmmVnVbXINgT0H7YZr8uFVTuFdEnYD+cGKm/qN+WK3J87pq+l7YgxNGT28TCxQgbnEmLPDVdlJRxI0EkHaJJPdbkmygAX+Lpiy98ckdO5UFzXRvIC6ioc5ClZpYpQp0xv2xBZByJuOfPCxUT5LSu//AFLM6xqpdnL3sf8AxAIsvgMLCnrOGwH/AG/ha0A/0snqPZlFUZyKWbMH/mxvNqSMc1ZVsPkb4epfZllcNbVQ1GYVNqYQsrnSFKuG57c7jbFxmFfVxZ9lNS1flyLLHNFrSF9KAhW31MLnYW5YquKaquhz2eKKtMxel/mBIVVSV1kA7kW5m/2xuQQMbbd/6RWyyOO6gU/CeWTZpJQNqlVKtoRrn0HSY9anZfEHlz5dcPZZHQ51lGWQTqzpDMscgeRrF2lUNYDl3WAHocVlHLOM5WnkepKmpgkKRKuqzJp1cue4HpiPDLJT0GmOvdBT1E2mONyoGlkOoEW3NuY8vDAGzsY0D7opBJtGyZLwrDmsFLR0NGafsp/eDUqXQOhUXUk7kd6wHP8APFxBllBRUGY6qClmnSVgBKg1QqYlYDSfh+PpyO2M8zKaYNBIFeHVJI5VXYpyO438r4WXziqeoSWRLyEOknZatTFd9+YFr/P64TMuoEroLvKJMj4ieir6UNF2kQZQO0YkSNYgNYHkBYYPzVTVMaqjLeaEPLqX4GQ7gX3tY9fDAbwlkEuYdg82qMU42eRdK06D05v9vtd5tXLHlNVHSyKEN0ikY2ZiB3j5C22AaiBpB2TuPDR1FUOd5itUyQoe7CDIfPov6fnjM6mJ62tqqsPuHsCOZ3FsE+a1gEmmFjq0BiT+I7C/p/fFLRrop3ktsAzHz8Pzx1gqymX0aCr6otPGgludAI1dQP2xHo8veeRIYh2kjtZbbXxIaRmmUWuES5+ZwX+z7hhayv8Aeb2WMkLf8Xp6eGNm+wQwBdqfws8lPSJS1EUkUsWxV1sbYJkgVTrW/e89sFdFlKoiRTQrKrLpCuuoctv2xLPDmWtsaV47BieycgXAHL54TfhOcbBT8ec1opwQ1SEXVL2tiV2YlJBN9O2CCPhnK4i7JDNqDNpBlNuVwMT6bKKVZR2VBGhN7FrvqNrjngkeC/krL8+PgFCMOQPXMFjhL697nYD1OLSm4JpEaOWU9pNG2pWTYI3Lbxb98FxpV06pD3eYDbAg9PDY+GPjzImpYlEjG4LHZfz54o4+Axhs7lTsjqD3ihsFVQcP09OigRK112ubn8+Q/wAGJQyug0GQKqsvxsAOnO/jiQEleQFmYGw0uF5cz+W2KzjOsbKOEM4qY1ClKGXS1zcEiwP/APeKLYmAdlOdK88rD+K+ParM86zCpyqYUVER7pGIwNc6A/Extz8+g2wU+zGm4o4uhlmiz5suoaNlQyGmSQyuF7oAI5KPPGMliCEB2UY9Pex2BYeAcrUBQJxJKSp3uzEb/L7Y5GQXLMg2tXc3DGaSsCcwymQgBS0lKym457XO174WLxzVyMeznVAu3qTufvb5YWDGFpNpfUV5FzGrq1NACJWkjJF1FtZIPLfY72PyxxmVRPDWxVUjntdLay7Akg2WxPjub4kVlfBWQxrGUXRJHIGH4QSARtyGKrMKmc1UQvqZGIDKNtuvLfliFH3CdG5XIqS0ssmrSXiiOre40sP82xHpppWWZdYUBmYseZ7p2++HKVYlqXEqIFMDMCZORFjfz5Wt54doalYauoWNUeN5gRrAPNXHI7dcEO3ZE4U/OaGYxq5mRw4Wys3eU6De4wRcKZOqZWK+4kmeVFjMm/YKbktv12sMC5zQNCiWMgAjd3Y7kjaxOD/hGhqGGX0kpJSeaO6271jsP/k3ywu6w2kXH3PZFNez0fDUVFTqUlmAlm//AFR2uqnzIIJ9fTANnOYrEqSSEmJV7OCAfjNjcnGk8cpTZXBmcsFkCGOKNFubnY/dhjG2Y5ln9LA5DIrqCOnPf/PLGXNp9J1htlpiaGVs2CyEuRHY28CN/p+2Gc1Ip9FJEbqRqY+WL1ogtfmE2wKsRv4bYppXVoVFRdubFl+JSSTt+2NArhCroaWwTWN5fy2xsvs7ypaejaKQA6QsljzGpQT+d8ZrQ5bLW1lOiBezCau0vcaLjl542XgyBZRUVo/7UjaYr7EqoAB+d8Fh956xJ7rUSxZe6xqUcqCbjUL2/wAvhy9QAEeJXBB3Uc+tuY/wYmlboFGo3HW/+dMd1J7KMyKtiAd7E+PTmeXLbDugDdJ6z2UWJ6vWV91BU3NyAL9Dff5YdQV7IWYJApFwVbURsOlsPU0xq4Vl0uu+6lbEDfp+mJRGhSpBAG1yPT/64Ixti0JzqNKJ7osp/nOzM2+22219hz5jDpiYx/ydC7gAMNhe2354eQFQ3Ikbr3rW/wA0jHyKnbSbqQo2W3T0/LBgKQiU0Y+0k1sLXHwjf0+4wK+1KneXgLOgt1C02oADkqlQAfXn8sGaxroEjtYKC1rdPv8A7YF/aFTis4RzxFIDNRuxA6sASB6CzfXBD2KH+ZeTpGIkO/8Al8emvZPUg8CZRGCCBDZrAbG56/4ceZJDZ/K5x6F9jsytwVSd5QQ0ij11nnhNhpyacLC0gyxNbtFLnxEe3+XufnhYiogCgbfX9sLDeopfSF5UJ0ZQDFGBqjDOx5ki37YcrZYVSnd5mjIa10/Etje32xXTSyUUUtM51t34u7vyJGI5ilrgCNfeZUKlOu3Ly3H1xDDSSmmNo7hO1RWpkjaFY0BVl7xtcD9cN0dPLXZkkUCSM7gELGLnbc4lZhlEuW9i6P2qlrBHW1m8PPHzKqzMKSZjSytEdIVx+KT/AE2HPnywY3WyIGgGnKfw7Qf9QjWpjDxC7SRyDSxVQT9NvHGycHFzxJlsU6AuZJaom+ybEqPUD5YEeG6Fp41euW6Bdeobh3tst7XIX6eWCX2aSrmnGbVcgdOyjkUJzsAtr+d7g/XC7Ha5Wo7mhkZrlT+KpffcyzKlZy0aSJObDnawI+XP6YzWjoEoq2SVhtTjXf8AqY8lH5412ooVOXCQqrT1N52kJO7Ne4v6WGM7zqOGCV6dCL6hff8AEf8AB9L45ICHWeUaMgtocKrzBXpe3ViC8r3J8hb74pOzMhmDW7sW3mQP98GHGVMrU6VaKhCaon08idPMfNb/ADwKxd6rQMRplTa/Igiw++M3S3Vq74IoJZykc0XaU7kLpIO7W5+gNj8sbpllJHTUsMca3VFAuOuAv2c5IlRRQ1mgqAmiNSBvzufmftjS6elAYDcAbeu/L/PHFHDiOnUeUhlyi9I4XxI7r8TGwv3T03x2sdnYHp/fEjs9IFltbrtvtv6YYYAEg6wtyegthwtSepdKq6iliARtyHQ/uMOxx/zCJASCTyPK5/vhunlYoDdSV3vt/p+fTEhCx0jQth+K/wAJt6eWOhZcVwYbEarMjm7WG3T9zj6DpSyJq2ubi9zsf0OHY11IQoAjNxq6m1x+gx8niVd0Y9mORtsRv++NhDtR9Qjbde6OQN99sVWcw/xLKaykDAmWF4wOZbUpA39b4lTyPWSLBAG7KM3lme4F78l8TfmeQ9cNhzA7R7Bg3K4sB4492O60N+y8a1MbRTGJ7hlbSwPQjY/bG9+wxR/wnJI52SoktfkDfb73+WMY43pP4ZxdmtMBYR1klgOVixI++NY9jlX2XB9WEU6xUPcr5gW/QYSBopurC1CGoQhu6jWYjdr2+uFh2j7Wlpo4ghJA73cPPrhYOD5QiN9l5qiy+GFakoWBDTDpuBawPjzxe5RlUFZwfJUSl9UdUsAVbKCABYmwvfYdemFhYk8KmO6ucy4YoKbK4K2ISLO8YOokG1vC4wN5BWGpzCoWogpptMWtWeIagSQvMbnn1wsLGCd0o/8AGRVVsVo0kBIMcVlA5C+1/wA8TfZIQ+Z5tEVWwotV7b31Ac/TCwsdx/xAuSk0EU5uxjyrL412DR6SetgCf0xjua1Mk3EJRiNN2NgOtib4WFj03xp6H4FbTt2/C+t9y06fLuWP1tgPYlszoIyTp0Riw8LX/TCwsY5K3wF6K4JiRMqUIoXRI6iw6YL4BZgAeZAvYXtcYWFi5B+GFGyPjKkLGGlYEmw2H2xDZdQBJvzPphYWCFBCbhJEDMCbrY8+e2JhYntFt3VQtb0JwsLGQtOTzRqq6rXvpJv6kY6fuRhgBcA2+oGFhY0hlRoI1sqAWU7WH+eWK7O1FNLG8fN+YO4OFhY6/laZ3Xmn28UsVLx9MYlt20EMrf8AlYj7AYIPY6dWVmM/C2Yb/KMHCwsIu+Ip1nYLYJJHdz3iNPdFvDCwsLBFwL//2Q==",
  sunset: "data:image/jpeg;base64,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",
  dream: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBAUEBAYFBQUGBgYHCQ4JCQgICRINDQoOFRIWFhUSFBQXGiEcFxgfGRQUHScdHyIjJSUlFhwpLCgkKyEkJST/2wBDAQYGBgkICREJCREkGBQYJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCT/wAARCAC0ALQDASIAAhEBAxEB/8QAHAAAAQUBAQEAAAAAAAAAAAAABQADBAYHAgEI/8QAPRAAAgEDAwEGBAQFAgQHAAAAAQIDAAQRBRIhMQYTIkFRYRQycYEjkaGxB0LB4fAz0RVScvEkJTRDU4Ky/8QAGgEAAgMBAQAAAAAAAAAAAAAAAwQBAgUGAP/EACcRAAICAgMAAgMAAgMBAAAAAAECAAMRIQQSMSJBEzJRBXFSYZGB/9oADAMBAAIRAxEAPwAjNp8hkR0Csj5IC5496j3chaUWbhgQdzEjBHtVps5DdzrI6rbxwZAGcAe9Ce1E8D3UKKyswTLOoHi9Oa4richjYEInZ2VBR2E8S5Bi7t9uzACj0rt5+9Kk87RgceVB0kDoOelEbLfKT3a7iPKtMkwKtk4li0G7sYZT3ykSj5DnjNW+wQNYvdPGjzS9QmCfasye5CsA3hdeM0X0jWpbE96kpODwT0qAgzqefLjH3CmrQizDGVBufnuwPlodaSRzToVO054AqXqWqi/UM8X47/M+eCKiWeIJkYqrYPSoCsM5jSE437Ljo+o3cr9yYMQocBhRCe8iAdVZmZRkhTyKcskC2aErwRkYFV6/vV07VJ5CM7gPtRzb0Tcy1UW2HAxiQNa1lbsiMqwCsc56mhSXggIEcbf9RqdrM4mvUZ4gDKoYFeaZmsp4I2k+ELKuMtnNWrvU70I30wAJEa4eR96oAfKuZIZ7uPu5CXT0PQV4byQNtEaqfQive+uHB8RA9qrbyFYYLEy61EHIE5l04vIjuMsowCT0r0WyJ1ZR9K8KyEjcSa7EbFcnjNLm5R4sKKz/AGdQ7Y8BTxnrSLHcT1py3gyvJ59q6lWOMDLKpPQE9a2+I4KAzNvU9iJFJGa9LZHJ4HkK9KofIE1It7ct/LTrWBRuLrWWOo3EhfBwakxxFjTotivIp2GMrk0m9+fIwtWPZyIcD+1KpQnwMcUqV/IYXqJQNWeSS1a5edRkjKg8nNCo40nQFZeR5GnYUW+RoY4mGMsXJ6+1eRWckWQUOAMg0oKgF+AxJ7sx3Jnw0YtY3TYGHhIHU+9d2d33DZXcpHQgcGokFu0i5DFmJxipkVhcEYVchPmA6ihn+Sy5G46++9GFTL9frT+no5jKyIAVGeTTbafLDGk4kGCcYB5ruPcBvZhnzQ+dVJIIhAuYU75ZFXYBgDyp6ynhS4VpR4QeRQyMSSklAFRv0p4QPs4KnB6mjtyAVxiWUNLwO1dtDtjt4WdAMDccYoTevDqN/vl8CuvCg8E+9A4ZAhAkJHvU9oG+Ea6jlGFO3HtSNx0AJaulE2vsOabYKdZtp5gm5kIEYHAAqwSNEZpIZbZQuzOaqOhaiwvYXlfey+EEelWG/uZJS5jRmO3HhGd1AFhUYinIqY2D/Uq+t2lsLpJY3XxAllA5H1PnTSWxKbtvhxnNS7y3EpW4KFM8bT5GpyQn4SQKuT3fGKtbcakXoPY2DgbMAtJChxnJ9q43DG7lvaupdU7hPhbi0jEg57w8HFM3moRRSIIIGZGA5J8/Ogu1zRhWQSXE6JamaTCLnGTQHWzPtMkF2GLjwhQfDg8c1ctBjgvbZQ0ZKF8EMKN3uhWLWm2LaGUdAKYfl2pWAo89ij20pZhh7Mt7NveyzSxzl2wATuPSr1DYiNFOOcUza9nxYyyTsU8cfAH1oxJGFRfpRB/kGtQAyrhFb4Qc8AUUxJEMjH71NkA54qPIrc8YpulifZBkfavnilXvcE8t1pUxiU7TMtI1u50neiIksbghldc5p5dTku8Btqxjrio4tAmQrqXA4HrUyz0W5OZAEBxkKT1oCOy/rBqToRyIHvcIx5I2tjFSgJPiWikl2MRywOM0/Jp+4QSyERFsfKeo9akPZGVtvcOcN87DrS7sWXviNgfLE8jtphEspUMqjrnrT72kcyLJIu04zXEMYgn7pJN23qv9Ks2laS+oPiKPcqjJDeVL/mBPUQxwi9m8laXTWXBVyUJzj0p0wHGMblzzirfqGhPawf6eFxyQKFC0CqEAAXPnVHYq2DIrsRxlYDupu7UIyeDzauWubSAcFmUjLLnH5+lDte1YLcMkfyIcZyBzVXv9TmCFHYbpmLtg9R70/VX+QAmVsbrLXN2hsrdvwJDvU8Yzj7DFeWPbueAspdHQdQNymqHI8mFzq9soYcJtyR7dOKbmM0KhllMo9Y16/fNMNw6sRb87fya1YdrNO1E91vSAZBw7Z5+tWO4k7uzMsJGQByDwawS31dXysgZX9WXNXfs12uYRJp9xKrxtwj5zj2NZvM4+FHTwQ6YeWO7t2uWN1cqzM3n0FQr+Pa0CI2xgvTzajEt6txbw20q7FUMenQ/1zTGqyyXFjYGK32OvAK+X0qaUZgSfqWYgaxC/ZaCaKwG4bZNxOH/rRSSK8aQyd/GmRjAGRUXS+/igX4g/iHk5qa8o2HJpTkUljqKuT3yJBubsFhGCCVTBPrzUndvQEHyoTcsRMXTpjFOwXDSELnGPWnKuHhQZcgYwI/KG5yKa2lm9KcYEqSXUVwyKFDFwT6CnallSY2QVOODSrsd1jlzn6UqNuV1Mq+Elt7hbeJxKz9SD0NEbdZY7ruZZC7nqF9KsmhaLZ6hvubxkEsnIx/LQ+4sTbawCgDx52hh5Um2AxwNS6pgYkuxjElysEcgcAcLJ6elW2GNe6VWjAwMYxQey0TYvfCP8Q9WBopHFLHFl+8yK0+NfXWpD/cBZWxOjItzo0Cb7hAFbr96Kdl7tbaVjMwAYYJ8qhSd40RVy2DxjFcwxoi4DEfWk+SKS4sqwCIUKz1lHlo1TUba5smjhkWRiceGqX2jv10zT5JQAZCpVAfM1KtbpYVlYMD4iMZqn9udSE0oDH8OJOR5nNZdrvdcC8vx+P+LQ8lDnnluZXcsxLHnBotZ9l2uEWSZjkjBB8xTeiW7ardnb/pRHJx8o/wB6u0QjhQLx0raqKhcCWKknJlYbsbb93sKgL6ZND5eysVuuxV2K3O5c8e9XmSaJ8d2MjFRZbYyFsDIIxioIz5CdV+xMuvtJvrWQtGWcIcEkZH9qatrkRyATEwS5yJA3Gavt9ZT20jSquVIwVP8AMD5fXzFVnXdJ/B+LgjV1PJAGCPegMc6M8E67EufZjtL8Tp8NteP3k0LEDGCZFPT8qscGu2umkI4chTkKOcZ5rFNP1A2cg7rvAc/yDP7cVo2ka9BrFosTIe+i4wp6j1xnn7UJj1Xr9SwQPuXyw1YalH8RtZQxwAetSXmwOM0G0hu6tIigUoc/vRDcDnJoiVAgYi7AKZw2dxzUckq2QadkJGSOabLKxPFPImNQTNOxPxyK8Mg69abDgHG0V6CCp6UVawBAs+YjKCeAaVOCdUAGxD9qVe6yO0j3mgxWrobWbu/HzyTnNRNW017S4g2puONxwcZ+tFbudHnCA8gqaf1nUm0u8t50iSTfFtIbpXJ/L8Hb/ua1bOHAxkkR+1jGIYoQwJx+dTZbS5hKq4YAcufIVBE5d4nQ4IVXwPKpyancPasHYFXY8nrUFgaQcn0xK0PnIgzWbyfT9PmukKsYyBg9KSXLGPc2x8xhvD7ime0Ll9Cveh8OaHx3k0FvazbgQYhx68VAtdFBzGK07LOrSeO0755FEgd88eWRVJ7YKsl9OiK2xiD9MdR+tW6xu0mmnwuFJBOR/nrQftjCotLi4QEZBAHocZr1VhD79jIAziDuzFoNP0zYo8b4YnHXIoiwY8sOAag9m5/iLNBuG5V6nzqJq3amxspu5a43vnG1BnBrSqsP3JZQIZW5Rf5cYofqfay3sB3cSGe4bhUHQfU1CtdUj1AhU+Y9BQjVtOu42keFGeXaSuBzn0oy3vnUhq1I3C0uriW2Z9QugHccQxnAX705aGNogrMMFctznOeh+/nVc0zsylzeCa+vpXVh/wCk3dD59OKtTWCwwGKGMJ06HJGOlRYSTnOZFY1gjEp2uaA9heNLC4SNl38efqK9tNQW0v4biPvFwd4bpkjGQass8RvrfZKoyh8QI6UB1exhsLDwYLmQYPTJ284/Kh57HBlwoVSRNc0+Zby0iuIMErw6qPmHr7GiKFCDkgfWqT2C1OR4ljbzUAj3q9wxCQbjGAefKmuK+Rj+RDkL1MZk24PCkCo5ZBngURIULwo49q8WaNYWUoMjPl1rQUxIwcWTrhT9qXeAdB+ldlvCRjmuVDMDkADy5pgCDJnhJJzg0q6AOOopVbErmDo/xY7eeOXduAL81N7RJNexWxt4u8CjBIOKqOj3RsJvh5m+f5cHgVb5LqOC1UvIq5APJrFroS2o/wC5rG0pYGHokiKKaP4eRuAECsKcuJhbW2wuM78gexpqHV7a8gWFJFZwR0p3VILK4jjiwyvj5j5GgtwB+Lqv9lRb2cdpCupku7G4twwLSLgDPnUIWkjWcKSI2+JccU2NKn0/Urd3JkVmzlcnH1qyFo7jMecN+9LLxPy1/wAIjFjis/HYMp1vOlrLKS20EZz7+lc6mr3Wi92chpSxxUpbKJdengYjBXIB9etSprALOIFBCJHyxPClupP2pV+OU+X3CCwEzOLaaa0kubFw0bMpdceY/mA+ooBc3bmWSHTrESsgySTjz6Zq99sLBrLVIJQcqF3Bwc5PXGf6V4tlDPDmy/BVzvzGBk/ej12AHJEIULrkGVbRtPv7eVb2ZlWRQH7peo55B+1X+9ghZ4pVUbXXxAjigd1FDpli6qSzcsx6lj6UQm1+ztoVgUKzrGuUzyDjrT1dijOdQZqJxjc5kls7WZQdiE9BjGfpT73tuR4cHPn1oXaCfXAJ76O3KxqUQKc7emST0zxQUzQxav8ACWtysjdSsbbgo9z5UN2I2o1LhR4YdkV5ZTJEPEvBA/nFZxq2qT3uo9zPIZNhKhSMcHrn3zmtLhUW6kk/rWVa5HjX7lhwBJvH0PNTxwGY5i/KsKqMf2X/ALAX4jMMQJMiEKw9RjAP51rVhcK1uhzux4T9awLQCyut3G34g5dc9Rkcj71t2mSRT2cVwM4dcsQaJRqwiDv+SAwlI/PA4NR3fH3p/bg43E+9MTpluK1kEzSY0CM5pZDNjcRXWzBGa6EKjnjmjiCjednAY0q7aJc+X50q9qRMtW5MZLOd0g8yafvNRlukjjDncq+LJ4NPdpNGNpqbwRL3Q6hGPK01p2hXLGRnMbJt5yeR9KxqlVl1NAswPWStDvGaQESBGJx9KvGk3ViVmjv9RjDKu5Dmq1YWMENsoVIzhumeWp+60p5ZnMkSorDICmmRxXY9Kj/9gzfhPkMQydQOoOgs5cqBjgeddGxvu52idVc8hj1oJpU0+mSvCFiWJRw7t1qW2obsytfIF6HbzWg3CqRBn0+/UAOVY74A1OoLa7ttUW6vWQsRsWRSMMcdMetGoUe4WQ7vnxvwOcccUEsb7TZ3Mks0srgBQccVYtKvrc2aW6qxYJ42PQHzrn+VUFsO4+GbpnErPa7S/jLKaRlOFAK+w6AVWez92YZbqx5LDc8Z29Vz0zV/15lnspo+EVQCAD+tYt2luLjTbsvbyurtuHgbBGW/tWeilm6CPV24r7GF9SvJJpGAUkA5xQW9utLUd4oElyRyoOAPrj9ql6d2hg1aAsUVbsfPEepPqPY/pT62FtN4oIIxJ/zBRn6Vdcq2HEOrh8FTqN2cV1d2/eXs4tbT/wBu1jbCsMdSf+5+lWDSNLtLO0Pcwp3khy+OuKHW2iXM0oa4YlRjBNWKNbeztzhvLqadV+w0NQdpA0INv3MURXPJGAPes97WQ/C6k0vJ3Rrg44yKu8sjXl0XH+mnT3NVztjbiSJTtJbkUOlwrwF9fasgQVpt6baQGIYYAunuPMVrXY7W3msoVXBXAJXzKnjj6cVimnu5RSvJiyce1XTsrrq2Ijt5x+A3ijfoR9KNYOrdhAVHunUzaoxlCAQSPeusHHy0H0O/+MTbvQuox160aIcjB21p02hxmIW1lTiNFSTk8ivGxuyABny9KfWFm64xXMkGw+XrRDcoOCYLBnnPtSrrvFHBIFKhnlKDie6ymduXjTUFkPiLDLeuPKqlpWqQG8/8WxEQPQHrXfam9utRmE3eEH5Nq8gUEtLO5VhMYXkySNuDzXkuQbXyMsp+5fZO0FnbQO2n2kSKxxvflh9KHTdpL+8gkEFsWCHxN5mg0MWooBtsyoccKwOKO6HPc21nJbyWwDspOaKLz4hxPFAdkQdPdT3QDyM3I6eld2jSEbFOFPrTw7O6tcQicQskP/yeRJ6VL0/sbqUEmLueOR8ZCoeMUlZauNxhWwZ5ZxspCKBhmAA86sghniN47uQFiZQoPAJI/wB6Ys9FEV6pMhQoR4GGcNR9rOJoZYzNudurY4BGD/Ssm61bPkphvyAage4jkWyuZs7sogC+R45NZF2su3med1QcvtzjoMAZ/Q1susTC103u41AB8OcfMenSsP7U3bRav3UJLomRkD8x+tD4YzZL2tiok/crG4IWYkrIG4KnGKMaN2pv7SaPeyyRnw5bqPvQ2+gQESQt4HXJXzFQ7fduLAHbmtl0V13MtbHrfRmqHtNKYVCrt48Xnmm4r+a9bYxKx+fPWoFgO+tVJGdyg0QtoArA7SCKxicanQDYzC8KJsAUADHFB9ct++tm28leaMQoSuCfL8qZuIO9Bx0op8yIIHeDM+hs3tpy0cZfdzipVsO88KpgZztwfCfUelWJdHZJA4TIJPHpRS07PPM0wMcgR1Qrnk5B6j2xR6+1hxiL2BaxnOo12U1VtGk2yysYT5eY8+M1qek6nb6nAJYWB8iN2ap9r2bd7fu2ijce64b7HyqSmmpoY+NtXFmLdd794RsYeeT7++adr491ewNRO2+qzWdy9IoLADketc6g8USKHOWPAA6mqjbfxH0KcxZvgu5CXBRsBvTpR/TtW0nV4y1lexTlABlepH39aDy2brjr/wCxZQM+wFcLIJ3Es3OeCG6ilRa700vLuAiCkeHPXFKubNRzGABK2sFtHZyArGCrNzXRmhgsluFxhdrZAoYmt20BmgiCuOSd1NQ6u11phtVQEnp9K6o/5BSuAv1AFSD7Jt/rMd4sG3CxLJjPmciorXAS6jJVkjMXyqPmwetBrvVLVo40CbDvUMc9PWnL/tNAJreC2iCLFG0bO3JYk5zQPyWIMAZzuH19y1XGtPFp0SCT8Fedg65z51Ig7TxTzKVRd2wg5PWqpaTQXNvukLhSfGw6n6VP0qwN1JujcLsB5I4C45Oaz2d8kmEC58hmOSTUrlhEZDNyQCSQBRWSVLa0jSVuEO4+488faoOk2yQQTXoDBEXeSW49hgetC9T1VmXDgtcXGdqL/Kg/bNKBNxmuvJ39SPquuiKQ3EmDAFJQE+fTP2rORfWty11mAtPO5w5HAHn+1Ttd1JjcJCXDhwVYg+FeOMe1A1i+Ci3TEh2JCj1J8/yrRo44AyfuRddvA+oMmRGYKhwx5HtUns/pbalepDLERGAS2DUVIjI3ej+UYFaR2N0xfhzLsG5jllI6jqD+RrRAz8ZnD/kY5p3ZaWGP8C4DAAbVkGD+fSpzaLerz3DMfPaQasccEaAZTZ6jHFS44U4CufL98k1B4SNCjnOsrNrpl9jm2kGRxniptvoc7le/2Jg5IBzxR6GFQFLOM8H9TTsYhXAGWJwcAeY/tRq+Eg93BWc5z5IVrosMTE7O8PUMw4HocVPEKRqO84B6Zpz8SQYQFFHIJ5wKQRDKVZgW6/etGqpVGhM+y1mOzOocDlVCnyFZ5/GTXGhsLLTo5cC4YyTbfNV6D8zn7VoUQAXO3wr1J5xxWL/xjl/8+gXDALbgcjGTuNHJwIs0BdlY/wDjvaGzsi+yOWQBvZByf0FfSNmY7Ne6hhiREGFUJwBzx+35186/wteM9rrMtjCpIef+k19BxXKd1gAZ6/tj+lQjBhgzwB9EK95aSeJ4myf+U8UqGRXbxIANv0YZx6fpilS7cDjsclYQX2jWZls8KGScoUMZwRjrQ9pvhbVim7fk14syNOVifjHJHnUiJRdwSREMVDcDzzXMqOn7TRz28gQv36kjA3Hk+lFrbs+91qESNKAWyQfI8UNmtxbJwAPPFSJNYkzBcB8yqcYHGBim3LMPhGEIAw4lptYlsmltpGVtvt1OKKdm32fEKPlkQqcdBx/viqVbX89xcp3jEA+vTNaHo1hBbWbQh92xQ7seAWJP6Vm31msbOzGK9nP1Ck1pLHYQq5HdyJ3hUY5OBzx9qzbtXqQRzHakgyZVpF64HkPbNalrjmGNLUA7hbsqnGOQMfasgvtPkk1RFkJADlUGOMDqagKA4zD0sWrJgrUdP33UceMCFACPU0NvYTduFDEshYKvrj0q16rj4iabaFV1GPTOP8NVhwpnK+eCwFaFT5AMBagzj+yNBaqssMYA8J5HXJrWuzcCgSbRhUCoD7gc/sKo/Z9TebAqql0V296wzhTzn68Y+9abouni0tI4fbLE+ZNPcZSxzEuQwUYhGOMBcEYBrrurdW8QXJxgj6+1ORrhQdrAZpSQrOu1g2PPacU911Ee25yttCCAIwfTn6VIRFQbl2ovoKSIAox5c8mnli3JwvsfWjIsE7GRznDMCMdfp/nNLaepBJxjOM+v9qeCZOOffI6f5mvXAGCoACe1FCwXaciPw5YcdQOnP+ftWJ/xohCataOFIDQnn1O6tuaU93nJxnnHl51jv8brZhLYXGGxtePn7EVDnKyMSl/w6kaLtdY7TjLMpPttNb/FKy4VGPTdk8ivnbsc7xdpdPZOG7/H55FfQtu5ihTedxYA/f8A7UspwYZP1xJLMXOTj7DOaVNlVU+NeTz8tKidjJwJkHcXdmI3ngliVvl3KRke1eNqksLMIT1wcVbrzT9a7SQJ37B4bcZKIoAUeZFQYey9ulyiNA+CMlj5VziYcfKax45U/EytCG8uFebaZF5Hp96bidO/jeZGlVSu5c4JHpV9g7Mu6lUIhUscDoSKjx9lIUuFBtZZFU4ZwcD+9Wa9EG5YpjeY9pVrY6lcw3HwYtkVQBGDhmPl161arksJ7e2gXaXZWcffj9ajaZa2kKgWpPeFgoZ1wR6kZ9Kf0y5trvX4485y42MOc+n7VkF+7hR4I13ULmF9YtydQkkY8RjC+uep/TiqLqtuiySTo3jcMikj5Fz/AFq+anLhpyx8TScL59KzjtJfBr0W8e7IILY6DNMWD5CX4uem5G7SWSnTbW5j4DBd49DziqeIw0oH8zJjNXR7wXmgz7yDtCgHHTDY/aqYWKXMCRAk8Ln3zTVOcEStvoJl37GaOsiI4XgYkYj1xwPy/er7HAUAG3Jx9KCdlLUW9lsGfCxOOOQefyqzwR8E42jPrXRcaoBBMDlWEuZyEAGRg+tcgEjoMYxnPWpDjkZI+tMnABP8p6Y6UZlwMwCt9RyIISWwR04H+e9Ppt5K4J8x6Dim7cggElunJwafdAykYOBycjrUI0hxGyu8kqTjOSc9f8wK4IJGQq4z1P1/vTuWwMttGQDj60zeQGVQm9gpbkKeSuOn+eVMiBMhtMJS3dY7tW2lh0J9B61Q/wCMdukvZdZ+rwTJznPBBH261o/cxxwd0oSNQu1VXooqodtNLGp9m9StSx39yzoc8Fl5H7UFxjyEQ9hMI7MShdfsWyRtuU8q+hFlM88UW84QBiQfIeVfOOjOYtVgceUyMD9xX0HoEpnt3uTyJWKpx/KOKW+4Ws/EwsW7xicsozjAGaVOJbttGN5+hFKr9TLdhIcsSwBUiyil8EKcZ+tCLvWrsq4zHkybNwQAgZ8vSlSrhLWIfGZpXsc+wzY3BGnpL3cZfIGSM1MRybYOQCSrOfrzSpU2xPT/AMkVknEhatOyJIVCriI9B64/3qH2WRUuLFgATLMwJPlhSePSlSpfj/tDv5LLqyi3t3lQeMoDuPPWqBqVtGiW2BktCZ2J6s5fGT9B0pUqau/YRzi/pBMORpl1HnwMJePTaOKBaVGr31uGHVFP3PWlSpuj2Uu8mt6IgEIwOsjfbHT9qPoMSEenT8hSpV1FP6ic3d+xnT8uR7f71FmbaWAA4JpUqu3kEvsl2kS8HHWnyMALk+LqSfb+1KlSyftCv5IzsQjHqVXI9uK8HzHPPh86VKmxF5yBuUA+xPlniq92pHd2FyV4PcSc/wD1NKlVbv1MJT+0+bbDw6nAABwyf/qvofs2q/AWyY4CDH5UqVKj0QieGHM8twDg+YzSpUqsTJE//9k=",
  fade: "data:image/jpeg;base64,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",
  vintage: "data:image/jpeg;base64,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",
  mono: "data:image/jpeg;base64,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",
  noir: "data:image/jpeg;base64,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",
};
function buildFxRow() {
  $("#fxRow").innerHTML = FX.map((f) => `<button type="button" data-f="${f[0]}"${f[0] === "orig" ? ' class="on"' : ""}>${f[0] === "orig" ? '<i class="wh"></i>' : `<i style="background-image:url(${FX_IMG[f[0]] || ""})"></i>`}<span>${f[1]}</span></button>`).join("");
}
function setFx(id) {
  cam.fx = id === "orig" ? "" : id;
  const css = FX_CSS[cam.fx] || "";
  camVid.style.filter = css;
  $("#camRevVid").style.filter = css;
  $$("#fxRow button").forEach((b) => b.classList.toggle("on", b.dataset.f === (cam.fx || "orig")));
}
buildFxRow();
(function () {
  const row = $("#fxRow");
  function fade() {
    const box = row.getBoundingClientRect(), half = box.width / 2;
    if (!half) return;
    $$("button[data-f]", row).forEach((b) => {
      const r = b.getBoundingClientRect(), d = (r.left + r.width / 2 - box.left - half) / half;
      const o = d < 0 ? 1 + d * 1.15 : 1.25 - d;   // left side fades out sooner
      b.style.opacity = Math.max(0, Math.min(1, o));
    });
  }
  row.addEventListener("scroll", () => requestAnimationFrame(fade), { passive: true });
  if (window.ResizeObserver) new ResizeObserver(fade).observe(row);
})();
(function () {
  const row = $("#fxRow");
  if (!$("#fxName")) $("#camFx").insertAdjacentHTML("afterbegin", '<div class="fx-name" id="fxName"></div>');
  const inCam = () => !camEl.classList.contains("rv") && !$("#camFx").classList.contains("hidden");
  function mark() {   // the circle in the middle is the shutter + the filter that is on
    if (!inCam()) return;
    const mid = row.getBoundingClientRect().left + row.clientWidth / 2;
    let best = null, bd = 1e9;
    $$("#fxRow button[data-f]").forEach((b) => { const r = b.getBoundingClientRect(), d = Math.abs(r.left + r.width / 2 - mid); if (d < bd) { bd = d; best = b; } });
    $$("#fxRow button[data-f]").forEach((b) => b.classList.toggle("cur", b === best));
    if (best) { $("#fxName").textContent = best.querySelector("span").textContent; clearTimeout(mark.t); mark.t = setTimeout(() => { if (inCam() && best.dataset.f !== (cam.fx || "orig")) setFx(best.dataset.f); }, 110); }
  }
  function center() {
    const b = $('#fxRow button[data-f="' + (cam.fx || "orig") + '"]');
    if (b) row.scrollLeft = b.offsetLeft + b.offsetWidth / 2 - row.clientWidth / 2;
    mark();
  }
  row.addEventListener("scroll", () => requestAnimationFrame(mark));
  row.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-f]");
    if (!b) return;
    if (!inCam()) return setFx(b.dataset.f);                   // review screen: just pick it
    if (b.classList.contains("cur")) return $("#camRec").click(); // the middle one IS the record button
    b.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  });
  $("#camFilter").onclick = () => { const f = $("#camFx"); f.classList.toggle("hidden"); camEl.classList.toggle("fxon", !f.classList.contains("hidden")); if (!f.classList.contains("hidden")) requestAnimationFrame(center); };
})();

// ----- review tools: Edit, Text, Effects (not working yet), Filter -----
let rvNoteT;
function rvNote(msg) {
  let n = $("#rvNote");
  if (!n) { n = document.createElement("div"); n.id = "rvNote"; n.className = "rv-note"; $("#camReview").appendChild(n); }
  n.textContent = msg; n.classList.add("show");
  clearTimeout(rvNoteT); rvNoteT = setTimeout(() => n.classList.remove("show"), 1600);
}
$("#rvTools").addEventListener("click", (e) => {
  const b = e.target.closest("[data-t]");
  if (!b) return;
  const t = b.dataset.t;
  if (t === "filter") return $("#camFx").classList.toggle("hidden");
  $("#camFx").classList.add("hidden");
  if (t === "edit") return edOpen();
  if (t === "text") return txOpen(-1);
  rvNote("Effects are coming soon");
});

// ----- background posting: you go back to Home, the profile shows the % -----
const BG = { jobs: [] };
const PEND_R = 2 * Math.PI * 20;
async function uploadVideo(path, file, onPct) {
  let ok = false;
  try {
    const sess = sb && (await sb.auth.getSession()).data.session;
    if (sess && sess.access_token) {
      await new Promise((res, rej) => {
        const x = new XMLHttpRequest();
        x.open("POST", SUPABASE_URL + "/storage/v1/object/videos/" + path.split("/").map(encodeURIComponent).join("/"));
        x.setRequestHeader("Authorization", "Bearer " + sess.access_token);
        x.setRequestHeader("apikey", SUPABASE_KEY);
        x.setRequestHeader("Content-Type", file.type || "video/mp4");
        x.upload.onprogress = (e) => { if (e.lengthComputable) onPct(e.loaded / e.total); };
        x.onload = () => (x.status >= 200 && x.status < 300 ? res() : rej(new Error("status " + x.status)));
        x.onerror = () => rej(new Error("network"));
        x.send(file);
      });
      ok = true;
    }
  } catch (e) { ok = false; }
  if (ok) return path;
  const alt = path.replace(/(\.[a-z0-9]+)$/i, "-b$1");
  onPct(0.05);
  const up = await sb.storage.from("videos").upload(alt, file, { cacheControl: "31536000", contentType: file.type || "video/mp4" });
  if (up.error) throw up.error;
  onPct(1);
  return alt;
}
function startJob(job) {
  job.id = "j" + Date.now() + Math.random().toString(36).slice(2, 6);
  job.thumb = URL.createObjectURL(job.file);
  job.pct = 0; job.state = "up";
  BG.jobs.unshift(job);
  paintPending();
  runJob(job);
}
async function runJob(job) {
  job.state = "up"; job.pct = 0; job.err = null;
  paintPending();
  let path = "";
  try {
    const f = job.file;
    const ext = ((f.name && f.name.split(".").pop()) || (f.type.indexOf("mp4") > -1 ? "mp4" : "webm")).toLowerCase().replace(/[^a-z0-9]/g, "") || "mp4";
    path = await uploadVideo(MIXO.user.id + "/" + (job.kind === "reply" ? "reply-" : "") + Date.now() + "." + ext, f, (p) => {
      job.pct = Math.max(job.pct, Math.min(0.97, p * 0.97)); paintPendingOne(job);
    });
    job.pct = 0.98; paintPendingOne(job);
    const base = sb.storage.from("videos").getPublicUrl(path).data.publicUrl;
    const url = base + fxHash(job.fx, job.ex);
    let newId = null;
    if (job.kind === "reply") {
      const pr = await sb.from("posts").insert({ user_id: MIXO.user.id, type: "video", caption: "", media_url: url }).select("id").maybeSingle();
      if (pr.error) throw pr.error;
      newId = pr.data && pr.data.id;
      const ins = await sb.from("post_comments").insert({ post_id: job.pid, body: "", parent_id: job.reply.parent, video_url: base });
      if (ins.error) {
        console.warn("video reply:", ins.error.message);
        toast(/only the poster/i.test(ins.error.message || "") ? "Only the person who posted can reply with video. Yours is on your profile." : "Your video is on your profile, but it didn't attach to the comment.");
      } else {
        const p = postCache.get(String(job.pid));
        const c = await sb.from("post_comments").select("id", { count: "exact", head: true }).eq("post_id", job.pid);
        if (p && !c.error && typeof c.count === "number") { p.comments = c.count; paintPost(job.pid); }
        if (comId === job.pid && !$("#comSheet").classList.contains("hidden")) loadComments(true, true);
      }
    } else {
      const row = { user_id: MIXO.user.id, type: "video", caption: job.caption, media_url: url };
      if (job.sound) { row.sound_id = job.sound.id; row.sound_vol = job.sv; }
      if (job.sound || job.vv !== 1) row.video_vol = job.vv;
      const opt = {};
      if (job.opt.loc) opt.location = job.opt.loc;
      if (job.opt.link) opt.link_url = job.opt.link;
      if (job.opt.vis !== "everyone") opt.visibility = job.opt.vis;
      if (!job.opt.comments) opt.allow_comments = false;
      if (job.opt.mature) opt.mature = true;
      const ins = await sb.from("posts").insert(Object.assign({}, row, opt)).select("id").maybeSingle();
      if (ins.error) throw ins.error;
      newId = ins.data && ins.data.id;
    }
    job.pct = 1; job.state = "done";
    MEM.clear();
    await loadMyPosts();
    BG.jobs = BG.jobs.filter((j) => j !== job);
    paintPending();
    URL.revokeObjectURL(job.thumb);
    if (!$("#home").classList.contains("on")) renderFeed();   // Home refreshes quietly when you are not watching it
    if (job.share && newId) sharePost(newId);
  } catch (err) {
    if (path && job.kind !== "post-keep") { /* the file stays so a retry can reuse the same upload path */ }
    job.state = "fail"; job.err = err;
    console.warn("post failed:", err);
    paintPending();
    toast("Couldn't finish posting: " + String((err && err.message) || "try again").slice(0, 70));
  }
}
function pendHTML(j) {
  const pct = Math.round(j.pct * 100);
  const mid = j.state === "fail"
    ? '<b class="pf">Failed</b><span>Tap to retry</span>'
    : `<svg viewBox="0 0 48 48"><circle class="t" cx="24" cy="24" r="20"/><circle class="p" cx="24" cy="24" r="20" style="stroke-dasharray:${PEND_R};stroke-dashoffset:${PEND_R * (1 - j.pct)}"/></svg><b>${pct}%</b>`;
  return `<div class="pt pend${j.state === "fail" ? " fail" : ""}" data-job="${j.id}"><video src="${esc(j.thumb)}#t=0.1"${j.fx ? fxStyle("#fx=" + j.fx) : ""} muted playsinline preload="metadata"></video><div class="pend-c">${mid}</div></div>`;
}
function paintPending() {
  const g = $("#pGrid");
  if (!g) return;
  g.querySelectorAll(".pt.pend").forEach((n) => n.remove());
  const jobs = BG.jobs.filter((j) => j.state !== "done");
  if (typeof pTab !== "undefined" && pTab !== 0) return;
  if (!jobs.length) return;
  let grid = g.querySelector(".pgrid");
  if (!grid) { g.innerHTML = '<div class="pgrid"></div>'; g._html = ""; grid = g.querySelector(".pgrid"); }
  jobs.slice().reverse().forEach((j) => grid.insertAdjacentHTML("afterbegin", pendHTML(j)));
}
function paintPendingOne(job) {
  const n = $(`#pGrid .pt.pend[data-job="${job.id}"]`);
  if (!n || (job.state === "fail") !== n.classList.contains("fail")) return paintPending();
  const b = $("b", n), c = $("circle.p", n);
  if (b) b.textContent = Math.round(job.pct * 100) + "%";
  if (c) c.style.strokeDashoffset = PEND_R * (1 - job.pct);
}
{
  const _lmp = loadMyPosts;
  loadMyPosts = async function () { try { await _lmp.apply(this, arguments); } finally { paintPending(); } };
}
$("#pGrid").addEventListener("click", (e) => {
  const t = e.target.closest(".pt.pend");
  if (!t) return;
  e.stopPropagation();
  const j = BG.jobs.find((x) => x.id === t.dataset.job);
  if (!j || j.state !== "fail") return;
  optOpen("Upload failed", '<button type="button" class="opt" data-o="retry">Try again</button><button type="button" class="opt danger" data-o="drop">Remove</button>', (o) => {
    optClose();
    if (o === "retry") runJob(j);
    else { BG.jobs = BG.jobs.filter((x) => x !== j); URL.revokeObjectURL(j.thumb); paintPending(); }
  });
}, true);

// ----- preview: watch it the way viewers will -----
function openPostPreview() {
  if (!picked) return;
  const pr = MIXO.profile || {};
  const v = {
    id: "preview", uid: "preview", type: "video",
    src: postVid.src + fxHash(postFx, postEx),
    caption: $("#postCap").value.trim(), loc: po.loc, link: po.link,
    user: pr.username || "you", name: pr.display_name || pr.username || "You", avatar: pr.avatar_url || "",
    likes: 0, comments: 0, views: 0, sound: "Original sound",
    snd: pm.sound ? { name: pm.sound.name } : null, sndUrl: pm.sound ? pm.sound.url : "", sv: pm.sv, vv: pm.vv
  };
  try { postVid.pause(); } catch (e) {}
  const box = $("#vpPrev");
  box.innerHTML = `<button type="button" class="vp-x" id="vpBack" aria-label="Back">${icon("back")}</button><span class="vp-tag">Preview</span>` + clipHTML(v);
  box.classList.remove("hidden");
  const vid = $("video.vid", box);
  vid.muted = false; vid.playsInline = true;
  mxPrep(vid);
  vid.play().catch(() => { vid.muted = true; vid.play().catch(() => {}); });
}
function closePostPreview() {
  const box = $("#vpPrev"), vid = $("video.vid", box);
  if (vid) { try { vid.pause(); } catch (e) {} const m = mxGet(vid, false); if (m) m.setSound(""); }
  box.classList.add("hidden");
  box.innerHTML = "";
  if (!postSheet.classList.contains("hidden")) postVid.play().catch(() => {});
}
$("#vpPrev").addEventListener("click", (e) => {
  if (e.target.closest("#vpBack")) return closePostPreview();
  const b = e.target.closest("[data-act]");
  if (b) {   // like works so you can see it; the rest is only a preview
    if (b.dataset.act === "like") { const on = b.classList.toggle("on"), n = $(".n", b); if (n) n.textContent = on ? "1" : "0"; }
    return;
  }
  const vid = $("video.vid", $("#vpPrev"));
  if (!vid) return;
  const clip = vid.closest(".clip");
  if (vid.paused) { vid.play().catch(() => {}); clip.classList.remove("paused"); } else { vid.pause(); clip.classList.add("paused"); }
});

// ----- video replies: the comment shows on the video, tap it to see the comment -----
function rchipHTML(rc) {
  return `<button type="button" class="rchip" data-act="rcomment">${icon("comment")}<span>Reply to <b>@${esc(rc.user)}</b>&rsquo;s comment</span></button>`;
}
async function attachReplyInfo(list) {
  if (!sb) return;
  const vids = (list || []).filter((p) => p && p.type === "video" && p.img && p.replyTo === undefined);
  if (!vids.length) return;
  const base = (p) => String(p.img).split("#")[0];
  const urls = [...new Set(vids.map(base))];
  const r = await sb.from("post_comments").select("video_url,parent_id").in("video_url", urls);
  if (r.error || !r.data) return;                      // leave it unknown, try again next time
  const by = new Map(r.data.filter((x) => x.parent_id).map((x) => [x.video_url, x.parent_id]));
  const ids = [...new Set(by.values())];
  let pm2 = new Map();
  if (ids.length) {
    const pr = await sb.from("post_comments").select("id,post_id,user_id,body,image_url,profiles!user_id(username,display_name,avatar_url)").in("id", ids);
    if (!pr.error && pr.data) pm2 = new Map(pr.data.map((x) => [String(x.id), x]));
  }
  vids.forEach((p) => {
    const pid = by.get(base(p)), c = pid && pm2.get(String(pid));
    if (!c) { p.replyTo = null; return; }
    const pf = (Array.isArray(c.profiles) ? c.profiles[0] : c.profiles) || {};
    p.replyTo = { cid: c.id, postId: c.post_id, uid: c.user_id, text: c.body || "", img: c.image_url || "", user: pf.username || "user", name: pf.display_name || pf.username || "User", avatar: pf.avatar_url || "" };
  });
}
function injectReplyChips(list) {
  attachReplyInfo(list).then(() => {
    (list || []).forEach((p) => {
      if (!p || !p.replyTo) return;
      $$(`.clip[data-id="${p.id}"] .info`).forEach((info) => { if (!info.querySelector(".rchip")) info.insertAdjacentHTML("afterbegin", rchipHTML(p.replyTo)); });
    });
  }).catch(() => {});
}
let rcCtx = null;
function rcResume() {
  if (!rcCtx) return;
  rcCtx.clips.forEach((c) => c.classList.remove("paused"));
  rcCtx.vids.forEach((v) => v.play().catch(() => {}));
  rcCtx = null;
}
function openReplyComment(v) {
  const rc = v && v.replyTo;
  if (!rc) return;
  const clips = $$(`.clip[data-id="${v.id}"]`), vids = clips.map((c) => $("video.vid", c)).filter(Boolean);
  vids.forEach((x) => x.pause());
  clips.forEach((c) => c.classList.add("paused"));
  rcCtx = { v, clips, vids };
  const av = rc.avatar ? `<img src="${esc(rc.avatar)}" alt="">` : esc((rc.user || "u")[0].toUpperCase());
  $("#rcBody").innerHTML = `<div class="rc-row"><div class="rc-av">${av}</div><div class="rc-tx"><b>${esc(rc.name)}</b><span>@${esc(rc.user)}</span>${rc.text ? `<p>${md(rc.text)}</p>` : ""}${rc.img ? `<img class="rc-img" src="${esc(rc.img)}" alt="">` : ""}</div></div>`;
  $("#rcSheet").classList.remove("hidden");
}
function closeReplyComment(resume) {
  $("#rcSheet").classList.add("hidden");
  if (resume) rcResume(); else rcCtx = null;
}
$("#rcCancel").onclick = () => closeReplyComment(true);
$("#rcSheet").addEventListener("click", (e) => { if (e.target.id === "rcSheet") closeReplyComment(true); });
$("#rcGo").onclick = () => {
  const rc = rcCtx && rcCtx.v.replyTo;
  closeReplyComment(false);
  if (!rc || !rc.postId) return;
  Promise.resolve(openVidCard(rc.postId)).then(() => openComments(rc.postId));
};
// ============ v58: Edit (trim, speed, volume, sound), Text (fonts, colours), filter strip, search sound button ============
const SPK_ON = '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/></svg>';
const SPK_OFF = '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="m16 9 5 6M21 9l-5 6"/></svg>';

// ----- the filter strip sits beside the shutter on the camera, and above the buttons on the review screen -----
function fxDock(where) {
  const f = $("#camFx");
  if (!f) return;
  if (where === "rv") { $("#camReview").appendChild(f); f.classList.add("rv-dock"); }
  else { $("#cam .cam-row").appendChild(f); f.classList.remove("rv-dock"); }
}

// ----- sound mix on the review screen (volume of your video, volume of the added sound) -----
function rvMix() {
  const rv = $("#camRevVid"), useS = !!(cam.sound && !cam.reply);
  const rm = mxGet(rv, useS || cam.vv !== 1);
  if (!rm) return;
  rm.setVols(cam.sv == null ? 1 : cam.sv, cam.vv == null ? 1 : cam.vv);
  rm.setSound(useS ? cam.sound.url : "");
}

// ----- Edit -----
let edDur = 0, edGen = 0;
const edFmt = (s) => Math.floor(Math.max(0, s) / 60) + ":" + String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0");
function edApply() {
  const rv = $("#camRevVid"), e = cam.ed;
  if (e.tr) rv.dataset.tr = e.tr.join(","); else rv.removeAttribute("data-tr");
  if (e.sp !== 1) rv.dataset.sp = e.sp; else rv.removeAttribute("data-sp");
  rv.defaultPlaybackRate = e.sp || 1; rv.playbackRate = e.sp || 1;
}
function edPaintUi() {
  const e = cam.ed, d = edDur || $("#camRevVid").duration || 0;
  const a = e.tr ? e.tr[0] : 0, b = e.tr ? e.tr[1] : d;
  if (d) { $("#edSel").style.left = (a / d) * 100 + "%"; $("#edSel").style.width = ((b - a) / d) * 100 + "%"; }
  $("#edT1").textContent = edFmt(a); $("#edT2").textContent = edFmt(b);
  $("#edLen").textContent = (Math.max(0, b - a) / (e.sp || 1)).toFixed(1) + "s";
  $$("#edSp button").forEach((x) => x.classList.toggle("on", +x.dataset.s === (e.sp || 1)));
  const vv = Math.round((cam.vv == null ? 1 : cam.vv) * 100), sv = Math.round((cam.sv == null ? 1 : cam.sv) * 100);
  $("#edVv").value = vv; $("#edVvN").textContent = vv + "%";
  $("#edSv").value = sv; $("#edSvN").textContent = sv + "%";
  const hasS = !!(cam.sound && !cam.reply);
  $("#edSvRow").classList.toggle("hidden", !hasS);
  $("#edSndT").textContent = hasS ? cam.sound.name || "Change sound" : "Add sound";
}
async function edThumbs(url) {
  const gen = ++edGen, box = $("#edTh");
  box.innerHTML = ""; edDur = 0;
  try {
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
    await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = rej; setTimeout(rej, 5000); });
    if (gen !== edGen) return;
    edDur = v.duration;
    const N = 8, cw = 64, ch = Math.round(64 * ((v.videoHeight / v.videoWidth) || 1.7));
    const cv = document.createElement("canvas"); cv.width = cw; cv.height = ch;
    const cx = cv.getContext("2d");
    for (let i = 0; i < N; i++) {
      if (gen !== edGen) return;
      v.currentTime = Math.min(v.duration - 0.05, (v.duration * (i + 0.5)) / N);
      await new Promise((r) => { v.onseeked = r; setTimeout(r, 1200); });
      cx.drawImage(v, 0, 0, cw, ch);
      const im = document.createElement("i");
      im.style.backgroundImage = "url(" + cv.toDataURL("image/jpeg", 0.5) + ")";
      box.appendChild(im);
    }
  } catch (err) {}
  if (gen === edGen) edPaintUi();
}
function edReset() {
  cam.ed = { tr: null, sp: 1, t: [] };
  const rv = $("#camRevVid");
  rv.removeAttribute("data-tr"); rv.removeAttribute("data-sp"); rv.defaultPlaybackRate = 1; rv.playbackRate = 1;
  rvTexts();
  edPaintUi();
  edThumbs(cam.url);
}
function edPack() {
  const e = cam.ed || {}, p = [], d = $("#camRevVid").duration;
  if (e.tr && isFinite(d) && !(e.tr[0] <= 0.05 && e.tr[1] >= d - 0.05)) p.push("tr=" + e.tr.map((x) => +x.toFixed(2)).join(","));
  if (e.sp && e.sp !== 1) p.push("sp=" + e.sp);
  if (e.t && e.t.length) p.push("tx=" + b64u(JSON.stringify(e.t.map((o) => [o.s, o.c.replace("#", ""), o.f, o.bg, o.a, +(+o.z).toFixed(1), Math.round(o.r || 0), +(+o.x).toFixed(3), +(+o.y).toFixed(3)]))));
  return p.join("&");
}
function edOpen() {
  $("#camReview").classList.add("editing");
  $("#edPan").classList.remove("hidden");
  edApply(); edPaintUi();
}
$("#edDone").onclick = () => { $("#camReview").classList.remove("editing"); $("#edPan").classList.add("hidden"); };
$("#edSp").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; cam.ed.sp = +b.dataset.s; edApply(); edPaintUi(); });
$("#edVv").addEventListener("input", (e) => { cam.vv = e.target.value / 100; $("#edVvN").textContent = e.target.value + "%"; rvMix(); });
$("#edSv").addEventListener("input", (e) => { cam.sv = e.target.value / 100; $("#edSvN").textContent = e.target.value + "%"; rvMix(); });
$("#edSnd").onclick = () => openSoundPicker("cam");
$("#sndPick").addEventListener("click", () => setTimeout(() => {
  if (!camEl.classList.contains("rv")) return;
  if (cam.sound && !cam.reply && cam.vv === 1) cam.vv = 0;   // an added sound replaces your own audio until you turn it back up
  rvMix(); edPaintUi();
}, 40));
(function () {   // drag the two ends of the timeline
  const tr = $("#edTr");
  let drag = null;
  tr.addEventListener("pointerdown", (ev) => {
    const h = ev.target.closest(".ed-hd");
    if (!h) return;
    drag = h.classList.contains("l") ? "l" : "r";
    try { tr.setPointerCapture(ev.pointerId); } catch (err) {}
    ev.preventDefault();
  });
  tr.addEventListener("pointermove", (ev) => {
    if (!drag) return;
    const rv = $("#camRevVid"), d = rv.duration;
    if (!isFinite(d)) return;
    const r = tr.getBoundingClientRect(), t = Math.min(d, Math.max(0, ((ev.clientX - r.left) / r.width) * d)), e = cam.ed;
    const a = e.tr ? e.tr[0] : 0, b = e.tr ? e.tr[1] : d, min = Math.min(1, d / 2);
    if (drag === "l") { e.tr = [Math.min(t, b - min), b]; rv.currentTime = e.tr[0]; }
    else { e.tr = [a, Math.max(t, a + min)]; rv.currentTime = Math.max(e.tr[0], e.tr[1] - 0.3); }
    edApply(); edPaintUi();
  });
  const end = () => { drag = null; };
  tr.addEventListener("pointerup", end); tr.addEventListener("pointercancel", end);
})();

// ----- Text on the video -----
let txDraft = null, txIdx = -1;
function rvLayer() {
  let l = $("#rvLayer");
  if (!l) { l = document.createElement("div"); l.id = "rvLayer"; l.className = "fx-layer edit"; $("#camReview").insertBefore(l, $("#rvTools")); }
  return l;
}
function rvTexts() { rvLayer().innerHTML = ((cam.ed && cam.ed.t) || []).map(txHTML).join(""); }
function txPaint() {
  const o = txDraft, ta = $("#txIn");
  ta.className = "tx-in f-" + TX_FONTS[o.f][0] + " bg" + o.bg + " a" + o.a;
  ta.style.setProperty("--c", o.c); ta.style.setProperty("--ct", txInk(o.c)); ta.style.setProperty("--z", o.z);
  ta.style.textAlign = ["left", "center", "right"][o.a];
  $$("#txFonts button").forEach((b) => b.classList.toggle("on", +b.dataset.i === o.f));
  $$("#txCols button").forEach((b) => b.classList.toggle("on", b.dataset.c === o.c));
  $("#txSz").value = o.z;
  $("#txBg").dataset.m = o.bg; $("#txAlign").dataset.m = o.a;
  ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 220) + "px";
}
$("#txFonts").innerHTML = TX_FONTS.map((f, i) => `<button type="button" data-i="${i}" class="f-${f[0]}">${f[1]}</button>`).join("");
$("#txCols").innerHTML = TX_COLORS.map((c) => `<button type="button" data-c="${c}" style="background:${c}" aria-label="Colour"></button>`).join("");
$("#txFonts").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { txDraft.f = +b.dataset.i; txPaint(); } });
$("#txCols").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { txDraft.c = b.dataset.c; txPaint(); } });
$("#txAlign").onclick = () => { txDraft.a = (txDraft.a + 1) % 3; txPaint(); };
$("#txBg").onclick = () => { txDraft.bg = (txDraft.bg + 1) % 3; txPaint(); };
$("#txSz").addEventListener("input", (e) => { txDraft.z = +e.target.value; txPaint(); });
$("#txIn").addEventListener("input", () => { txDraft.s = $("#txIn").value; txPaint(); });
function txOpen(i) {
  txIdx = i;
  txDraft = i >= 0 ? Object.assign({}, cam.ed.t[i]) : { s: "", c: "#ffffff", f: 0, bg: 0, a: 1, z: 7, r: 0, x: 0.5, y: 0.4 };
  if (i < 0 && cam.ed.t.length >= 6) return toast("That is the most text for one video.");
  $("#txIn").value = txDraft.s;
  $("#txDel").classList.toggle("hidden", i < 0);
  $("#txEd").classList.remove("hidden");
  txPaint();
  setTimeout(() => $("#txIn").focus(), 80);
}
function txClose() { $("#txIn").blur(); $("#txEd").classList.add("hidden"); }
$("#txDone").onclick = () => {
  const s = $("#txIn").value.trim();
  txDraft.s = s;
  if (txIdx >= 0) { if (!s) cam.ed.t.splice(txIdx, 1); else cam.ed.t[txIdx] = txDraft; }
  else if (s) cam.ed.t.push(txDraft);
  txClose(); rvTexts();
};
$("#txDel").onclick = () => { if (txIdx >= 0) cam.ed.t.splice(txIdx, 1); txClose(); rvTexts(); };
(function () {   // drag a text to move it, pinch it to make it bigger / turn it, tap it to change it
  const L = rvLayer(), ptr = new Map();
  let g = null;
  L.addEventListener("pointerdown", (e) => {
    const t = e.target.closest(".fxt");
    if (!t) return;
    const i = +t.dataset.i, o = cam.ed.t[i];
    if (!o) return;
    try { t.setPointerCapture(e.pointerId); } catch (err) {}
    ptr.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptr.size === 1) g = { i, el: t, sx: e.clientX, sy: e.clientY, moved: false, mode: "drag" };
    else if (g) {
      const [p1, p2] = [...ptr.values()];
      Object.assign(g, { mode: "pinch", moved: true, d0: Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1, a0: Math.atan2(p2.y - p1.y, p2.x - p1.x), z0: o.z, r0: o.r || 0 });
    }
  });
  L.addEventListener("pointermove", (e) => {
    if (ptr.has(e.pointerId)) ptr.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!g) return;
    const o = cam.ed.t[g.i];
    if (!o) return;
    if (g.mode === "pinch" && ptr.size >= 2) {
      const [p1, p2] = [...ptr.values()], d = Math.hypot(p2.x - p1.x, p2.y - p1.y), a = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      o.z = Math.min(18, Math.max(3, (g.z0 * d) / g.d0));
      o.r = g.r0 + ((a - g.a0) * 180) / Math.PI;
      g.el.style.setProperty("--z", o.z); g.el.style.setProperty("--r", o.r + "deg");
    } else if (ptr.size === 1) {
      if (Math.abs(e.clientX - g.sx) + Math.abs(e.clientY - g.sy) > 6) g.moved = true;
      if (!g.moved) return;
      const r = L.getBoundingClientRect();
      o.x = Math.min(0.97, Math.max(0.03, (e.clientX - r.left) / r.width));
      o.y = Math.min(0.97, Math.max(0.03, (e.clientY - r.top) / r.height));
      g.el.style.left = o.x * 100 + "%"; g.el.style.top = o.y * 100 + "%";
    }
  });
  const up = (e) => {
    ptr.delete(e.pointerId);
    if (!g) return;
    if (!ptr.size) { const tap = !g.moved; const i = g.i; g = null; if (tap) txOpen(i); }
    else if (ptr.size === 1) { const p = [...ptr.values()][0]; Object.assign(g, { mode: "drag", sx: p.x, sy: p.y, moved: true }); }
  };
  L.addEventListener("pointerup", up); L.addEventListener("pointercancel", up);
})();

// ----- search: a small sound button on the playing video; tap the video for full screen -----
const srIO = new IntersectionObserver((es) => es.forEach((en) => {
  const v = en.target;
  if (en.isIntersecting && en.intersectionRatio >= 0.6) { v.loop = true; v.muted = v.muted !== false; v.play().catch(() => {}); }
  else v.pause();
}), { threshold: [0, 0.6, 1] });
function srWatch() { $$("#srBody .sr-t.video video:not([data-ob])").forEach((v) => { v.dataset.ob = "1"; srIO.observe(v); }); }
new MutationObserver(() => { clearTimeout(srWatch.t); srWatch.t = setTimeout(srWatch, 250); }).observe(document.body, { childList: true, subtree: true });
document.addEventListener("click", (e) => {
  const b = e.target.closest(".sr-mute");
  if (!b) return;
  e.stopPropagation(); e.preventDefault();
  const v = b.parentElement.querySelector("video");
  if (!v) return;
  const wasMuted = v.muted;
  $$(".sr-t video").forEach((x) => { if (x !== v) { x.muted = true; const bb = x.parentElement.querySelector(".sr-mute"); if (bb) { bb.innerHTML = SPK_OFF; bb.classList.remove("on"); } } });
  v.muted = !wasMuted;
  b.innerHTML = wasMuted ? SPK_ON : SPK_OFF;
  b.classList.toggle("on", wasMuted);
}, true);

// the live camera shows the whole picture too (no zoomed-in look)
camVid.addEventListener("loadedmetadata", () => { camVid.style.objectFit = "cover"; });

$("#camRevVid").addEventListener("click", () => { const rv = $("#camRevVid"); if (rv.paused) { rv.muted = false; rv.play().catch(() => {}); } else if (rv.muted) rv.muted = false; });

// ---------- "what you are up to": a thought bubble over the profile photo ----------
function paintNote(id, text, mine) {
  const n = $("#" + id);
  if (!n) return;
  const t = String(text || "").trim();
  n.classList.toggle("hidden", !t && !mine);
  n.classList.toggle("empty", !t);
  const s = document.createElement("span");
  s.textContent = t || "+ What are you up to?";
  s.style.fontSize = (!t ? 13.5 : t.length <= 12 ? 19 : t.length <= 30 ? 15.5 : 13) + "px";
  n.replaceChildren(s);
}
$("#pNote").addEventListener("click", () => { openEdit(); setTimeout(() => { try { $("#editForm").status.focus(); } catch (e) {} }, 120); });

// =====================================================================
//  THEMES: Digital (the blue + purple one), Dark, Light. Pick in Settings > Appearance.
//  Dark / Light are made from your own style.css the first time you choose them (then kept on the phone).
// =====================================================================
function themeInject(css) {
  let s = $("#themeCss");
  if (!s) { s = document.createElement("style"); s.id = "themeCss"; document.head.appendChild(s); }
  s.textContent = css;
}
// Recolour only what style.css already paints, so no new blocks appear behind icons or rows.
function monoCss(mode) {
  const light = mode === "light", bg = light ? "#ffffff" : "#000000", fg = light ? "#000000" : "#ffffff", ln = light ? "#00000030" : "#ffffff40";
  const R = 'html[data-theme="' + mode + '"]';
  const skip = /#cam\b|\.cam\b|\.cam-|#camFx|#fxRow|\.fx|#stView|\.stv|\.lbx|\.vpprev|\.cropper|\.clip|\.rail|\.rv-|\.ed-|\.tx-|#splash|#saveLoad|\.tprev|\.pill|\.snd|\.info\b|\.fr\b|data-frame|\.cd-frames|\.creator|\.disc\b|\.clip-/;
  const scope = (s) => /^(html|:root)\b/.test(s) ? s.replace(/^(html|:root)/, R) : R + " " + s;
  function walk(rules) {
    let out = "";
    for (const r of rules) {
      if (r.type === 4) { const inner = walk(r.cssRules); if (inner) out += "@media " + r.conditionText + "{" + inner + "}"; continue; }
      if (r.type !== 1) continue;
      const sels = r.selectorText.split(/,(?![^(]*\))/).map((s) => s.trim()).filter((s) => !skip.test(s));
      if (!sels.length) continue;
      const st = r.style;
      const get = (p) => st.getPropertyValue(p).trim();
      const raw = get("background") || (get("background-color") + " " + get("background-image")).trim();
      const pseudo = sels.some((s) => /::?(before|after)/.test(s));
      let d = "";
      if (raw && !/^(none|transparent|0|inherit)( none)?$/.test(raw) && !(/url\(/.test(raw) && !/background_/.test(raw))) {
        const faint = /^rgba\([^)]*,\s*0?\.[0-4]\d*\)( none)?$/.test(raw);
        const dim = /^rgba\(\s*\d\s*,\s*\d\s*,\s*\d+\s*,/.test(raw);
        let v;
        if (faint) v = dim ? "" : "transparent";
        else if (!pseudo && (/^(#|rgb\()/.test(get("background-color")) || /linear-gradient\([^()]*(#|rgb\()|,\s*(#[0-9a-f]{3,6}|rgb\([^)]*\))( none)?\s*$/i.test(raw))) v = bg;   // pages with a solid base stay solid
        else if (/radial-gradient/.test(raw) && /transparent|,\s*0\)/.test(raw) && !/url\(/.test(raw)) v = "transparent";
        else if (/linear-gradient\((to bottom,|180deg,)?\s*(transparent|rgba\([^)]*,\s*0\))/.test(raw)) v = "linear-gradient(transparent," + bg + ")";
        else if (pseudo) v = /gradient/.test(raw) ? "transparent" : fg;
        else v = bg;
        if (v) d += "background:" + v + "!important;";
      }
      if (get("color")) d += "color:" + fg + "!important;";
      if (get("-webkit-text-fill-color")) d += "-webkit-text-fill-color:" + fg + "!important;";
      if (get("border-color") || /#|rgb|var\(/.test(get("border") + get("border-top") + get("border-bottom"))) {
        if (!/transparent/.test(get("border-color"))) d += "border-color:" + ln + "!important;";
      }
      if (get("box-shadow")) d += "box-shadow:none!important;";
      if (get("text-shadow")) d += "text-shadow:none!important;";
      if (d) out += sels.map(scope).join(",") + "{" + d + "}";
    }
    return out;
  }
  const sheet = [...document.styleSheets].find((s) => s.href && /style\.css/.test(s.href));
  let css = "";
  try { css = walk(sheet.cssRules); } catch (e) {}
  for (const s of document.styleSheets) {
    if (s.ownerNode && s.ownerNode.tagName === "STYLE" && !["themeCss", "looksCss", "fixCss"].includes(s.ownerNode.id)) try { css += walk(s.cssRules); } catch (e) {}
  }
  const on = R + ' body :is(.btn,.pbtn.main,.mk,.sbtn,.cx-up,.pl-go,#offRetry,.ch-yes,.rc-pill,.seg .on,.ssub .on,.cd-seg .on,.fs-tabs .on,.cpick .on,.cxf.on,#cFollow):not(#_):not(#_)';
  // anything sitting on a video or photo keeps white text and white icons
  const MEDIA = "#feed,#cam,#stView,#lightbox,.lbx,.vpprev,#cropper";
  const keep = R + " :is(" + MEDIA + ")";
  css += R + " #feed .tag{background:transparent!important}";
  css += keep + "{--white:#fff;--muted:#d8d8e4;color:#fff}" + keep + " :is(.info,.info *,.rail > button,.rail > button span){color:#fff;-webkit-text-fill-color:#fff}";
  return R + '{color-scheme:' + mode + ';--deep:' + bg + ';--navy:' + bg + ';--white:' + fg + ';--muted:' + fg + ';--glass:transparent;--line:' + ln + '}' +
    R + ' body{background:' + bg + '!important;color:' + fg + '!important}' + R + ' body::before,' + R + ' body::after{display:none!important}' + css +
    on + '{background:' + fg + '!important;color:' + bg + '!important;-webkit-text-fill-color:' + bg + '!important}' +
    on + ' *{background:transparent!important;color:' + bg + '!important;-webkit-text-fill-color:' + bg + '!important}' +
    R + ' svg.ic:not(:is(' + MEDIA + ') *),' + R + ' svg.x:not(:is(' + MEDIA + ') *){filter:grayscale(1)' + (light ? ' brightness(0)' : ' brightness(3)') + '}' +
    on + ' svg{filter:grayscale(1) brightness(' + (light ? '0) invert(1)' : '0)') + '!important}' +
    R + ' .fl,' + R + ' .bart,' + R + ' .ch-art{display:none!important}' +
    R + ' .ppage{background:' + bg + '!important}' +
    R + ' .pbanner{background-color:' + bg + '!important;-webkit-mask-image:linear-gradient(to bottom,#000 52%,rgba(0,0,0,.55) 78%,transparent 100%)!important;mask-image:linear-gradient(to bottom,#000 52%,rgba(0,0,0,.55) 78%,transparent 100%)!important}' +
    R + ' :is(.ptabs button.on,#nav button.on,.tabs button.on){background:transparent!important;border-bottom:3px solid ' + fg + '!important}' +
    R + ' :is(.cx-q-bar i,.dot,.nbdg):not(#_){background:' + fg + '!important;color:' + bg + '!important}' +
    R + ' .note::before,' + R + ' .note::after{background:' + bg + '!important;border:1px solid ' + fg + '!important}' +
    R + ' .note{border:1px solid ' + fg + '!important}' +
    R + ' .tgl.on{background:' + fg + '!important}' + R + ' .tgl.on::after,' + R + ' .tgl.on::before{background:' + bg + '!important}' +
    R + ' .tcard.on{border:3px solid ' + fg + '!important}' +
    R + ' .cx-up{border-radius:99px!important;padding:8px 14px!important}' +
    R + ' #connect{background:' + bg + '!important}' +
    R + ' .cx-deck svg,' + R + ' .cx-deck > * > img[src$=".png"]{filter:grayscale(1)}' +
    R + ' .note:not(#_){background:' + bg + '!important}' +
    on + ',' + R + ' #nav .mk:not(#_):not(#_){background:linear-gradient(95deg,#2563ff,#7c32f5)!important;border-color:transparent!important;color:#fff!important;-webkit-text-fill-color:#fff!important}' +
    on + ' *,' + R + ' #nav .mk:not(#_) *{color:#fff!important;-webkit-text-fill-color:#fff!important}' +
    on + ' svg,' + R + ' #nav .mk svg{filter:brightness(0) invert(1)!important}' +
    R + ' :is(.ptabs button.on,#nav button.on,.tabs button.on):not(#_){border-bottom:3px solid #6d3df5!important}' +
    R + ' #nav{border-top:2px solid transparent!important;border-image:linear-gradient(90deg,#2563ff,#7c32f5) 1!important}' +
    R + ' .statcard:not(#_):not(#_){border:1.5px solid #5b46f5!important}' +
    R + ' .statcard div+div::before{width:2px!important;background:linear-gradient(#2563ff,#9333ea)!important}' +
    R + ' :is(.note,.pbtn.line):not(#_):not(#_){border:1.5px solid #6d4bf5!important}' +
    R + ' .note:not(#_)::before,' + R + ' .note:not(#_)::after{border-color:#6d4bf5!important}' +
    R + ' .phead [class*="av"]:not(span):not(img):not(#_){border-color:#6d3df5!important}' +
    R + ' #connect :is(button,[class*="card"],.cx-q){border-color:#6d4bf580!important}' +
    R + ' .cx-q-bar i:not(#_){background:linear-gradient(90deg,#2563ff,#9333ea)!important}' +
    R + ' .cx-deck svg,' + R + ' .cx-deck > * > img[src$=".png"]{filter:none!important}';
}
function themeEnsure(mode) {
  if (mode === "digital") { const s = $("#themeCss"); if (s) s.textContent = ""; return; }
  const css = monoCss(mode);
  try { localStorage.setItem("mixo_tcss_" + mode, css); } catch (e) {}
  themeInject(css);
}
function themeSet(mode) {
  try { localStorage.setItem("mixo_theme", mode); } catch (e) {}
  document.documentElement.setAttribute("data-theme", mode);
  themeEnsure(mode);
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.content = mode === "light" ? "#ffffff" : mode === "dark" ? "#000000" : "#06123a";
}
themeSet(localStorage.getItem("mixo_theme") || "digital");
PG.appearance = () => {
  const cur = localStorage.getItem("mixo_theme") || "digital";
  const T = [["digital", "Digital", "Blue and purple glow"], ["dark", "Dark", "Black background, white text"], ["light", "Light", "White background, black text"]];
  sub("Appearance", `<div class="thm">${T.map((t) => `<button type="button" class="tcard${t[0] === cur ? " on" : ""}" data-t="${t[0]}"><span class="tprev t-${t[0]}"><i></i><i></i><i></i></span><b>${t[1]}</b><small>${t[2]}</small></button>`).join("")}</div>`, (b) => {
    b.onclick = (e) => {
      const c = e.target.closest(".tcard");
      if (!c) return;
      $$(".tcard", b).forEach((x) => x.classList.toggle("on", x === c));
      c.classList.add("busy");
      setTimeout(() => { themeSet(c.dataset.t); c.classList.remove("busy"); }, 30);
    };
  });
};

// ============ swipe between screens: everything follows your finger ============
(function pager() {
  const ORDER = ["home", "inbox", "explore", "connect", "profile"];
  let d = null, busy = false;
  const move = (els, x, t) => els.forEach((el) => { el.style.transition = t ? "transform .2s ease-out" : "none"; el.style.transform = x === null ? "" : "translateX(" + x + "px)"; });
  const sideScroll = (el, page) => { for (; el && el !== page; el = el.parentElement) if (el.scrollWidth > el.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true; return false; };
  document.addEventListener("touchstart", (e) => {
    d = null;
    if (busy || e.touches.length !== 1) return;
    const page = e.target.closest(".page.on");
    if (!page || page.id === "home" || !ORDER.includes(page.id) || e.target.closest("input,textarea,.swr,.cx-deck") || sideScroll(e.target, page)) return;
    d = { page, x: e.touches[0].clientX, y: e.touches[0].clientY, at: Date.now(), on: false, dx: 0 };
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (!d) return;
    const dx = e.touches[0].clientX - d.x, dy = e.touches[0].clientY - d.y;
    if (!d.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { d = null; return; }
      if (Math.abs(dx) < 12) return;
      d.on = true; d.dir = dx < 0 ? 1 : -1;
      const bar = d.page.querySelector("#pTabs,.seg,.tabs"), tabs = bar ? [...bar.querySelectorAll("button")] : [];
      const tab = tabs[tabs.findIndex((b) => b.classList.contains("on")) + d.dir];
      if (tab) {                       // next tab on the same screen
        d.tab = tab; d.els = [];
        for (let n = bar.nextElementSibling; n; n = n.nextElementSibling) if (n.id !== "arcBtn") d.els.push(n);
      } else {                         // no more tabs: stay on this screen (use the bottom bar)
        d = null; return;
      }
    }
    e.preventDefault();
    d.dx = dx * d.dir > 0 ? 0 : dx;
    const w = innerWidth, edge = !d.tab && !d.next;
    move(d.els, edge ? d.dx * 0.2 : d.dx);
    if (d.next) move([d.next], d.dx + d.dir * w);
  }, { passive: false });
  const end = (e) => {
    const g = d; d = null;
    if (!g || !g.on) return;
    busy = true;
    const w = innerWidth, fast = Math.abs(g.dx) > 40 && Date.now() - g.at < 250;
    const ok = e.type === "touchend" && (g.tab || g.next) && (Math.abs(g.dx) > w * 0.3 || fast);
    move(g.els, ok ? -g.dir * w : 0, true);
    if (g.next) move([g.next], ok ? 0 : g.dir * w, true);
    setTimeout(() => {
      move(g.els, null);
      if (g.next) { move([g.next], null); g.next.classList.remove("on"); ["position", "left", "top", "width", "height", "margin"].forEach((k) => (g.next.style[k] = "")); }
      if (ok && g.next) go(g.next.id);
      if (ok && g.tab) { g.tab.click(); move(g.els, g.dir * w); void document.body.offsetWidth; move(g.els, 0, true); setTimeout(() => move(g.els, null), 220); }
      busy = false;
    }, 210);
  };
  document.addEventListener("touchend", end, { passive: true });
  document.addEventListener("touchcancel", end, { passive: true });
})();

// camera: the record circle is only hidden while the filter circles are really showing
(function camButtonFix() {
  const strip = $("#camFx");
  const css = document.createElement("style");
  css.textContent = "#camFx .fx-row button.cur{opacity:1!important}";
  document.head.appendChild(css);
  const sync = () => {
    const open = !strip.classList.contains("hidden") && !camEl.classList.contains("rv") && !camEl.classList.contains("hidden");
    if (camEl.classList.contains("fxon") !== open) camEl.classList.toggle("fxon", open);
  };
  const watch = new MutationObserver(sync);
  watch.observe(strip, { attributes: true, attributeFilter: ["class"] });
  watch.observe(camEl, { attributes: true, attributeFilter: ["class"] });
  sync();
})();

// status bubble beside the photo, flag, footprints, see-through Create menu
(function looks() {
  const css = document.createElement("style");
  css.id = "looksCss";
  css.textContent = `
.note{left:calc(50% + 30px)!important;top:6px!important;transform:translateY(-70%)!important;max-width:calc(50% - 38px)!important;width:max-content!important;border-radius:18px!important;padding:8px 13px!important;animation:noteFloat 3.2s ease-in-out infinite!important}
.note::before{left:6px!important;bottom:-9px!important}
.note::after{left:-2px!important;bottom:-18px!important}
@keyframes noteFloat{0%,100%{translate:0 0}50%{translate:0 -6px}}
.flagbox{display:inline-flex!important;align-items:center;justify-content:center;width:46px;height:30px;border-radius:8px;border:1.5px solid #6d4bf5;font-size:25px;line-height:1;font-family:"Apple Color Emoji","Noto Color Emoji",sans-serif}
html body #profile #pbViews svg.x.feet{width:24px;height:24px;filter:none!important}
html[data-theme] body #sheet#sheet{background:linear-gradient(transparent,rgba(0,0,0,.92) 22%,#000)!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}
html[data-theme] body #sheet#sheet .panel{background:transparent!important;border:0!important;box-shadow:none!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}
html[data-theme] body #sheet#sheet .panel :is(h3,button){color:#fff!important;-webkit-text-fill-color:#fff!important}
html[data-theme] body #sheet#sheet .panel button{background:rgba(255,255,255,.08)!important;border:1px solid #6d4bf566!important}
html[data-theme] body #sheet#sheet .panel button svg{filter:brightness(0) invert(1)!important}
html[data-theme="light"] body #sheet#sheet{background:linear-gradient(transparent,rgba(255,255,255,.94) 22%,#fff)!important}
html[data-theme="light"] body #sheet#sheet .panel :is(h3,button){color:#000!important;-webkit-text-fill-color:#000!important}
html[data-theme="light"] body #sheet#sheet .panel button{background:rgba(255,255,255,.7)!important}
html[data-theme="light"] body #sheet#sheet .panel button svg{filter:brightness(0)!important}
.loc:has(.flagbox)::after{display:none}
html:is([data-theme="dark"],[data-theme="light"]) body .tgl.tgl.tgl::after{content:""!important;background:#fff!important;box-shadow:0 0 0 1px #0004!important}
html:is([data-theme="dark"],[data-theme="light"]) body .tgl.tgl.tgl:not(.on){background:#77778a!important}
html:is([data-theme="dark"],[data-theme="light"]) body .tgl.tgl.tgl.on{background:linear-gradient(90deg,#2563ff,#7c32f5)!important}
html:is([data-theme="dark"],[data-theme="light"]) body #settingsPg#settingsPg .srow{border-color:#6d4bf5!important}
html:is([data-theme="dark"],[data-theme="light"]) body #settingsPg#settingsPg .srow svg.ic,html:is([data-theme="dark"],[data-theme="light"]) body #setSub#setSub :is(.ncard,.scard) svg:is(.ic,.x){filter:none!important;color:#6d4bf5!important}
html:is([data-theme="dark"],[data-theme="light"]) body #setSub#setSub :is(.ncard,.scard){border-color:#6d4bf5!important}
html:is([data-theme="dark"],[data-theme="light"]) body .sheet:not(#sheet) .panel.panel:not(#_):not(#_){border:1.5px solid #6d4bf5!important;border-radius:28px!important;background:linear-gradient(180deg,rgba(37,99,255,.2),rgba(124,50,245,.07)),var(--navy)!important;box-shadow:0 0 24px rgba(109,75,245,.45)!important}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans .pl-card{border:1.5px solid #6d4bf5!important;transform:none}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans .pl-card.on{background:linear-gradient(95deg,#2563ff,#7c32f5)!important;border:3px solid #a98bff!important;box-shadow:0 0 22px rgba(109,75,245,.7)!important;transform:scale(1.03)}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans .pl-card.on :is(b,small){color:#fff!important;-webkit-text-fill-color:#fff!important}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans .pl-card.on .pl-tick{display:grid!important;place-items:center;opacity:1!important;width:26px!important;height:26px!important;top:-10px!important;left:-6px!important;overflow:visible;border-radius:50%;background:#fff!important}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans .pl-card .pl-tick svg{filter:none!important;color:#5b2ee8!important;width:16px;height:16px}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans .pl-card>svg.pl-ic{filter:none!important;stroke:#6d4bf5!important}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans .pl-card.on>svg.pl-ic{stroke:#fff!important}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans :is(.pl-feat,.pl-grid div){border:1px solid #6d4bf5!important}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans :is(.pl-grid,.pl-list) svg{filter:none!important;color:#6d4bf5!important}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans .pl-badge{background:linear-gradient(90deg,#2563ff,#7c32f5)!important;color:#fff!important;-webkit-text-fill-color:#fff!important}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans .pl-go{background:linear-gradient(95deg,#2563ff,#7c32f5)!important;color:#fff!important;-webkit-text-fill-color:#fff!important}
html:is([data-theme="dark"],[data-theme="light"]) body .sheet:not(#sheet) .panel.panel:not(#_) > button:not(#_){border:1.5px solid #6d4bf5!important}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans .pl-copy h2 em{background:linear-gradient(90deg,#2563ff,#7c32f5)!important;-webkit-background-clip:text!important;background-clip:text!important;color:transparent!important;-webkit-text-fill-color:transparent!important}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans .pl-tag{background:linear-gradient(95deg,#2563ff,#7c32f5)!important;color:#fff!important;-webkit-text-fill-color:#fff!important}
html:is([data-theme="dark"],[data-theme="light"]) body #plans#plans .pl-tag svg{filter:brightness(0) invert(1)!important}`;
  document.head.appendChild(css);
})();
// ============ FIXES ============
{
const st = document.createElement("style"); st.id = "fixCss";
const T = 'html:is([data-theme="dark"],[data-theme="light"])';
st.textContent = `
.clip .clip-search,.clip .clip-live{display:none!important}
.htop{position:absolute;right:60px;top:calc(var(--top) + 14px);z-index:9;display:flex;gap:8px}
#home .stbar{right:156px}
.htop svg{width:24px;height:24px}
.htop button{width:40px;height:40px;border-radius:50%;border:0;background:rgba(3,8,38,.6);color:#fff;display:grid;place-items:center;font-size:10px;font-weight:800}
.htop .ic{width:22px;height:22px;stroke:#fff;fill:none;stroke-width:2}
${T} body :is(.sheet,.lim,.vcs,.rcs):not(#_){background:rgba(0,0,0,.55)!important}
${T} body .cbox h3 .gr:not(#_){background:none!important;color:inherit!important;-webkit-text-fill-color:currentColor!important}
${T} body .cbox .dbar i:not(#_){background:#7a4bff!important}
body #cardSheet :is(.cd-tabs,.cd-ints,.cd-frames,.cd-seg,.cpick) .on:not(#_),body #countryPick .on:not(#_){outline:3px solid #7a4bff!important;outline-offset:-3px}
body #cardSheet :is(.cd-tabs,.cd-ints,.cd-frames,.cd-seg,.cpick) .on:not(#_)::after,body #countryPick .on:not(#_)::after{content:" ✓";font-weight:800}
body .phead .loc{position:absolute;top:30px;right:calc(50% + 34px);left:auto;width:auto;margin:0;z-index:4}
body .phead .loc::after{content:none}
body #inbox .seg button.on:not(#_),body #srTabs button.on:not(#_){border:2px solid #7a4bff!important;border-bottom-width:5px!important;border-radius:14px}
body #inList .swr:has(.pinmk) .irow:not(#_){border-top:4px solid #7a4bff!important}
body #inList .sw-acts:not(#_){gap:0!important;padding:0!important}
body #inList .sw-acts button:not(#_){background:transparent!important;border:0!important;border-radius:0!important;color:inherit!important;position:relative}
body #inList .sw-acts span:not(#_){display:none}
body #inList .sw-acts .ic:not(#_){width:26px;height:26px}
body #inList .sw-del:not(#_)::before{content:"";position:absolute;left:0;top:28%;bottom:28%;width:1px;background:#8886}
body .phead .bio:not(:empty){width:fit-content;max-width:min(32ch,100%);margin:12px auto 0;padding:8px 16px;border:1.5px solid #7a4bff80;border-radius:18px;overflow-wrap:anywhere}
:is(#exGrid,#pGrid,#cGrid) .pc-u{display:none}
.cd-ban{width:100%;height:90px;border-radius:16px;border:2px dashed #7a4bff;background:center/cover;color:inherit;font-weight:700;margin-bottom:8px;text-shadow:0 1px 4px #000}
`;
document.head.appendChild(st);

// None / country: react on the first touch (the keyboard no longer moves the button away)
$("#countryPick").addEventListener("pointerdown", (e) => { const b = e.target.closest("button"); if (b && !b.disabled) { e.preventDefault(); b.click(); } });

// bio size follows its length
["#pBio", "#cBio"].forEach((q) => {
  const el = $(q), fit = () => { const n = el.textContent.length; el.style.fontSize = (n <= 20 ? 19 : n <= 60 ? 16 : 14) + "px"; };
  new MutationObserver(fit).observe(el, { childList: true, subtree: true }); fit();
});

// tap a picture: full screen
document.addEventListener("click", (e) => {
  const im = e.target.closest && e.target.closest(".pc-img");
  if (!im) return;
  e.stopPropagation();
  $("#lbVid").classList.add("hidden"); $("#lbImg").classList.remove("hidden");
  $("#lbImg").src = im.src; $("#lightbox").classList.remove("hidden");
}, true);

// card banner: dark picture = white text, light picture = black text
const paint = (el, u) => { if (el && el.dataset.ban !== (u || "")) el.dataset.ban = u || ""; };
window.mixoTone = null;
const tone = window.mixoTone = (el) => {
  const u = el.dataset.ban;
  if (!u) { el.classList.remove("has-ban"); el.style.removeProperty("background"); return; }
  const put = (light) => {
    if (el.dataset.ban !== u) return;
    const v = light ? "rgba(255,255,255,.5)" : "rgba(0,0,0,.5)";
    el.classList.add("has-ban");
    el.style.setProperty("--bt", light ? "#000" : "#fff"); el.style.setProperty("--sh", light ? "#fff" : "#000");
    el.style.setProperty("background", `linear-gradient(${v},${v}),url("${u}") center / cover`, "important");
  };
  const im = new Image(); im.crossOrigin = "anonymous";
  im.onload = () => {
    const c = document.createElement("canvas"); c.width = c.height = 16;
    const x = c.getContext("2d"); x.drawImage(im, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data; let l = 0;
    for (let i = 0; i < d.length; i += 4) l += d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11;
    put(l / 256 > 140);
  };
  im.onerror = () => put(false);
  im.src = u + (u.includes("?") ? "&" : "?") + "cors=1";
};
const _card = personCard;
personCard = (m, i) => m.bn ? _card(m, i).replace("<article ", `<article data-ban="${esc(m.bn)}" `) : _card(m, i);
const _pd = pdOpen;
pdOpen = (m) => { _pd(m); if (m) paint(pdEnsure().querySelector(".pd-panel"), m.bn); };

const pick = document.createElement("button"), file = document.createElement("input");
pick.type = "button"; pick.className = "cd-ban"; file.type = "file"; file.accept = "image/*"; file.hidden = true;
$('#cardForm [data-p="p"]').prepend(pick, file);
const show = (u) => { paint(pick, u); pick.textContent = u ? "Change banner" : "+ Add card banner"; };
$("#cxRing").addEventListener("click", () => show(cardOf(MIXO.profile).banner));
pick.onclick = () => file.click();
file.onchange = async () => {
  const f = file.files[0]; file.value = "";
  if (!f) return;
  pick.textContent = "Uploading..."; $("#cdSave").disabled = true;
  try {
    const path = MIXO.user.id + "/card-banner-" + Date.now() + ".jpg";
    const up = await sb.storage.from("avatars").upload(path, await compressImage(f, 1080, 0.82), { contentType: "image/jpeg" });
    if (up.error) throw up.error;
    CD.banner = sb.storage.from("avatars").getPublicUrl(path).data.publicUrl;
    show(CD.banner);
  } catch (err) { show(""); $("#cdMsg").textContent = niceError(err.message); }
  $("#cdSave").disabled = false;
};
}

// ============ FIXES 2 ============
{
const st = document.querySelector("#fixCss");
const T = 'html:is([data-theme="dark"],[data-theme="light"])';
let css = `
${T} body #chatBody .bw .bub:not(.image):not(#_){border:1px solid #8886!important}
body .loc .flagbox:not(#_){border:0!important;background:none!important;box-shadow:none!important;padding:0!important}
body .has-ban :is(.pc-name,.pc-name span,.pc-intro,.pd-bio,.pd-hero *,.more-b):not(#_){color:var(--bt)!important;-webkit-text-fill-color:var(--bt)!important;text-shadow:0 0 6px var(--sh)!important}
body .has-ban .pd-bio:not(#_){background:transparent!important}
.more-b{background:none;border:0;padding:0 0 0 6px;font:inherit;font-weight:800;text-decoration:underline;color:#8a5bff}
body #actSheet .panel:not(#_){max-width:344px;margin-inline:auto;padding:16px}
body #actSheet .opt:not(#_){height:54px;min-height:54px;font-size:16.5px;margin-top:10px;padding-block:0}
#signup select,#signup input[type=date]{width:100%;min-height:50px;border-radius:18px;border:2px solid #8886;background:transparent;color:inherit;font:inherit;padding:0 18px;-webkit-appearance:none;appearance:none}
.mature{display:flex;gap:10px;align-items:center;padding:12px 4px;font-weight:700}
.mature input{width:20px;height:20px;flex:none}
`;
st.textContent += css;

// no photo yet: a faceless person instead of a letter
const FACE = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#c9ccd3"/><circle cx="50" cy="40" r="20" fill="#fff"/><path d="M14 100c2-26 17-36 36-36s34 10 36 36z" fill="#fff"/></svg>');
const AV = ".pav,.iav,.lav,.pc-av,.av,.cx-av,.sa,.stv-av,.lv-av,.sav";
const cdIn = $("#cdIntro"); cdIn.removeAttribute("maxlength");
const open = new Set();
const clamp = (el) => {
  if (el.querySelector(".more-b")) return;
  const full = el.textContent.trim().replace(/^“|”$/g, "");
  if (full.length <= 100) return;
  const b = document.createElement("button"); b.type = "button"; b.className = "more-b";
  const show = () => { const o = open.has(full); el.textContent = o ? full : Array.from(full).slice(0, 100).join("") + "…"; b.textContent = o ? "less" : "more"; el.append(b); };
  b.addEventListener("click", (e) => { e.stopPropagation(); open.has(full) ? open.delete(full) : open.add(full); show(); });
  show();
};
const seen = new WeakMap();
const sweep = () => {
  $$(AV).forEach((el) => { if (!el.children.length && el.textContent.trim().length === 1) el.innerHTML = `<img src="${FACE}" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover">`; });
  $$(".pc-intro,.pd-bio,#clIntro").forEach(clamp);
  $$("[data-ban]").forEach((el) => { if (seen.get(el) !== el.dataset.ban) { seen.set(el, el.dataset.ban); window.mixoTone(el); } });
};
let wait = 0;
new MutationObserver(() => { if (!wait) wait = requestAnimationFrame(() => { wait = 0; sweep(); }); }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-ban"] });
sweep();
}

// ============ FIXES 3 ============
{
document.querySelector("#fixCss").textContent += `
body .pd-panel:not(#_){height:100%;max-height:100%;border:0!important;border-radius:0!important;background-repeat:no-repeat!important;padding-top:env(safe-area-inset-top)}
body #cardSheet .panel:not(#_){overflow-x:hidden;overscroll-behavior:contain;touch-action:pan-y}
body #cardSheet .cd-frames:not(#_){display:flex;gap:12px;overflow-x:auto;overflow-y:hidden;overscroll-behavior:contain;touch-action:pan-x;scroll-snap-type:x proximity;padding:8px 4px}
body #cardSheet .cd-frames>*:not(#_){flex:0 0 88px;scroll-snap-align:start;touch-action:pan-x}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chips button,.dob-btn,.dob-done{min-height:46px;padding:0 16px;border-radius:23px;border:2px solid #8886;background:transparent;color:inherit;font:inherit;font-weight:700}
body .chips button.on:not(#_),body .dob-done:not(#_){border-color:#7a4bff!important;background:linear-gradient(90deg,#2a62ff,#7a35f5)!important;color:#fff!important}
.dob-btn{width:100%;min-height:52px}
.dob-sheet{position:fixed;inset:0;z-index:10000;display:flex;align-items:flex-end;background:rgba(0,0,0,.6)}
.dob-box{width:100%;padding:20px 16px calc(20px + env(safe-area-inset-bottom));border-radius:28px 28px 0 0;border:2px solid #7a4bff;background:#0a0f2c;color:#fff;text-align:center}
html[data-theme="dark"] .dob-box{background:#000}
html[data-theme="light"] .dob-box{background:#fff;color:#000}
.dob-cols{display:grid;grid-template-columns:1fr 1.4fr 1.2fr;gap:8px;margin:14px 0}
.dob-cols>div{height:220px;overflow-y:auto;overscroll-behavior:contain}
.dob-cols button{display:block;width:100%;height:44px;border:0;border-radius:14px;background:transparent;color:inherit;font:inherit}
body .dob-cols button.on:not(#_){background:#7a4bff!important;color:#fff!important}
.dob-done{width:100%}
`;
const form = $("#signup"), dob = form.elements.dob, gen = form.elements.gender;
const make = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text !== undefined) e.textContent = text; if (tag === "button") e.type = "button"; return e; };

const chips = make("div", "chips");
[...gen.options].slice(1).forEach((o) => {
  const b = make("button", "", o.text);
  b.onclick = () => { gen.value = o.text; [...chips.children].forEach((x) => x.classList.toggle("on", x === b)); };
  chips.append(b);
});
gen.style.display = "none"; gen.after(chips);

const open = make("button", "dob-btn", "Choose your birthday");
dob.type = "hidden"; dob.after(open);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
open.onclick = () => {
  const now = new Date().getFullYear();
  let [y, m, d] = (dob.value || "2000-01-01").split("-").map(Number);
  const sheet = make("div", "dob-sheet"), box = make("div", "dob-box"), cols = make("div", "dob-cols"), done = make("button", "dob-done", "Done");
  const col = (items, cur, pick) => {
    const c = make("div", "");
    items.forEach(([v, t]) => {
      const b = make("button", v === cur ? "on" : "", t);
      b.onclick = () => { pick(v); [...c.children].forEach((x) => x.classList.toggle("on", x === b)); };
      c.append(b);
    });
    cols.append(c);
  };
  col(Array.from({ length: 31 }, (_, i) => [i + 1, i + 1]), d, (v) => (d = v));
  col(MONTHS.map((t, i) => [i + 1, t]), m, (v) => (m = v));
  col(Array.from({ length: 100 }, (_, i) => [now - i, now - i]), y, (v) => (y = v));
  done.onclick = () => {
    d = Math.min(d, new Date(y, m, 0).getDate());
    dob.value = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    open.textContent = `${d} ${MONTHS[m - 1]} ${y}`;
    sheet.remove();
  };
  sheet.onclick = (e) => { if (e.target === sheet) sheet.remove(); };
  box.append(make("b", "", "Date of birth"), cols, done); sheet.append(box); document.body.append(sheet);
  [...cols.children].forEach((c) => { const on = c.querySelector(".on"); if (on) c.scrollTop = on.offsetTop - c.offsetTop - 88; });
};
}