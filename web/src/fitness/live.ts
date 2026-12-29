// Master Fitness: everything a workout in progress does, with no drawing (Master 2.00). The Master Gym screen (gos/master/
// GymLive.tsx) draws from this; a new Mac screen can too. The rules are core/fitness.ts, the saving store.ts and the timer
// rest.ts, all as they were: this is the behaviour of Gym.tsx's own workout screen (which the website and today's Mac
// still use as it is), with one set in hand at a time instead of a card per set.
import { useEffect, useMemo, useRef, useState } from "react";
import { setAdd, exEnd, exPatch, discardWorkout, finishWorkout, savePlanFrom, setExtra, setPatch, setRemove, setsBack, type FitView } from "./store";
import { rest, useRest } from "./rest";
import { bestsInWorkout, currentSpot, dayLabel, exKey, lastTime, liveSets, restFor, type BestKind, type FitLogEx, type FitSet } from "../core/fitness";
import { exDone, firstOpen, liveHintFor, liveList, preHint, progress, restOwed, summary, type Summary } from "./gym-logic";
import { libById } from "./lib";
import { haptic } from "../gos/bridge";
import { fitIslandSetDone, fitIslandSetUndone } from "./fitisland";
import { gymPlace, noteGymPlace } from "./gymplace";

/** A second tap on Log this soon after the first is the same tap (a wet finger), not another set. */
export const LOG_GAP = 700;
export interface Undo { exId: string; ids: string[]; text: string }
export const stepOf = (e: FitLogEx) => e.step ?? libById(e.exId)?.step ?? 2.5;

