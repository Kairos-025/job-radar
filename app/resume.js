/* Builds a one-page resume from the portfolio for one job. It only reorders and picks from what is there. */
const bold = t => String(t).split("**");
const bare = t => String(t).replaceAll("**", "");
const clean = t => String(t).replace(/^[#>] /, "").replace(/\s*[—–]\s*(?=\D)/g, ", ").replace(/;/g, ",").trim();
const span = t => String(t || "").replace(/\s*[–—-]\s*(?=now|present|\d|[A-Z][a-z]{2} )/i, " – ").replace(/\bnow\b/i, "Present").replace(/\s·.*$/, "");

function plan(job, folio, extra, { strongIn, knows }) {
  const wanted = [...(job.skills || [])], text = (job.title + " " + wanted.join(" ")).toLowerCase();
  const hits = s => wanted.filter(w => bare(s).toLowerCase().includes(w.toLowerCase())).length;
  const projects = folio.projects.map(p => {
    const more = Object.entries(extra.projects || {}).find(([k]) => p.title.startsWith(k))?.[1] || {};
    const stack = more.stack || p.stack, bullets = (more.bullets || p.bullets).map(clean);
    const overlap = new Set([...stack, ...p.stack]).size ? [...new Set([...stack, ...p.stack])].filter(s => wanted.some(w => w.toLowerCase() === s.toLowerCase() || (w === "C++" && s === "C/C++"))).length : 0;
    const ai = /\bai\b|machine learning|\bml\b|data|llm/.test(text) && /ai|llm|learn|fraud|strategy/i.test(p.title) ? 2 : 0;
    const low = /embedded|firmware|gpu|graphics|game|compiler|c\+\+/.test(text) && /3d|engine|reality/i.test(p.title) ? 2 : 0;
    const web = /web|full|front|back|mobile/.test(text) && /html|react|express/i.test(p.stack.join()) ? 2 : 0;
    return { title: more.name || p.title.split(":")[0], date: span(p.date), stack: stack.slice(0, 6), bullets: bullets.map((b, i) => ({ b, n: hits(b) * 2 + (/\d/.test(b) ? 1 : 0) - i * .1 })).sort((a, b) => b.n - a.n).slice(0, 3).map(x => x.b), score: overlap * 2 + ai + low + web };
  }).map((p, i) => ({ ...p, score: p.score - i * .1 })).sort((a, b) => b.score - a.score).slice(0, 4);
  const first = s => wanted.some(w => w.toLowerCase() === s.toLowerCase()) ? 0 : strongIn(s) ? 1 : 2;
  const groups = folio.groups.map(g => ({ group: g.group, items: g.items.map((s, i) => [s, first(s), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(x => x[0]).slice(0, 13) })).filter(g => g.items.length);
  const practices = (extra.skills || []).filter(s => wanted.includes(s));
  if (practices.length) groups.push({ group: "Practices", items: practices });
  const used = projects.flatMap(p => p.stack), tool = /^(git|github|vs code|eclipse|excel)$/i;
  const inProject = s => used.find(u => u.toLowerCase() === s.toLowerCase() || (s === "C++" && /^(c|c\/c\+\+)$/i.test(u)));
  const top = [...new Set([...wanted.filter(knows).map(inProject), ...used.filter(strongIn), ...used].filter(s => s && !tool.test(s)))].slice(0, 4);
  const role = bare(job.title).replace(/\s*[(,–-]?\s*(winter|summer|fall|spring)?\s*20\d\d.*$/i, "").replace(/[(\s,–-]+$/, "");
  const proof = projects.flatMap(p => p.bullets).find(b => /\d/.test(b));
  const summary = [`Computer Science student seeking the **${role}** role, with projects in ${top.slice(0, -1).map(s => `**${s}**`).join(", ")} and **${top.at(-1)}**`];
  const school = folio.education.map(e => ({ title: clean(e.title), org: clean(e.org).split(" · "), when: span(e.when).replace(/ – 20\d\d$/, " – Present"), bullets: (e.bullets || []).map(clean) }));
  const work = folio.experience.map(e => ({ title: clean(e.title), org: clean(e.org).split(" · "), when: span(e.when), bullets: (e.bullets || []).map(clean).slice(0, 3) }));
  const robots = work.find(w => /mentor/i.test(w.title));
  summary.push("Led a **Scrum team** of 4 to an early delivery" + (robots ? " and taught programming basics to high school students" : ""));
  return { summary, groups, projects, school, work, certs: folio.certificates.map(c => `${clean(c.title)} (${clean(c.org).split(" · ")[0]})`), proof };
}

function render(sheet, r, el, phone) {
  const rich = (tag, t) => { const n = el(tag); bold(t).forEach((x, i) => n.append(i % 2 ? el("b", "", x) : x)); return n; };
  const ul = items => { const u = el("ul"); items.forEach(t => u.append(rich("li", t))); return u; };
  const row = (a, b, tag = "span") => { const d = el("div", "row"); const l = el("span"), x = el("span"); l.append(...[].concat(a)); x.append(tag === "i" ? el("i", "", b) : b); d.append(l, x); return d; };
  const contact = [phone, "john73@uwindsor.ca", "linkedin.com/in/ekemini-john-47730b226"].filter(Boolean).join(" | ");
  sheet.replaceChildren(el("h1", "", "Ekemini John"), el("p", "line", contact), el("p", "line", "github.com/Kairos-025 | kairos-025.github.io/kairos-portfolio"));
  const add = (t, ...n) => sheet.append(el("h2", "", t), ...n);
  add("Summary", ul(r.summary));
  add("Education", ...r.school.flatMap(e => [row(el("b", "", e.title), e.when), row(el("i", "", e.org[0]), e.org[1] || "", "i"), ...(e.bullets.length ? [ul(["**Coursework**: " + e.bullets[0]])] : [])]));
  add("Technical Skills", ...[...r.groups, ...(r.certs.length ? [{ group: "Awards & Certificates", items: r.certs }] : [])].map(g => { const p = el("p", "sk"); p.append(el("b", "", g.group), ": " + g.items.join(", ")); return p; }));
  add("Projects", ...r.projects.flatMap(p => [row([el("b", "", p.title), " | ", el("i", "", p.stack.join(", "))], p.date), ul(p.bullets)]));
  add("Experience", ...r.work.flatMap(w => [row(el("b", "", w.title), w.when), row(el("i", "", w.org[0]), w.org[1] || "", "i"), ul(w.bullets)]));
}

const esc = t => String(t).replace(/[\\&%$#_{}~^]/g, c => ({ "\\": "\\textbackslash{}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" }[c] || "\\" + c)).replaceAll("–", "--").replaceAll("’", "'");
const tex = t => bold(t).map((x, i) => i % 2 ? `\\textbf{${esc(x)}}` : esc(x)).join("");
function latex(r, head, phone) {
  const items = a => ` \\resumeItemListStart\n${a.map(t => `  \\resumeItem{${tex(t)}}`).join("\n")}\n \\resumeItemListEnd\n`;
  const block = s => `\\resumeSubHeadingListStart\n${s}\\resumeSubHeadingListEnd\n`;
  const sub = (e, b) => ` \\resumeSubheading{${esc(e.title)}}{${esc(e.when)}}{${esc(e.org[0])}}{${esc(e.org[1] || "")}}\n${b.length ? items(b) : ""}`;
  return `${head}\\begin{document}
\\begin{center}
 \\textbf{\\Huge \\scshape Ekemini John} \\\\ \\vspace{1pt}
 \\small ${phone ? esc(phone) + " $|$ " : ""}\\href{mailto:john73@uwindsor.ca}{john73@uwindsor.ca} $|$ \\href{https://www.linkedin.com/in/ekemini-john-47730b226/}{linkedin.com/in/ekemini-john-47730b226} \\\\
 \\href{https://www.github.com/Kairos-025/}{github.com/Kairos-025} $|$ \\href{https://kairos-025.github.io/kairos-portfolio/}{kairos-025.github.io/kairos-portfolio}
\\end{center}

\\section{Summary}
${items(r.summary)}
\\section{Education}
${block(r.school.map(e => sub(e, e.bullets.slice(0, 1).map(b => "**Coursework**: " + b))).join(""))}
\\section{Technical Skills}
\\begin{itemize}[leftmargin=0.15in, label={}]
 \\small{\\item{
${[...r.groups, ...(r.certs.length ? [{ group: "Awards & Certificates", items: r.certs }] : [])].map(g => ` \\textbf{${esc(g.group)}}{: ${esc(g.items.join(", "))}}`).join(" \\\\\n")}
 }}
\\end{itemize}

\\section{Projects}
${block(r.projects.map(p => ` \\resumeProjectHeading{\\textbf{${esc(p.title)}} $|$ \\emph{${esc(p.stack.join(", "))}}}{${esc(p.date)}}\n${items(p.bullets)}`).join(""))}
\\section{Experience}
${block(r.work.map(w => sub(w, w.bullets)).join(""))}
\\end{document}
`;
}

export async function showResume(job, folio, extra, ui) {
  const { $, el, button, saved, toast } = ui, page = $("resume-page"), phone = saved.get("phone", "");
  const r = plan(job, folio, extra, ui), file = `Ekemini_John_${job.company}_${job.title}`.replace(/[^A-Za-z0-9]+/g, "_").slice(0, 70).replace(/_$/, "") + "_Resume";
  const back = el("a", "back no-print", "← back to jobs"); back.href = "#job-" + job.id;
  const acts = el("div", "hero-actions no-print"), frame = el("div", "r-frame"), sheet = el("div", "sheet"), side = el("aside", "r-side no-print"), grid = el("div", "r-grid");
  acts.append(button("btn solid", "Save as PDF", "picture_as_pdf", () => { const t = document.title; document.title = file; print(); document.title = t; }),
    button("btn", "Download LaTeX", "code", async () => {
      const head = await fetch("data/template.txt").then(x => x.text()), a = el("a");
      a.href = URL.createObjectURL(new Blob([latex(r, head, phone)], { type: "text/plain" })); a.download = file + ".tex"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }));
  const note = (t, ...p) => { const n = el("div", "now-item"); n.append(el("span", "eyebrow", t), ...p.map(x => el("p", "", x))); side.append(n); };
  if (job.no.length) note("Not on this resume", "The job also wants " + job.no.join(", ") + ".", "If you have any of these, add them to your portfolio and make the resume again.");
  if (!job.skills?.length) note("Check the posting", "Its skills weren't in the listing, so this is your general resume for the role.");
  note("Before you send it", "Read every line once. This picks and orders what's on your portfolio. It doesn't rewrite it.", ...(phone ? [] : ["Add your phone number in settings to show it here."]));
  frame.append(sheet); grid.append(frame, side);
  page.replaceChildren(back, el("h1", "pp-title no-print", "Resume for " + job.company), el("p", "pp-summary no-print", job.title), acts, grid);
  page.querySelector(".pp-title").classList.add("no-print");
  await document.fonts.load('13px "LM"').catch(() => {}); await document.fonts.ready;
  const fits = () => sheet.scrollHeight <= sheet.clientHeight;
  render(sheet, r, el, phone);
  const trims = [() => r.work.length > 2 && r.work.pop(), () => r.projects.length > 3 && r.projects.pop(), () => r.groups.forEach(g => g.items.splice(10)), () => r.work.forEach(w => w.bullets.splice(2)), () => r.projects.at(-1).bullets.splice(2), () => r.certs.splice(1), () => r.projects.forEach(p => p.bullets.splice(2))];
  for (const t of trims) { if (fits()) break; t(); render(sheet, r, el, phone); }
  if (!fits()) toast("This one runs past a page. Download the LaTeX and trim it.");
  const scale = () => { const k = Math.min(1, frame.clientWidth / 816); sheet.style.transform = `scale(${k})`; frame.style.height = 1056 * k + "px"; };
  scale(); new ResizeObserver(scale).observe(page);
}
