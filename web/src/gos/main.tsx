// Master GOS: the same app as the website and the Master Mac app, inside a small GrapheneOS shell
// (~/Projects/ps/phone). Built with `vite build --mode gos`; the shell bundles dist-gos and serves it
// from https://appassets.androidplatform.net/client/ so WebCrypto has a secure origin.
import { GOS_SPLASH, calmSnow, newYearNotNow, skipSnow, snowSeen, startSnow } from "../boot/snow";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import App from "../App";
import { GosLayer } from "./GosLayer";
import { startGos, gosPost, gosState, onShell } from "./bridge";
import { startFeatureSync } from "../featuresync";
import { startDeviceBeat } from "../devicebeat";
import { startBgVault } from "./bgvault";
import { startKeyboard } from "./keyboard";
import { startCalm } from "./calm";
import "./gos.css";
import "./polish/index.css";
import "./layouts.css";
import { startGosLayout } from "./layout";
import { startMasterLook } from "./master/on";
import { startPhoneDesign } from "./master/designstart";
import { startNoSelect } from "../ui/noselect";
import { installSaveNow } from "../core/savenow";
import { allSaved, editGen, settled } from "../core/vault";
import { startCapacity } from "../capacity";
// 1.93 Grace (design section 4, review Delta 3): the phone app's own entry installs the save hooks before anything editable
// renders, so Install (gos/GosUpdate.tsx) is refused while an edit is not on disk.
installSaveNow(window, document, settled, () => !allSaved(), editGen);

startMasterLook();   // the Master phone design, only when switched on (gos/master/on.ts)
startPhoneDesign();   // "New design" in Settings: when the page may start again for it (gos/master/designstart.ts)
// The snowy start-up scene, over the app while it loads (src/boot/snow.ts). The shell keeps its own start screen up until it is told (MainActivity).
startSnow({ splash: GOS_SPLASH, ground: "#210004", say: (shown) => gosPost({ type: "snow", shown }),
  opening: () => { const g = gosState(); return !g.ready || g.remembered; } });   // a kept sign in opens by itself: the sign in screen under it is not the app yet
onShell((m) => { if (m.type === "open") skipSnow(); else if (m.type === "snow:gone") snowSeen(); else if (m.type === "newyear:notnow") newYearNotNow(); else if (m.type === "lowpowerOs" && m.on === true) calmSnow(); });   // opened for something (a reminder, Add task): straight to it; Battery Saver: the light one
startGosLayout();   // the list layout this phone used last, before the first paint (src/gos/layout.ts)
startGos();
startNoSelect();   // V1.43: no stray highlighting (src/ui/noselect.ts, ui/noselect.css)
startBgVault();
startKeyboard();
startDeviceBeat();   // Master 1.65: Backgrounds per device (src/devicebeat.ts)
startFeatureSync(gosPost);   // V1.61: every feature's answer to the phone shell (src/featuresync.ts, ps-gos Features.kt)
startCalm();   // no frames for endless animations nobody can see (src/gos/calm.ts, the 1 Nov 2026 freeze)
startCapacity();   // capacity warnings (next release, src/capacity.ts): the block, the capacity read when due, this phone's space
// Emulator tests with fictional data only; the release build leaves this out entirely.
if (import.meta.env.VITE_GOS_FAKE === "1") void import("./fake").then((m) => m.loadFake());
createRoot(document.getElementById("root")!).render(<StrictMode><App /><GosLayer /></StrictMode>);
