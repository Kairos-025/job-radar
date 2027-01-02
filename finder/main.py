import base64
import hashlib
import json
import os
import re
import sys
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).parent))
import rules
import sources

ROOT = Path(__file__).parent.parent
DATA = ROOT / "app" / "data"
# New jobs must be posted within FRESH_DAYS. Older ones stay stored so the ones you applied to don't vanish.
FRESH_DAYS, KEEP_DAYS, MOST_JOBS, DETAILS_PER_RUN = 7, 60, 600, 60


def read(path, fallback):
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return fallback


def job_id(job):
    key = re.sub(r"[^a-z0-9]+", "-", f"{job['company']} {job['title']} {job['place'].split('/')[0]}".lower()).strip("-")
    return key[:60].strip("-") + "-" + hashlib.sha1(key.encode()).hexdigest()[:6]


def match(job, have, strong):
    wanted = job["skills"]
    if not wanted:
        return 0
    known = lambda s: s.lower() in have or (s == "C++" and "c/c++" in have) or (s == "Git" and "github" in have)
    return sum(known(s) for s in wanted) / len(wanted) + 0.05 * sum(s.lower() in strong for s in wanted)


def clock():
    return datetime.now(ZoneInfo("America/Toronto")).strftime("%Y-%m-%d %H:%M")


def device(d):
    """A short public nickname for a device. It can't be turned back into the code."""
    return hashlib.sha256(d["sub"]["endpoint"].encode()).hexdigest()[:10]


WORKDAY_PER_RUN = 6
SLOTS = ("PUSH_ALERTS", "PUSH_ALERTS_PC")   # the phone's code and the computer's code


def saved_codes():
    return [code for slot in SLOTS for code in os.environ.get(slot, "").split()]


def known_devices(old):
    """Which devices have a code saved, and whether the last alert reached them. None means no code is saved."""
    codes = saved_codes()
    if not codes:
        return None
    names = []
    for code in codes:
        try:
            names.append(device(json.loads(base64.urlsafe_b64decode(code + "=" * (-len(code) % 4)))))
        except Exception:
            names.append("unreadable")
    return {n: REACHED.get(n) or (old or {}).get(n) or {"ok": None, "at": ""} for n in names}


REACHED = {}   # what happened to each device this run


def push(title, body, link=""):
    """Sends to every device whose code is saved in one of the SLOTS secrets."""
    from pywebpush import webpush
    sent = 0
    for code in saved_codes():
        name = "unreadable"
        try:
            d = json.loads(base64.urlsafe_b64decode(code + "=" * (-len(code) % 4)))
            name = device(d)
            webpush(d["sub"], json.dumps({"title": title, "body": body, "hash": link}), vapid_private_key=d["key"],
                    vapid_claims={"sub": "mailto:john73@uwindsor.ca"}, ttl=43200, timeout=20, headers={"Urgency": "high"})   # high, or Android holds it while the phone rests
            sent += 1
            REACHED[name] = {"ok": True, "at": clock()}
        except Exception as error:
            status = getattr(getattr(error, "response", None), "status_code", "")
            print("one device not reached:", type(error).__name__, status)
            if status in (404, 410) or name == "unreadable":
                REACHED[name] = {"ok": False, "at": clock()}
    print(f"alert sent to {sent} device(s)")
    return sent


def wording(jobs):
    """Names the jobs in the alert itself: the companies in the title, then each job and its city."""
    if len(jobs) == 1:
        j = jobs[0]
        return f"New: {j['title']}", [f"{j['company']}, {j['place'].replace(', Canada', '')}", *([f"Closes {j['deadline']}"] if j.get("deadline") else [])]
    firms = list(dict.fromkeys(j["company"] for j in jobs))
    title = f"{len(jobs)} new jobs: " + ", ".join(firms[:3]) + (f" +{len(firms) - 3}" if len(firms) > 3 else "")
    return title, [f"• {j['title']}, {j['company']} ({j['place'].split(',')[0]})" for j in jobs[:7]] + ([f"and {len(jobs) - 7} more"] if len(jobs) > 7 else [])


def notify(jobs, now):
    topic, devices = os.environ.get("NTFY_TOPIC"), saved_codes()
    if not jobs or not (topic or devices):
        return False
    title, lines = wording(jobs)
    if devices:
        sent = push(title, "\n".join(lines), f"#job-{jobs[0]['id']}" if len(jobs) == 1 else "#jobs")
        if not topic:
            return bool(sent)
    body = {"topic": topic, "title": title, "message": "\n".join(lines), "tags": ["satellite"]}
    if os.environ.get("APP_URL"):
        body["click"] = os.environ["APP_URL"] + (f"#job-{jobs[0]['id']}" if len(jobs) == 1 else "")
    urllib.request.urlopen(urllib.request.Request("https://ntfy.sh/", json.dumps(body).encode(), {"Content-Type": "application/json"}), timeout=20)
    return True


