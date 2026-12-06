#!/usr/bin/env python3
"""Collects profile photos for ALL direct friends from the user's Facebook
friends list (infinite scroll), then applies them to fb_graph_nodes.photo_url.

Runs through the Kimi WebBridge daemon (http://127.0.0.1:10086) in the user's
real browser session — Facebook is unreachable from this machine without VPN,
and the friends list requires a login anyway. Resumable: friends already
having photo_url in the DB are skipped on start, and collected keys are
deduplicated in memory.

Prerequisites: Chrome with the Kimi WebBridge extension open and logged into
Facebook. Usage: python3 collect-friend-photos.py
"""
import json, subprocess, sys, time

DAEMON = "http://127.0.0.1:10086/command"
SESSION = "fb-friend-graph"

EXTRACT_CODE = r'''(() => {
  const main = document.querySelector("div[role=main]") || document.body;
  const skip = /^\/(friends|followers|following|about|photos|reels_tab|map|places|videos|watch|marketplace|groups|events|pages|notes|bookmarks|settings|help|login|profile_badge|photo)/;
  const out = [];
  const seen = {};
  for (const a of main.querySelectorAll('a[href]')) {
    const full = a.getAttribute("href") || "";
    const href = full.replace("https://www.facebook.com", "").replace("https://facebook.com", "").split("?")[0].replace(/\/$/, "");
    let key = null;
    const idm = full.match(/[?&]id=(\d+)/);
    if (full.includes("profile.php") && idm) key = "id:" + idm[1];
    else if (/^\/[A-Za-z0-9.]{2,60}$/.test(href) && !skip.test(href)) key = "u:" + href.slice(1).toLowerCase();
    if (!key || seen[key]) continue;
    const name = a.textContent.trim();
    if (!name || name.length < 2 || name.length > 60) continue;
    // profile photo: the nearest fbcdn image walking up from the anchor
    let img = null;
    let node = a;
    for (let i = 0; i < 4 && node && !img; i++) {
      img = node.querySelector('img[src*="fbcdn"], img[src*=".facebook.com"]');
      node = node.parentElement;
    }
    if (!img) {
      // fallback: any image inside the anchor itself
      img = a.querySelector("img");
    }
    seen[key] = 1;
    out.push({ key, name, img: img ? img.src : null });
  }
  return JSON.stringify({ url: location.href, count: out.length, people: out, scrollY: window.scrollY, docHeight: document.body.scrollHeight });
})()'''


def wb(action, args, timeout=90):
    body = json.dumps({"action": action, "args": args, "session": SESSION})
    r = subprocess.run(["curl", "-s", "-X", "POST", DAEMON, "-H", "Content-Type: application/json", "-d", body, "--max-time", str(timeout)],
                       capture_output=True, text=True)
    try:
        return json.loads(r.stdout) if r.stdout.strip().startswith("{") else {"ok": False, "raw": r.stdout[:200]}
    except json.JSONDecodeError:
        return {"ok": False, "raw": r.stdout[:200]}


def psql(sql):
    remote = "sudo -n -u postgres psql -d rollapp -tAX -c '" + sql.replace("'", "'\\''") + "'"
    r = subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=12", "rollapp-production", remote],
                       capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        raise RuntimeError("psql failed: " + r.stderr[:200])
    return r.stdout


def apply_photos(collected):
    """collected: dict key -> img url. Applies to DB in one batch, returns applied count."""
    rows = [(k, u) for k, u in collected.items() if u]
    if not rows:
        return 0
    esc = lambda s: s.replace("'", "''")
    sql = "\n".join(
        f"UPDATE fb_graph_nodes SET photo_url='{esc(u)}' WHERE node_key='{esc(k)}' AND photo_url IS NULL;" for k, u in rows
    )
    remote = "sudo -n -u postgres psql -d rollapp -q"
    r = subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=12", "rollapp-production", remote],
                       input=sql, capture_output=True, text=True, timeout=180)
    return len(rows) if r.returncode == 0 else 0


def main():
    collected = {}
    pending = {}

    # checkpoint: keys already photographed in the DB
    existing = psql("SELECT node_key FROM fb_graph_nodes WHERE photo_url IS NOT NULL")
    done_keys = set(existing.strip().split("\n")) if existing.strip() else set()
    print(f"already photographed: {len(done_keys)}", flush=True)

    res = wb("navigate", {"url": "https://www.facebook.com/friends", "newTab": True, "group_title": "Сбор фото друзей"}, timeout=120)
    print("navigate:", res.get("ok"), flush=True)
    time.sleep(15)

    stale_rounds = 0
    last_count = 0
    for round_no in range(400):
        res = wb("evaluate", {"code": EXTRACT_CODE}, timeout=60)
        if not res.get("ok"):
            print("evaluate failed:", str(res)[:150], flush=True)
            time.sleep(10)
            continue
        val = json.loads(res["data"]["value"])
        if "facebook.com" not in (val.get("url") or ""):
            print("not on facebook:", val.get("url"), flush=True)
            time.sleep(15)
            continue
        fresh = 0
        for p in val["people"]:
            if p["key"] in collected or p["key"] in done_keys:
                continue
            collected[p["key"]] = p.get("img")
            fresh += 1
            if p.get("img"):
                pending[p["key"]] = p["img"]
        total_seen = len(collected) + len(done_keys)
        print(f"round {round_no}: visible={val['count']} fresh={fresh} total_new={len(collected)} with_img={sum(1 for v in collected.values() if v)} scrollY={val['scrollY']} doc={val['docHeight']}", flush=True)

        # scroll one viewport
        wb("evaluate", {"code": "window.scrollBy(0, Math.round(window.innerHeight * 0.9)); 'ok'"}, timeout=30)
        time.sleep(4)

        if len(pending) >= 200:
            applied = apply_photos(pending)
            print(f"  applied batch: {applied}", flush=True)
            done_keys.update(pending.keys())
            pending = {}

        if val["count"] == last_count and fresh == 0:
            stale_rounds += 1
            if stale_rounds >= 12:
                # try one big jump in case the list stalled near the end
                wb("evaluate", {"code": "window.scrollTo(0, document.body.scrollHeight); 'ok'"}, timeout=30)
                time.sleep(6)
                if stale_rounds >= 18:
                    print("list exhausted (no new cards for many rounds)", flush=True)
                    break
        else:
            stale_rounds = 0
        last_count = val["count"]

    if pending:
        applied = apply_photos(pending)
        print(f"applied final batch: {applied}", flush=True)

    with_pics = sum(1 for v in collected.values() if v)
    print(f"DONE: scanned keys={len(collected)} with_img={with_pics}", flush=True)


if __name__ == "__main__":
    main()
