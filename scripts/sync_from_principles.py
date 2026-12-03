#!/usr/bin/env python3
"""Add missing BIQ company and principle shells from kindel/principles.

Supports principles index v3, where a principle's id is a number and the
kebab name lives in slug. A company's id is still its directory name.

Also syncs aliases from upstream term labels (kind: alias, equivalent, or
facet) and facet labels from facets.json as a union with existing aliases
so search cannot get worse.

Also copies each company's Further reading catalog from
data/teaching/<company>/index.json. The field name stays `blog`.
"""

from __future__ import annotations

import json
import os
import re
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BANK = ROOT / "data" / "questions.json"
INDEX_URL = os.environ.get(
    "PRINCIPLES_INDEX_URL",
    "https://raw.githubusercontent.com/kindel/principles/main/data/index.json",
)
PRINCIPLE_URL_TEMPLATE = os.environ.get(
    "PRINCIPLES_DATA_URL",
    "https://raw.githubusercontent.com/kindel/principles/main/data/{company}/{slug}.json",
)
FACETS_URL = os.environ.get(
    "PRINCIPLES_FACETS_URL",
    "https://raw.githubusercontent.com/kindel/principles/main/data/facets.json",
)
SHA_URL = os.environ.get(
    "PRINCIPLES_SHA_URL",
    "https://api.github.com/repos/kindel/principles/commits/main",
)
TEACHING_INDEX_URL = os.environ.get(
    "PRINCIPLES_TEACHING_INDEX_URL",
    "https://raw.githubusercontent.com/kindel/principles/main/data/teaching/{company}/index.json",
)

HOWTO = [
    "Pick two or three questions per assigned {item}.",
    "Prefer tell-me-about-a-time over opinion questions.",
    "Probe with STAR: Situation, Task, Action (what you did), Result (measure it).",
    "Items marked Manager are aimed at people-manager candidates.",
]


