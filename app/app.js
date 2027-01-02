import ICONS from "./icons.js";

const PORTFOLIO = "https://firestore.googleapis.com/v1/projects/kairos-portfolio/databases/(default)/documents/portfolio/main";
const FIREBASE = "https://www.gstatic.com/firebasejs/13.2.0/";
const INSIDE_CLAUDE = Boolean(window.claude) || /claude/.test(location.hostname);
const VERSION = 16;
const PAGE = 24;
const MAX_DAYS = 7;   // jobs posted longer ago than this are hidden, unless you applied

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const icon = name => {
  const ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
  s.setAttribute("viewBox", "0 -960 960 960"); s.setAttribute("class", "i"); s.setAttribute("aria-hidden", "true");
  p.setAttribute("d", ICONS[name]); s.append(p);
  return s;
};
const button = (cls, text, name, onclick) => {
  const b = el("button", cls); b.type = "button";
  if (name) b.append(icon(name));
  b.append(text); b.onclick = onclick;
  return b;
};
const link = (cls, text, name, href) => {
  const a = el("a", cls); a.href = href; a.target = "_blank"; a.rel = "noopener";
  if (name) a.append(icon(name));
  a.append(text);
  return a;
};
const saved = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("radar-" + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("radar-" + k, JSON.stringify(v)); } catch { /* private mode */ } }
};
const toast = text => {
  $("toast").textContent = text; $("toast").hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { $("toast").hidden = true; }, 3600);
};
const safe = url => /^https:\/\//.test(url || "");
const place = j => (j.place || "").replace(/, Canada$/, "");
const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const nice = s => { const d = new Date(s + "T12:00"); return isNaN(d) ? "" : d.toLocaleDateString([], { month: "short", day: "numeric" }); };

let all = [], jobs = [], info = {}, extra = { skills: [], projects: {} }, shown = PAGE;
let folio = saved.get("folio", null) || { open: true, groups: [], strong: [], projects: [], experience: [], education: [], certificates: [] };
let marks = INSIDE_CLAUDE ? {} : saved.get("marks", {});
let on = saved.get("filters", {}), sort = saved.get("sort", "Newest");
let db = null, desk = null, cloud = null, installer = null, seen = saved.get("seen", null);

/* ---------- portfolio ---------- */
const unwrap = v => {
  if (v.mapValue) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, unwrap(x)]));
  if (v.arrayValue) return (v.arrayValue.values || []).map(unwrap);
  if ("integerValue" in v) return Number(v.integerValue);
  return Object.values(v)[0];
};
const list = v => Array.isArray(v) ? v : [];
function fromPortfolio(d, time) {
  return {
    open: d.status?.open !== false, saved: time, place: d.location || "Windsor, ON",
    groups: list(d.skills).map(g => ({ group: g.group, items: list(g.items) })), strong: list(d.strong),
    projects: list(d.projects).filter(p => p.shown !== false).map(p => ({ title: p.title, date: p.date, stack: list(p.stack), bullets: list(p.bullets), metrics: list(p.metrics) })),
    experience: list(d.experience), education: list(d.education),
    certificates: list(d.certificates).filter(c => c.shown !== false)
  };
}
function fromCopy(d) {
  return {
    open: d.open !== false, saved: d.saved, place: d.location || "Windsor, ON", changes: d.changes,
    groups: list(d.groups).length ? d.groups : [{ group: "Skills", items: list(d.skills) }], strong: list(d.strong),
    projects: list(d.projects).filter(p => p.shown), experience: list(d.experience), education: [], certificates: []
  };
}
async function loadPortfolio() {
  const r = await fetch(PORTFOLIO, { cache: "no-store" });
  if (!r.ok) throw new Error(r.status);
  const d = await r.json();
  folio = fromPortfolio(unwrap({ mapValue: { fields: d.fields } }), d.updateTime);
  saved.set("folio", folio);
}

/* ---------- matching ---------- */
const SAME = { "c++": ["c/c++"], "c": ["c/c++"], "git": ["github"], "unix": ["linux"], "html": ["html/css"], "css": ["html/css"], "machine learning": ["scikit-learn", "pytorch", "tensorflow"], "microsoft office": ["excel"] };
let mySkills = new Set(), myStrong = new Set();
const knows = s => { const k = s.toLowerCase(); return mySkills.has(k) || (SAME[k] || []).some(x => mySkills.has(x)); };
const strongIn = s => { const k = s.toLowerCase(); return myStrong.has(k) || (SAME[k] || []).some(x => myStrong.has(x)); };
function matchAll() {
  mySkills = new Set([...folio.groups.flatMap(g => g.items), ...extra.skills].map(s => s.toLowerCase()));
  myStrong = new Set(folio.strong.map(s => s.toLowerCase()));
  for (const j of jobs) {
    const wanted = j.skills || [...list(j.have), ...list(j.missing)], had = new Set(list(j.have));
    j.yes = wanted.filter(s => had.has(s) || knows(s)); j.no = wanted.filter(s => !j.yes.includes(s));
    j.fit = wanted.length ? Math.round(100 * j.yes.length / wanted.length) : null;
    j.score = wanted.length ? j.yes.length / wanted.length * Math.min(1, .55 + wanted.length * .09) + .04 * j.yes.filter(strongIn).length : 0;
    j.status = INSIDE_CLAUDE ? (j.status || "") : (marks[j.id] || "");
    j.season = seasonOf(j.start);
  }
}

