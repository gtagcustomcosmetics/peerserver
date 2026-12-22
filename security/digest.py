"""Emit new local alerts once for the Codex heartbeat. No player data."""
import re
import datetime
import fcntl
import json
import os
import pathlib
import sys
import time
import urllib.request

def digest(state, history, now):
    seen = set(state.get("seen", []))
    items = []
    if history is None:
        state["failures"] = state.get("failures", 0) + 1
        if state["failures"] == 2:
            items.append("Local dashboard unreachable on two consecutive checks. Monitoring may be interrupted.")
        return items
    if state.get("failures", 0) >= 2:
        items.append("Local dashboard reachable again.")
    state["failures"] = 0
    for event in history:
        if event["id"] in seen or now - event["at"] > 86400000:
            continue
        dt = datetime.datetime.fromtimestamp(event["at"]/1000).astimezone()
        count = event.get("count", 0)
        threshold = f" (at least {count} in 60 seconds)" if count > 1 else ""
        if event["key"]=="originDenied":
            origins = event.get("origins", [])
            if isinstance(origins, list) and origins:
                top = origins[0]
                host = top.get("host","")
                if re.fullmatch(r"[a-z0-9.-]{1,96}",host) and top.get("kind") in ("HTTP","Relay","PeerJS"):
                    threshold += " · Top reported host " + chr(96) + host.replace(".", "[.]") + chr(96) + " (" + top["kind"] + ")"
        items.append(f'{dt:%b %d %H:%M %Z} {event["source"]} {event["key"]}{threshold}')
    state["seen"] = [e["id"] for e in history]
    return items

def main():
    folder = pathlib.Path.home()/".local"/"state"/"webtag-monitor"
    folder.mkdir(parents=True,exist_ok=True,mode=0o700)
    path = folder/"cursor.json"
    with (folder/"lock").open("w") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        state = json.loads(path.read_text()) if path.exists() else {}
        try:
            client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with client.open("http://127.0.0.1:19001/status",timeout=5) as res:
                history = json.load(res)["history"]
        except (OSError, ValueError, KeyError):
            history = None
        alerts = digest(state, history, time.time()*1000)
        tmp = path.with_suffix(".new")
        tmp.write_text(json.dumps(state))
        os.replace(tmp,path)
        print(json.dumps(alerts))

if __name__ == "__main__":
    main()
