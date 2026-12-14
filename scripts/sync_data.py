#!/usr/bin/env python3
"""
Syncs Binding of Isaac: Rebirth (through Repentance+) item data from the official
bindingofisaacrebirth.wiki.gg MediaWiki API, pairs each item with its fast
external wiki CDN icon path (zero self-hosted image egress), extracts dominant
pixel-art sprite colors for visual color filtering, and writes a compact
data/items.json bundle.

Usage:
    python scripts/sync_data.py
    python scripts/sync_data.py --no-colors   # Skip pixel color sampling (faster)
"""

from __future__ import annotations

import argparse
import colorsys
import concurrent.futures
import datetime as dt
import gzip
import json
import re
import struct
import sys
import warnings
import zlib
from collections import Counter
from pathlib import Path
from typing import Any
from urllib.parse import unquote

import requests
from bs4 import BeautifulSoup, MarkupResemblesLocatorWarning, NavigableString, Tag

warnings.filterwarnings("ignore", category=MarkupResemblesLocatorWarning)

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "data" / "items.json"

WIKIGG_API = "https://bindingofisaacrebirth.wiki.gg/api.php"
FANDOM_API = "https://bindingofisaacrebirth.fandom.com/api.php"
IMG_BASE = "https://static.wikia.nocookie.net/bindingofisaacre_gamepedia/images/"
IMG_SUFFIX = "/revision/latest"
WIKI_BASE = "https://bindingofisaacrebirth.wiki.gg/wiki/"

REQ_HEADERS = {"User-Agent": "IsaacItemLookupSync/1.0 (+https://bindingofisaacrebirth.wiki.gg)"}
IMG_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36",
    "Referer": "https://bindingofisaacrebirth.fandom.com/",
}

CATEGORIES = [
    {"id": "active", "name": "Activated Collectibles", "short": "Active", "group": "collectible"},
    {"id": "passive", "name": "Passive Collectibles", "short": "Passive", "group": "collectible"},
    {"id": "trinket", "name": "Trinkets", "short": "Trinkets", "group": "trinket"},
    {"id": "tarot", "name": "Major Arcana Cards", "short": "Tarot", "group": "card"},
    {"id": "tarot-rev", "name": "Reversed Major Arcana", "short": "Reversed Tarot", "group": "card"},
    {"id": "playing", "name": "Playing Cards", "short": "Playing", "group": "card"},
    {"id": "card-other", "name": "Special Cards", "short": "Special Cards", "group": "card"},
    {"id": "rune-left", "name": "Left Pointing Runes", "short": "Left Runes", "group": "rune"},
    {"id": "rune-right", "name": "Right Pointing Runes", "short": "Right Runes", "group": "rune"},
    {"id": "rune-other", "name": "Other Runes", "short": "Other Runes", "group": "rune"},
    {"id": "soul", "name": "Soul Stones", "short": "Soul Stones", "group": "rune"},
    {"id": "consumable-other", "name": "Other Consumables", "short": "Other", "group": "rune"},
]
CAT_INDEX = {c["id"]: i for i, c in enumerate(CATEGORIES)}

DLCS = ["Rebirth", "Afterbirth", "Afterbirth+", "Repentance"]
COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "pink", "brown", "white", "black"]
COLOR_INDEX = {c: i for i, c in enumerate(COLORS)}

POOL_PAGES = [
    ("Treasure Room", "Treasure_Room_(Item_Pool)"),
    ("Boss", "Boss_(Item_Pool)"),
    ("Shop", "Shop_(Item_Pool)"),
    ("Devil Room", "Devil_Room_(Item_Pool)"),
    ("Angel Room", "Angel_Room_(Item_Pool)"),
    ("Secret Room", "Secret_Room_(Item_Pool)"),
    ("Curse Room", "Curse_Room_(Item_Pool)"),
    ("Library", "Library_(Item_Pool)"),
    ("Planetarium", "Planetarium_(Item_Pool)"),
    ("Ultra Secret Room", "Ultra_Secret_Room_(Item_Pool)"),
    ("Golden Chest", "Golden_Chest_(Item_Pool)"),
    ("Red Chest", "Red_Chest_(Item_Pool)"),
    ("Wooden Chest", "Wooden_Chest_(Item_Pool)"),
    ("Old Chest", "Old_Chest_(Item_Pool)"),
    ("Mom's Chest", "Mom's_Chest_(Item_Pool)"),
    ("Crane Game", "Crane_Game_(Item_Pool)"),
    ("Beggar", "Beggar_(Item_Pool)"),
    ("Devil Beggar", "Devil_Beggar_(Item_Pool)"),
    ("Key Master", "Key_Master_(Item_Pool)"),
    ("Bomb Bum", "Bomb_Bum_(Item_Pool)"),
    ("Battery Bum", "Battery_Bum_(Item_Pool)"),
    ("Rotten Beggar", "Rotten_Beggar_(Item_Pool)"),
    ("Shell Game", "Shell_Game_(Item_Pool)"),
    ("Baby Shop", "Baby_Shop_(Item_Pool)"),
]