/* ---------- filters: built from whatever the jobs contain ---------- */
const GROUPS = [
  ["type", "Job type", ["Co-op/Internship", "Entry-level"]],
  ["hours", "Hours", ["Full-time", "Part-time"]],
  ["mode", "Where", ["Remote", "Hybrid", "On-site"]],
  ["field", "Field", []],
  ["season", "Starts", []],
  ["status", "Progress", ["Applied", "Not for me"]]
];
const search = j => [j.title, j.company, j.place, j.type, j.hours, j.mode, j.field, j.start, ...j.yes, ...j.no].join(" ").toLowerCase();
const passes = (j, skip) => GROUPS.every(([k]) => k === skip || !on[k] || j[k] === on[k]) && (on.status || skip === "status" || j.status !== "Not for me");
function valuesOf(key, base) {
  const extraValues = [...new Set(jobs.map(j => j[key]).filter(Boolean))].filter(v => !base.includes(v));
  extraValues.sort(key === "season" ? (a, b) => soonest(a) - soonest(b) : undefined);
  return [...base, ...extraValues];
}
/* Starts: grouped by season with no year, plus the jobs that don't say, so the filter stays broad */
const SEASON_OF = { winter: "Winter", spring: "Spring", summer: "Summer", fall: "Fall", autumn: "Fall" };
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
function seasonOf(start) {
  const word = String(start || "").trim().split(/\s+/)[0].toLowerCase();
  if (SEASON_OF[word]) return SEASON_OF[word];
  const m = MONTH_NAMES.findIndex(n => n.startsWith(word.slice(0, 3)) && word.length >= 3);
  return m < 0 ? "Not stated" : m < 4 ? "Winter" : m < 8 ? "Summer" : "Fall";
}
// The season that comes round first is listed first. "Not stated" always goes last.
const soonest = s => s === "Not stated" ? 99 : (({ Winter: 0, Spring: 3, Summer: 4, Fall: 8 }[s] - new Date().getMonth() + 12) % 12);

function drawFilters() {
  const box = $("filters"); box.replaceChildren();
  for (const [key, label, base] of GROUPS) {
    const values = valuesOf(key, base);
    if (!values.length) { delete on[key]; continue; }
    if (on[key] && !values.includes(on[key])) delete on[key];
    const row = el("div", "filter-row"), chips = el("div", "filters");
    chips.setAttribute("role", "group"); chips.setAttribute("aria-label", label);
    for (const v of values) {
      const n = jobs.filter(j => j[key] === v && passes(j, key)).length;
      const b = button("filter", v, null, () => {
        const x = chips.scrollLeft; on[key] = on[key] === v ? undefined : v; saved.set("filters", on); shown = PAGE; drawJobs();
        const again = document.querySelector(`[data-chip="${CSS.escape(key + v)}"]`); if (again) { again.parentElement.scrollLeft = x; again.focus({ preventScroll: true }); }
      });
      b.dataset.chip = key + v; b.append(el("i", "", String(n))); b.setAttribute("aria-pressed", on[key] === v);
      chips.append(b);
    }
    row.append(el("span", "eyebrow", label), chips); box.append(row);
  }
  $("clear").hidden = !Object.values(on).some(Boolean) && !$("q").value;
  const s = $("sort"); s.replaceChildren(...["Newest", "Best match"].map(v => {
    const b = button("filter", v, null, () => { sort = v; saved.set("sort", v); drawJobs(); }); b.setAttribute("aria-pressed", sort === v); return b;
  }));
}

function visible() {
  const words = $("q").value.toLowerCase().split(/\s+/).filter(Boolean);
  const r = jobs.filter(j => passes(j) && words.every(w => search(j).includes(w)));
  const newest = (a, b) => (b.found || "").localeCompare(a.found || "") || (b.posted || "").localeCompare(a.posted || "");
  return r.sort(sort === "Newest" ? newest : (a, b) => b.score - a.score || newest(a, b));
}