def normalize_for_uniqueness(s: str) -> str:
    """Normalize a string the same way search does in js/biq.js.

    Casefold, treat hyphen/space/& consistently. Used to dedupe aliases.
    """
    s = s.lower()
    s = s.replace("&", " and ")
    s = re.sub(r"[^a-z0-9]+", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def fetch_facets() -> dict:
    """Fetch facets.json and return a dict mapping facet id to label."""
    try:
        with urllib.request.urlopen(FACETS_URL, timeout=30) as r:
            data = json.load(r)
        return {f["id"]: f["label"] for f in data.get("facets", [])}
    except Exception:
        return {}


def fetch_principle_detail(company: str, slug: str) -> dict | None:
    """Fetch a single principle's full record from kindel/principles."""
    url = PRINCIPLE_URL_TEMPLATE.format(company=company, slug=slug)
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return json.load(r)
    except Exception:
        return None


def extract_alias_labels(principle_detail: dict) -> list[str]:
    """Extract labels from terms with kind alias, equivalent, or facet."""
    labels = []
    for term in principle_detail.get("terms", []):
        kind = term.get("kind", "")
        if kind in ("alias", "equivalent", "facet"):
            label = term.get("label", "")
            if label:
                labels.append(label)
    return labels


def union_aliases(existing: list[str], upstream: list[str]) -> list[str]:
    """Union existing aliases with upstream, preserving existing casing.

    When normalized forms match, keep the existing version. Add new ones
    from upstream using upstream's casing.
    """
    # Build lookup from normalized form to existing alias
    existing_by_norm = {}
    for a in existing:
        n = normalize_for_uniqueness(a)
        if n and n not in existing_by_norm:
            existing_by_norm[n] = a

    result = list(existing)
    for u in upstream:
        n = normalize_for_uniqueness(u)
        if not n:
            continue
        if n not in existing_by_norm:
            result.append(u)
            existing_by_norm[n] = u

    return result


def sync_aliases(bank: dict, idx: dict, dry_run: bool = False) -> list[str]:
    """Sync aliases from kindel/principles for all companies.

    For each principle, fetches the full record from upstream and unions:
    - alias/equivalent/facet term labels from the principle detail
    - facet labels from facets.json for facets listed in index.json v4

    idx is the already-fetched index.json, the same one main() built shells
    from. Fetching it again here could observe a different upstream commit
    mid-run, so shells and aliases in one PR would disagree.

    Only modifies the aliases array; questions and other fields are untouched.

    Returns a list of changes made (or that would be made in dry_run mode).
    """
    # Build a lookup of principle id -> facet ids from index.json v4
    pid_to_facet_ids: dict[int, list[str]] = {}
    for c in idx.get("companies", []):
        for p in c.get("principles", []):
            pid = p.get("id")
            if isinstance(pid, int) and p.get("facets"):
                pid_to_facet_ids[pid] = p["facets"]

    # Fetch facet id -> label mapping
    facet_labels = fetch_facets()

    changes = []
    for company in bank.get("companies", []):
        cid = company.get("id", "")
        for principle in company.get("principles", []):
            slug = principle.get("slug", "")
            pid = principle.get("id")
            if not slug:
                continue

            detail = fetch_principle_detail(cid, slug)

            # Collect upstream labels from term details
            upstream_labels = extract_alias_labels(detail) if detail else []

            # Add facet labels from facets.json based on index.json facets array
            if isinstance(pid, int) and pid in pid_to_facet_ids:
                for facet_id in pid_to_facet_ids[pid]:
                    label = facet_labels.get(facet_id)
                    if label and label not in upstream_labels:
                        upstream_labels.append(label)

            if not upstream_labels:
                continue

            existing = principle.get("aliases", [])
            merged = union_aliases(existing, upstream_labels)

            if merged != existing:
                added = [a for a in merged if a not in existing]
                if added:
                    changes.append(f"{cid}/{slug}: +{added}")
                if not dry_run:
                    principle["aliases"] = merged

    return changes


def load_index() -> dict:
    with urllib.request.urlopen(INDEX_URL, timeout=30) as r:
        return json.load(r)


def principles_sha() -> str:
    req = urllib.request.Request(
        SHA_URL, headers={"Accept": "application/vnd.github+json", "User-Agent": "kindel-cascade"}
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r).get("sha", "unknown")
    except Exception:
        return "unknown"


def item_for(set_name: str) -> str:
    if set_name == "10x Mindset":
        return "10x factor"
    # A mindset is a set title, not a singular item label. "Pick a the
    # medtronic mindset" is what happens if we singularize the title itself.
    if set_name.endswith("Mindset"):
        return "principle"
    words = set_name.split()
    last = words[-1]
    if last.endswith("s") and not last.endswith("ss"):
        last = last[:-1]
    if last.lower() in ("principle", "value", "factor"):
        last = last.lower()
    return " ".join(words[:-1] + [last])


def kind_for(item: str) -> str:
    low = item.lower()
    if "factor" in low:
        return "factor"
    if "value" in low:
        return "value"
    return "lp"


def principle_shell(p: dict, item: str) -> dict:
    """Build a new principle shell from upstream v3 data.

    In v3, p["id"] is a number and p["slug"] is the kebab name. Aliases derive
    from name and slug, never from the numeric id.
    """
    name = p["name"]
    pid = p["id"]
    slug = p.get("slug", "")
    aliases = [name.lower()]
    slug_as_words = slug.replace("-", " ")
    if slug_as_words and slug_as_words not in aliases:
        aliases.append(slug_as_words)
    shell = {
        "id": pid,
        "slug": slug,
        "name": name,
        "aliases": aliases,
        "kind": kind_for(item),
        "questions": [],
    }
    if p.get("group"):
        shell["group"] = p["group"]
    if p.get("facets"):
        shell["facets"] = list(p["facets"])
    return shell


def new_company_note(company: dict) -> str:
    """How a brand new shell relates to the fixed question bank.

    Facets are the only inheritance path. A company with none stays
    questionless, and the sync report has to say so.
    """
    faceted = any(p.get("facets") for p in company.get("principles", []))
    if faceted:
        return "empty questions; inherits the fixed bank via facets"
    return "empty questions; no facets, so no questions yet"


def stamp_facets(bank: dict, idx: dict) -> int:
    """Copy facet ids from the principles index onto every bank principle.

    The question list stays the fixed set. Facets are how a later company
    inherits those questions. Empty questions on a faceted principle is
    correct; the app resolves them at runtime.
    """
    by_pid = {}
    for c in idx.get("companies", []):
        for p in c.get("principles", []):
            pid = p.get("id")
            if isinstance(pid, int):
                by_pid[pid] = p.get("facets") or []
    n = 0
    for c in bank.get("companies", []):
        for p in c.get("principles", []):
            pid = p.get("id")
            if not isinstance(pid, int):
                continue
            want = by_pid.get(pid)
            if want:
                if p.get("facets") != want:
                    p["facets"] = list(want)
                    n += 1
            elif "facets" in p:
                del p["facets"]
                n += 1
    return n


def company_shell(c: dict) -> dict:
    item = item_for(c["set"])
    shell = {
        "id": c["id"],
        "name": c["name"],
        "set": c["set"],
        "source": c.get("source", ""),
        "howTo": [line.format(item=item) for line in HOWTO],
        "examples": False,
        "item": item,
        "principles": [principle_shell(p, item) for p in c.get("principles", [])],
    }
    preamble = c.get("preamble")
    if isinstance(preamble, str) and preamble.strip():
        shell["preamble"] = preamble
    return shell


def https_url(url: object) -> bool:
    """True for an https URL that can be used as an href."""
    if not isinstance(url, str) or not url.startswith("https://"):
        return False
    if any(ch.isspace() for ch in url):
        return False
    return not any(ch in url for ch in "<>\"'\\")


def reading_list(blog: object) -> list[dict]:
    """Keep Further reading entries a visitor can open.

    Each catalog entry is title, url, and note. Anything else is dropped,
    including a non-https URL, so the shell cannot grow a link the catalog
    does not already contain.
    """
    if not isinstance(blog, list):
        return []
    out = []
    for item in blog:
        if not isinstance(item, dict):
            continue
        title = item.get("title")
        url = item.get("url")
        note = item.get("note")
        if not isinstance(title, str) or not title.strip():
            continue
        if not isinstance(note, str) or not note.strip():
            continue
        if not https_url(url):
            continue
        out.append({"title": title, "url": url, "note": note})
    return out


def sync_reading(existing: dict, blog: object) -> bool:
    """Copy the company Further reading catalog onto a shell.

    `blog` is the list from the teaching index, or None when that file could
    not be fetched. None leaves the shell alone so a network miss does not
    wipe links the last sync stored.
    """
    if blog is None:
        return False
    want = reading_list(blog)
    if want:
        if existing.get("blog") != want:
            existing["blog"] = want
            return True
        return False
    if "blog" in existing:
        del existing["blog"]
        return True
    return False


def fetch_teaching_blog(company: str):
    """Return the catalog blog list, or None if the file could not be read."""
    url = TEACHING_INDEX_URL.format(company=company)
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            data = json.load(r)
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    blog = data.get("blog")
    return [] if blog is None else blog


def sync_preamble(existing: dict, upstream: dict) -> bool:
    """Copy or remove the opening paragraph on a company that already exists.

    company_shell only runs for a new id. A later edit upstream has to land
    on the shell that is already in the bank.
    """
    want = upstream.get("preamble")
    if isinstance(want, str) and want.strip():
        if existing.get("preamble") != want:
            existing["preamble"] = want
            return True
        return False
    if "preamble" in existing:
        del existing["preamble"]
        return True
    return False


def insert_at(bank: dict, idx: dict, cid: str) -> int:
    """Index position for a new company, matching the principles manifest."""
    order = [c["id"] for c in idx.get("companies", [])]
    existing = [c["id"] for c in bank.get("companies", [])]
    if cid not in order:
        return len(existing)
    at = 0
    for prev in order[:order.index(cid)]:
        if prev in existing:
            at = existing.index(prev) + 1
    return at


def main() -> int:
    idx = load_index()
    sha = principles_sha()
    bank = json.loads(BANK.read_text())
    by_id = {c["id"]: c for c in bank.get("companies", [])}
    added_companies = []
    added_principles = []
    preamble_changes = []
    reading_changes = []

    for c in idx.get("companies", []):
        cid = c["id"]
        if cid not in by_id:
            shell = company_shell(c)
            bank["companies"].insert(insert_at(bank, idx, cid), shell)
            by_id[cid] = shell
            added_companies.append(cid)
            existing = shell
        else:
            existing = by_id[cid]
            if sync_preamble(existing, c):
                preamble_changes.append(cid)
            item = existing.get("item") or item_for(c["set"])

            have_by_id = {}
            have_by_slug = {}
            for ep in existing.get("principles", []):
                if isinstance(ep.get("id"), int):
                    have_by_id[ep["id"]] = ep
                if ep.get("slug"):
                    have_by_slug[ep["slug"]] = ep
                elif isinstance(ep.get("id"), str):
                    have_by_slug[ep["id"]] = ep

            for p in c.get("principles", []):
                pid = p["id"]
                slug = p.get("slug", "")
                if pid in have_by_id:
                    continue
                if slug in have_by_slug:
                    continue
                existing.setdefault("principles", []).append(principle_shell(p, item))
                added_principles.append(f"{cid}/{slug or pid}")

        if sync_reading(existing, fetch_teaching_blog(cid)):
            reading_changes.append(cid)

    # Sync aliases from upstream term labels (alias + equivalent kinds)
    alias_changes = sync_aliases(bank, idx)
    facet_stamps = stamp_facets(bank, idx)
    default_change = ""
    if idx.get("companies"):
        want_default = idx["companies"][0]["id"]
        if bank.get("defaultCompany") != want_default:
            bank["defaultCompany"] = want_default
            default_change = want_default

    lines = [f"principles {sha}", ""]
    if added_companies:
        lines.append("new companies:")
        lines.extend(
            f"  {cid} ({new_company_note(by_id[cid])})" for cid in added_companies)
    if added_principles:
        lines.append("new principles (empty questions):")
        lines.extend(f"  {x}" for x in added_principles)
    if alias_changes:
        lines.append("alias updates from upstream terms:")
        lines.extend(f"  {x}" for x in alias_changes)
    if facet_stamps:
        lines.append("facet ids stamped on %d principles" % facet_stamps)
    if preamble_changes:
        lines.append("preamble updates:")
        lines.extend(f"  {x}" for x in preamble_changes)
    if reading_changes:
        lines.append("further reading updates:")
        lines.extend(f"  {x}" for x in reading_changes)
    if default_change:
        lines.append(f"default company: {default_change}")
    if not any((added_companies, added_principles, alias_changes,
                facet_stamps, preamble_changes, reading_changes, default_change)):
        lines.append("no missing companies or principles; aliases, facets, and further reading are up to date")
        print("\n".join(lines))
        return 0

    BANK.write_text(json.dumps(bank, indent=2, ensure_ascii=False) + "\n")
    report = ROOT / ".kindel" / "last-sync.txt"
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text("\n".join(lines) + "\n")
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
