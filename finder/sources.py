import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

# Community job lists on GitHub. {year} is filled in when the finder runs, so next year's
# list is picked up by itself once it exists, and this file never needs a year typed in.
LISTS = {
    "zapply": "zapplyjobs/Canada-Jobs-{year}",                      # entry-level and new grad, refreshed every few minutes
    "csjobs": "mazentalsam/Canada-CS-Internships-New-Grad",         # internships, co-ops and new grad, refreshed hourly
    "whoshiring": "whoshiringtech/Canada-Tech-Internships-{year}",  # internships and entry-level, refreshed daily
    "negarprh": "negarprh/Canadian-Tech-Internships-{year}",        # internships
}
LIST_REPORT = {}   # how many rows each list gave on this run, or why it failed
PORTFOLIO = "https://firestore.googleapis.com/v1/projects/kairos-portfolio/databases/(default)/documents/portfolio/main"
AGENT = {"User-Agent": "kairos-job-radar/1.0 (personal job search)", "Accept": "application/json, text/plain, */*"}


def get(url, tries=2):
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=25) as r:
                return r.read().decode("utf-8", "replace")
        except Exception:
            if attempt == tries - 1:
                raise
            time.sleep(2)


def get_json(url):
    return json.loads(get(url))


def post_json(url, body):
    headers = {**AGENT, "Content-Type": "application/json", "Accept": "application/json"}
    with urllib.request.urlopen(urllib.request.Request(url, json.dumps(body).encode(), headers), timeout=20) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def unwrap(v):
    """Firestore wraps every value in its type. This takes the wrapping off."""
    if "mapValue" in v:
        return {k: unwrap(x) for k, x in v["mapValue"].get("fields", {}).items()}
    if "arrayValue" in v:
        return [unwrap(x) for x in v["arrayValue"].get("values", [])]
    if "integerValue" in v:
        return int(v["integerValue"])
    return next(iter(v.values()), None)


def portfolio():
    return unwrap({"mapValue": {"fields": get_json(PORTFOLIO)["fields"]}})


def list_text(repo):
    """Reads a list's README. For a list named by year, the newest year that exists wins."""
    if "{year}" not in repo:
        return get(f"https://raw.githubusercontent.com/{repo}/main/README.md")
    this_year = datetime.now(ZoneInfo("America/Toronto")).year
    for year in (this_year + 1, this_year, this_year - 1):
        try:
            return get(f"https://raw.githubusercontent.com/{repo.format(year=year)}/main/README.md", tries=1)
        except urllib.error.HTTPError as error:
            if error.code != 404:
                raise
    raise LookupError(f"no list found for {repo}")


def when(value):
    """Turns a list's posted date into YYYY-MM-DD: '3d', '2w', '5h', 'Today', 'Jan 2' or 'Dec 25, 2026'."""
    value = re.sub(r"<[^>]+>|\*|^(first seen|posted|updated)\s+", "", str(value or "").strip(), flags=re.I).strip()
    today = datetime.now(ZoneInfo("America/Toronto")).date()
    m = re.fullmatch(r"(\d+)\s*(mo|m|h|d|w|y)\w*", value, re.I)
    if m:
        n, unit = int(m[1]), m[2].lower()
        days = {"h": 0, "m": 0, "d": n, "w": 7 * n, "mo": 30 * n, "y": 365 * n}[unit]
        return (today - timedelta(days=days)).isoformat()
    if re.fullmatch(r"today|just now|new", value, re.I):
        return today.isoformat()
    m = re.fullmatch(r"([A-Za-z]{3})[a-z]*\.? (\d{1,2})", value)
    months = "jan feb mar apr may jun jul aug sep oct nov dec".split()
    if m and m[1].lower() in months:
        month, day = months.index(m[1].lower()) + 1, int(m[2])
        year = today.year if (month, day) <= (today.month, today.day) else today.year - 1
        return f"{year}-{month:02d}-{day:02d}"
    return value


def clean_link(link):
    """Drops tracking tags so the same job is recognised wherever it was listed."""
    parts = urllib.parse.urlsplit(link)
    query = urllib.parse.urlencode([(k, v) for k, v in urllib.parse.parse_qsl(parts.query) if not k.lower().startswith("utm_")])
    return urllib.parse.urlunsplit(parts._replace(query=query))