/* ---------- drawing ---------- */
function card(j) {
  const a = el("article", "project"); a.id = "job-" + j.id;
  const top = el("div", "p-top"); top.append(el("span", "p-cats", [j.type, j.field].filter(Boolean).join(" · ")), el("span", "p-date", nice(j.posted || (j.found || "").slice(0, 10))));
  const org = el("p"); org.append(el("span", "org", j.company), place(j) ? " · " + place(j) : "");
  a.append(top, el("h3", "", j.title), org);
  const facts = el("div", "metrics"), fact = (b, t) => { const m = el("span", "metric"); m.append(el("b", "", b), t); facts.append(m); };
  if (j.fit != null) fact(j.fit + "%", " skill match");
  if (j.start) fact(j.start, " start");
  if (j.deadline) fact("Apply by", " " + nice(j.deadline));
  fact(j.hours || "Hours", j.hours ? "" : " not stated"); fact(j.mode || "Work mode", j.mode ? "" : " not stated");
  facts.style.marginTop = 0; a.append(facts);
  const chips = (title, items, cls) => { if (!items.length) return; const w = el("div"), s = el("div", "stack"); items.forEach(x => s.append(el("span", cls(x), x))); w.append(el("p", "label", title), s); a.append(w); };
  chips("You have", j.yes, s => strongIn(s) ? "star" : "have"); chips("It also wants", j.no, () => "miss");
  if (!j.yes.length && !j.no.length) a.append(el("p", "", "The skills weren't in the listing. Open the posting to see them."));
  const notes = [j.note, j.degree && "Check the degree requirement before you apply.", j.transcript && "Asks for a transcript.", j.returning && "You must be returning to school after the term."].filter(Boolean).join(" ");
  if (notes) a.append(el("p", "", notes));
  // hidden text or instructions aimed at AI: shown as a warning, and the resume writer never follows them
  for (const t of (Array.isArray(j.traps) ? j.traps : []).slice(0, 4)) {
    const w = el("p", "trap"), b = el("b", "", t.kind === "apply" ? "When you apply: " : t.kind === "hidden" ? "Hidden text in this posting: " : "Instruction aimed at AI: ");
    w.append(icon(t.kind === "apply" ? "assignment" : "visibility"), b, "\u201c" + String(t.text || "").slice(0, 220) + "\u201d", t.kind === "apply" ? "" : " Your resume will not follow it.");
    a.append(w);
  }
  const act = el("div", "actions");
  if (safe(j.link)) act.append(link("btn solid", "Open posting", "open_in_new", j.link));
  if (!INSIDE_CLAUDE) act.append(button("btn", "Make resume", "description", () => { location.hash = "resume-" + j.id; }));
  for (const [v, n] of [["Applied", "check_circle"], ["Not for me", "visibility_off"]]) {
    const b = button("btn quiet", v, n, () => mark(j, v)); b.setAttribute("aria-pressed", j.status === v); act.append(b);
  }
  a.append(act);
  return a;
}
function drawJobs() {
  drawFilters();
  const r = visible(), box = $("list");
  box.replaceChildren(...r.slice(0, shown).map(card));
  if (!r.length) box.append(el("p", "empty", jobs.length ? "No jobs match these filters. Clear one to see more." : `No jobs from the last ${MAX_DAYS} days yet. New ones appear here after the next check.`));
  $("count").textContent = r.length === jobs.length ? `${r.length} jobs from the last ${MAX_DAYS} days` : `${r.length} of ${jobs.length} jobs`;
  $("more").hidden = r.length <= shown;
}
function drawTop() {
  const now = new Date(), today = iso(now), week = iso(new Date(now.getTime() + 7 * 864e5)), live = jobs.filter(j => j.status !== "Not for me");
  $("status-text").textContent = folio.open ? "Open to work" : "Paused, not open to work";
  $("now-date").textContent = now.toLocaleDateString([], { month: "long", year: "numeric" });
  const soon = live.filter(j => j.deadline >= today && j.status !== "Applied").sort((a, b) => a.deadline.localeCompare(b.deadline));
  $("facts").replaceChildren(...[[live.length, "jobs on the radar"], [live.filter(j => (j.found || "").startsWith(today)).length, "found today"], [soon.filter(j => j.deadline <= week).length, "closing this week"], [jobs.filter(j => j.status === "Applied").length, "applied"]].map(([n, t]) => { const f = el("div", "fact"); f.append(el("b", "", String(n)), el("span", "", t)); return f; }));
  const best = live.filter(j => !j.status).sort((a, b) => b.score - a.score)[0];
  const item = (label, j, text) => { const a = el(j ? "a" : "div", "now-item"); if (j) { a.href = "#job-" + j.id; a.onclick = () => focusJob(j.id); } a.append(el("span", "eyebrow", label), el("b", "", j ? j.title : text), el("p", "", j ? `${j.company}${place(j) ? ", " + place(j) : ""}` : "")); return a; };
  const last = item("Last check", null, info.checked ? new Date(info.checked.replace(" ", "T")).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : "Waiting");
  last.lastChild.textContent = folio.open ? "It looks again every hour." : "The search starts again when the portfolio says open to work.";
  $("now").replaceChildren(best?.score ? item("Best match", best) : item("Best match", null, "Nothing yet"), soon[0] ? item("Closes " + nice(soon[0].deadline), soon[0]) : item("Closing next", null, "No deadlines listed"), last);
  const names = folio.strong.length ? folio.strong : folio.groups.flatMap(g => g.items).slice(0, 14);
  $("ticker").replaceChildren(...[0, 1].flatMap(() => [...names, ...folio.groups.flatMap(g => g.items).filter(x => !names.includes(x)).slice(0, 14)]).map(s => el("span", strongIn(s) ? "strong" : "", s)));
  $("strong-key").hidden = !folio.strong.length;
  $("skills").replaceChildren(...folio.groups.filter(g => g.items.length).map(g => { const d = el("div", "skill-group"), s = el("div", "stack"); g.items.forEach(x => s.append(el("span", strongIn(x) ? "strong" : "", x))); d.append(el("h3", "", g.group), s); return d; }));
  $("skills").style.gridTemplateColumns = folio.groups.length === 1 ? "minmax(0,1fr)" : "";
  const count = {}; live.forEach(j => j.no.forEach(s => { count[s] = (count[s] || 0) + 1; }));
  const gaps = Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, 12);
  $("learn").hidden = !gaps.length; $("learn-list").replaceChildren(...gaps.map(([s, n]) => el("span", "miss", `${s} ${n}`)));
  const t = folio.saved && new Date(folio.saved);
  $("sync-note").textContent = (t && !isNaN(t) ? `Synced with the portfolio saved ${t.toLocaleDateString([], { month: "long", day: "numeric" })}. ` : "") + (folio.changes || "Change a skill, a project or Open to work there and this app follows.");
  $("place").textContent = folio.place; $("checked").textContent = (info.checked ? "checked " + info.checked + " · " : "") + "version " + VERSION;
}
const recent = j => (j.posted || (j.found || "").slice(0, 10)) >= iso(new Date(Date.now() - MAX_DAYS * 864e5));
function draw() { jobs = all; matchAll(); jobs = all.filter(j => recent(j) || j.status === "Applied"); drawTop(); drawJobs(); }
function focusJob(id) {
  if (!jobs.some(j => j.id === id)) return;
  on = {}; $("q").value = ""; shown = Math.max(PAGE, visible().findIndex(j => j.id === id) + 1); drawJobs();
  setTimeout(() => $("job-" + id)?.scrollIntoView({ block: "start" }), 30);
}

