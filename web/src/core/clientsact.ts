// The Clients workspace's saves (Master 1.73). Every one goes through the same sealed records as the rest of the vault
// (core/vault.ts put: AES-GCM, owner private records with the vault key): clients (ClientRec), projects (Project, kept owner
// private with clientWs until 'Share with client' exists, so a client never sees a project made here), the checklist and notes
// (ProjectPrivate), tasks (ordinary Todo records, so they land in the normal to-do list), templates (kind "ptpl").
// Change only records, so the Supabase egress rule holds. The rules are core/clientwork.ts.
import type { ChecklistItem, ClientRec, Doc, Project, Stage, Todo } from "./model";
import { uid } from "./model";
import { NEEDS_SYNC, doc, docs, put, remove, vaultStore } from "./vault";
import { addClient, addProject, addTodo, deleteTodo, privOf, setLevelTag, setTodoDone, tabListsNow, toggleTodo, updateClient, updatePrivate, updateProject, updateTodo } from "./actions";
import { addStage, cleanTpl, fromTemplate, moveStage, pipelineAfter, removeStage, setDone, templateOf, type ProjectTpl } from "./clientwork";
import { addCrmActivity, crmProjectDocs, removeCrmActivity, removeCrmDoc } from "./crmstore";
import type { CrmActivity } from "./crmdata";
import { addDraftReminder } from "./nlremind";
import { keepPlace, levelMove, levelTag, newLevelTag, placeInLevel, sortPrio, taskPriority } from "./prio";
import { OpLane, clientBridgeOps, cleanClientSettings, cleanTaskPatch, clientProjects, stageAt, type ClientSettings, type ClientTaskInput, type ClientTaskPatch, type ClientsOp } from "./clientsop";

const key = () => uid().replace(/-/g, "").slice(0, 12);

// Master 1.74 (core/clientsop.ts): on the Mac's Tab list (no keys there) every save below becomes one op that the main window
// runs on its newest copy (runClientsOp). Everywhere else (the main window, the website, the phone) the relay is not set and
// the saves run here as before.
let relay: ((op: ClientsOp) => void) | null = null;
/** master.ts, the Tab list only: where Clients saves go. */
export function setClientsRelay(f: ((op: ClientsOp) => void) | null) { relay = f; }
const sent = (op: ClientsOp) => { relay!(op); return Promise.resolve(); };

// ---------- clients ----------

/** + on the tabs: a new client (its own workspace and key) with an empty First project (Master 1.77: no starter stages). Returns
 *  the client id. */
export async function newClient(name: string, order: number, today: string, id?: string): Promise<string> {
  if (relay) {
    // The main window would refuse these two (vault.ts createWorkspace) with only a log line: say why here, where the click was.
    if (vaultStore.get().local) throw new Error(NEEDS_SYNC);
    if (typeof navigator !== "undefined" && navigator.onLine === false) throw new Error("Connect to the internet to add a new client.");
    const nid = id ?? uid(); relay({ op: "newClient", id: nid, name, order, today }); return nid;
  }
  if (id && doc(id)) return id;   // the same op twice: made already
  const cid = await addClient({ name: name.trim() || "New client" }, { id });
  await updateClient(cid, { status: "client", order });
  const c = doc<ClientRec>(cid);
  if (c) await newProject(c.data.ws, "First project", today);
  return cid;
}
export const renameClient = (id: string, name: string) => relay ? sent({ op: "renameClient", id, name }) : updateClient(id, { name: name.trim().slice(0, 80) || "New client" });
/** The tabs in their new order (only the ones that moved are saved). */
export async function orderClients(ids: string[]): Promise<void> {
  if (relay) return sent({ op: "orderClients", ids });
  for (let i = 0; i < ids.length; i++) {
    const c = doc<ClientRec>(ids[i]);
    if (c && c.data.order !== i) await updateClient(ids[i], { order: i });
  }
}
/** Remove a tab: the client is archived (kept in the vault with its projects and tasks, as the vault's Clients page does). */
export const removeClient = (id: string) => relay ? sent({ op: "removeClient", id }) : updateClient(id, { archived: true });
/** Master 1.77: the x on a tab and Archive in its right click menu: the tab hides, the client and everything of it stay. */
export const archiveClient = (id: string) => relay ? sent({ op: "removeClient", id }) : updateClient(id, { archived: true });
/** Master 1.77: Bring back (the archived clients list, and Undo after Archive): the tab shows again. */
export const unarchiveClient = (id: string) => relay ? sent({ op: "unarchiveClient", id }) : updateClient(id, { archived: false });
/** Master 1.77, Settings in a tab's right click menu: the few fields the client record has that Clients shows. */
export const setClientSettings = (id: string, patch: ClientSettings) => {
  const p = cleanClientSettings(patch);
  return relay ? sent({ op: "clientSettings", id, patch: p }) : updateClient(id, p);
};
/**
 * Master 1.77, Delete in a tab's right click menu (asked first, and the screen waits out its Undo before calling this): the
 * client record, its projects and their steps and notes. Tasks it put in the developer's list stay there (they are his tasks; they
 * just lose the client tag). The client's workspace and key are left as they are.
 */
