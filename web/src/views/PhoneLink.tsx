// "Link your phone" (V1.56, the developer: "if your phone isn't linked, then I want when you click on the phone icon ... it to come
// up with how to link your phone and it will give you QR stuff and help you log your phone on to the Master app"). Opens
// from the phone button in Edit mode (views/PhoneEditor.tsx) when no phone of that kind has opened Master yet.
//
// Nothing new is built for the linking itself: it is the V1.55 code from Settings, Sync and account (views/LinkIphone.tsx
// and views/LinkPair.tsx): one QR that links the project and carries a one time sign in offer, the same six numbers on
// both screens, Allow, and the phone signs in by itself. GrapheneOS first gets a QR to install Master GOS.
// When the phone signs in (Allow done, or its phone record arrives), it chimes and the caller zooms into its editor.
//
// V1.57 (phone-link-fast, the developer: "Make it faster to link"): the card is in the Tab list, which holds no keys, so until now
// its code never carried the sign in (the pairing said "off" there). The main window now runs the pairing for it
// (core/pairmac.ts), so the one code here links the project AND signs the phone in after Allow. GrapheneOS opens on that
// code straight away (Master GOS is usually installed already); installing is the second tab. A phone that is already signed
// in only has to open Master: its phone record pokes the Mac (core/vault.ts) and the card moves on within seconds.
import { useEffect, useMemo, useRef, useState } from "react";
import { MASTER_MAC } from "../master";
import { PROJECT } from "../core/vault";
import { onRedProject } from "../core/project";
import { useVault } from "../ui/kit";
import { phoneLinkUrl } from "../mobile/linkcode";
import { QrCode } from "./AddFriend";
import { PairPanel, usePhonePairing } from "./LinkPair";
import { LINK_WAIT_NOTE } from "../core/pairengine";
import { phoneName, type PhoneKind } from "../core/phonelayout";
import type { PhoneDev } from "../core/phonedevices";
import { phoneSfx } from "../ui/phonesfx";
import "./addfriend.css";

/** Where Master for GrapheneOS is downloaded (the install help page on cincee.com, with the newest APK). */
export const GOS_INSTALL_URL = "https://cincee.com/ps-app-gos/";

