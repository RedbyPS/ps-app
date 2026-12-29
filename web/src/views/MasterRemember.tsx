// Master Mac app only: the "Remember me" box on the sign-in screen (ticked by default). Ticked, Master
// keeps the derived keys in this Mac's Keychain and never signs you out; Lock locks it and Touch ID opens it again.
import { useState } from "react";
import { MASTER_MAC, rememberChoice, setRememberChoice } from "../master";
import { appName } from "../core/appname";

export function MasterRememberBox() {
  const [on, setOn] = useState(rememberChoice());
  if (!MASTER_MAC) return null;
  return (
    <label className="row small" style={{ alignItems: "flex-start" }}>
      <input className="check" type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); setRememberChoice(e.target.checked); }} />
      <span>Remember me on this Mac. {appName()} stays signed in. Lock it any time and open it again with Touch ID.</span>
    </label>
  );
}
