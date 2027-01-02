import { write, instructions } from "./ai.js";

/* Writes a one-page resume for one job. With a Gemini key saved, ai.js writes every line fresh.
   Without one, or when the AI can't be reached, the writer below does it.
   Every line comes from data/bank.json (true facts, each said several ways) or from the portfolio.
   It picks lines that suit the job and avoids lines used on earlier resumes, so no two read alike. */
const bold = t => String(t).split("**");
const bare = t => String(t).replaceAll("**", "");
const low = t => bare(t).toLowerCase();
const hash = t => { let h = 2166136261; for (const c of t) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const clean = t => String(t).replace(/^[#>] /, "").replace(/(^|\s)\*(?!\*)|(?<!\*)\*(?=\s|$)/g, "$1").replace(/hands-on /gi, "").replace(/\s*—\s*/g, ", ").replace(/;/g, ",").trim();
const verb = t => low(t).split(/\s/)[0];
const years = t => String(t || "").replace(/\s·.*$/, "").replace(/\s*[–-]\s*/, " – ").replace(/\bnow\b/i, "Present");

const ANGLES = [
  ["quality", /\bqa\b|quality assurance|test(er|ing)?\b|automation analyst/i],
  ["support", /support|help ?desk|\bit (analyst|technician|intern|co-?op|student)|technician|service desk|systems? admin/i],
  ["graphics", /game|unity|unreal|graphics|3d|\bvr\b|\bar\b|virtual reality/i],
  ["systems", /embedded|firmware|gpu|compiler|robotic|kernel|infrastructure|devops|\bsre\b|reliability|cloud|platform|network|security|c\+\+|systems engineer/i],
  ["ml", /machine learning|\bml\b|\bai\b|artificial|llm|vision|deep learning|causal|data scien/i],
  ["data", /data|analytics|analyst|\bbi\b|database|\bsql\b/i],
  ["backend", /./]
];
export const angleOf = job => ANGLES.find(([, r]) => r.test(job.title))[0];

function plan(job, folio, extra, bank, ui, used, turn) {
  const angle = angleOf(job), wanted = (job.skills || []).filter(ui.knows), seed = job.id + turn;
  const noise = t => hash(seed + t) % 1000 / 1000;
  const taken = new Set(), verbs = {};
  const score = (x, weight = 3) => ((x.for || ["*"]).includes(angle) ? weight + (x.for?.[0] === angle ? .9 : 0) : (x.for || ["*"])[0] === "*" ? 1.2 : 0)
    + 1.5 * wanted.filter(w => low(x.t).includes(w.toLowerCase())).length - 2.6 * (used[hash(x.t)] || 0) + noise(x.t) * 1.4 - 5 * (verbs[verb(x.t)] || 0);
  const choose = (items, n, weight, must) => {
    const out = [], groups = new Set();
    if (must) items = items.map(x => x.g === must ? { ...x, boost: 1 } : x);
    while (out.length < n) {
      const left = items.filter(x => !groups.has(x.g || x.t) && !taken.has(x.t)), first = left.filter(x => x.boost);
      const next = (first.length ? first : left).sort((a, b) => score(b, weight) - score(a, weight))[0];
      if (!next) break;
      out.push(next); groups.add(next.g || next.t); taken.add(next.t); verbs[verb(next.t)] = (verbs[verb(next.t)] || 0) + 1;
    }
    return out;
  };

  const role = bare(job.title).replace(/\s*[(,–-]*\s*(winter|summer|fall|spring|january|may|september)?\s*20\d\d\b.*$/i, "").replace(/,[^,]*\s[-–]\s.*$/, m => m.split(/\s[-–]\s/)[0]).replace(/\s+[-–]\s+/g, ", ").replace(/[(\s,–-]+$/, "");
  const company = bare(job.company).replace(/,?\s*(inc|ltd|llc|corp|co)\b\.?/gi, "").replace(/\s+(technologies )?canada$/i, "").replace(/[\s,.]+$/, "");

  /* projects: the best fit leads, and the portfolio decides which ones may appear */
  const every = folio.projects.map(p => {
    const known = Object.entries(bank.projects).find(([k]) => p.title.startsWith(k))?.[1];
    const own = p.bullets.map(t => ({ g: t, t: clean(t) }));
    const stack = known ? known.stack[angle] || known.stack["*"] : p.stack.slice(0, 5);
    const overlap = p.stack.filter(s => wanted.some(w => w.toLowerCase() === s.toLowerCase())).length;
    return { full: p.title, title: known ? known.names[0] : p.title.split(":")[0], date: years(p.date), stack, pool: known ? known.bullets : own, notes: known && [...known.notes, ...p.bullets.map(clean)], must: known?.must, fit: (known ? known.fit[angle] : 4) + overlap + noise(p.title) };
  }).sort((a, b) => b.fit - a.fit);
  const projects = every.slice(0, 4);
  projects.forEach(p => { p.bullets = choose(p.pool, 3, 3, p.must).map(x => x.t); });
  const inUse = new Set(projects.flatMap(p => p.stack).map(s => s.toLowerCase()));

  /* experience */
  const shown = bank.work.filter(w => w.always || folio.experience.some(e => e.title.includes(w.match)));
  const added = folio.experience.filter(e => !bank.work.some(w => w.match && e.title.includes(w.match)) && !/participant|attendee/i.test(e.title))
    .map(e => ({ title: clean(e.title), when: years(e.when), org: clean(e.org).split(" · ")[0], place: clean(e.org).split(" · ")[1] || "", pool: (e.bullets || []).map(t => ({ g: t, t: clean(t) })) }));
  const work = [...added, ...shown.map(w => ({ ...w, pool: w.bullets }))].slice(0, 3);
  if (["data", "ml", "support"].includes(angle)) work.sort((a, b) => (b.always ? 1 : 0) - (a.always ? 1 : 0));
  work.forEach(w => { w.bullets = choose(w.pool, 3).map(x => x.t); });

  /* education: courses come from the portfolio, chosen for this kind of job */
  const uni = folio.education.find(e => /windsor/i.test(e.org + e.title)) || folio.education[0] || { bullets: [] };
  const all = (uni.bullets || []).map(t => clean(t).replace(/^\*\*[^*]+:\*\*\s*/, "")).filter(t => !/^relevant coursework$/i.test(t)).flatMap(t => t.split(t.includes(" · ") ? " · " : /,\s(?=[A-Z])/)).map(t => t.replace(/ Fundamentals$/, "").replace(/: Digital.*$/, "").trim());
  const order = bank.courses[angle], rank = c => { const i = order.findIndex(k => c.includes(k)); return i < 0 ? 99 : i; };
  const topics = new Set(), courses = [];
  for (const c of [...new Set(all)].filter(c => !/^(key concepts|introduction to (the internet|algorithms)|cyber-ethics|computer concepts)/i.test(c)).sort((a, b) => rank(a) + noise(a) * 2.2 - rank(b) - noise(b) * 2.2)) {
    const k = order[rank(c)] || c;
    if (!topics.has(k) && [...courses, c].join(", ").length <= 168) { topics.add(k); courses.push(c); }
  }

  /* skills: rows and their order depend on the job, and skills it asks for come first */
  const mine = [...new Set([...folio.groups.flatMap(g => g.items), ...bank.projectSkills, ...(extra.skills || [])])];
  const sorted = new Set(Object.values(bank.skills).flat().map(s => s.toLowerCase()));
  const isWanted = s => wanted.some(w => w.toLowerCase() === s.toLowerCase() || (w === "C++" && s === "C/C++"));
  const weight = s => (isWanted(s) ? 0 : inUse.has(s.toLowerCase()) ? 2 : ui.strongIn(s) ? 3 : 4) + noise(s);
  const has = s => mine.some(m => m.toLowerCase() === s.toLowerCase());
  // for data and machine learning jobs, Python then SQL always lead the languages row
  const lead = ["ml", "data"].includes(angle) ? ["Python", "SQL"] : [];
  const pinned = (items, kinds) => kinds.includes("lang") ? [...lead.filter(s => items.includes(s)), ...items.filter(s => !lead.includes(s))] : items;
  const rows = bank.rows[angle].map(([names, kinds]) => ({ name: names[hash(seed + names[0]) % names.length], items: pinned(kinds.flatMap(k => bank.skills[k]).filter(has).sort((a, b) => weight(a) - weight(b)), kinds).slice(0, 9) }));
  const placed = new Set(rows.flatMap(r => r.items).map(s => s.toLowerCase()));
  const loose = mine.filter(s => !placed.has(s.toLowerCase()) && (isWanted(s) || (!sorted.has(s.toLowerCase()) && !/^(algorithms|data structures|networking|tcp\/ip)$/i.test(s))));
  if (loose.length) rows.at(-1).items.push(...loose.slice(0, 4));
  rows.forEach(r => { r.items = r.items.map(s => s === "Excel" ? "Microsoft Excel" : s); });
  rows.forEach(r => { while (r.items.length > 3 && (r.name + r.items.join(", ")).length > 102) r.items.pop(); });   // each row stays on one line
  rows.push({ name: "Certifications", items: [...bank.certifications, ...folio.certificates.filter(c => !/scholarship/i.test(c.title) && !bank.certifications.some(b => b.startsWith(c.title))).map(c => `${clean(c.title)} (${clean(c.org).split(" · ")[0]})`)] });

  /* summary */
  const words = a => a.length > 1 ? a.slice(0, -1).map(s => `**${s}**`).join(", ") + ` and **${a.at(-1)}**` : `**${a[0]}**`;
  const top = [...new Set(projects.flatMap(p => p.stack))].filter(s => !/^git(hub)?$|gpu|squad/i.test(s)).sort((a, b) => weight(a) - weight(b)).slice(0, 3);
  const hard = wanted.filter(s => !/^(algorithms|data structures|networking|unix)$/i.test(s)).slice(0, 4);
  const fill = t => t.replace("{role}", role).replace("{company}", company).replace("{skills}", words(top)).replace("{wanted}", hard.length ? words(hard) : "").replace("{courses}", courses.slice(0, 2).join(" and "));
  const opener = choose(bank.openers.filter(x => x.for.includes(angle)), 1);
  const strength = choose(bank.strengths.filter(x => x.needs !== "wanted" || hard.length > 1), 1);
  const leads = projects.some(p => /museum/i.test(p.title) && p.bullets.some(b => /team/i.test(b)));
  const people = choose(bank.people.filter(x => !leads || !/two weeks|sprint/i.test(x.t)), 1);
  const lines = [...opener, ...strength, ...people];
  const facts = (own, pool) => [...new Set([...pool.map(x => x.t), ...own.map(clean)])];
  const raw = p => folio.projects.find(x => x.title === p.full) || { bullets: [], stack: [] };
  const brief = {
    role, about: [...bank.strengths.filter(x => !x.needs), ...bank.people].map(x => x.t), skills: mine.filter(s => s !== "Excel").concat("Microsoft Excel", bank.certifications),
    projects: every.map(p => ({ name: p.title, must: p.must && "85.4", notes: p.notes, facts: facts(raw(p).bullets, [...(p.notes || []).map(t => ({ t })), ...p.pool]), tools: [...raw(p).stack, ...p.stack], date: p.date, stack: p.stack })),
    work: work.map(w => ({ name: w.title, notes: w.notes, facts: facts(folio.experience.find(e => w.match && e.title.includes(w.match))?.bullets || [], [...(w.notes || []).map(t => ({ t })), ...w.pool]) })),
    spare: (where, i) => where === "summary" ? (i ? [...strength, ...bank.strengths.filter(x => !x.needs && x.for.includes(angle)), ...people, ...bank.people, ...bank.strengths.filter(x => !x.needs)]
      : [...opener, ...bank.openers.filter(x => x.for.includes(angle)), { t: "Computer Science student applying for the **{role}** position, with projects in {skills}" }].filter(x => /computer science|software engineering/i.test(x.t))).map(x => fill(x.t)).sort((a, b) => (bare(a).length > 112) - (bare(b).length > 112))
      : (every.find(p => p.title === where) || work.find(w => w.title === where)).pool.slice().sort((a, b) => score(b) - score(a)).map(x => x.t)
  };
  return {
    brief,
    angle, turn, summary: lines.map(x => fill(x.t)), summaryKeys: lines.map(x => x.t),
    school: { ...bank.degree, bullets: [bank.degree.major, `**Relevant Coursework**: ${courses.join(", ")}`] },
    rows, projects: projects.map(({ title, date, stack, bullets }) => ({ title, date, stack, bullets })), work: work.map(({ title, when, org, place, bullets }) => ({ title, when, org, place, bullets }))
  };
}
const keysOf = r => [...r.summaryKeys, ...r.projects.flatMap(p => p.bullets), ...r.work.flatMap(w => w.bullets)];

/* ---------- on screen, in the same layout as the LaTeX template ---------- */
function render(sheet, r, el, phone) {
  const rich = (tag, t, cls) => { const n = el(tag, cls); bold(t).forEach((x, i) => n.append(i % 2 ? el("b", "", x) : x)); return n; };
  const ul = (items, cls) => { const u = el("ul", cls); items.forEach(t => u.append(rich("li", t))); return u; };
  const row = (a, b, cls = "") => { const d = el("div", "row " + cls), l = el("span"), x = el("span", "", b); l.append(...[].concat(a)); d.append(l, x); return d; };
  const go = (text, href) => { const a = el("a", "", text); a.href = href; return a; };
  const l1 = el("p", "line"), l2 = el("p", "line");
  l1.append(...(phone ? [go(phone, "tel:" + phone.replace(/[^\d+]/g, "")), " | "] : []), go("john73@uwindsor.ca", "mailto:john73@uwindsor.ca"), " | ", go("linkedin.com/in/ekemini-john-47730b226", "https://www.linkedin.com/in/ekemini-john-47730b226/"));
  l2.append(go("github.com/Kairos-025", "https://github.com/Kairos-025"), " | ", go("kairos-025.github.io/kairos-portfolio", "https://kairos-025.github.io/kairos-portfolio/"));
  sheet.replaceChildren(el("h1", "", "Ekemini John"), l1, l2);
  const add = (t, ...n) => sheet.append(el("h2", "", t), ...n);
  add("Summary", ul(r.summary, "wide"));
  add("Education", row(el("b", "", r.school.title), r.school.when), row(r.school.school, r.school.place, "it"), ul(r.school.bullets));
  add("Technical Skills", ...r.rows.map(g => { const p = el("p", "sk"); p.append(el("b", "", g.name), ": " + g.items.join(", ")); return p; }));
  add("Projects", ...r.projects.flatMap(p => [row([el("b", "", p.title), " | ", el("i", "", p.stack.join(", "))], p.date, "pr"), ul(p.bullets)]));
  add("Experience", ...r.work.flatMap(w => [row(el("b", "", w.title), w.when), row(w.org, w.place, "it"), ul(w.bullets)]));
}

const esc = t => String(t).replace(/[\\&%$#_{}~^]/g, c => ({ "\\": "\\textbackslash{}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" }[c] || "\\" + c)).replaceAll("–", "--").replaceAll("°", "$^\\circ$").replaceAll(" | ", " $|$ ");
const tex = t => bold(t).map((x, i) => i % 2 ? `\\textbf{${esc(x)}}` : esc(x)).join("");
function latex(r, head, phone) {
  const items = a => ` \\resumeItemListStart\n${a.map(t => `  \\resumeItem{${tex(t)}}`).join("\n")}\n \\resumeItemListEnd\n`;
  const block = s => `\\resumeSubHeadingListStart\n${s}\\resumeSubHeadingListEnd\n`;
  const sub = (title, when, org, place, b) => ` \\resumeSubheading{${esc(title)}}{${esc(when)}}{${esc(org)}}{${esc(place)}}\n${items(b)}`;
  return `${head}\\begin{document}
\\begin{center}
 \\textbf{\\Huge \\scshape Ekemini John} \\\\ \\vspace{1pt}
 \\small ${phone ? `\\href{tel:${phone.replace(/[^\d+]/g, "")}}{${esc(phone)}} $|$ ` : ""}\\href{mailto:john73@uwindsor.ca}{john73@uwindsor.ca} $|$ \\href{https://www.linkedin.com/in/ekemini-john-47730b226/}{linkedin.com/in/ekemini-john-47730b226} \\\\
 \\href{https://www.github.com/Kairos-025/}{github.com/Kairos-025} $|$ \\href{https://kairos-025.github.io/kairos-portfolio/}{kairos-025.github.io/kairos-portfolio}
\\end{center}

\\section{Summary}
${items(r.summary)}
\\section{Education}
${block(sub(r.school.title, r.school.when, r.school.school, r.school.place, r.school.bullets))}
\\section{Technical Skills}
\\begin{itemize}[leftmargin=0.15in, label={}]
 \\small{\\item{
${r.rows.map(g => ` \\textbf{${esc(g.name)}}{: ${esc(g.items.join(", "))}}`).join(" \\\\\n")}
 }}
\\end{itemize}

\\section{Projects}
${block(r.projects.map(p => ` \\resumeProjectHeading{\\textbf{${esc(p.title)}} $|$ \\emph{${esc(p.stack.join(", "))}}}{${esc(p.date)}}\n${items(p.bullets)}`).join(""))}
\\section{Experience}
${block(r.work.map(w => sub(w.title, w.when, w.org, w.place, w.bullets)).join(""))}
\\end{document}
`;
}

/* ---------- the page ---------- */
let bank = null, ticket = 0;
const WHY = {
  key: "Google didn't accept the key. Check it in settings.", limit: "Today's free AI limit is used up. It resets at 3 a.m. in Windsor.",
  offline: "The AI couldn't be reached. Check your connection.", slow: "The AI took too long to answer.", busy: "The AI is busy right now."
};
const textOf = r => [...r.summary, ...r.projects.flatMap(p => p.bullets), ...r.work.flatMap(w => w.bullets)];

function standard(job, folio, extra, ui) {
  const { saved } = ui, made = saved.get("made", []);   // one entry per resume: { id, turn, keys }, oldest first
  const mine = made.find(m => m.id === job.id), turn = mine?.turn || 0, others = made.filter(m => m.id !== job.id), before = others.slice(0, mine ? mine.after : undefined);
  const used = {};
  before.forEach((m, i, a) => m.keys.forEach(k => { used[k] = (used[k] || 0) + (i === a.length - 1 ? 1.4 : .8); }));
  (mine?.past || []).forEach(k => { used[k] = (used[k] || 0) + 1.2; });
  /* write it again, up to 8 times, while it still shares too much with any earlier resume */
  let r;
  for (let i = 0; i < 8; i++) {
    r = plan(job, folio, extra, bank, ui, used, turn);
    const keys = keysOf(r).map(hash), close = before.map(m => keys.filter(k => m.keys.includes(k))).sort((a, b) => b.length - a.length)[0] || [];
    if (close.length <= keys.length * .4) break;
    close.forEach(k => { used[k] = (used[k] || 0) + .7; });
  }
  return { r, made, mine, others, last: before.at(-1) };
}

/* saves a finished AI resume: up to 5 versions for each of the last 60 jobs, and every line ever used */
const KEEP = 1200;
function keep(saved, id, r) {
  const book = saved.get("book", []), b = book.find(x => x.id === id) || { id, v: [] };
  b.v = [...b.v, r].slice(-5); b.i = b.v.length - 1;
  saved.set("book", [...book.filter(x => x.id !== id), b].slice(-60));
  saved.set("lines", [...saved.get("lines", []), ...textOf(r)].slice(-KEEP));
}
async function writeFresh(job, folio, extra, ui, posting, step) {
  const { saved } = ui, past = saved.get("lines", []), base = plan(job, folio, extra, bank, ui, {}, "ai" + Date.now()), b = base.brief;
  const d = await write(saved.get("ai", ""), { ...b, ...(await instructions()), traps: job.traps || [], job, missing: job.no, posting: posting || (job.needs || []).join("\n"), past, vocab: ui.vocab }, step);
  const r = { ...base, ai: true, brief: undefined, summaryKeys: undefined, summary: d.summary,
    projects: d.projects.map(p => { const f = b.projects.find(x => x.name === p.name); return { title: p.name, date: f.date, stack: f.stack, bullets: p.bullets }; }),
    work: base.work.map(w => ({ ...w, bullets: d.work.find(x => x.name === w.title).bullets })),
    model: d.model, gaps: d.gaps, read: Boolean(posting || job.needs?.length), reviewed: d.reviewed, swapped: d.swapped, repeats: 0 };
  r.repeats = textOf(r).filter(t => past.includes(t)).length;
  keep(saved, job.id, r);
}

export async function showResume(job, folio, extra, ui, again = false, trouble = "") {
  const { $, el, button, saved, toast } = ui, page = $("resume-page"), phone = saved.get("phone", ""), mineTicket = ++ticket;
  bank ||= await fetch("data/bank.json").then(x => x.json());
  const entry = () => saved.get("book", []).find(b => b.id === job.id), hasKey = Boolean(saved.get("ai", ""));
  const posts = saved.get("posts", {}), here = () => ticket === mineTicket && location.hash === "#resume-" + job.id;

  const back = el("a", "back no-print", "← back to jobs"); back.href = "#job-" + job.id;
  const top = [back, el("h1", "pp-title no-print", "Resume for " + job.company), el("p", "pp-summary no-print", job.title)];
  if (hasKey && !trouble && (again || !entry())) {
    const wait = el("div", "writing no-print"); wait.setAttribute("role", "status");
    const now = el("b", "", "Getting your facts ready"); wait.append(now, el("p", "", "Keep this page open. It usually takes a few minutes, and only happens once per job."));
    page.replaceChildren(...top, wait);
    let why = "";
    try { await writeFresh(job, folio, extra, ui, posts[job.id] || "", t => { now.textContent = t; }); } catch (e) { console.warn(e); why = WHY[e.kind] || WHY.busy; }
    if (here()) showResume(job, folio, extra, ui, false, why);
    return;
  }

  const e = entry(), mode = e ? "ai" : "standard";
  let r, std;
  if (e) r = structuredClone(e.v[e.i]); else { std = standard(job, folio, extra, ui); r = std.r; }

  const file = `Ekemini_John_${job.company}_${job.title}`.replace(/[^A-Za-z0-9]+/g, "_").slice(0, 70).replace(/_$/, "") + "_Resume";
  const acts = el("div", "hero-actions no-print"), frame = el("div", "r-frame"), sheet = el("div", "sheet"), side = el("aside", "r-side no-print"), grid = el("div", "r-grid");
  frame.append(sheet); grid.append(frame, side);
  page.replaceChildren(...top, acts, grid);
  await Promise.all(["", "bold ", "italic "].map(s => document.fonts.load(s + '13px "LM"')).concat(document.fonts.load('13px "LM Caps"'))).catch(() => {});

  const fits = () => sheet.scrollHeight <= sheet.clientHeight;
  render(sheet, r, el, phone);
  const trims = [() => sheet.classList.add("tight"), () => r.rows.length > 5 && r.rows.splice(r.rows.length - 2, 1), () => r.projects.length > 3 && r.projects.at(-1).bullets.splice(2), () => r.projects.length > 3 && r.projects.pop(), () => r.work.at(-1).bullets.splice(2), () => r.rows.forEach(g => g.items.splice(7)), () => r.projects.at(-1).bullets.splice(2)];
  for (const t of trims) { if (fits()) break; t(); render(sheet, r, el, phone); }
  if (!fits()) toast("This one runs past a page. Download the LaTeX and trim it.");

  let same = 0, keys = [];
  if (std) {
    keys = keysOf(r).map(hash); same = std.last ? keys.filter(k => std.last.keys.includes(k)).length : 0;
    if (std.mine) std.mine.keys = keys; else std.made.push({ id: job.id, turn: 0, keys, after: std.others.length });
    saved.set("made", std.made.slice(-60));
  }
  const rewrite = () => {
    if (saved.get("ai", "")) return showResume(job, folio, extra, ui, true);
    const list = saved.get("made", []), m = list.find(x => x.id === job.id);
    if (!m) return toast("Add a Gemini key in settings to write new versions.");
    m.past = [...(m.past || []), ...m.keys].slice(-60); m.turn += 1; saved.set("made", list); showResume(job, folio, extra, ui);
  };
  acts.append(button("btn solid", "Save as PDF", "picture_as_pdf", () => { const t = document.title; document.title = file; print(); document.title = t; }),
    button("btn", "Download LaTeX", "code", async () => {
      const head = await fetch("data/template.txt").then(x => x.text()), a = el("a");
      a.href = URL.createObjectURL(new Blob([latex(r, head, phone)], { type: "text/plain" })); a.download = file + ".tex"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }),
    button("btn", "Write it differently", "sync", rewrite));
  const note = (t, ...p) => { const n = el("div", "now-item"); n.append(el("span", "eyebrow", t), ...p.map(x => typeof x === "string" ? el("p", "", x) : x)); side.append(n); return n; };
  if (trouble) note("Not written by the AI this time", trouble, e ? "This is the last version it wrote." : "This one uses the standard lines. Press Write it differently to try again.");
  if (e?.v.length > 1) {
    const go = d => { const book = saved.get("book", []); book.find(b => b.id === job.id).i = e.i + d; saved.set("book", book); showResume(job, folio, extra, ui); };
    const prev = button("btn quiet", "Previous", null, () => go(-1)), next = button("btn quiet", "Next", null, () => go(1)), row = el("div", "actions");
    prev.disabled = e.i === 0; next.disabled = e.i === e.v.length - 1; row.append(prev, next);
    note(`Version ${e.i + 1} of ${e.v.length}`, "The last 5 versions for each job are kept.", row);
  }
  if (mode === "ai") {
    const n = textOf(r).length;
    note("Written for this job", r.repeats ? `${n - r.repeats} of its ${n} lines have never been on a resume this app wrote before.` : `None of its ${n} lines have been on a resume this app wrote before.`,
      ...(r.swapped ? [`${r.swapped} ${r.swapped > 1 ? "lines didn't" : "line didn't"} pass the checks, so a saved true line was used there.`] : []), ...(r.reviewed ? [] : ["The second fact check didn't run this time, so read it extra carefully."]));
    if (r.gaps?.length) note("The employer also wants", r.gaps.join(". ") + ".", "Nothing in your facts shows these yet.");
    if (/lite/.test(r.model || "")) note("Written by the lighter AI", "The stronger free ones were used up or busy. Try again tomorrow for a better version.");
  } else {
    if (std.last) note("Different from your last one", `${keys.length - same} of ${keys.length} lines aren't on the resume you made before this.`);
    if (!hasKey) { const a = el("a", "btn quiet", "Set it up"); a.href = "#settings"; note("Want endless versions?", "Add a free Gemini key and an AI writes every resume from scratch.", a); }
  }
  if (hasKey) {
    const box = el("textarea"); box.id = "posting"; box.rows = 5; box.placeholder = "Paste the job posting"; box.setAttribute("aria-label", "Job posting text"); box.value = posts[job.id] || "";
    note(job.needs?.length ? "Make it fit even better" : "Paste the posting first", job.needs?.length ? "It already read the main points of this posting. Pasting all of it gives a stronger resume." : "This posting couldn't be read automatically. Without it, the AI only knows the job title, so the resume will be weaker.", box, button("btn quiet", "Write for this posting", "description", () => {
      const all = Object.entries({ ...saved.get("posts", {}), [job.id]: box.value.trim().slice(0, 7000) }).slice(-25); saved.set("posts", Object.fromEntries(all)); showResume(job, folio, extra, ui, true);
    }));
  }
  if (job.no.length) note("Not on this resume", "The job also wants " + job.no.join(", ") + ".", "If you have any of these, add them to your portfolio and make the resume again.");
  if (!job.skills?.length) note("Check the posting", "Its skills weren't in the listing, so this one goes by the job title.");
  note("Before you send it", "Read every line once. You should be able to talk about each one in an interview.", ...(phone ? [] : ["Add your phone number in settings to show it here."]));
  const scale = () => { const k = Math.min(1, frame.clientWidth / 816); sheet.style.transform = `scale(${k})`; frame.style.height = 1056 * k + "px"; };
  scale(); new ResizeObserver(scale).observe(page);
}
