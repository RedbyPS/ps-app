// 1.93 Grace: every new screen line of the Kept versions screen and the save state, exactly as the developer approved them
// (the approved wording packet).
// Byte for byte; tests/keptwords.test.ts compares each one with the packet (from 1.94 the line with the app's name with his later yes for
// that name). No other new words. The two release titles and
// the four Mac quit alert lines are in the packet too, used by the release tooling and the native app (ps-mac), not here.

export const KW = {
  title: "Kept versions",
  intro: "Versions this device kept instead of losing them: changes a newer one replaced, copies a merge went over, changes not used when you signed in again, and changes waiting on another device's newer copy. They stay only on this device, encrypted. A kept version is never sent unless you choose an action here; your other changes go up as usual whenever sync is available.",
  whySuperseded: "Replaced by a newer change",
  whyDeletedThere: "Deleted on another device after this change",
  whyParked: "Waiting: another device changed this first",
  whyNotAdopted: "Not used when you signed in again",
  whyServer: "A copy a merge went over",
  keptLabel: "Kept version",
  currentLabel: "Current version",
  deletedNow: "Deleted now",
  notOnDevice: "Not on this device",
  cannotOpen: "Cannot be opened on this device",
  lastKnown: "Last known copy on this device",
  hidden: "Hidden",
  noAttachment: "The attached file is not part of this version",
  readOnly: "Master cannot put this kind back",
  shared: "Shared with a client: what you do here changes it for them too",
  noAccess: "You no longer have access to this workspace.",
  connect: "Connect to the internet to use this one.",
  putBack: "Put back",
  copy: "Restore as a copy",
  deleteAgain: "Delete again",
  keepCurrent: "Keep the current version",
  remove: "Remove",
  stale: "This changed since you opened it. Look again.",
  removeConfirm: "Remove this kept version? It is only on this device.",
  firstPutBack: "Choose Put back or Keep the current version first",
  firstDeleteAgain: "Choose Delete again or Keep the current version first",
  firstKeep: "Choose Keep the current version first",
  waitingAll: "Waiting in Kept versions",
  waitingSome: "Some wait in Kept versions",
  notSaved: "Not saved on this device yet",
} as const;

/** Existing approved lines the screen and the save state reuse (each already ships where noted). */
export const REUSED = {
  saveFailed: "Could not save on this device: ",   // core/vault.ts localFlush, App.tsx badge tooltip, Settings banner
  tryAgain: "Could not save. Try again.",            // views/TzPeople.tsx
  allSaved: "All saved",                             // views/Settings.tsx
  willSync: "Will sync when online",                 // views/Settings.tsx
  empty: "Nothing here yet",                         // fitness/History.tsx
  cancel: "Cancel",                                  // clients/Tasks.tsx
  syncIssue: "Sync issue",                           // App.tsx badge
} as const;