export async function deleteClient(id: string): Promise<void> {
  if (relay) return sent({ op: "deleteClient", id });
  const c = doc<ClientRec>(id);
  if (!c || c.kind !== "client") return;
  for (const p of clientProjects(docs<Project>("project"), c.data.ws)) {
    for (const file of crmProjectDocs(p.id)) await removeCrmDoc(p.id, file.id);
    const pr = privOf(p.id);
    if (pr) await remove(pr.id);
    await remove(p.id);
  }
  await remove(id);
}

// ---------- projects ----------

/** A new project for the client's workspace: owner private until it is shared. Master 1.77 (the developer, 23 Nov 2026): it starts
 *  EMPTY, no Kickoff, Build, Launch; fully his from the start. A template still brings its own stages. */
export function newProject(ws: string, title: string, today: string, stages?: Stage[], id?: string): Promise<string> {
  if (relay && !stages) { const nid = id ?? uid(); relay({ op: "newProject", id: nid, ws, title, today }); return Promise.resolve(nid); }
  if (id && doc(id)) return Promise.resolve(id);
  return addProject(ws, "custom", title.trim().slice(0, 120) || "New project", {
    stages: stages ?? [], current: 0, pipeline: "in_build", clientVisible: false, startDate: today, status: "on_track",
  }, { id });
}
export const renameProject = (id: string, title: string) => relay ? sent({ op: "renameProject", id, title }) : updateProject(id, { title: title.trim().slice(0, 120) || "Project" });
export const setProjectStatus = (id: string, status: NonNullable<Project["status"]>) => relay ? sent({ op: "projectStatus", id, status }) : updateProject(id, { status });
export const setNowLine = (id: string, nowLine: string) => relay ? sent({ op: "nowLine", id, text: nowLine }) : updateProject(id, { nowLine: nowLine.trim().slice(0, 200) || null });

/** The stage line's edits, one record write each. */
/** The stage at place i on this copy, by its key (core/clientsop.ts stageAt), for an op the main page runs on the newest copy. */
const stageKey = (id: string, i: number) => { const k = doc<Project>(id)?.data.stages?.[i]?.key; return k ? { key: k } : {}; };
// Break-it 1.74 round 3: "the first k stages done" names its last stage by key too, so an out of date copy ticks the right ones.
export const stageDone = (id: string, k: number, today: string) => relay ? sent({ op: "stageDone", id, k, today, ...(k > 0 ? stageKey(id, k - 1) : {}) })
  : markDone(id, k, today);
/** The last one done: the project goes live, with the same line in its history as on its own page. */
async function markDone(id: string, k: number, today: string) {
  let all = false;
  await updateProject(id, (p) => { const r = setDone(p.stages, k, today); all = r.stages.length > 0 && r.current === r.stages.length; return { ...p, stages: r.stages, current: r.current, pipeline: pipelineAfter(p, r.stages.length, r.current) }; });
  if (all) await updatePrivate(id, {}, "All stages done");
}
export const stageAdd = (id: string, name: string, today: string) => relay ? sent({ op: "stageAdd", id, name, today })
  : updateProject(id, (p) => ({ ...p, stages: addStage(p.stages, name, today, key) }));
