// Master Mac app only (V1.26, the developer 1 Nov 2026: "make that screen look cleaner, it just looks like a cropped in
// version of the old retired screen"): the Sign in window's own page. No card inside the window, no
// scrollbar: the page tells Master how tall it is and the window takes that height. The website keeps its
// lock screen (Lock.tsx) with setup, the client invite and the demo.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { masterPost, rememberChoice, setRememberChoice } from "../master";
import icon from "../assets/master-icon.png";
import "./mastersignin.css";
import { appName } from "../core/appname";
import { SignInArt } from "./SignInArt";
import { artFits, artStepDown } from "../core/signinart";
import { useMacDesign } from "../master/mac/store";

/** art (Master 1.70): the developer's neon city picture in the middle of the screen (views/SignInArt.tsx); "small" a short band of it
 *  for the longer forms, so the window still fits a small screen. */
export function MasterSignInShell({ title, sub, art: asked = "full", children }: { title: string; sub?: string; art?: "full" | "small" | "none"; children: ReactNode }) {
  const want = useMacDesign() ? "none" : asked;   // 2.00: the new Mac design shows the M alone, large (mastersignin.css)
  const avail = typeof screen !== "undefined" ? screen.availHeight : 0;
  const [art, setArt] = useState(() => artFits(want, avail));
  const artRef = useRef(art);
  artRef.current = art;
  // 22 Dec 2026: with no picture left and the page still too tall (the shortest screens), the page goes compact (less
  // spacing, a smaller icon, .master-si-later's line steps aside) and scrolls inside the window if it still has to, with no
  // scrollbar shown, so every button and link stays reachable by mouse and keyboard.
  const [tight, setTight] = useState(false);
  const tightRef = useRef(tight);
  tightRef.current = tight;
  const wantWas = useRef(want);   // another form (sign in, recovery) starts again from its own choice
  useEffect(() => { if (wantWas.current !== want) { wantWas.current = want; setArt(artFits(want, avail)); setTight(false); } }, [want, avail]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    document.documentElement.classList.add("master-si-on");
    return () => document.documentElement.classList.remove("master-si-on");
  }, []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let last = 0;
    const send = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      // Taller than the screen allows (a long form on a small screen): the picture steps down, band first, then none.
      if (artStepDown(artRef.current, h, avail)) { setArt((a) => (a === "full" ? "small" : "none")); return; }
      if (avail && artRef.current === "none" && !tightRef.current && h > avail - 56) setTight(true);   // the size is still sent below
      if (h > 0 && h !== last) { last = h; masterPost({ type: "signin:size", h }); }
    };
    send();
    const ro = new ResizeObserver(send);
    ro.observe(el);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`master-si-page${tight ? " tight" : ""}`}>
      <div className={`master-si${art !== "none" ? " has-art" : ""}`} ref={box}>
        {art !== "none" && <SignInArt size={art} />}
        <header className="master-si-head">
          <img className="master-si-icon" src={icon} alt="" width={84} height={84} draggable={false} />
          <h1>{title}</h1>
          {sub && <p>{sub}</p>}
        </header>
        {children}
      </div>
    </div>
  );
}

/** Remember me, with what it means in one short line. */
export function MasterSignInRemember() {
  const [on, setOn] = useState(rememberChoice());
  return (
    <label className="master-si-remember">
      <input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); setRememberChoice(e.target.checked); }} />
      <span><b>Remember me on this Mac</b><small>{appName()} stays signed in. Touch ID opens it after you lock it.</small></span>
    </label>
  );
}