def text_of(cell):
    """A table cell without its links, pictures, bold marks or emoji."""
    cell = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", cell)
    cell = re.sub(r"<[^>]+>|\*\*|\\(?=[()])", "", cell)
    return re.sub(r"[^\w\s&.,:;'’()/+#@-]", "", cell).strip(" -")


def read_list(name, repo):
    """Every job row in one list. The table's header says which column is which."""
    columns, section, company = {}, "", ""
    for line in list_text(repo).splitlines():
        if line.startswith("#"):
            if re.match(r"##\s", line):   # the big headings say internship or new grad, the small ones only the field
                section = line.lower()
            continue
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if set("".join(cells)) <= set("-: "):
            continue
        if text_of(cells[0]).lower() == "company" and len(cells) >= 4:
            columns = {text_of(c).lower(): i for i, c in enumerate(cells)}
            continue
        if not columns or len(cells) < len(columns):
            continue
        col = lambda *names: next((cells[columns[n]] for n in names if n in columns), "")
        links = re.findall(r"\]\((https://(?!img\.)[^)\s]+)\)", col("apply"))
        if not links:   # archived or closed
            continue
        first = text_of(cells[0])
        company = company if first in ("↳", "") else first
        intern = "intern" in section or "co-op" in section
        title = text_of(col("role", "position", "title"))
        levelled = re.search(r"\b(II|III|IV|[2-5]|lead|staff|principal|manager|architect|director|head|intermediate|mid|premier|officer|experienced)\b", title, re.I)
        early = ("new grad" in section or "entry" in section or "junior" in section or name == "zapply") and not levelled
        yield {"title": title, "company": company,
               "place": (lambda p: p if re.search(r"canada", p, re.I) else (p + ", Canada").lstrip(", "))(text_of(col("location"))), "link": clean_link(links[-1]),
               "posted": when(col("posted", "date posted", "age")), "employment": "Intern" if intern else "",
               "early": early and not intern, "source": name}


def public_list():
    """All the community lists together. One list failing never stops the others."""
    LIST_REPORT.clear()
    seen, gave = set(), 0
    for name, repo in LISTS.items():
        try:
            found = list(read_list(name, repo))
            LIST_REPORT[name] = len(found)
        except Exception as error:
            LIST_REPORT[name] = f"failed: {error}"[:90]
            continue
        for row in found:
            if row["link"] not in seen:
                seen.add(row["link"])
                gave += 1
                yield row
    if not gave and LIST_REPORT and all(isinstance(v, str) for v in LIST_REPORT.values()):
        raise RuntimeError("every list failed")


def requisition(link):
    """The employer's own job number in a Workday link, so one job is never listed twice."""
    m = re.match(r"https://([\w-]+)\.wd\d+\.myworkdayjobs\.com/.*_(R-?\w*\d{4,})(?:-\d{1,2})?/?(?:\?.*)?$", link)
    return f"{m[1]}/{m[2]}" if m else ""


def posting(job):
    """Adds the full description, from Workday or from the job data most career pages carry for search engines."""
    if "myworkdayjobs.com" in job["link"]:
        return workday(job)
    for block in re.findall(r"<script[^>]*ld\+json[^>]*>(.*?)</script>", get(job["link"], 1), re.S | re.I):
        try:
            data = json.loads(block, strict=False)
        except ValueError:
            continue
        for d in data if isinstance(data, list) else data.get("@graph", [data]):
            if isinstance(d, dict) and d.get("@type") == "JobPosting" and d.get("description"):
                return {**job, "text": d["description"]}
    return job


