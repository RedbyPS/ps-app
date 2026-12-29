// Master 1.89 link, the phone app's half (contract-189, Interfaces): the GrapheneOS shell keeps its own live link for
// notifications while the page sleeps (ps-gos LiveLink.kt). The page asks for its state with "live:get" and the shell
// answers, and pushes on every change, "live:state" {up, since, lastEventAt, mode}. An older shell never answers: the
// page's own live channel then decides alone (core/linkwatch.ts).
// The page cannot mend the shell's socket itself, but the shell reconnects the moment it is handed a login token
// (bridge "session", as on every sign in), so that is what a silent recovery try does.
import { GOS, gosPost, onShell } from "./gos/bridge";
import { sb } from "./core/vault";
import { cleanNativeLive } from "./core/linkhealth";
import { linkKick, setNativeLive } from "./core/linkwatch";

let started = false, kickedAt = 0;
/** Hand the shell the current login token again (never the refresh token): its live link connects with it. At most every 30 s. */
function kickShell() {
  if (Date.now() - kickedAt < 30_000) return;
  kickedAt = Date.now();
  void sb.auth.getSession().then(({ data }) => {
    if (data.session) gosPost({ type: "session", access: data.session.access_token, exp: data.session.expires_at ?? 0 });
    gosPost({ type: "live:get" });
  }).catch(() => {});
}
export function startLinkPhone(): void {
  if (!GOS || started) return;
  started = true;
  onShell((m) => {
    if (m.type === "live:state") setNativeLive(cleanNativeLive(m), kickShell);
    else if (m.type === "hello") gosPost({ type: "live:get" });
    else if (m.type === "visible" && m.on === true) { gosPost({ type: "live:get" }); linkKick("visible"); }
    else if (m.type === "net" && m.online !== false) linkKick("net");
  });
  gosPost({ type: "live:get" });
}