/* ---------- progress marks ---------- */
async function mark(j, v) {
  const next = j.status === v ? "" : v;
  try {
    if (INSIDE_CLAUDE) await db.doc("jobs/" + j.id).update({ status: next });
    else {
      if (next) marks[j.id] = next; else delete marks[j.id];
      saved.set("marks", marks); draw();
      if (cloud) await cloud.save(marks);
    }
    toast(next ? `${j.company}: ${next.toLowerCase()}` : `${j.company}: mark cleared`);
  } catch { toast(INSIDE_CLAUDE ? "That didn't save. Check your connection and try again." : "Saved here, but not synced to your other devices."); }
}

/* ---------- alerts ---------- */
async function alertNew() {
  const ids = jobs.map(j => j.id);
  if (!seen) { seen = ids; saved.set("seen", seen); return; }
  const fresh = jobs.filter(j => !seen.includes(j.id)).sort((a, b) => b.score - a.score);
  if (!fresh.length) return;
  seen = ids; saved.set("seen", seen);
  const body = fresh.length === 1 ? `${fresh[0].title} at ${fresh[0].company}` : `${fresh.length} new jobs, including ${fresh[0].title} at ${fresh[0].company}`;
  try {
    if (desk?.notification) { if (await desk.permissions.state("notifications") === "granted") await desk.notification.show({ body: ("New job: " + body).slice(0, 290) }); }
    else if ("Notification" in window && Notification.permission === "granted" && !saved.get("push", false)) {
      const r = await navigator.serviceWorker?.ready;
      r?.showNotification("Job radar", { body, icon: "images/icon-maskable.png", badge: "images/icon-192.png", data: "#job-" + fresh[0].id });
    }
  } catch { /* alerts are off */ }
}

/* ---------- installing on a phone ---------- */
const APP_URL = "https://kairos-025.github.io/job-radar/";
const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const onPhone = /android|iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const onApple = onPhone && !/android/i.test(navigator.userAgent);
addEventListener("beforeinstallprompt", e => { e.preventDefault(); installer = e; drawSettings(); });
addEventListener("appinstalled", () => { installer = null; drawSettings(); toast("Installed. Open Job radar from your home screen."); });
async function install() {
  if (installer) {
    installer.prompt();
    if ((await installer.userChoice).outcome === "accepted") installer = null;
    return drawSettings();
  }
  const steps = onApple ? ["Open the app's page in Safari.", "Tap Share.", "Tap Add to Home Screen, then Add."] : ["Open the app's page in Chrome.", "Tap the three dots at the top right.", "Tap Add to Home screen, then Install."];
  $("install-title").textContent = "Install on your phone";
  $("install-steps").replaceChildren(...(INSIDE_CLAUDE ? steps : steps.slice(1)).map(t => el("li", "", t)));
  $("install-note").textContent = INSIDE_CLAUDE ? "The phone app runs from your GitHub, so its page opens only after the GitHub setup is finished." : "It then opens full screen with its own icon.";
  $("install-actions").replaceChildren(...(INSIDE_CLAUDE ? [link("btn solid", "Open the app's page", "open_in_new", APP_URL)] : []), button("btn", "Close", null, () => $("install").close()));
  $("install").showModal();
}

