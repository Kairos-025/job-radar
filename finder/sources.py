import json
import os
import re
import time
import urllib.parse
import urllib.request

LIST = "https://raw.githubusercontent.com/negarprh/Canadian-Tech-Internships-2027/main/README.md"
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


def public_list():
    """The community list of Canadian tech internships."""
    company = ""
    for line in get(LIST).splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if not line.startswith("|") or len(cells) < 5 or cells[0] in ("Company",) or set(cells[0]) <= set("-: "):
            continue
        company = company if cells[0] == "↳" else re.sub(r"\[([^\]]+)\]\([^)]*\)|\*", r"\1", cells[0])
        link = re.search(r"\]\((https://(?!img\.)[^)\s]+)\)\s*$", cells[3])
        if link:
            yield {"title": cells[1], "company": company, "place": cells[2] + ", Canada", "link": link[1],
                   "posted": cells[4], "employment": "Intern", "source": "list"}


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
    info = get_json(f"https://{m[1]}.{m[2]}.myworkdayjobs.com/wday/cxs/{m[1]}/{m[3]}/{m[4]}").get("jobPostingInfo", {})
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


BOARDS = {"greenhouse": greenhouse, "ashby": ashby, "lever": lever, "recruitee": recruitee}
SLUGS = {"greenhouse": r"(?:boards|job-boards)\.greenhouse\.io/([\w-]+)", "ashby": r"jobs\.ashbyhq\.com/([\w.%-]+)", "lever": r"jobs\.lever\.co/([\w-]+)", "recruitee": r"([\w-]+)\.recruitee\.com"}


def discover(links, known):
    """Every company board the list links to joins the search on its own."""
    boards = {kind: list(names) for kind, names in known.items()}
    for kind, pattern in SLUGS.items():
        for name in re.findall(pattern, "\n".join(links)):
            if name not in boards.setdefault(kind, []) and name != "embed":
                boards[kind].append(name)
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
