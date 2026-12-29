// "Log in and create a password later" (22 Dec 2026, the developer: a button on the sign in for a person with no account yet).
// It is the existing Start now (src/localfirst.ts startNow) under one more name, on the Mac's Sign in form, and only
// while that Mac could show Start now anyway (localfirst.ts canStartHere: nobody signed in on it, no Supabase project of
// the person's own linked, no data on this device). Nothing here signs in, talks to a server or opens any account: the
// list is made encrypted on this Mac, and Turn on sync later makes the account with its passphrase and moves the list in.
// Not on the phone app (it has no Turn on sync yet) and not on the iPhone web app (its Connect screen has Start now).
// Pure on purpose, so tests/laterstart.test.ts runs it with fakes.

export const LATER_WORDS = {
  go: "Log in and create a password later",
  busy: "Getting ready...",
  gone: "This Mac already has an account or data on it, so sign in instead.",
} as const;

export interface LaterView {
  platform: "mac" | "phone" | "web" | null;   // localfirst.ts LOCAL_PLATFORM
  canStart: boolean | null;                     // useCanStart(): null while it is being checked
  mode: string;                                 // the sign in form's mode: only "unlock", never recovery or setup
  creating: boolean;                            // the Create account screen of a linked project is showing instead
}
/** Is the button on the Sign in form? */
export function showLater(v: LaterView): boolean {
  return v.platform === "mac" && v.canStart === true && v.mode === "unlock" && !v.creating;
}

export type LaterResult = "started" | "busy" | "gone";
export interface LaterDeps {
  status(): string;                 // the vault's status: only "locked" may start
  canStart(): Promise<boolean>;     // asked again at the click: the device may have changed since the screen drew
  start(): Promise<void>;           // Start now
}
/** One start at a time: a second click, Enter or another screen's Start now while it runs gets the same promise. */
export function laterStarter(d: LaterDeps): { run(): Promise<LaterResult>; running(): boolean } {
  let running: Promise<LaterResult> | null = null;
  const go = async (): Promise<LaterResult> => {
    if (d.status() !== "locked") return "busy";
    if (!(await d.canStart())) return "gone";
    if (d.status() !== "locked") return "busy";   // a sign in started while the device was checked
    await d.start();
    return "started";
  };
  return {
    run: () => (running ??= go().finally(() => { running = null; })),
    running: () => running !== null,
  };
}