/* ---------- alerts when the app is closed ---------- */
const SECRETS = "https://github.com/Kairos-025/job-radar/settings/secrets/actions/";
const nickname = async sub => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sub.endpoint)))].map(x => x.toString(16).padStart(2, "0")).join("").slice(0, 10);
async function testAlert() {
  try {
    const reg = await within(navigator.serviceWorker.ready, 15000, "The background worker did not start");
    await reg.showNotification("Test alert. Real ones look like this:", { body: all.slice(0, 3).map(j => `• ${j.title}, ${j.company}`).join("\n") || "This device can show alerts.", icon: "images/icon-maskable.png", badge: "images/icon-192.png", tag: "radar-test", renotify: true, data: "#settings" });
    toast("Test sent. Check your notifications.");
  } catch (e) { toast("The test could not be shown. Check this app's notification settings."); console.warn(e); }
}
async function alertRow() {
  const title = "Alerts on this device", body = "New jobs arrive as notifications, even when the app is closed.";
  if (Notification.permission === "denied") return settingRow(title, "Blocked. Allow notifications for this app in your device settings, then come back.", button("copy", "How to fix", "settings", turnOnAlerts));
  const sub = await navigator.serviceWorker.getRegistration().then(r => r?.pushManager.getSubscription()).catch(() => null);
  if (!sub || !saved.get("push", false)) return settingRow(title, body, button("copy", "Turn on", "notifications", turnOnAlerts));
  const seenBy = (info.alerts || {})[await nickname(sub)], lost = seenBy?.ok === false, waiting = Date.now() - saved.get("pushAt", 0) < 2 * 36e5;
  if (lost || (!seenBy && info.checked && !waiting)) return settingRow(title, lost ? "GitHub can't reach this device any more. Make a new code and save it there." : "GitHub doesn't have this device's code. Make a new one and save it there.", button("copy", "Fix alerts", "notifications", turnOnAlerts));
  settingRow(title, seenBy?.ok ? `On. GitHub last reached this device on ${new Date(seenBy.at.replace(" ", "T")).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.` : "Set up. This will confirm it after the first alert from GitHub.", button("copy", "Send a test", "notifications", testAlert));
}
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const within = (job, ms, why) => Promise.race([job, new Promise((_, no) => setTimeout(() => no(new Error(why)), ms))]);
const IN_SAMSUNG = /samsungbrowser/i.test(navigator.userAgent);
const CHROME_STEPS = ["Remove this Job radar icon from your phone.", "Open Chrome and go to kairos-025.github.io/job-radar", "Press Install app.", "Open the new Job radar and try again there."];
function help(title, steps, note, again) {
  $("install-title").textContent = title;
  $("install-steps").replaceChildren(...steps.map(t => el("li", "", t)));
  $("install-note").textContent = note;
  $("install-actions").replaceChildren(button("btn solid", "Try again", "notifications", () => { $("install").close(); again(); }), button("btn", "Close", null, () => $("install").close()));
  if (!$("install").open) $("install").showModal();
}
async function turnOnAlerts(e) {
  const b = e?.currentTarget; if (b) { b.disabled = true; b.lastChild.textContent = "Working..."; }
  try {
    const answer = await within(Notification.requestPermission(), IN_SAMSUNG ? 20000 : 60000, "The permission question was not answered");
    if (answer !== "granted") {
      const browser = IN_SAMSUNG ? "Samsung Internet" : "Chrome";
      help("Your phone is blocking alerts", onApple ? ["Open Settings, then Notifications.", "Choose Job radar and allow notifications."] : ["Open your phone's Settings, then Apps.", "Choose Job radar, then Notifications, and allow them.", `Go back, choose ${browser}, then Notifications, and allow them too.`], `The phone answered "${answer}" without allowing them. Come back here after changing it.`, turnOnAlerts);
      return drawSettings();
    }
    await navigator.serviceWorker.register("sw.js");
    const reg = await within(navigator.serviceWorker.ready, 15000, "The background worker did not start"), pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
    await (await reg.pushManager.getSubscription())?.unsubscribe();
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: await crypto.subtle.exportKey("raw", pair.publicKey) });
    const code = b64(new TextEncoder().encode(JSON.stringify({ sub: sub.toJSON(), key: (await crypto.subtle.exportKey("jwk", pair.privateKey)).d })));
    saved.set("push", true); saved.set("pushAt", Date.now());
    const slot = onPhone ? "PUSH_ALERTS" : "PUSH_ALERTS_PC", exists = info.slots ? info.slots.includes(slot) : onPhone && Boolean(info.alerts);   // each device has its own spot, so one never replaces the other
    $("install-title").textContent = "One last step";
    $("install-steps").replaceChildren(...["Press Copy code.", "Press Open GitHub and sign in if it asks.", ...(exists ? ["Paste the code into the empty box, then press Update secret."] : ["Name: " + slot, "Secret: paste the code, then press Add secret."])].map(t => el("li", "", t)));
    $("install-note").textContent = "The code lets GitHub send alerts to this device. Treat it like a password and don't share it.";
    const copy = button("btn solid", "Copy code", "notifications", async () => { try { await navigator.clipboard.writeText(code); copy.lastChild.textContent = "Copied"; } catch { toast("Copying was blocked. Try again."); } });
    $("install-actions").replaceChildren(copy, link("btn", "Open GitHub", "open_in_new", SECRETS + (exists ? slot : "new")), button("btn quiet", "Close", null, () => $("install").close()));
    $("install").showModal(); drawSettings();
  } catch (e) {
    console.warn(e); drawSettings();
    help("Alerts didn't turn on", IN_SAMSUNG ? CHROME_STEPS : ["Check that your phone is online.", "Close Job radar fully and open it again.", "Press Turn on once more."], IN_SAMSUNG ? `Samsung Internet can hold alerts back. Chrome handles them better. (${String(e.message).slice(0, 120)})` : `If it happens again, send a screenshot of this: ${e.name || "Error"}, ${String(e.message).slice(0, 120)}`, turnOnAlerts);
  }
}