def workday(job):
    """Adds the full description to a Workday link."""
    m = re.match(r"https://([\w-]+)\.(wd\d+)\.myworkdayjobs\.com/(?:[a-z]{2}-[A-Z]{2}/)?([^/]+)/(job/.+?)(?:\?.*)?$", job["link"])
    if not m:
        return job
    time.sleep(PAUSE / 3)
    info = get_json(f"https://{m[1]}.{m[2]}.myworkdayjobs.com/wday/cxs/{m[1]}/{m[3]}/{m[4]}").get("jobPostingInfo", {})
    if job.get("source") == "workday":
        country, spot = (info.get("country") or {}).get("descriptor", ""), (info.get("location") or "").split(":")[-1]
        place = job["place"] if not job.get("check_place") else (spot.title() if spot.isupper() else spot) + ", " + country
        return {**job, "text": info.get("jobDescription", ""), "mode": info.get("remoteType") or "", "deadline": info.get("endDate"), "place": place, "check_place": False,
                "posted": info.get("startDate") or job["posted"], "employment": job["employment"] + " " + str(info.get("timeType") or "")}
    return {**job, "text": info.get("jobDescription", ""), "mode": info.get("remoteType") or "", "deadline": info.get("endDate"),
            "employment": "Intern " + str(info.get("timeType") or "")}


def greenhouse(board):
    for j in get_json(f"https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true").get("jobs", []):
        yield {"title": j["title"], "company": j.get("company_name") or board, "place": (j.get("location") or {}).get("name", ""),
               "link": j["absolute_url"], "posted": j.get("first_published") or j.get("updated_at"), "text": j.get("content", ""), "deadline": j.get("application_deadline")}


def ashby(board):
    name = urllib.parse.unquote(board)
    for j in get_json(f"https://api.ashbyhq.com/posting-api/job-board/{board}").get("jobs", []):
        if j.get("isListed") is False:
            continue
        spots = [j.get("location") or ""] + [s.get("location") or "" for s in j.get("secondaryLocations") or []]
        country = ((j.get("address") or {}).get("postalAddress") or {}).get("addressCountry") or ""
        yield {"title": j["title"], "company": name.replace("-", " ").title(), "place": " / ".join(filter(None, spots)) + (", Canada" if "canada" in country.lower() else ""),
               "link": j["jobUrl"], "posted": j.get("publishedAt"), "text": j.get("descriptionPlain") or j.get("descriptionHtml"),
               "employment": j.get("employmentType"), "mode": j.get("workplaceType") or ("Remote" if j.get("isRemote") else "")}


def lever(board):
    for j in get_json(f"https://api.lever.co/v0/postings/{board}?mode=json"):
        c = j.get("categories") or {}
        text = "\n".join([j.get("descriptionPlain") or "", *[f"{x.get('text', '')}\n{x.get('content', '')}" for x in j.get("lists") or []], j.get("additionalPlain") or ""])
        yield {"title": j["text"], "company": board.replace("-", " ").title(), "place": " / ".join(c.get("allLocations") or [c.get("location") or ""]) + (", Canada" if j.get("country") == "CA" else ""),
               "link": j["hostedUrl"], "posted": j.get("createdAt"), "text": text, "employment": c.get("commitment"), "mode": j.get("workplaceType")}


def recruitee(board):
    for j in get_json(f"https://{board}.recruitee.com/api/offers/").get("offers", []):
        mode = "Hybrid" if j.get("hybrid") else "Remote" if j.get("remote") else "On-site" if j.get("on_site") else ""
        yield {"title": j["title"], "company": j.get("company_name") or board, "place": ", ".join(filter(None, [j.get("city"), j.get("country")])),
               "link": j.get("careers_url"), "posted": (j.get("published_at") or "")[:10], "text": (j.get("description") or "") + (j.get("requirements") or ""),
               "employment": j.get("employment_type_code"), "mode": mode}


NAMES = {"rbc": "Royal Bank of Canada", "bmo": "BMO", "capitalone": "Capital One", "mastercard": "Mastercard", "soti": "SOTI", "rockwellautomation": "Rockwell Automation", "intactfc": "Intact", "cboe": "Cboe", "cibc": "CIBC",
         "tmx": "TMX", "olg": "OLG", "cae": "CAE", "nvidia": "NVIDIA", "canadiantirecorporation": "Canadian Tire", "bdo": "BDO", "ia": "iA Financial", "investpsp": "PSP Investments", "geaerospace": "GE Aerospace", "brucepower": "Bruce Power"}
STUDENT = r"\bintern(ship)?\b|co-?op\b|\bstudent|\bsummer\b|\bstage\b|stagiaire"


BUSY, PAUSE = [], 3