CF_VAL_RE = re.compile(r"cf-val-(\d+)")
FANDOM_IMG_RE = re.compile(
    r"https?://static\.wikia\.nocookie\.net/bindingofisaacre_gamepedia/images/(.+?)/revision/latest"
)


def fetch_parsed_html(api_url: str, page: str, session: requests.Session) -> str:
    resp = session.get(
        api_url,
        params={"action": "parse", "page": page, "prop": "text", "format": "json"},
        headers=REQ_HEADERS,
        timeout=30,
    )
    resp.raise_for_status()
    data = resp.json()
    if "error" in data:
        raise RuntimeError(f"Wiki API error for {page}: {data['error']}")
    return data["parse"]["text"]["*"]


def get_cf_val(tag: Tag) -> int | None:
    for cls in tag.get("class", []):
        m = CF_VAL_RE.match(cls)
        if m:
            return int(m.group(1))
    return None


def detect_dlc(cell: Tag) -> int:
    """Return DLC index: 0=Rebirth, 1=Afterbirth, 2=Afterbirth+, 3=Repentance."""
    for img in cell.find_all("img"):
        title = (img.get("title") or "").lower()
        alt = (img.get("alt") or "").lower()
        val = get_cf_val(img)
        if "repentance" in title or val in (8, 16, 24):
            return 3
        if "afterbirth †" in title or "afterbirth+" in title or "and afterbirth)" in alt or val == 28:
            return 2
        if "afterbirth" in title or "(except in rebirth)" in alt or val == 30:
            return 1
    return 0


def clean_whitespace(text: str) -> str:
    text = text.replace("\u200d", "").replace("\xa0", " ")
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    text = re.sub(r"\(\s+", "(", text)
    text = re.sub(r"\s+\)", ")", text)
    text = re.sub(r"\s+/\s+/\s+", " / ", text)
    text = re.sub(r"^/\s*|\s*/$", "", text).strip()
    return text