/* ---------- the AI that writes resumes ---------- */
function aiRow() {
  if (saved.get("ai", "")) return settingRow("AI resume writer", "On. Each resume is written from scratch. Google gets the job and your portfolio facts, never your phone number or email.", button("copy", "Remove key", "sync", () => { saved.set("ai", ""); drawSettings(); toast("Key removed from this device."); }));
  const key = el("input"); key.id = "ai-key"; key.type = "password"; key.autocomplete = "off"; key.placeholder = "Gemini key"; key.setAttribute("aria-label", "Gemini key");
  settingRow("AI resume writer", "Writes every resume from scratch. Get a free key, paste it here and press Save. It stays on this device, so add it on each one you use.", key,
    link("copy", "Get a key", "open_in_new", "https://aistudio.google.com/apikey"),
    button("copy", "Save", "check_circle", async e => {
      const b = e.currentTarget, v = key.value.trim(); if (!v) return toast("Paste your key first.");
      b.disabled = true; b.lastChild.textContent = "Checking...";
      try { await (await import("./ai.js")).tryKey(v); saved.set("ai", v); key.value = ""; toast("Key saved. Open any job and press Make resume."); drawSettings(); }
      catch (x) { b.disabled = false; b.lastChild.textContent = "Save"; toast(x.kind === "key" ? "Google didn't accept that key. Copy it again." : "The key couldn't be checked. Check your connection and try again."); }
    }));
}

/* ---------- settings ---------- */
function settingRow(title, text, ...controls) {
  const r = el("div", "contact-row"), d = el("div"); d.append(el("span", "v", title), el("small", "", text)); r.append(d, ...controls); $("rows").append(r);
}
let drawing = Promise.resolve();
const drawSettings = () => drawing = drawing.then(putSettings).catch(e => console.warn(e));   // one at a time, so rows never appear twice
async function putSettings() {
  $("rows").replaceChildren(); $("app-action").replaceChildren();
  if (INSIDE_CLAUDE) return drawClaudeSettings();
  if (!installed() && (installer || onPhone)) {
    $("app-action").append(button("btn", "Install app", onPhone ? "mobile_arrow_down" : "install_desktop", install));
    settingRow("Install the app", "Gives it its own icon and window on this device.", button("copy", "Install", onPhone ? "mobile_arrow_down" : "install_desktop", install));
  }
  if ("PushManager" in window && "serviceWorker" in navigator) {
    await alertRow();
  } else if (onApple && !installed()) settingRow("Alerts on this device", "Install the app first, then open it from your home screen to turn alerts on.");
  const phone = el("input"); phone.id = "phone"; phone.type = "tel"; phone.placeholder = "Phone number"; phone.setAttribute("aria-label", "Phone number for resumes"); phone.value = saved.get("phone", "");
  phone.oninput = () => saved.set("phone", phone.value.trim());
  settingRow("Phone number for resumes", "Stays on this device. It is never uploaded.", phone);
  aiRow();
  settingRow("Sync Applied and Not for me", cloud ? "Your marks are the same on every device where you sign in." : "Sign in with the Google account you use to edit the portfolio.",
    button("copy", cloud ? "Sign out" : "Sign in", "sync", e => cloud ? cloud.out() : signIn(true, e)));
}
async function drawClaudeSettings() {
  if (desk?.notification) {
    const st = await desk.permissions.state();
    if (st.notifications === "prompt") {
      const go = () => desk.permissions.request(["notifications", "menu-bar"]).then(() => { drawSettings(); tray(); }).catch(() => toast("Alerts could not be turned on. Try again."));
      $("app-action").append(button("btn", "Turn on desktop alerts", "notifications", go));
      settingRow("Desktop alerts", "A notification when new jobs arrive while the app is running.", button("copy", "Turn on", "notifications", go));
    } else if (st.notifications === "granted") settingRow("Desktop alerts", "On while the app is running.", button("copy", "Send a test", "notifications", () => desk.notification.show({ body: "Job radar alerts are working." }).then(() => toast("Test alert sent."), () => toast("The alert could not be shown. Check your Windows notification settings."))));
    else if (st.notifications === "denied") settingRow("Desktop alerts", "You turned these off.", button("copy", "Change", "settings", () => desk.permissions.manage().then(drawSettings).catch(() => {})));
    else setTimeout(drawSettings, 15000);
  } else if (desk?.install) {
    const s = await desk.install.state();
    if (s === "available") {
      const go = () => desk.install.request().then(r => { if (r === "installed") toast("Installing. Open it from your Start menu."); else if (r !== "cancelled") toast("The install did not finish. Try the Share menu."); drawSettings(); }).catch(() => toast("The install did not start. Try the Share menu."));
      $("app-action").append(button("btn", "Install as app", "install_desktop", go));
      settingRow("Install the app", "Gives it its own icon and window on this computer.", button("copy", "Install", "install_desktop", go));
    } else if (s === "installed" && desk.install.open) $("app-action").append(button("btn", "Open the installed app", "open_in_new", () => desk.install.open().catch(() => toast("Open it from your Start menu."))));
  }
  if (!desk?.notification) {
    if (onPhone) $("app-action").append(button("btn", "Install on phone", "mobile_arrow_down", install));
    settingRow("Phone app", "The standalone version, with its own icon on your phone.", button("copy", "Install on phone", "mobile_arrow_down", install));
  }
  settingRow("Phone alerts", "These come from the Claude app when a check finds a good match.");
  settingRow("Resumes", "Claude makes one for the best matches and sends it with the alert.");
}

