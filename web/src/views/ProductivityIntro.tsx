import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { dndActive } from "../core/dnd";
import { feature } from "../core/features";
import { tipsOn } from "../core/offswitches";
import { nextProductivity, pendingProductivity, PRODUCTIVITY, PRODUCTIVITY_TOUR_GAP_MS, type ProductivityFeature } from "../core/productivity";
import { settingsData } from "../core/select";
import { vaultStore } from "../core/vault";
import { chooseProductivity, productivityAccount } from "../productivityprefs";
import { psPost } from "../ps";
import { useVault } from "../ui/kit";
import { useFaceShowing, useIslandTurn, useWhatsNewShowing } from "../updateface";
import { ProductivityDemo } from "./ProductivityDemo";
import { useWelcomeShowing } from "./Welcome";
import "./productivity.css";

function IntroCard({ id, dismiss, choose }: {
  id: ProductivityFeature; dismiss: () => void; choose: (on: boolean) => Promise<void>;
}) {
  const title = useId();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const send = async (on: boolean) => {
    setPending(true);
    setFailed(false);
    try { await choose(on); dismiss(); }
    catch { setFailed(true); }
    finally { setPending(false); }
  };
  useEffect(() => {
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") dismiss(); };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [dismiss]);
  return <section className="productivity-intro-card" role="dialog" aria-labelledby={title}>
    <div className="productivity-intro-head">
      <p>What's new</p>
      <button type="button" className="productivity-intro-close" aria-label="Close feature preview" onClick={dismiss}>×</button>
    </div>
    <h2 id={title}>{PRODUCTIVITY[id].name}</h2>
    <p>{PRODUCTIVITY[id].summary}</p>
    <div className="productivity-intro-demo"><ProductivityDemo feature={id} autoplay silent /></div>
    <div className="productivity-intro-actions">
      <button type="button" className="tm-ed-chip" disabled={pending} onClick={() => void send(false)}>Turn off</button>
      <button type="button" className="tm-ed-chip primary" disabled={pending} onClick={() => void send(true)}>Turn on</button>
    </div>
    {failed && <p role="alert">That choice couldn't be saved. Try again.</p>}
  </section>;
}

/** This isolated Mac panel receives only a feature id. Its choices go to the main vault through native code. */
export function ProductivityIntroWindow() {
  const id = new URLSearchParams(location.search).get("feature") ?? "";
  const reply = useRef<((ok: boolean) => void) | null>(null);
  useEffect(() => {
    document.documentElement.classList.add("productivity-intro-native");
    psPost({ type: "productivity:introReady" });
    const w = window as Window & { __psProductivityIntroResult?: (ok: boolean) => void };
    w.__psProductivityIntroResult = (ok) => { reply.current?.(ok); reply.current = null; };
    return () => { delete w.__psProductivityIntroResult; };
  }, []);
  if (!Object.hasOwn(PRODUCTIVITY, id)) return null;
  return <IntroCard id={id as ProductivityFeature}
    dismiss={() => psPost({ type: "productivity:introClose" })}
    choose={(on) => new Promise((resolve, reject) => {
      reply.current = (ok) => ok ? resolve() : reject(new Error("Not saved"));
      psPost({ type: "productivity:introAnswer", on });
    })} />;
}

/** Browsers show the same card while the user is active in PS. macOS counts activity at the system level. */
export function ProductivityWebIntro() {
  const s = useVault(), st = settingsData(s), account = productivityAccount(s);
  const [id, setId] = useState<ProductivityFeature | null>(null);
  const clock = useRef<{ ms: number; previous: ProductivityFeature | null }>({ ms: 0, previous: null });
  const welcome = useWelcomeShowing(), whatsNew = useWhatsNewShowing(), face = useFaceShowing();
  const canShow = !!account && tipsOn(st.tipsShow) && feature("feature-intros") && pendingProductivity(st).length > 0;
  const quiet = welcome || whatsNew || face || dndActive(st.dnd);
  const live = useRef({ id, quiet });
  live.current = { id, quiet };
  useEffect(() => { clock.current = { ms: 0, previous: null }; setId(null); }, [account]);
  useEffect(() => { if (id && typeof st.productivity?.[id] === "boolean") setId(null); }, [id, st.productivity]);
  useEffect(() => {
    if (!canShow) { setId(null); return; }
    let last = performance.now(), input = last;
    const touched = () => { input = performance.now(); };
    const events = ["pointerdown", "pointermove", "keydown", "scroll", "touchstart"];
    events.forEach(e => window.addEventListener(e, touched, { capture: true, passive: true }));
    const timer = window.setInterval(() => {
      const now = performance.now(), elapsed = now - last;
      last = now;
      if (document.hidden || live.current.quiet) { if (live.current.id) setId(null); return; }
      if (live.current.id || now - input > 30_000 || elapsed > 12_000) return;
      clock.current.ms += elapsed;
      if (clock.current.ms < PRODUCTIVITY_TOUR_GAP_MS) return;
      const current = vaultStore.get();
      if (productivityAccount(current) !== account) return;
      const next = nextProductivity(pendingProductivity(settingsData(current)), clock.current.previous);
      if (!next) return;
      clock.current = { ms: 0, previous: next };
      setId(next);
    }, 5000);
    return () => {
      window.clearInterval(timer);
      events.forEach(e => window.removeEventListener(e, touched, true));
    };
  }, [account, canShow]);
  const showing = useIslandTurn("productivity-feature", !!account && !!id && canShow && !quiet, "low");
  if (!id || !showing || !account || typeof st.productivity?.[id] === "boolean") return null;
  return createPortal(<div className="productivity-intro-float">
    <IntroCard key={id} id={id} dismiss={() => setId(null)} choose={(on) => chooseProductivity(account, { id, on })} />
  </div>, document.body);
}