export const stageEdit = (id: string, i: number, patch: Partial<Pick<Stage, "name" | "start" | "due">>) => relay ? sent({ op: "stageEdit", id, i, patch, ...stageKey(id, i) })
  : updateProject(id, (p) => ({ ...p, stages: p.stages.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
export const stageMove = (id: string, from: number, to: number) => relay ? sent({ op: "stageMove", id, from, to, ...stageKey(id, from) })
  : updateProject(id, (p) => { const r = moveStage(p.stages, from, to, p.current); return { ...p, stages: r.stages, current: r.current }; });
export const stageRemove = (id: string, i: number) => relay ? sent({ op: "stageRemove", id, i, ...stageKey(id, i) })
  : updateProject(id, (p) => { const r = removeStage(p.stages, i, p.current); return { ...p, stages: r.stages, current: r.current }; });

// ---------- checklist and notes (owner only) ----------

export const checklistOf = (projectId: string): ChecklistItem[] => privOf(projectId)?.data.checklist ?? [];
export function checkAdd(projectId: string, text: string) {
  const t = text.trim().slice(0, 300);
  if (!t) return Promise.resolve();
  if (relay) return sent({ op: "checkAdd", id: projectId, text: t });
  return updatePrivate(projectId, { checklist: [...checklistOf(projectId), { id: key(), text: t, done: false, at: null }] });
}
/** done (break-it 1.74): the state the tap asked for, so a second tap or an out of date copy never flips it back. Left out: a toggle. */
export function checkTick(projectId: string, id: string, done?: boolean) {
  if (relay) return sent({ op: "checkTick", id: projectId, item: id, ...(done === undefined ? {} : { done }) });
  const list = checklistOf(projectId), c = list.find((x) => x.id === id);
  if (!c || (done !== undefined && !!c.done === done)) return Promise.resolve();
  return updatePrivate(projectId, { checklist: list.map((x) => (x.id === id ? { ...x, done: !x.done, at: x.done ? null : new Date().toISOString() } : x)) });
}
export const checkRemove = (projectId: string, id: string) => relay ? sent({ op: "checkRemove", id: projectId, item: id })
  : updatePrivate(projectId, { checklist: checklistOf(projectId).filter((c) => c.id !== id) });
export const saveNotes = (projectId: string, notes: string) => relay ? sent({ op: "notes", id: projectId, text: notes.slice(0, 20_000) })
  : updatePrivate(projectId, { notes: notes.slice(0, 20_000) });

export const saveClientActivity = (projectId: string, kind: CrmActivity["kind"], text: string) => {
  const activity = { id: uid(), kind, text: text.trim().slice(0, 20_000), at: new Date().toISOString() };
  return relay ? sent({ op: "addActivity", id: projectId, activity }) : addCrmActivity(projectId, activity);
};
export const removeClientActivity = (projectId: string, item: string) => relay ? sent({ op: "removeActivity", id: projectId, item }) : removeCrmActivity(projectId, item);

// ---------- tasks (ordinary to-do tasks with the client on them) ----------

const taskLane = new OpLane();
export type TaskInput = ClientTaskInput & { ai?: boolean };

/** Use the same ranked list and priority levels as Advanced on the Tab list. */
async function priorityPatch(priority: number | null | undefined, type: Todo["type"], id?: string): Promise<Partial<Todo>> {
  if (priority === undefined) return {};
  if (priority === 1) return { p1: true, unranked: false, prioGroup: null };
  // Master 1.92: a repeating client task takes any priority number, as a one-off does (1.91 took Priority 2 only, and dropped 3 and on).
  if (priority === null) return { p1: false, unranked: type !== "daily", prioGroup: null };
  const ranked = tabListsNow().ranked.map((d) => ({ id: d.id, ...d.data }));
  const place = id ? levelMove(ranked, id, priority) : placeInLevel(ranked, priority);
  // Master 1.92 r2: already showing that number. A repeat needs a level tag to keep it (a one-off of one level may have none), so an
  // untagged one gets a tag of its own, in place.
  if (!place) {
    const own = id ? doc<Todo>(id) : undefined;
    if (!(type === "daily" && own && !levelTag(own.data))) return {};
    // Master 1.92 r3: and exactly in place. With an order shared by a neighbour the new tag alone could swap them (core/prio.ts keepPlace),
    // so it takes an order strictly between the levels around it. Only this record is ever written: when its neighbours on both sides
    // share its order there is no such order, and it is saved as 1.91 saved it (closeout: no number, so Every day; renumbering the
    // others moved waiting tasks and could half save).
    const shown = sortPrio(tabListsNow().ranked.some((d) => d.id === own.id) ? tabListsNow().ranked : [...tabListsNow().ranked, own]);
    const order = keepPlace(shown, own.id);
    return order === null ? {} : { p1: false, unranked: false, prioGroup: newLevelTag(), order };
  }
  if (place.pair) await setLevelTag(place.pair.id, place.pair.prioGroup);
  // A repeating task always keeps a level tag: without one it is in Every day (core/groups.ts tabLists), so a level of its own at the
  // end (no tag for a one-off) gets a fresh one.
  return { p1: false, unranked: false, order: place.order, prioGroup: place.prioGroup ?? (type === "daily" ? newLevelTag() : null) };
}

export function addClientTodo(clientId: string, projectId: string, t: TaskInput, id?: string): Promise<string> {
  if (relay) {
    const nid = id ?? uid();
    relay({ op: "addTodo", id: nid, clientId, projectId, task: { ...cleanTaskPatch(t), title: t.title, type: t.type, ...(t.reminder ? { reminder: t.reminder } : {}) } });
    return Promise.resolve(nid);
  }
  return taskLane.run(async () => {
    const { priority, reminder, ...task } = t;
    if (!t.title.trim()) throw new Error("Give the task a name.");
    const client = doc<ClientRec>(clientId);
    const project = doc<Project>(projectId);
    if (!client || client.kind !== "client" || !project || project.kind !== "project" || (project.ws ?? project.data.clientWs) !== client.data.ws) {
      throw new Error("Choose a project for this client.");
    }
    const previous = id ? doc<Todo>(id) : null;
    if (previous && (previous.kind !== "todo" || previous.ws !== null || previous.data.clientId !== clientId || previous.data.projectId !== projectId)) {
      throw new Error("That task ID is already in use.");
    }
    const made = previous?.id ?? await addTodo({ ...task, ...await priorityPatch(priority, t.type), title: t.title.trim().slice(0, 500), clientId, projectId, source: "project" }, id ? { id } : {});
    if (reminder) await addDraftReminder(made, reminder);
    return made;
  });
}
export function editClientTodo(id: string, patch: ClientTaskPatch, onlyIf?: ClientTaskPatch) {
  if (relay) return sent({ op: "editTodo", id, patch: cleanTaskPatch(patch), onlyIf: onlyIf && cleanTaskPatch(onlyIf) });
  return taskLane.run(async () => {
    const before = doc<Todo>(id);
    if (!before || before.kind !== "todo" || before.ws !== null || !before.data.clientId || !before.data.projectId) return;
    if (onlyIf) {
      const save: ClientTaskPatch = {};
      const expected = (Object.keys(patch) as (keyof ClientTaskPatch)[]).filter((key) => key in onlyIf);
      const t = before.data;
      const priority = taskPriority(before, tabListsNow().ranked);
      const current = { ...t, priority };
      const copy = <K extends keyof ClientTaskPatch>(key: K) => { save[key] = patch[key]; };
      const schedule = new Set(["type", "repeat", "due", "doOn", "deadline"]);
      const same = (key: keyof ClientTaskPatch) => JSON.stringify(current[key] ?? null) === JSON.stringify(onlyIf[key] ?? null);
      const keepSchedule = expected.some((key) => schedule.has(key) && !same(key));
      for (const key of expected) if (same(key) && !(keepSchedule && schedule.has(key))) copy(key);
      patch = save;
    }
    const { priority: asked, ...fields } = patch;
    // Master 1.92 r2: a one-off made repeating keeps the number it shows when none is sent (the CRM editor sends only changed fields, the
    // API may send only the type): a one-off of one level shows its number with no tag, and a repeat with no tag has none.
    const priority = asked === undefined && fields.type === "daily" && before.data.type !== "daily" ? taskPriority(before, tabListsNow().ranked) ?? undefined : asked;
    const normalized = fields.est === undefined ? fields : { ...fields, estBy: fields.est === null ? "off" as const : null };
    await updateTodo(id, { ...normalized, ...await priorityPatch(priority, fields.type ?? before.data.type, id) });
  });
}
export const undoClientTodoEdit = (id: string, applied: ClientTaskPatch, before: ClientTaskPatch) => editClientTodo(id, before, applied);

/** The tick on a client task (the same tick as the list's). */
export const tickClientTodo = (id: string, done?: boolean) => relay ? sent({ op: "tickTodo", id, ...(done === undefined ? {} : { done }) })
  : done === undefined ? toggleTodo(id) : setTodoDone(id, done);
export const removeClientTodo = (id: string) => relay ? sent({ op: "removeTodo", id }) : deleteTodo(id);

// ---------- templates (kind "ptpl", owner private) ----------

export function templates(): Doc<ProjectTpl>[] {
  return docs<ProjectTpl>("ptpl").filter((d) => cleanTpl(d.data)).sort((a, b) => a.data.name.localeCompare(b.data.name));
}
/** Save as template: the project's stages, checklist and tasks. Returns the template's name. */
export async function saveTemplate(projectId: string, clientName: string, tasks: Doc<Todo>[], today: string): Promise<string> {
  const p = doc<Project>(projectId);
  if (!p) return "";
  const tpl = templateOf({ name: p.data.title, client: clientName, stages: p.data.stages, checklist: checklistOf(projectId), tasks: tasks.map((d) => d.data), at: new Date().toISOString(), today });
  if (relay) { relay({ op: "saveTemplate", id: projectId, clientName, taskIds: tasks.map((d) => d.id), today }); return tpl.name; }
  await put<ProjectTpl>("ptpl", tpl, { ws: null });
  return tpl.name;
}
/** New project from template: a copy laid out from today, then his to edit. Returns the new project's id and the counts. */
export async function projectFromTemplate(tplId: string, client: Doc<ClientRec>, today: string, id?: string): Promise<{ id: string; stages: number; steps: number; tasks: number } | null> {
  const t = cleanTpl(doc<ProjectTpl>(tplId)?.data);
  if (!t) return null;
  const made = fromTemplate(t, client.data.name, today, key);
  const counts = { stages: made.stages.length, steps: made.checklist.length, tasks: made.tasks.length };
  if (relay) { const nid = id ?? uid(); relay({ op: "fromTemplate", id: nid, tpl: tplId, clientId: client.id, today }); return { id: nid, ...counts }; }
  if (id && doc(id)) return { id, ...counts };
  const pid = await newProject(client.data.ws, t.name, today, made.stages, id);
  if (made.checklist.length) await updatePrivate(pid, { checklist: made.checklist });
  for (const x of made.tasks) await addClientTodo(client.id, pid, x);
  return { id: pid, ...counts };
}
export const removeTemplate = (id: string) => relay ? sent({ op: "removeTemplate", id }) : remove(id);

// ---------- ops from the Tab list (the main window runs them, one at a time, on the newest copy) ----------

/** master.ts, the main window: one op from the Tab list (already checked by cleanClientsOp). */
export function runClientsOp(o: ClientsOp): Promise<unknown> {
  return clientBridgeOps.run(async () => {
    if (relay) return;   // never on the Tab list itself
    // Each op only ever touches its own kind of record.
    const kind = (id: string) => doc(id)?.kind;
    const CLIENT = new Set(["renameClient", "removeClient", "unarchiveClient", "deleteClient", "clientSettings"]), PROJECT = new Set(["renameProject", "projectStatus", "nowLine", "stageDone", "stageAdd",
      "stageEdit", "stageMove", "stageRemove", "checkAdd", "checkTick", "checkRemove", "notes", "addActivity", "removeActivity", "saveTemplate"]);
    const oid = "id" in o ? o.id : "";
    if (CLIENT.has(o.op) && kind(oid) !== "client") return;
    if (PROJECT.has(o.op) && kind(oid) !== "project") return;
    if (o.op === "newProject" && !docs<ClientRec>("client").some((c) => c.data.ws === o.ws)) return;
    if (o.op === "addTodo" && (kind(o.clientId) !== "client" || kind(o.projectId) !== "project")) return;
    if (o.op === "orderClients" && o.ids.some((x) => kind(x) !== "client")) return;
    switch (o.op) {
      case "newClient": return newClient(o.name, o.order, o.today, o.id);
      case "renameClient": return renameClient(o.id, o.name);
      case "orderClients": return orderClients(o.ids);
      case "removeClient": return removeClient(o.id);
      case "unarchiveClient": return unarchiveClient(o.id);
      case "deleteClient": return deleteClient(o.id);
      case "clientSettings": return setClientSettings(o.id, o.patch);
      case "newProject": return newProject(o.ws, o.title, o.today, undefined, o.id);
      case "renameProject": return renameProject(o.id, o.title);
      case "projectStatus": return setProjectStatus(o.id, o.status);
      case "nowLine": return setNowLine(o.id, o.text);
      case "stageDone": { if (o.k <= 0 || !o.key) return stageDone(o.id, o.k, o.today); const j = stageAt(doc<Project>(o.id)?.data.stages, o.k - 1, o.key); return j === null ? undefined : stageDone(o.id, j + 1, o.today); }
      case "stageAdd": return stageAdd(o.id, o.name, o.today);
      // Break-it 1.74 round 2: the stage is found again by its key on the newest copy; one removed meanwhile is left alone.
      case "stageEdit": { const j = stageAt(doc<Project>(o.id)?.data.stages, o.i, o.key); return j === null ? undefined : stageEdit(o.id, j, o.patch); }
      case "stageMove": { const j = stageAt(doc<Project>(o.id)?.data.stages, o.from, o.key); return j === null ? undefined : stageMove(o.id, j, Math.max(0, j + o.to - o.from)); }
      case "stageRemove": { const j = stageAt(doc<Project>(o.id)?.data.stages, o.i, o.key); return j === null ? undefined : stageRemove(o.id, j); }
      case "checkAdd": return checkAdd(o.id, o.text);
      case "checkTick": return checkTick(o.id, o.item, o.done);
      case "checkRemove": return checkRemove(o.id, o.item);
      case "notes": return saveNotes(o.id, o.text);
      case "addActivity": return addCrmActivity(o.id, o.activity);
      case "removeActivity": return removeClientActivity(o.id, o.item);
      case "addTodo": return addClientTodo(o.clientId, o.projectId, o.task, o.id);
      case "editTodo": return doc<Todo>(o.id)?.kind === "todo" ? editClientTodo(o.id, o.patch, o.onlyIf) : undefined;
      case "tickTodo": return doc<Todo>(o.id)?.kind === "todo" ? tickClientTodo(o.id, o.done) : undefined;
      case "removeTodo": return doc<Todo>(o.id)?.kind === "todo" ? removeClientTodo(o.id) : undefined;
      case "saveTemplate": {
        const list = o.taskIds.map((x) => doc<Todo>(x)).filter((d): d is Doc<Todo> => !!d && d.kind === "todo");
        return saveTemplate(o.id, o.clientName, list, o.today);
      }
      case "fromTemplate": { const c = doc<ClientRec>(o.clientId); return c && c.kind === "client" ? projectFromTemplate(o.tpl, c, o.today, o.id) : undefined; }
      case "removeTemplate": return doc(o.id)?.kind === "ptpl" ? removeTemplate(o.id) : undefined;
    }
  });
}
