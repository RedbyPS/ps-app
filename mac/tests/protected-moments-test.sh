#!/bin/bash
# 1Password and Signal: the day card and the island's small moments (Happy New Year among them) are told at once, never come out over them, and
# the day card comes back afterwards. Reads the sources only; then each rule is taken out of a copy and the check must notice.   bash tests/protected-moments-test.sh
set -euo pipefail; cd "$(dirname "$0")/.."; python3 -I - "$PWD/Sources" <<'PY'
import re,sys
S={n:open(f"{sys.argv[1]}/{n}.swift").read() for n in ("main","DayCountdown","SetupIsland")}
def body(s,head):
    i=s.find(head)
    if i<0: return ""
    j=s.index("{",i+len(head)-1); d=0
    for k in range(j,len(s)):
        d+={"{":1,"}":-1}.get(s[k],0)
        if d==0: return s[j:k+1]
def look(S):
    on=body(S["main"],"Protected.onChange = {"); D=S["DayCountdown"]; bad=[]
    def need(n,ok):
        if not ok: bad.append(n)
    need("the day card hears it",re.search(r"^\s*DayCardWindow\.shared\.protectedChanged\(listUp: self\?\.shown == true\)",on or "",re.M))
    need("the small moments hear it",re.search(r"^\s*SetupIsland\.shared\.protectedChanged\(\)",on or "",re.M))
    need("the day card after the list",(on or "").find("DayCardWindow.shared.protectedChanged")>(on or "").find("TabWatch.shared.protectedChanged()")>=0)
    need("the list going brings no card",re.search(r"func listHidden\(\) \{ if rulesUp, !Protected\.front \{",D))
    need("no card comes out",re.search(r"guard let c = want, !rulesUp, !Protected\.front else",body(D,"private func tryShow()") or ""))
    need("it is not put back as lost",re.search(r"guard let w = win, !Protected\.front else",body(D,"private func followSpace(_ why: String)") or ""))
    p=body(D,"func protectedChanged(listUp: Bool)") or ""
    need("gone at once",re.search(r"if Protected\.front \{[^}]*win\?\.orderOut\(nil\); return \}",p)); need("and back afterwards","orderFrontRegardless()" in p and "tryShow()" in p)
    need("the moment looks at once",re.search(r"func protectedChanged\(\) \{ if Protected\.front != protectedHidden \{ second\(\) \} \}",S["SetupIsland"]))
    need("and leaves without a fade",re.search(r"if protectedHidden \{ panel\?\.orderOut\(nil\) \}",body(S["SetupIsland"],"private func second()") or ""))
    need("over while hidden: it does not come back",re.search(r"if want == \.hidden \{\s*guard let p = panel, model\.look != \.hidden else \{ return false \}\s*if !p\.isVisible \{ model\.look = \.hidden;",S["SetupIsland"]))
    return bad
b=look(S); print("ok   the sources" if not b else f"FAIL {b}"); fail=bool(b)
for f,a,z in (("main","DayCardWindow.shared.protectedChanged(","DayCardWindow.shared.x("),("main","SetupIsland.shared.protectedChanged()","//"),("DayCountdown","if rulesUp, !Protected.front {","if rulesUp {"),
  ("DayCountdown","!rulesUp, !Protected.front else","!rulesUp else"),("DayCountdown","guard let w = win, !Protected.front else","guard let w = win else"),("DayCountdown","win?.orderOut(nil); return }","return }"),("SetupIsland","if Protected.front != protectedHidden { second() }",""),("SetupIsland","if !p.isVisible { model.look = .hidden;","if false {")):
    assert a in S[f],a; n=bool(look({**S,f:S[f].replace(a,z)})); print(("ok   noticed without: " if n else "FAIL not noticed: ")+a); fail|=not n
sys.exit(fail)
PY