def clean_rich_text(cell: Tag) -> str:
    """
    Convert a wiki.gg table cell into clean, readable latest-version (Repentance+) text.
    Resolves DLC-switched alternatives (cf-context-alt, dlc-slideshow, and <br>-delimited
    obsolete Rebirth/AB/AB+ lines) cleanly while annotating Repentance+-only notes.
    """
    clone = BeautifulSoup(str(cell), "html.parser")
    root = clone.find("td") or clone

    # 1. Resolve dlc-slideshow blocks (pick the Repentance+ slide, else Repentance, else last)
    for slide in root.select(".dlc-slideshow"):
        dts = slide.find_all("dt")
        dds = slide.find_all("dd")
        chosen = None
        for dt_el, dd_el in zip(dts, dds):
            img = dt_el.find("img", class_="dlc")
            val = get_cf_val(img) if img else None
            if val is not None and (val & 16):
                chosen = dd_el.get_text(" ", strip=True)
        if chosen is None and dds:
            chosen = dds[-1].get_text(" ", strip=True)
        slide.replace_with(NavigableString(f" {chosen or ''} "))

    # 2. Resolve inline cf-context-alt alternatives (e.g. "37.5 / 15" -> "15")
    for parent in list(root.find_all(True)):
        alts = [c for c in parent.children if isinstance(c, Tag) and "cf-context-alt" in (c.get("class") or [])]
        if not alts:
            continue
        keep_any_latest = False
        for alt in alts:
            dlc_img = alt.find("img", class_="dlc")
            val = get_cf_val(dlc_img) if dlc_img else None
            if val is not None and (val & 16):
                keep_any_latest = True
        if keep_any_latest:
            for alt in alts:
                dlc_img = alt.find("img", class_="dlc")
                val = get_cf_val(dlc_img) if dlc_img else None
                if val is not None and not (val & 16):
                    # Also remove adjacent "/" text sibling
                    nxt = alt.next_sibling
                    if isinstance(nxt, NavigableString) and nxt.strip() == "/":
                        nxt.extract()
                    else:
                        prv = alt.previous_sibling
                        if isinstance(prv, NavigableString) and prv.strip() == "/":
                            prv.extract()
                    alt.decompose()

    # 3. Split on <br> to filter out obsolete DLC-only lines
    segments: list[list[Any]] = [[]]
    for child in list(root.children):
        if isinstance(child, Tag) and child.name == "br":
            segments.append([])
        else:
            segments[-1].append(child)

    kept_lines: list[str] = []
    for seg in segments:
        if not seg:
            continue
        # Check if segment starts with an obsolete DLC indicator (not in Repentance+)
        first_tag = None
        for node in seg:
            if isinstance(node, NavigableString) and not node.strip():
                continue
            if isinstance(node, Tag):
                first_tag = node
            break

        frag_soup = BeautifulSoup("".join(str(x) for x in seg), "html.parser")
        seg_dlc_vals = [get_cf_val(im) for im in frag_soup.find_all("img", class_="dlc")]
        seg_has_latest = any(v is not None and (v & 16) for v in seg_dlc_vals)

        obsolete = False
        rep_plus_only = False
        if first_tag is not None:
            dlc_img = first_tag if (first_tag.name == "img" and "dlc" in (first_tag.get("class") or [])) else None
            if dlc_img is None and first_tag.name == "span":
                inner_img = first_tag.find("img", class_="dlc")
                if inner_img and first_tag.get_text(strip=True) == "":
                    dlc_img = inner_img
            if dlc_img is not None:
                val = get_cf_val(dlc_img)
                if val is not None:
                    if not (val & 16) and not seg_has_latest and len(segments) > 1:
                        obsolete = True
                    elif val == 16 and not any(v is not None and v != 16 for v in seg_dlc_vals):
                        rep_plus_only = True

        if obsolete:
            continue

        # Handle inline obsolete prefixes inside a single mixed paragraph
        # e.g. "[not Rep+] old text [Rep+] new text" -> keep latest clauses
        if seg_has_latest:
            for dlc_im in list(frag_soup.find_all("img", class_="dlc")):
                val = get_cf_val(dlc_im)
                if val is not None and not (val & 16):
                    # Remove short inline text immediately after this obsolete icon up to next dlc icon
                    sib = dlc_im.next_sibling
                    to_remove = []
                    hit_latest = False
                    while sib is not None:
                        if isinstance(sib, Tag) and sib.name == "img" and "dlc" in (sib.get("class") or []):
                            nxt_val = get_cf_val(sib)
                            if nxt_val is not None and (nxt_val & 16):
                                hit_latest = True
                            break
                        to_remove.append(sib)
                        sib = sib.next_sibling
                    if hit_latest:
                        for node in to_remove:
                            node.extract()
                        dlc_im.decompose()

        for sup in frag_soup.find_all("sup"):
            sup.decompose()
        for img in frag_soup.find_all("img"):
            val = get_cf_val(img) if "dlc" in (img.get("class") or []) else None
            if val == 16:
                img.replace_with(NavigableString(" [Rep+] "))
            else:
                img.decompose()
        line = clean_whitespace(frag_soup.get_text(" "))
        if line:
            if rep_plus_only and not line.startswith("[Rep+]"):
                line = f"[Rep+] {line}"
            kept_lines.append(line)

    result = " ".join(kept_lines) if len(kept_lines) <= 1 else "\n".join(kept_lines)
    if not result.strip():
        # Safety fallback: return plain cleaned text without dropping segments
        for img in root.find_all("img"):
            img.decompose()
        result = clean_whitespace(root.get_text(" "))
    return result.strip()


def parse_quality(cell: Tag | None) -> tuple[int | None, int | None]:
    """Return (latest_quality, repentance_quality_if_different)."""
    if cell is None:
        return None, None
    slide = cell.select_one(".dlc-slideshow")
    if slide:
        rep_q = None
        rep_plus_q = None
        last_q = None
        for dt_el, dd_el in zip(slide.find_all("dt"), slide.find_all("dd")):
            txt = dd_el.get_text(strip=True)
            if not txt.isdigit():
                continue
            qval = int(txt)
            last_q = qval
            img = dt_el.find("img", class_="dlc")
            val = get_cf_val(img) if img else None
            if val is not None:
                if val & 16:
                    rep_plus_q = qval
                if (val & 8) and not (val & 16):
                    rep_q = qval
        latest = rep_plus_q if rep_plus_q is not None else last_q
        diff_rep = rep_q if (rep_q is not None and rep_q != latest) else None
        return latest, diff_rep

    txt = cell.get_text(strip=True)
    m = re.search(r"\b([0-4])\b", txt)
    return (int(m.group(1)), None) if m else (None, None)


def extract_wiki_slug(cell: Tag) -> str:
    a = cell.find("a", href=True)
    if not a:
        return ""
    href = a["href"]
    if href.startswith("/wiki/"):
        return href[len("/wiki/") :]
    return ""


def normalize_fandom_img(url: str) -> str | None:
    if not url:
        return None
    m = FANDOM_IMG_RE.search(url)
    if not m:
        return None
    return m.group(1)