export function PhoneLinkCard({ phone, devs, onLinked, onAnyway, onClose }: {
  phone: PhoneKind; devs: PhoneDev[]; onLinked: (d: PhoneDev | null) => void; onAnyway: () => void; onClose: () => void;
}) {
  const v = useVault();
  const red = onRedProject();
  // The same rule as Settings' Link your iPhone row: Master on this Mac, data synced (not only on this device).
  const can = MASTER_MAC && !v.local && (red || PROJECT.custom);
  const [step, setStep] = useState<"install" | "link">("link");
  // The offer stays open while the card is up, also on the install tab, so the code is ready the moment it is needed.
  const pair = usePhonePairing(can);
  const made = useMemo(() => phoneLinkUrl(PROJECT.url, PROJECT.key, PROJECT.schema, undefined, red ? null : v.username, PROJECT), [v.username, red]);
  const text = "ok" in made ? made.ok + pair.part : "";
  // Signed in: Allow went through, or a phone of this kind wrote its record (it also signed in another way).
  const known = useRef(new Set(devs.map((d) => d.dev)));
  const [linked, setLinked] = useState(false);
  const fresh = devs.find((d) => d.phone === phone && !known.current.has(d.dev)) ?? null;
  // V1.57: the timer lives outside the effect. Before, setting `linked` re-ran this effect, its cleanup cancelled the
  // timer, and the card stayed on "Linked!" for good instead of opening the phone's editor.
  const goTimer = useRef<number | null>(null);
  const onLinkedNow = useRef(onLinked); onLinkedNow.current = onLinked;
  useEffect(() => () => { if (goTimer.current !== null) window.clearTimeout(goTimer.current); }, []);
  useEffect(() => {
    if (linked || !(pair.phase.k === "done" || fresh)) return;
    setLinked(true);
    phoneSfx.linked();
    goTimer.current = window.setTimeout(() => { goTimer.current = null; onLinkedNow.current(fresh); }, 1100);
  }, [pair.phase.k, fresh, linked]);
  const name = phone === "gos" ? "GrapheneOS phone" : "iPhone";
  return (
    <div className="pl-card" role="dialog" aria-label={`Link your ${name}`} onMouseDown={(e) => e.stopPropagation()}>
      <button type="button" className="pl-x" onClick={onClose} aria-label="Close">{"×"}</button>
      {linked ? (
        <div className="pl-done" role="status"><span className="pl-tick" aria-hidden="true" /><b>Linked!</b><em>Opening your {phoneName(phone)} layout</em></div>
      ) : (<>
        <h3>Link your {name}</h3>
        {phone === "gos" && (
          <div className="pl-steps" role="tablist">
            <button type="button" role="tab" aria-selected={step === "link"} className={step === "link" ? "on" : ""} onClick={() => { phoneSfx.click(); setStep("link"); }}>Scan to link</button>
            <button type="button" role="tab" aria-selected={step === "install"} className={step === "install" ? "on" : ""} onClick={() => { phoneSfx.click(); setStep("install"); }}>No Master on it yet?</button>
          </div>
        )}
        {step === "install" ? (
          <div className="pl-body" key="install">
            <div className="af-qr pl-qr"><QrCode text={GOS_INSTALL_URL} label="QR code: download Master for GrapheneOS" /></div>
            <ol className="pl-list">
              <li>Point the phone's camera here and open the link.</li>
              <li>Download Master for GrapheneOS and install it (allow installs from your browser once if asked).</li>
              <li>Open Master on the phone, then tap <b>Back to the code</b> here.</li>
            </ol>
            <button type="button" className="ed-btn ed-done pl-next" onClick={() => { phoneSfx.click(); setStep("link"); }}>Back to the code</button>
          </div>
        ) : !can ? (
          <div className="pl-body" key="cant">
            <p className="pl-note">Linking a phone needs Master on this Mac with your list synced to your account (Settings, Sync and account). Then come back here.</p>
          </div>
        ) : "ok" in made ? (
          <div className="pl-body" key="link">
            {pair.phase.k !== "confirm" && pair.phase.k !== "sending" && pair.phase.k !== "sent" && <div className="af-qr pl-qr"><QrCode text={text} label={`QR code: sign in your ${name}`} /></div>}
            <PairPanel p={pair} />
            {pair.phase.k === "ready" || pair.phase.k === "off" ? (
              <ol className="pl-list">
                {phone === "ios" ? (<>
                  <li>Open the Camera on your iPhone, point it here and tap the link.</li>
                  <li>Add Master to your Home Screen when it shows you how, then open it from there.</li>
                  <li>Tap <b>Scan the code on your Mac</b> and scan this again.</li>
                </>) : (<>
                  <li>Open Master on the phone.</li>
                  <li>Tap <b>Scan the code on your Mac</b> and point it here.</li>
                </>)}
                {pair.part ? <li>Both screens show the same six numbers: press <b>Allow</b> here. No typing.</li>
                  : <li>Then type your passphrase on the phone.</li>}
              </ol>
            ) : null}
            {(pair.phase.k === "ready" || pair.phase.k === "off") && <p className="pl-note">Already signed in on the phone? Just open Master there and this moves on by itself.</p>}
            <p className="pl-note pl-wait">{LINK_WAIT_NOTE}</p>
            <p className="pl-note">The code changes every minute and never holds your passphrase or a secret key.</p>
          </div>
        ) : <div className="pl-body"><p className="pl-note">{made.error}</p></div>}
        <button type="button" className="pl-anyway" onClick={onAnyway}>Design the {phoneName(phone)} layout now, link later</button>
      </>)}
    </div>
  );
}