def run(now=None):
    now = now or datetime.now(ZoneInfo("America/Toronto"))
    today, stamp = now.date(), now.strftime("%Y-%m-%d %H:%M")
    old = read(DATA / "jobs.json", {"jobs": []})
    jobs = {j["id"]: j for j in old["jobs"]}
    state = read(ROOT / "finder" / "state.json", {"waiting": []})
    report, first_run = {}, not jobs

    try:
        folio = sources.portfolio()
    except Exception as error:
        print("portfolio not reached, using the last copy:", error)
        folio = state.get("portfolio") or {}
    is_open = (folio.get("status") or {}).get("open", True) is not False
    skills = [s for group in folio.get("skills") or [] for s in group.get("items") or []]
    strong = {s.lower() for s in folio.get("strong") or []}
    state["portfolio"] = {"status": {"open": is_open}, "skills": folio.get("skills") or [], "strong": folio.get("strong") or []}
    if not is_open:
        print("Paused: the portfolio says not open to work.")
        save(old["jobs"], {**old, "paused": True, "checked": stamp, "alerts": known_devices(old.get("alerts"))}, state)
        return []

    def collect(name, rows):
        try:
            rows = list(rows)
            report[name] = len(rows)
            return rows
        except Exception as error:
            report[name] = f"failed: {error}"[:90]
            return []

    listed = collect("list", sources.public_list())
    boards = sources.discover([j["link"] for j in listed], read(ROOT / "finder" / "companies.json", {}))
    if boards.get("workday"):   # a few employers at a time, so their sites are never flooded
        turn = now.hour * 2 + (now.minute >= 30)
        boards["workday"] = [boards["workday"][(turn * WORKDAY_PER_RUN + i) % len(boards["workday"])] for i in range(min(WORKDAY_PER_RUN, len(boards["workday"])))]
    raw = [j for kind, names in boards.items() for name in names for j in collect(f"{kind}/{name}", sources.BOARDS[kind](name))]
    raw += collect("adzuna", sources.adzuna(now.hour))

    saved_links = {j["link"]: k for k, j in jobs.items()}
    seen_reqs = {r for j in jobs.values() if (r := sources.requisition(j["link"]))}
    seen_links, fresh, details = {j["link"] for j in jobs.values()}, [], 0
    for item in raw + listed:
        if not item.get("link") or not item["link"].startswith("https://"):
            continue
        if item["link"] in seen_links:
            known = jobs.get(saved_links.get(item["link"]))
            if known and "needs" not in known and not item.get("text") and details < DETAILS_PER_RUN:   # saved before postings were read
                details += 1
                try:
                    item = sources.posting(item)
                except Exception:
                    pass
            if known and item.get("text") and not rules.judge(item):   # the full posting shows it isn't a fit
                jobs.pop(known["id"], None)
            elif known and not known.get("needs"):
                known["needs"] = rules.needs(item.get("text"))
            continue
        if sources.requisition(item["link"]) in seen_reqs:   # the same job on another of the employer's pages
            continue
        posted = rules.day(item.get("posted"))
        if posted and posted < (today - timedelta(days=FRESH_DAYS)).isoformat():
            continue
        if not item.get("text") and details < DETAILS_PER_RUN and rules.judge(item):
            details += 1
            try:
                item = sources.posting(item)
            except Exception:
                pass
        if item.get("check_place"):   # its country is not confirmed yet
            continue
        job = rules.judge(item, skills)
        if not job:
            continue
        job["id"] = job_id(job)
        seen_links.add(job["link"])
        if sources.requisition(job["link"]):
            seen_reqs.add(sources.requisition(job["link"]))
        if job["id"] not in jobs:
            job["found"] = stamp
            jobs[job["id"]] = job
            fresh.append(job)

    still_listed = {j["link"] for j in listed}
    read_ok = {name for name, count in sources.LIST_REPORT.items() if isinstance(count, int) and count > 0}
    list_ok = isinstance(report.get("list"), int) and report["list"] > 0
    if list_ok:
        by_link = {j["link"]: j.get("source", "list") for j in listed}
        for k in jobs.values():
            if k["link"] in by_link:
                k["listed"] = by_link[k["link"]]
    cutoff = (today - timedelta(days=KEEP_DAYS)).isoformat()
    kept = [j for j in jobs.values()
            if not (j["deadline"] and j["deadline"] < today.isoformat())
            and (j["posted"] or j["found"][:10]) >= cutoff
            and not (list_ok and j.get("listed") and j["link"] not in still_listed
                     and ("negarprh" if j["listed"] is True else j["listed"]) in read_ok)]
    kept.sort(key=lambda j: (j["found"], j["posted"]), reverse=True)
    kept = kept[:MOST_JOBS]

    have = {s.lower() for s in skills}
    waiting = list(dict.fromkeys([*state.get("waiting", []), *([] if first_run else [j["id"] for j in fresh])]))
    ready = sorted((j for j in kept if j["id"] in waiting), key=lambda j: -match(j, have, strong))
    if 7 <= now.hour <= 22:
        try:
            notify(ready, now)
            waiting = []
        except Exception as error:
            print("alert not sent, will retry:", error)
    state["waiting"] = waiting

    save(kept, {"checked": stamp, "paused": False, "sources": {"working": sum(isinstance(v, int) for v in report.values()), "total": len(report)}, "alerts": known_devices(old.get("alerts"))}, state)
    for name, count in {**{f"list/{k}": v for k, v in sources.LIST_REPORT.items()}, **report}.items():
        print(f"{name}: {count}")
    print(f"{len(fresh)} new, {len(kept)} on the radar")
    return fresh


def save(jobs, info, state):
    DATA.mkdir(parents=True, exist_ok=True)
    info = {k: v for k, v in info.items() if k != "jobs"}
    info["slots"] = [slot for slot in SLOTS if os.environ.get(slot, "").strip()]
    body = ",\n".join(json.dumps(j, ensure_ascii=False) for j in jobs)
    (DATA / "jobs.json").write_text(json.dumps(info, ensure_ascii=False)[:-1] + ', "jobs": [\n' + body + "\n]}\n", "utf-8")
    (ROOT / "finder" / "state.json").write_text(json.dumps(state, ensure_ascii=False), "utf-8")


if __name__ == "__main__":
    if os.environ.get("TEST_ALERT") == "true":
        newest = read(DATA / "jobs.json", {"jobs": []})["jobs"][:3]
        push("Test alert. Real ones look like this:", "\n".join(wording(newest)[1]) if len(newest) > 1 else "Alerts are working on this device.", "#jobs")
    run()