def parse_fandom_icon_map(session: requests.Session) -> tuple[dict[str, str], dict[str, str]]:
    """
    Fetch Fandom API pages solely to collect clean `static.wikia.nocookie.net`
    image paths keyed by Entity ID (`5.100.xxx`, `5.350.xxx`, `5.300.xxx`)
    plus Transformation appearance images keyed by Transformation name.
    """
    icon_by_id: dict[str, str] = {}
    for page in ("Items", "Trinkets", "Cards_and_Runes"):
        html = fetch_parsed_html(FANDOM_API, page, session)
        soup = BeautifulSoup(html, "html.parser")
        for table in soup.select("table.wikitable"):
            rows = table.find_all("tr")
            if not rows:
                continue
            hdrs = [th.get_text(strip=True) for th in rows[0].find_all(["th", "td"])]
            if "ID" not in hdrs or "Icon" not in hdrs:
                continue
            id_i = hdrs.index("ID")
            icon_i = hdrs.index("Icon")
            for row in rows[1:]:
                tds = row.find_all("td")
                if len(tds) <= max(id_i, icon_i):
                    continue
                eid = tds[id_i].get_text(strip=True)
                imgs = tds[icon_i].find_all("img")
                if not eid or not imgs:
                    continue
                raw_url = imgs[0].get("data-src") or imgs[0].get("src") or ""
                rel = normalize_fandom_img(raw_url)
                if rel:
                    icon_by_id[eid] = rel

    # Transformations appearance images
    tr_imgs: dict[str, str] = {}
    tr_html = fetch_parsed_html(FANDOM_API, "Transformations", session)
    tr_soup = BeautifulSoup(tr_html, "html.parser")
    tr_table = tr_soup.select_one("table.wikitable")
    if tr_table:
        for row in tr_table.find_all("tr")[1:]:
            tds = row.find_all("td")
            if len(tds) < 3:
                continue
            name = clean_whitespace(tds[1].get_text(" "))
            img = tds[2].find("img")
            if img:
                rel = normalize_fandom_img(img.get("data-src") or img.get("src") or "")
                if rel:
                    tr_imgs[name.lower()] = rel

    return icon_by_id, tr_imgs


def parse_items_page(session: requests.Session) -> list[dict[str, Any]]:
    html = fetch_parsed_html(WIKIGG_API, "Items", session)
    soup = BeautifulSoup(html, "html.parser")
    tables = soup.select("table.wikitable")
    items: list[dict[str, Any]] = []

    for table_idx, cat_id in ((0, "active"), (1, "passive")):
        table = tables[table_idx]
        for row in table.find_all("tr")[1:]:
            tds = row.find_all("td")
            if len(tds) < 5:
                continue
            name = clean_whitespace(tds[0].get_text(" "))
            eid = tds[1].get_text(strip=True)
            if not name or not eid.startswith("5.100."):
                continue

            dlc = detect_dlc(tds[0])
            slug = extract_wiki_slug(tds[0])
            quote = clean_whitespace(tds[3].get_text(" "))
            desc = clean_rich_text(tds[4])
            qual, rep_qual = parse_quality(tds[5] if len(tds) > 5 else None)

            recharge = None
            if cat_id == "active":
                imgs = tds[2].find_all("img")
                if len(imgs) > 1:
                    recharge = (imgs[1].get("alt") or imgs[1].get("title") or "").strip() or None

            entry: dict[str, Any] = {
                "id": eid,
                "n": name,
                "c": CAT_INDEX[cat_id],
                "d": dlc,
                "qt": quote,
                "ds": desc,
                "w": slug,
            }
            if qual is not None:
                entry["q"] = qual
            if rep_qual is not None:
                entry["qr"] = rep_qual
            if recharge:
                entry["r"] = recharge
            items.append(entry)

    return items


def parse_trinkets_page(session: requests.Session) -> list[dict[str, Any]]:
    html = fetch_parsed_html(WIKIGG_API, "Trinkets", session)
    soup = BeautifulSoup(html, "html.parser")
    table = soup.select_one("table.wikitable")
    items: list[dict[str, Any]] = []
    if not table:
        return items

    for row in table.find_all("tr")[1:]:
        tds = row.find_all("td")
        if len(tds) < 5:
            continue
        name = clean_whitespace(tds[0].get_text(" "))
        eid = tds[1].get_text(strip=True)
        if not name or not eid.startswith("5.350."):
            continue
        items.append(
            {
                "id": eid,
                "n": name,
                "c": CAT_INDEX["trinket"],
                "d": detect_dlc(tds[0]),
                "qt": clean_whitespace(tds[3].get_text(" ")),
                "ds": clean_rich_text(tds[4]),
                "w": extract_wiki_slug(tds[0]),
            }
        )
    return items


