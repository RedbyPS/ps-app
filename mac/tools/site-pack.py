#!/usr/bin/env python3
"""Packs a public list of hosts for the website rules (Sources/SiteListCore.swift, SitePack). Not part of a build yet.

  site-pack.py <list.txt> <never.txt> <out.msl> <yyyymmdd>

list.txt: one host a line, or a hosts file ("0.0.0.0 name"), or "||name^". never.txt: hosts that must not be in it whatever the list says (shops, work,
and every address that belongs to many people: a hit on one of those would hit them all). Prints numbers only, never a name of the list."""
import hashlib, re, struct, sys

HOST = re.compile(r"^(?=.{4,253}$)([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$")

def hosts(text):
    for line in text.splitlines():
        s = line.split("#")[0].split("!")[0].strip().lower()
        if s.startswith("||"): s = s[2:].split("^")[0]
        if s: yield s.split()[-1].removeprefix("*.").removeprefix("www.").rstrip(".")

def number(h): return int.from_bytes(hashlib.sha256(h.encode()).digest()[:8], "big")

def pack(listed, never, day):
    """The list without what is no host, what must never be hit, and what another entry covers already (a.b.example beside b.example)."""
    good = {h for h in listed if HOST.match(h)}
    # An entry goes when it is on the never list, lies above a name there, or lies below one.
    parents = lambda h: [h.split(".", i)[i] for i in range(1, h.count("."))]
    above = {p for n in never for p in [n, *parents(n)]}
    safe = {h for h in good if h not in above and not any(p in never for p in parents(h))}
    short = {h for h in safe if not any(p in safe for p in parents(h))}
    nums = sorted({number(h) for h in short})
    return b"MSL1" + struct.pack("<II", day, len(nums)) + struct.pack(f"<{len(nums)}Q", *nums), dict(read=len(listed), hosts=len(good), never=len(good) - len(safe), covered=len(safe) - len(short), packed=len(nums))

if __name__ == "__main__":
    if len(sys.argv) != 5: sys.exit(__doc__)
    listed, never = (list(hosts(open(p, encoding="utf-8", errors="replace").read())) for p in sys.argv[1:3])
    data, n = pack(listed, set(never), int(sys.argv[4]))
    open(sys.argv[3], "wb").write(data)
    print(f"{n['read']} lines, {n['hosts']} hosts, {n['never']} taken out by never.txt, {n['covered']} covered by a shorter one, {n['packed']} packed, {len(data)} bytes")