/* ---------- sign in, so marks follow you between devices ---------- */
let fire = null;
const loadFire = () => fire ||= Promise.all(["app", "auth", "firestore"].map(n => import(FIREBASE + `firebase-${n}.js`))).then(async ([a, b, c]) => {
  const app = a.initializeApp({ apiKey: "AIzaSyDilzJXYt-whu60u73Z9FU0AV_Nq2JWogY", authDomain: "kairos-portfolio.firebaseapp.com", projectId: "kairos-portfolio", appId: "1:436710765807:web:6542491f372d930e0a971a" }, "radar");
  const auth = b.getAuth(app); await auth.authStateReady();
  return { auth, b, c, ref: c.doc(c.getFirestore(app), "radar", "marks") };
}).catch(e => { fire = null; throw e; });
async function signIn(ask, e) {
  const press = e?.currentTarget; if (press) { press.disabled = true; press.lastChild.textContent = "Working..."; }
  try {
    const { auth, b, c, ref } = await within(loadFire(), 20000, "The sign-in tools did not load");
    if (!auth.currentUser) { if (!ask) return; await within(b.signInWithPopup(auth, new b.GoogleAuthProvider()), 120000, "The Google window did not answer"); }
    const snap = await c.getDocFromServer(ref);
    marks = { ...marks, ...(snap.exists() ? snap.data().marks : {}) };
    let stop = () => {};
    cloud = { save: m => c.setDoc(ref, { marks: m }), out: async () => { stop(); await b.signOut(auth); cloud = null; saved.set("cloud", false); drawSettings(); } };
    await cloud.save(marks); saved.set("marks", marks); saved.set("cloud", true);
    stop = c.onSnapshot(ref, s => { if (cloud && s.exists()) { marks = s.data().marks || {}; saved.set("marks", marks); draw(); } }, () => {});
    draw(); drawSettings(); if (ask) toast("Signed in. Your marks now sync.");
  } catch (e) {
    cloud = null; drawSettings(); console.warn(e);
    if (!ask) return;
    const code = e.code || e.message, again = () => signIn(true);
    if (/permission/i.test(code)) {
      const who = await loadFire().then(f => f.auth.currentUser?.email).catch(() => "");
      help("You're signed in, but syncing is blocked", ["Check that you used the Google account that edits your portfolio.", "On a computer, open your Firestore rules.", "Add the rule from step 6 in SETUP.md and press Publish.", "Wait a minute, then try again."], (who ? `Signed in as ${who}. ` : "") + "Everything else in the app works without this.", again);
    } else if (/popup-closed|cancelled/i.test(code)) toast("Sign-in was closed before it finished.");
    else help("Sign-in didn't work", IN_SAMSUNG ? CHROME_STEPS : ["Allow pop-ups for this app in your browser settings.", "Press Try again."], IN_SAMSUNG ? `Samsung Internet often blocks the Google window. (${code})` : `If it happens again, send a screenshot of this: ${code}`, again);
  }
}