def classify_card_table(h2_text: str, h3_text: str) -> str | None:
    h2 = h2_text.lower()
    h3 = h3_text.lower()
    if "voiceover" in h2:
        return None
    if "soul stones" in h2:
        return "soul"
    if h2.startswith("other"):
        return "consumable-other"
    if "runes" in h2:
        if "left" in h3:
            return "rune-left"
        if "right" in h3:
            return "rune-right"
        return "rune-other"
    if "special cards" in h2:
        if h3 == "playing cards":
            return "playing"
        return "card-other"
    if "cards" in h2:
        if "reversed" in h3:
            return "tarot-rev"
        if "major arcana" in h3:
            return "tarot"
        if "playing" in h3:
            return "playing"
        return "card-other"
    return None


def parse_cards_and_runes_page(session: requests.Session) -> list[dict[str, Any]]:
    html = fetch_parsed_html(WIKIGG_API, "Cards_and_Runes", session)
    soup = BeautifulSoup(html, "html.parser")
    items: list[dict[str, Any]] = []

    for table in soup.select("table.wikitable"):
        rows = table.find_all("tr")
        if not rows:
            continue
        hdrs = [th.get_text(strip=True) for th in rows[0].find_all(["th", "td"])]
        if "Name" not in hdrs or "ID" not in hdrs or "Description" not in hdrs:
            continue

        h2 = table.find_previous("h2")
        h3 = table.find_previous("h3")
        h2_text = (h2.get_text(strip=True) if h2 else "").replace("[edit]", "")
        h3_text = (h3.get_text(strip=True) if h3 else "").replace("[edit]", "")
        cat_id = classify_card_table(h2_text, h3_text)
        if not cat_id:
            continue

        name_i = hdrs.index("Name")
        id_i = hdrs.index("ID")
        msg_i = hdrs.index("Message") if "Message" in hdrs else -1
        unlock_i = hdrs.index("Unlock method") if "Unlock method" in hdrs else -1
        desc_i = hdrs.index("Description")

        for row in rows[1:]:
            tds = row.find_all("td")
            if len(tds) <= max(name_i, id_i, desc_i):
                continue
            name = clean_whitespace(tds[name_i].get_text(" "))
            eid = tds[id_i].get_text(strip=True)
            if not name or not eid.startswith("5.300."):
                continue

            entry: dict[str, Any] = {
                "id": eid,
                "n": name,
                "c": CAT_INDEX[cat_id],
                "d": detect_dlc(tds[name_i]),
                "qt": clean_whitespace(tds[msg_i].get_text(" ")) if msg_i >= 0 else "",
                "ds": clean_rich_text(tds[desc_i]),
                "w": extract_wiki_slug(tds[name_i]) or "Cards_and_Runes",
            }
            if unlock_i >= 0:
                unlock_txt = clean_rich_text(tds[unlock_i])
                if unlock_txt and unlock_txt.lower() != "always available":
                    entry["u"] = unlock_txt
            # Reversed tarot, soul stones, and Cracked Key are Repentance even if row omits DLC icon
            if entry["d"] == 0 and cat_id in ("tarot-rev", "soul"):
                entry["d"] = 3
            items.append(entry)

    return items


def fetch_item_pools(session: requests.Session) -> dict[str, list[int]]:
    """Map Entity ID -> sorted list of pool indices."""
    pools_by_id: dict[str, set[int]] = {}

    def fetch_one(idx_name_page: tuple[int, str, str]) -> tuple[int, set[str]]:
        idx, _name, page = idx_name_page
        html = fetch_parsed_html(WIKIGG_API, page, session)
        soup = BeautifulSoup(html, "html.parser")
        found_ids: set[str] = set()
        for table in soup.select("table.wikitable"):
            rows = table.find_all("tr")
            if not rows:
                continue
            hdrs = [th.get_text(strip=True) for th in rows[0].find_all(["th", "td"])]
            if "ID" not in hdrs:
                continue
            id_i = hdrs.index("ID")
            for row in rows[1:]:
                tds = row.find_all("td")
                if len(tds) > id_i:
                    eid = tds[id_i].get_text(strip=True)
                    if eid.startswith("5.100."):
                        found_ids.add(eid)
        return idx, found_ids

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        jobs = [(i, name, page) for i, (name, page) in enumerate(POOL_PAGES)]
        for idx, ids in ex.map(fetch_one, jobs):
            for eid in ids:
                pools_by_id.setdefault(eid, set()).add(idx)

    return {eid: sorted(idxs) for eid, idxs in pools_by_id.items()}