def workday_site(board):
    """Asks an employer's own Workday site for its newest tech jobs in Canada."""
    host, server, site = board.split("/")
    if BUSY:
        return
    root, seen = f"https://{host}.{server}.myworkdayjobs.com", set()
    for words in ("software Canada", "data Canada"):
        time.sleep(PAUSE)
        try:
            found = post_json(f"{root}/wday/cxs/{host}/{site}/jobs", {"appliedFacets": {}, "limit": 20, "offset": 0, "searchText": words}).get("jobPostings", [])
        except urllib.error.HTTPError as error:
            if error.code == 429:   # asked to slow down, so leave Workday alone until the next run
                BUSY.append(board)
                print("Workday asked to slow down at", board)
                return
            raise
        for j in found:
            path, title, spot = j.get("externalPath"), j.get("title") or "", j.get("locationsText") or ""
            if not path or path in seen:
                continue
            seen.add(path)
            age = re.search(r"today|yesterday|(\d+)", j.get("postedOn") or "", re.I)
            days = 0 if not age or age[0].lower() == "today" else 1 if age[0].lower() == "yesterday" else int(age[1])
            student = bool(re.search(STUDENT, title, re.I))
            sure = "canada" in spot.lower()
            if not sure and not student:
                continue
            yield {"title": title, "company": NAMES.get(host, host.title()), "place": spot if sure else spot + ", Canada", "check_place": not sure, "link": f"{root}/{site}{path}",
                   "posted": (datetime.now(ZoneInfo("America/Toronto")).date() - timedelta(days=days)).isoformat(), "employment": "Intern" if student else "", "source": "workday"}


BOARDS = {"workday": workday_site, "greenhouse": greenhouse, "ashby": ashby, "lever": lever, "recruitee": recruitee}
SLUGS = {"greenhouse": r"(?:boards|job-boards)\.greenhouse\.io/([\w-]+)", "ashby": r"jobs\.ashbyhq\.com/([\w.%-]+)", "lever": r"jobs\.lever\.co/([\w-]+)", "recruitee": r"([\w-]+)\.recruitee\.com"}


def discover(links, known):
    """Every company board the list links to joins the search on its own."""
    boards = {kind: list(names) for kind, names in known.items()}
    for kind, pattern in SLUGS.items():
        for name in re.findall(pattern, "\n".join(links)):
            if name not in boards.setdefault(kind, []) and name != "embed":
                boards[kind].append(name)
    for host, server, site in re.findall(r"https://([\w-]+)\.(wd\d+)\.myworkdayjobs\.com/(?:[a-z]{2}-[A-Z]{2}/)?([^/]+)/job/", "\n".join(links)):
        if f"{host}/{server}/{site}" not in boards.setdefault("workday", []) and len(boards["workday"]) < 45:
            boards["workday"].append(f"{host}/{server}/{site}")
    return boards


ADZUNA = ["junior developer", "software co-op", "new grad software", "machine learning intern", "junior data analyst", "IT support", "help desk", "junior QA tester", "part time developer", "junior web developer", "cybersecurity analyst junior", "embedded software intern"]


def adzuna(hour):
    """Wider search across Canada. Runs only when the two free Adzuna keys are set."""
    key, app = os.environ.get("ADZUNA_KEY"), os.environ.get("ADZUNA_ID")
    if not (key and app):
        return
    for i in range(3):
        what = ADZUNA[(hour * 3 + i) % len(ADZUNA)]
        query = urllib.parse.urlencode({"app_id": app, "app_key": key, "what": what, "max_days_old": 7, "sort_by": "date", "results_per_page": 50})
        for j in get_json(f"https://api.adzuna.com/v1/api/jobs/ca/search/1?{query}").get("results", []):
            spot = (j.get("location") or {}).get("display_name", "")
            yield {"title": j["title"], "company": (j.get("company") or {}).get("display_name") or "Company not named", "place": spot + ", Canada",
                   "link": j["redirect_url"].split("?")[0], "posted": j.get("created"), "text": j.get("description"),
                   "employment": j.get("contract_time") or j.get("contract_type"), "early": bool(re.search(r"help ?desk|it support|service desk", j["title"], re.I))}