/* ---------- Claude desktop app ---------- */
const glyph = (n, color) => { const c = el("canvas"); c.width = c.height = n; const x = c.getContext("2d"); x.scale(n / 840, n / 840); x.translate(-60, 900); x.fillStyle = color; x.fill(new Path2D(ICONS.radar)); return c.toDataURL("image/png"); };
async function tray() {
  if (!desk?.tray) return;
  try {
    if (await desk.permissions.state("menu-bar") !== "granted") return;
    const menu = jobs.filter(j => safe(j.link) && !j.status).slice(0, 5).map(j => ({ label: `${j.title}, ${j.company}`.slice(0, 60), href: j.link }));
    await desk.tray.set({ icon: glyph(64, matchMedia("(prefers-color-scheme: dark)").matches ? "#ffffff" : "#000000"), iconIsTemplate: false, toolTip: `${jobs.length} jobs on your radar`, menu: [{ label: "Open job radar", click: () => desk.window.show().catch(() => {}) }, { type: "separator" }, ...menu] });
  } catch { /* no tray */ }
}
async function startInClaude() {
  const fail = () => { if (!jobs.length) $("count").textContent = "The job list did not load. Check that you are signed in, then refresh."; };
  const timer = setTimeout(fail, 10000);
  window.claude?.use("desktop").then(async d => { desk = d; if (desk?.notification) desk.app.dock.setIcon(glyph(256, "#000000")).catch(() => {}); await drawSettings(); tray(); }).catch(() => {}) ?? drawSettings();
  db = await window.claude?.use("db");
  if (!db) { clearTimeout(timer); return fail(); }
  db.doc("settings/portfolio").onSnapshot(s => { if (s.exists) { folio = fromCopy(s.data()); draw(); } }, () => {});
  db.collection("jobs").onSnapshot(s => {
    clearTimeout(timer);
    if (s.metadata?.fromCache && !s.docs.length) return;
    all = s.docs.map(d => ({ ...d.data(), id: d.id }));
    info = { checked: all.map(j => j.found || "").sort().pop() };
    draw(); if (!s.metadata?.fromCache) { alertNew(); tray(); }
  }, fail);
}

/* ---------- on its own ---------- */
async function refresh() {
  const [a] = await Promise.allSettled([fetch("data/jobs.json", { cache: "no-store" }).then(r => r.ok ? r.json() : Promise.reject(r.status)), loadPortfolio()]);
  if (a.status === "fulfilled") { ({ jobs: all, ...info } = a.value); saved.set("last", a.value); }
  else if (!all.length) { const last = saved.get("last", null); if (last) { ({ jobs: all, ...info } = last); toast("You're offline. Showing the last list."); } }
  draw(); alertNew(); route(); if (!["phone", "ai-key"].includes(document.activeElement?.id) && !$("ai-key")?.value) drawSettings();
}
async function startAlone() {
  const hadOne = Boolean(navigator.serviceWorker?.controller);
  navigator.serviceWorker?.register("sw.js", { updateViaCache: "none" }).then(r => r.update()).catch(() => {});
  navigator.serviceWorker?.addEventListener("controllerchange", () => { if (hadOne && !$("install").open) location.reload(); }, { once: true });
  extra = await fetch("data/extra.json").then(r => r.json()).catch(() => extra);
  await refresh();
  if (saved.get("cloud", false)) signIn(false); else setTimeout(() => loadFire().catch(() => {}), 2500);   // ready before the button is pressed, so the Google window is not blocked
  setInterval(refresh, 15 * 60e3);
  let away = 0;
  document.addEventListener("visibilitychange", () => { if (document.hidden) away = Date.now(); else if (Date.now() - away > 60e3) refresh(); });
}

/* ---------- pages ---------- */
async function route() {
  const h = decodeURIComponent(location.hash.slice(1)), resume = !INSIDE_CLAUDE && h.startsWith("resume-") && jobs.find(j => "resume-" + j.id === h);
  $("top").hidden = Boolean(resume); $("settings").hidden = Boolean(resume); $("resume-view").hidden = !resume;
  if (resume) { const { showResume } = await import("./resume.js"); showResume(resume, folio, extra, { $, el, button, icon, saved, toast, strongIn, knows, vocab: [...new Set(all.flatMap(j => [...j.yes, ...j.no]))] }); scrollTo(0, 0); }
  else if (h.startsWith("job-")) focusJob(h.slice(4));
  else if (h && h !== "top") $(h)?.scrollIntoView();
}
addEventListener("hashchange", route);
$("search").prepend(icon("search"));
$("q").addEventListener("input", () => { shown = PAGE; drawJobs(); });
$("more").onclick = () => { shown += PAGE; drawJobs(); };
$("clear").onclick = () => { on = {}; saved.set("filters", on); $("q").value = ""; drawJobs(); };
addEventListener("claude:export", e => e.detail.setRows("#list", jobs.map(j => ({ Job: j.title, Company: j.company, Place: j.place, Type: j.type, Hours: j.hours, Mode: j.mode, "Apply by": j.deadline, Status: j.status, Link: j.link, Missing: j.no.join(", ") }))));
if (INSIDE_CLAUDE) startInClaude().then(route); else startAlone();