def fetch_transformations(
    session: requests.Session, tr_imgs: dict[str, str]
) -> tuple[list[dict[str, Any]], dict[str, list[int]]]:
    """Return (transformations_list, item_id -> transformation_indices)."""
    html = fetch_parsed_html(WIKIGG_API, "Transformations", session)
    soup = BeautifulSoup(html, "html.parser")
    table = soup.select_one("table.wikitable")
    if not table:
        return [], {}

    raw_transforms: list[dict[str, Any]] = []
    for row in table.find_all("tr")[1:]:
        tds = row.find_all("td")
        if len(tds) < 4:
            continue
        name = clean_whitespace(tds[1].get_text(" "))
        # Skip cut/unused Necromancer if not obtainable in-game (keep standard 15 transformations)
        if name.lower() == "necromancer":
            continue
        slug = extract_wiki_slug(tds[1])
        desc = clean_rich_text(tds[3])
        tid = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
        tr_entry: dict[str, Any] = {
            "id": tid,
            "name": name,
            "need": 3,
            "desc": desc,
            "wiki": slug,
        }
        img_rel = tr_imgs.get(name.lower())
        if img_rel:
            tr_entry["img"] = img_rel
        raw_transforms.append(tr_entry)

    tr_by_item: dict[str, set[int]] = {}

    def fetch_tr_items(idx_entry: tuple[int, dict[str, Any]]) -> tuple[int, set[str]]:
        idx, entry = idx_entry
        page = unquote(entry["wiki"])
        if not page:
            return idx, set()
        t_html = fetch_parsed_html(WIKIGG_API, page, session)
        t_soup = BeautifulSoup(t_html, "html.parser")
        found: set[str] = set()
        for t in t_soup.select("table.wikitable"):
            rows = t.find_all("tr")
            if not rows:
                continue
            hdrs = [th.get_text(strip=True) for th in rows[0].find_all(["th", "td"])]
            if "ID" not in hdrs:
                continue
            id_i = hdrs.index("ID")
            for r in rows[1:]:
                tds = r.find_all("td")
                if len(tds) > id_i:
                    eid = tds[id_i].get_text(strip=True)
                    if eid.startswith(("5.100.", "5.350.")):
                        found.add(eid)
        return idx, found

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for idx, ids in ex.map(fetch_tr_items, enumerate(raw_transforms)):
            for eid in ids:
                tr_by_item.setdefault(eid, set()).add(idx)

    return raw_transforms, {eid: sorted(idxs) for eid, idxs in tr_by_item.items()}


# --- Pure-Python zero-dependency PNG decoder for dominant sprite color extraction ---


