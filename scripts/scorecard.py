"""Scorecard by email type (v2.5 plan, step 1).

Scores the full app (CampusGuard.analyze, exactly as the extension and web app use it) on:
  * real inbox mail, grouped by the mailbox's own tab (Primary, Promotions, Social, Updates),
    read from a private folder OUTSIDE the repo (CG_REALMAIL, default /tmp/claude-0/realmail);
    every message there is treated as legitimate, and any it flags are listed for a human to check
  * modern real phishing from phishing_pot (CG_POT, a JSONL made by parse_pot), English only,
    split by date: the most recent messages are the test set and are never used for training
  * the existing held-out test set and unseen legitimate sources
  * the blind and development batteries and the regression cases

Writes reports/scorecard_<label>.json (counts only, no email text) and, if a baseline exists,
prints the change for every measure. Raw real mail never enters the repo.

    python3 scripts/scorecard.py --label v2.4           # record a baseline
    python3 scripts/scorecard.py --label v2.5 --compare v2.4
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import random
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from campusguard.predict import CampusGuard  # noqa: E402

REALMAIL = Path(os.environ.get("CG_REALMAIL", "/tmp/claude-0/realmail"))
POT = Path(os.environ.get("CG_POT", "/tmp/claude-0/ext-data/pot.jsonl"))
POT_TEST_FROM = "2026-07-01"          # phishing_pot messages on or after this date are test-only
EN_WORDS = set("the you your to and of a for is in on this we our are be with it that please account".split())


def english(text: str) -> bool:
    words = re.findall(r"[a-z']+", text.lower())[:300]
    return len(words) >= 15 and sum(w in EN_WORDS for w in words) / len(words) >= 0.08


def read_realmail():
    out = []
    for f in sorted(glob.glob(str(REALMAIL / "*" / "*.txt"))):
        raw = open(f, encoding="utf-8", errors="replace").read()
        head, _, body = raw.partition("\n---\n")
        h = dict(line.split(": ", 1) for line in head.splitlines() if ": " in line)
        out.append({"id": h.get("ID", Path(f).stem), "tab": Path(f).parent.name, "sender": h.get("From", "").strip(),
                    "subject": h.get("Subject", ""), "text": body})
    return out


def pot_split():
    rows = [json.loads(l) for l in POT.open()] if POT.exists() else []
    rows = [r for r in rows if english(r["subject"] + " " + r["text"])]
    test = [r for r in rows if r["date"] >= POT_TEST_FROM]
    train = [r for r in rows if r["date"] and r["date"] < POT_TEST_FROM]
    return train, test


def score(cg, text, sender, hint=None):
    return cg.analyze(text, sender or None, category_hint=hint)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--label", required=True)
    ap.add_argument("--compare")
    ap.add_argument("--pot-n", type=int, default=1500, help="phishing_pot test messages to score")
    a = ap.parse_args()
    cg = CampusGuard()
    card, review = {}, []

    # 1. real inbox mail by tab (legitimate)
    tabs = defaultdict(lambda: [0, 0])
    type_match = Counter()
    gmail_to_ours = {"primary": "personal", "promotions": "promotions", "social": "social", "updates": "updates"}
    for m in read_realmail():
        text = (m["subject"] + "\n" if m["subject"] else "") + m["text"]
        r = score(cg, text, m["sender"])
        flagged = r["risk_level"] != "low"
        tabs[m["tab"]][0] += 1
        tabs[m["tab"]][1] += flagged
        ours = (r.get("category") or {}).get("id", "personal")
        type_match[(m["tab"], ours == gmail_to_ours.get(m["tab"]) or (m["tab"] == "primary" and ours in ("personal", "school_work")))] += 1
        if flagged:
            review.append({"id": m["id"], "tab": m["tab"], "level": r["risk_level"], "score": round(r["risk_score"] * 100),
                           "sender_domain": (m["sender"].split("@")[-1].rstrip(">") if "@" in m["sender"] else ""),
                           "flags": [f["label"] for f in r["red_flags"][:4]]})
    card["realmail_false_alarms"] = {t: {"n": n, "flagged": f, "rate": round(f / n, 4) if n else None} for t, (n, f) in sorted(tabs.items())}
    card["realmail_type_match"] = {t: round(type_match[(t, True)] / max(type_match[(t, True)] + type_match[(t, False)], 1), 3)
                                   for t in sorted({k[0] for k in type_match})}

    # 2. modern real phishing (test split only)
    _, pot_test = pot_split()
    random.seed(7)
    sample = random.sample(pot_test, min(a.pot_n, len(pot_test)))
    caught = sum(score(cg, (r["subject"] + "\n" if r["subject"] else "") + r["text"], r["sender"])["risk_level"] != "low" for r in sample)
    card["modern_phishing"] = {"n": len(sample), "caught": caught, "recall": round(caught / max(len(sample), 1), 4),
                               "split": f"English, dated {POT_TEST_FROM} or later"}

    # 3. existing sets (same as evaluate_pipeline.py)
    import pandas as pd
    te = pd.read_pickle(ROOT / "data/processed/test_set.pkl")
    pred = [score(cg, t, s if isinstance(s, str) else None)["risk_level"] != "low" for t, s in zip(te.text, te.sender)]
    y = te.label.values
    tp = sum(p and l == 1 for p, l in zip(pred, y)); fp = sum(p and l == 0 for p, l in zip(pred, y))
    card["held_out"] = {"recall": round(tp / (y == 1).sum(), 4), "false_alarm_rate": round(fp / (y == 0).sum(), 4)}
    pool = pd.read_pickle(ROOT / "data/processed/email_pool.pkl")
    corp = pd.read_pickle(ROOT / "data/processed/email_corpus_v2.pkl")
    unseen = pool[~pool.clean.isin(corp.clean)]
    card["unseen_legit"] = {}
    for s in ["spamassassin_ham", "enron_ham", "ceas_ham", "ling_ham", "sms_ham"]:
        u = unseen[unseen.source == s].sample(min(1000, (unseen.source == s).sum()), random_state=42)
        f = sum(score(cg, t, sd if isinstance(sd, str) else None)["risk_level"] != "low" for t, sd in zip(u.text, u.sender))
        card["unseen_legit"][s] = round(f / len(u), 4)

    # 4. batteries and regression
    for name in ["blind_battery", "realistic_battery"]:
        rows = [json.loads(l) for l in open(ROOT / f"tests/{name}.jsonl") if l.strip()]
        sc = [r for r in rows if r.get("label", r.get("y")) in (1, "scam", "phish")]
        lg = [r for r in rows if r not in sc]
        card[name] = {"scams_caught": f"{sum(score(cg, r['text'], r.get('sender'))['risk_level'] != 'low' for r in sc)}/{len(sc)}",
                      "legit_flagged": f"{sum(score(cg, r['text'], r.get('sender'))['risk_level'] != 'low' for r in lg)}/{len(lg)}"}
    reg = [json.loads(l) for l in open(ROOT / "tests/regression_cases.jsonl") if l.strip()]
    ok = 0
    for r in reg:
        o = score(cg, r["text"], r.get("sender"))
        want_scam = r.get("expect", r.get("label")) in ("scam", 1, "high", "medium")
        ok += (o["risk_level"] != "low") == want_scam
    card["regression"] = f"{ok}/{len(reg)}"

    out = ROOT / "reports" / f"scorecard_{a.label}.json"
    out.write_text(json.dumps(card, indent=2))
    (Path(os.environ.get("CG_REVIEW_DIR", "/tmp/claude-0/work")) / f"review_{a.label}.json").write_text(json.dumps(review, indent=2))
    print(json.dumps(card, indent=2))
    if a.compare:
        base = json.loads((ROOT / "reports" / f"scorecard_{a.compare}.json").read_text())
        print(f"\n--- {a.label} vs {a.compare} ---")
        for t, v in card["realmail_false_alarms"].items():
            b = base.get("realmail_false_alarms", {}).get(t, {})
            print(f"real {t:11} false alarms {b.get('rate')} -> {v['rate']}")
        print(f"modern phishing caught {base['modern_phishing']['recall']} -> {card['modern_phishing']['recall']}")
        print(f"held-out {base['held_out']} -> {card['held_out']}")


if __name__ == "__main__":
    main()