export function useLive(v: FitView, onFinished: (id: string, s: Summary, label: string) => void) {
  const doc = v.open!, id = doc.id, w = doc.data;
  const list = useMemo(() => liveList(w), [w]);
  const r = useRest();
  const spot = currentSpot(w);
  const spotId = spot ? w.exercises[spot.exIndex]?.id ?? null : null;
  const [pinned, setPinned] = useState<string | null>(() => gymPlace(id)?.ex ?? null);
  const curId = pinned && list.some((e) => e.id === pinned) ? pinned : spotId ?? list[list.length - 1]?.id ?? null;
  const idx = Math.max(0, list.findIndex((e) => e.id === curId));
  const cur = list[idx] ?? null;
  const prog = progress(w);
  const [ask, setAsk] = useState<{ exId: string; setId: string } | null>(() => gymPlace(id)?.ask ?? null);
  const [focus, setFocus] = useState<string | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [undo, setUndo] = useState<Undo | null>(() => gymPlace(id)?.undo ?? null);
  useEffect(() => noteGymPlace({ id, ex: curId, ask, undo }), [id, curId, ask, undo]);
  const logged = useRef(0);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => clearTimeout(t)), []);
  useEffect(() => rest.onEnd(() => haptic("drop")), []);   // the page's own buzz; the shell buzzes on the lock screen
  useEffect(() => { if (!undo) return; const t = window.setTimeout(() => setUndo(null), 6000); return () => clearTimeout(t); }, [undo]);

  // New bests, and a short party when one first appears.
  const bests = useMemo(() => {
    const m = new Map<string, BestKind>();
    for (const e of list) for (const [k, b] of bestsInWorkout(e, id, v.workouts)) m.set(k, b);
    return m;
  }, [list, id, v.workouts]);
  const seen = useRef<Set<string> | null>(null);
  const [party, setParty] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!seen.current) { seen.current = new Set(bests.keys()); return; }
    const fresh = [...bests.keys()].filter((k) => !seen.current!.has(k));
    if (!fresh.length) return;
    fresh.forEach((k) => seen.current!.add(k));
    setParty((p) => new Set([...p, ...fresh]));
    haptic("drop");
    timers.current.push(window.setTimeout(() => setParty((p) => { const n = new Set(p); fresh.forEach((k) => n.delete(k)); return n; }), 1900));
  }, [bests]);

  // A new exercise was added: go to it once it lands.
  const jump = useRef<number | null>(null);
  useEffect(() => { if (jump.current != null && list.length > jump.current) { setPinned(list[list.length - 1].id); setFocus(null); jump.current = null; } }, [list]);

  // The set in hand: the one tapped, else the first one not done.
  const sets = cur ? liveSets(cur) : [];
  const fi = focus ? sets.findIndex((s) => s.id === focus) : -1;
  const at = fi >= 0 ? fi : cur ? firstOpen(cur) : -1;
  const set: FitSet | null = sets[at] ?? null;
  const step = cur ? stepOf(cur) : 2.5;
  const last = useMemo(() => (cur ? lastTime(exKey(cur), v.workouts, id) : null), [cur?.exId, cur?.name, v.workouts, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const pre = useMemo(() => (cur ? preHint(cur, v.workouts, id, step) : null), [cur, v.workouts, id, step]);
  const liveHint = cur ? liveHintFor(cur) : null;
  /** The one suggestion that fits now ("Felt easy last time. Try 57.5 kg"), with what Use does. */
  let hint: { key: string; text: string; kg: number; use: () => void } | null = null;
  if (cur && pre?.kg != null && !hidden.has(`pre:${cur.id}`)) {
    const e = cur, kg = pre.kg, key = `pre:${e.id}`;
    hint = { key, text: pre.text, kg, use: () => { haptic("press"); liveSets(e).filter((s) => !s.done).forEach((s) => { void setPatch(id, e.id, s.id, { kg }); }); hide(key); } };
  } else if (cur && liveHint?.hint.kg != null && !hidden.has(`live:${liveHint.setId}`) && ask?.setId !== liveHint.setId) {
    const e = cur, h = liveHint, kg = liveHint.hint.kg, key = `live:${h.setId}`;
    hint = { key, text: h.hint.text, kg, use: () => { haptic("press"); void setPatch(id, e.id, h.nextId, { kg }); hide(key); } };
  }
  function hide(k: string) { setHidden((h) => new Set(h).add(k)); }

  const goto = (i: number) => {
    const e = list[Math.max(0, Math.min(list.length - 1, i))];
    if (!e) return;
    if (e.id !== curId) haptic("press");
    setPinned(e.id); setFocus(null);
  };
  const log = (e: FitLogEx, s: FitSet) => {
    const now = Date.now();
    if (now - logged.current < LOG_GAP) return;
    logged.current = now;
    const all = liveSets(e), n = all.findIndex((x) => x.id === s.id) + 1;
    haptic("tick");
    void setPatch(id, e.id, s.id, { done: true });   // saved on this device first, then sent (store.ts)
    fitIslandSetDone({ ex: e, set: s, workouts: v.workouts, workoutId: id });
    const more = list.some((x) => liveSets(x).some((y) => !y.done && y.id !== s.id));
    if (more && !s.drop) rest.start({ sec: restFor(e, v.prefs), exercise: e.name, set: n, of: all.length, exId: e.id, setId: s.id });
    else rest.cancel();   // the last set of the day, or a drop set: nothing to rest for
    setPinned(e.id); setFocus(null); setUndo(null);
    setAsk({ exId: e.id, setId: s.id });
  };
  const unlog = (e: FitLogEx, s: FitSet) => {
    haptic("press");
    void setPatch(id, e.id, s.id, { done: false });
    fitIslandSetUndone();
    if (r && r.setId === s.id) rest.cancel();
    if (ask?.setId === s.id) setAsk(null);
    setFocus(null);
  };
  const rir = (exId: string, setId: string, n: number) => { haptic("press"); void setPatch(id, exId, setId, { rir: n }); if (ask?.setId === setId) setAsk(null); };
  // Add set: the last set again, with the normal rest counted from when it was done. Drop set: lighter, straight away.
  const extra = (e: FitLogEx, drop: boolean) => {
    haptic("press");
    const all = liveSets(e), prev = all[all.length - 1];
    setExtra(id, e.id, drop, stepOf(e));
    setPinned(e.id); setFocus(null); setAsk(null);
    if (drop) { if (r) rest.cancel(); return; }
    if (!prev || (r && r.setId === prev.id)) return;
    const owed = restOwed(prev.doneAt, restFor(e, v.prefs), Date.now());
    if (owed > 0) rest.start({ sec: owed, exercise: e.name, set: all.length, of: all.length + 1, exId: e.id, setId: prev.id });
  };
  const change = (e: FitLogEx, s: FitSet, patch: Partial<FitSet>) => { void setPatch(id, e.id, s.id, patch); };
  const more = (e: FitLogEx) => { if (exDone(e)) { extra(e, false); return; } haptic("press"); void setAdd(id, e.id); };
  const removeSet = (e: FitLogEx, s: FitSet) => { haptic("press"); void setRemove(id, e.id, s.id); setFocus(null); setUndo({ exId: e.id, ids: [s.id], text: "Set removed" }); };
  // Finish exercise: the sets done count, the rest are left out, no questions. A rest running goes on into the next one.
  const endEx = (e: FitLogEx) => {
    const open = liveSets(e).filter((s) => !s.done).map((s) => s.id), done = liveSets(e).length - open.length;
    if (!open.length || !done) return;
    haptic("drop");
    void exEnd(id, e.id);
    setPinned(null); setFocus(null);
    if (ask?.exId === e.id && open.includes(ask.setId)) setAsk(null);
    if (!list.some((x) => x.id !== e.id && liveSets(x).some((y) => !y.done)) && r) rest.cancel();
    setUndo({ exId: e.id, ids: open, text: `${e.name}: done with ${done} ${done === 1 ? "set" : "sets"}` });
  };
  const removeEx = (e: FitLogEx) => { haptic("reject"); void exPatch(id, e.id, { removed: true }); setPinned(null); setFocus(null); if (r?.exId === e.id) rest.cancel(); };
  const undoIt = () => { if (!undo) return; haptic("press"); void setsBack(id, undo.exId, undo.ids); setPinned(undo.exId); setUndo(null); };

  const label = w.dayId ? dayLabel(w.week, w.dayName) : w.dayName;
  const finish = (planName?: string) => {
    if (planName != null) void savePlanFrom(id, planName);
    const s = summary(w, id, v.workouts, Date.now());
    rest.cancel();
    haptic("drop");
    void finishWorkout(id).then(() => onFinished(id, s, label), () => haptic("reject"));
  };
  const discard = () => { rest.cancel(); haptic("reject"); void discardWorkout(id); };

  const askEx = ask ? w.exercises.find((e) => e.id === ask.exId) ?? null : null;
  const askSet = askEx ? liveSets(askEx).find((s) => s.id === ask!.setId) ?? null : null;
  /** What comes after this exercise: the next one with a set to do, wrapping round to any left behind. */
  const next = list.find((e, i) => i > idx && !exDone(e)) ?? list.find((e) => e.id !== cur?.id && !exDone(e)) ?? null;
  return {
    id, w, list, idx, cur, sets, set, at, step, last, prog, r, label, hint, hide, bests, party, undo, undoIt, next,
    title: v.programs.find((p) => p.id === w.programId)?.data.days.find((d) => d.id === w.dayId)?.title ?? null,
    over: !spot && list.length > 0,   // every set of the day is done
    asking: askEx && askSet ? { ex: askEx, set: askSet, n: liveSets(askEx).indexOf(askSet) + 1 } : null,
    goto, log, unlog, change, addSet: more, rir, extra, removeSet, endEx, removeEx, finish, discard,
    closeAsk: () => setAsk(null),
    pick: (s: FitSet | null) => { if (s) haptic("press"); setFocus(s?.id ?? null); },
    pin: (exId: string | null) => { setPinned(exId); setFocus(null); },
    added: () => { jump.current = list.length; },
  };
}
export type Live = ReturnType<typeof useLive>;