def _paeth(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    return b if pb <= pc else c


def decode_png_rgba(data: bytes) -> list[tuple[int, int, int, int]]:
    """Minimal PNG decoder supporting 8-bit RGB, RGBA, Indexed (PLTE+tRNS), Grayscale, Grayscale+Alpha."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        return []
    pos = 8
    width = height = bit_depth = color_type = interlace = 0
    palette: list[tuple[int, int, int]] = []
    trns: bytes = b""
    idat_chunks: list[bytes] = []

    while pos + 8 <= len(data):
        length, ctype = struct.unpack(">I4s", data[pos : pos + 8])
        chunk = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, bit_depth, color_type, _comp, _filt, interlace = struct.unpack(">IIBBBBB", chunk)
        elif ctype == b"PLTE":
            palette = [(chunk[i], chunk[i + 1], chunk[i + 2]) for i in range(0, len(chunk), 3)]
        elif ctype == b"tRNS":
            trns = chunk
        elif ctype == b"IDAT":
            idat_chunks.append(chunk)
        elif ctype == b"IEND":
            break

    if interlace != 0 or bit_depth not in (8, 4, 2, 1) or width == 0 or height == 0:
        return []

    raw = zlib.decompress(b"".join(idat_chunks))
    channels_map = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}
    if color_type not in channels_map:
        return []
    channels = channels_map[color_type]
    bpp = max(1, (bit_depth * channels + 7) // 8)
    stride = (width * bit_depth * channels + 7) // 8

    recon = bytearray(height * stride)
    src_off = 0
    for y in range(height):
        if src_off >= len(raw):
            break
        ftype = raw[src_off]
        src_off += 1
        row_start = y * stride
        for x in range(stride):
            byte = raw[src_off + x]
            a = recon[row_start + x - bpp] if x >= bpp else 0
            b = recon[row_start - stride + x] if y > 0 else 0
            c = recon[row_start - stride + x - bpp] if (x >= bpp and y > 0) else 0
            if ftype == 0:
                val = byte
            elif ftype == 1:
                val = (byte + a) & 0xFF
            elif ftype == 2:
                val = (byte + b) & 0xFF
            elif ftype == 3:
                val = (byte + ((a + b) >> 1)) & 0xFF
            elif ftype == 4:
                val = (byte + _paeth(a, b, c)) & 0xFF
            else:
                return []
            recon[row_start + x] = val
        src_off += stride

    pixels: list[tuple[int, int, int, int]] = []
    for y in range(height):
        rs = y * stride
        if color_type == 6 and bit_depth == 8:
            for x in range(width):
                o = rs + x * 4
                pixels.append((recon[o], recon[o + 1], recon[o + 2], recon[o + 3]))
        elif color_type == 2 and bit_depth == 8:
            for x in range(width):
                o = rs + x * 3
                pixels.append((recon[o], recon[o + 1], recon[o + 2], 255))
        elif color_type == 3:
            ppb = 8 // bit_depth
            mask = (1 << bit_depth) - 1
            for x in range(width):
                byte = recon[rs + (x // ppb)]
                shift = 8 - bit_depth * ((x % ppb) + 1)
                idx = (byte >> shift) & mask
                if idx < len(palette):
                    r, g, b = palette[idx]
                    a = trns[idx] if idx < len(trns) else 255
                    pixels.append((r, g, b, a))
        elif color_type == 4 and bit_depth == 8:
            for x in range(width):
                o = rs + x * 2
                v = recon[o]
                pixels.append((v, v, v, recon[o + 1]))
        elif color_type == 0 and bit_depth == 8:
            for x in range(width):
                v = recon[rs + x]
                pixels.append((v, v, v, 255))
    return pixels


def classify_rgb(r: int, g: int, b: int) -> str | None:
    """Classify a single non-transparent sprite pixel into an Isaac visual color bucket."""
    h, s, v = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
    hue = h * 360.0

    # Ignore pure black 1px pixel-art outlines (almost every Isaac sprite has dark borders)
    if v < 0.14:
        return "outline"
    if v < 0.28 and s < 0.35:
        return "black"
    if v > 0.78 and s < 0.18:
        return "white"
    if s < 0.17:
        return "white" if v >= 0.56 else "black"

    # Chromatic buckets tuned for Isaac's earthy/bloody pixel-art palette.
    # Pure/crimson Isaac reds sit near hue 0° or 342°–360° with high saturation,
    # while poop/leather/wood/rust browns have warm hue (3.5°–42°) or lower saturation/value.
    if hue < 3.5 or hue >= 342:
        if s >= 0.58:
            return "red"
        if v >= 0.66 and (s >= 0.32 or v >= 0.78):
            return "pink"
        return "brown"
    if hue < 10:
        if v >= 0.68 and s >= 0.72:
            return "red"
        if v >= 0.70 and s < 0.52:
            return "pink"
        return "brown"
    if hue < 42:
        if v >= 0.66 and s >= 0.65:
            return "orange"
        return "brown"
    if hue < 68:
        if v < 0.50:
            return "brown"
        return "yellow"
    if hue < 165:
        return "green"
    if hue < 252:
        return "blue"
    if hue < 300:
        return "purple"
    if hue < 342:
        return "pink" if v > 0.58 else "purple"
    return "red"


def sample_sprite_colors(rel_path: str, session: requests.Session) -> tuple[list[int], list[int]]:
    url = f"{IMG_BASE}{rel_path}{IMG_SUFFIX}?format=original"
    try:
        resp = session.get(url, headers=IMG_HEADERS, timeout=15)
        if resp.status_code != 200:
            return [], []
        pixels = decode_png_rgba(resp.content)
        if not pixels:
            return [], []
    except Exception:
        return [], []

    counts: Counter[str] = Counter()
    total_interior = 0
    for r, g, b, a in pixels:
        if a < 140:
            continue
        bucket = classify_rgb(r, g, b)
        if bucket and bucket != "outline":
            counts[bucket] += 1
            total_interior += 1

    if total_interior == 0:
        return [COLOR_INDEX["black"]], [100]

    # Prefer chromatic colors slightly when an item has both vivid color and neutral shading
    weighted: list[tuple[float, str]] = []
    for color, cnt in counts.items():
        frac = cnt / total_interior
        weight = frac * (1.25 if color not in ("white", "black") else 0.85)
        weighted.append((weight, color))
    weighted.sort(reverse=True)

    picked: list[str] = []
    top_w = weighted[0][0]
    for weight, color in weighted[:2]:
        if not picked or (weight >= top_w * 0.42 and counts[color] / total_interior >= 0.16):
            picked.append(color)

    picked_ids = [COLOR_INDEX[c] for c in picked]
    picked_pcts = [max(1, round(counts[c] / total_interior * 100)) for c in picked]
    return picked_ids, picked_pcts


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync Binding of Isaac items data from wiki APIs.")
    parser.add_argument("--no-colors", action="store_true", help="Skip sprite pixel color sampling")
    parser.add_argument("--resample-colors", action="store_true", help="Re-sample all sprite colors ignoring existing cache")
    args = parser.parse_args()

    session = requests.Session()
    adapter = requests.adapters.HTTPAdapter(pool_connections=24, pool_maxsize=24)
    session.mount("https://", adapter)

    print("1/5 Fetching Fandom CDN icon paths...")
    icon_by_id, tr_imgs = parse_fandom_icon_map(session)
    print(f"    Collected {len(icon_by_id)} item icon paths and {len(tr_imgs)} transformation icons.")

    print("2/5 Fetching core items, trinkets, cards, runes & soul stones from wiki.gg...")
    collectibles = parse_items_page(session)
    trinkets = parse_trinkets_page(session)
    cards_runes = parse_cards_and_runes_page(session)
    all_items = collectibles + trinkets + cards_runes
    print(
        f"    Parsed {len(collectibles)} collectibles, {len(trinkets)} trinkets, "
        f"{len(cards_runes)} cards/runes/souls = {len(all_items)} total."
    )

    print("3/5 Fetching item pools (24 pools) and transformations (15 sets)...")
    pools_by_id = fetch_item_pools(session)
    transforms, tr_by_item = fetch_transformations(session, tr_imgs)
    print(f"    Mapped pools for {len(pools_by_id)} items and {len(transforms)} transformations.")

    # Attach icons, pools, and transformations
    missing_icons = []
    for item in all_items:
        eid = item["id"]
        rel = icon_by_id.get(eid)
        if rel:
            item["i"] = rel
        else:
            missing_icons.append((eid, item["n"]))
        if eid in pools_by_id:
            item["p"] = pools_by_id[eid]
        if eid in tr_by_item:
            item["t"] = tr_by_item[eid]

    if missing_icons:
        print(f"    WARNING: {len(missing_icons)} items missing Fandom icon: {missing_icons[:10]}")

    if not args.no_colors:
        color_map: dict[str, tuple[list[int], list[int]]] = {}
        if not args.resample_colors and OUT_PATH.exists():
            try:
                prev = json.loads(OUT_PATH.read_text(encoding="utf-8"))
                for it in prev.get("items", []):
                    cl = it.get("cl")
                    cp = it.get("cp")
                    if it.get("i") and cl and cp and len(cl) == len(cp):
                        color_map[it["i"]] = (cl, cp)
            except Exception:
                pass
        unique_paths = sorted({it["i"] for it in all_items if "i" in it})
        to_sample = [p for p in unique_paths if p not in color_map]
        if to_sample:
            print(f"4/5 Sampling dominant sprite colors for {len(to_sample)} sprites ({len(color_map)} cached)...")
            with concurrent.futures.ThreadPoolExecutor(max_workers=20) as ex:
                futures = {ex.submit(sample_sprite_colors, p, session): p for p in to_sample}
                done = 0
                for fut in concurrent.futures.as_completed(futures):
                    p = futures[fut]
                    color_map[p] = fut.result()
                    done += 1
                    if done % 250 == 0 or done == len(to_sample):
                        print(f"    Sampled {done}/{len(to_sample)} sprites...")
        else:
            print(f"4/5 Reused cached sprite colors for all {len(unique_paths)} icons.")
        for item in all_items:
            cl, cp = color_map.get(item.get("i", ""), ([], []))
            if cl:
                item["cl"] = cl
                item["cp"] = cp
    else:
        print("4/5 Skipping sprite color sampling (--no-colors).")

    # Sort deterministically: by category order, then numeric sub-id
    def sort_key(it: dict[str, Any]) -> tuple[int, int, str]:
        parts = it["id"].split(".")
        num = int(parts[-1]) if parts[-1].isdigit() else 99999
        return (it["c"], num, it["n"].lower())

    all_items.sort(key=sort_key)

    payload = {
        "v": 1,
        "generated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "imgBase": IMG_BASE,
        "imgSuffix": IMG_SUFFIX,
        "wikiBase": WIKI_BASE,
        "cats": CATEGORIES,
        "dlcs": DLCS,
        "pools": [name for name, _ in POOL_PAGES],
        "transforms": transforms,
        "colors": COLORS,
        "items": all_items,
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    raw_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    OUT_PATH.write_text(raw_json, encoding="utf-8")
    gz_bytes = gzip.compress(raw_json.encode("utf-8"), compresslevel=9)

    print(f"5/5 Wrote {OUT_PATH}")
    print(f"    Items: {len(all_items)} | Raw JSON: {len(raw_json)/1024:.1f} KB | Gzipped: {len(gz_bytes)/1024:.1f} KB")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
