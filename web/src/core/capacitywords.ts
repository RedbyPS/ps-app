// Capacity warnings: EVERY line the feature shows, in this one file only, in everyday words. tests/capacitywords.test.ts holds them to their copy.

export const CW = {
  planFree: "Free",
  planPro: "Pro",
  planTeam: "Team",
  cincee: "Cincee",
  paidDb: "Your list uses {used} of the {limit} in your plan. Supabase does not say how full the whole disk is.",
  paidDbWarning: "Your list alone fills at least {pct}% of the disk in your plan. Supabase shows how full it is.",
  // A. Settings, Sync and account
  entry: "Space",
  entryLine: "How full your online storage and this device are.",
  // B. row names
  rowDb: "Your online storage",
  rowDisk: "The server's disk",
  rowFiles: "Your online files",
  rowEgress: "Data used this month",
  rowDevice: "Free space on this device",
  rowBrowser: "Space for this website",
  // C. scope labels
  scopeProject: "This project",
  scopeOrg: "Shared by all your projects",
  scopeDevice: "This device",
  scopeBrowser: "This browser",
  // D. values
  exact: "{used} of {limit} used. {left} left.",
  deviceFree: "{free} free of {total}",
  atLeast: "At least {used} of {limit} used",
  atLeastNote: "It may be more. Supabase shows the exact number.",
  allowanceNote: "Included in your plan. More may cost extra, or be stopped if you set a spending limit there.",
  hardNote: "The limit of the Free plan. Above it Supabase can stop sync.",
  noPlan: "{used} used. Choose your plan to see the limit.",
  egress: "Supabase does not tell apps this number.",
  browser: "{used} of {quota} used for this website",
  browserNote: "The browser's guess for this website, not the free space on your device.",
  measured: "Checked {ago}",
  cached: "From {ago}",
  stale: "From {ago}. It may have changed since.",
  partial: "Some numbers are missing.",
  failed: "Could not check just now.",
  notSetUp: "Not switched on for this project yet.",
  notLinked: "Not connected yet.",
  primaryOnly: "Only the owner of the project can see this.",
  resetsEntered: "Starts again on {date} (the day you entered)",
  // E. buttons and settings
  measureNow: "Check now",
  openUsage: "See usage at Supabase",
  openBilling: "See your plan at Supabase",
  plan: "Your Supabase plan",
  planNone: "Not chosen",
  planNote: "Master cannot see which plan you have. Choose it here to see its limits.",
  resetDay: "A new month starts on day",
  resetDayNote: "You find the day at Supabase, under Billing, Upcoming invoice.",
  // F. list line warnings (stay until dismissed)
  nearlyFull: "{resource} is nearly full. {left} left.",
  lowerBound: "{resource} is at least {pct}% full. Supabase shows the exact number.",
  allowance: "{resource} is close to what your plan includes. More may cost extra, or be stopped if you set a spending limit there.",
  macLow: "This Mac is nearly full. {free} free.",
  phoneLow: "This phone is nearly full. {free} free.",
  repeatMany: "This device keeps trying to send the same {n} changes. It now waits longer in between.",
  repeatOne: "This device keeps trying to send the same change. It now waits longer in between.",
  // G. list line, confirmed block (stays while it lasts)
  blockSync: "Sync is paused. Your Supabase plan has used up its {quota}.",
  helpEgressFree: "You can choose a larger plan at Supabase.",
  helpEgressPaid: "At Supabase you see what was used and what more would cost.",
  helpEgressNoPlan: "At Supabase you see what was used, and the larger plans.",
  helpDb: "At Supabase you see what takes up the space.",
  helpFiles: "At Supabase you see which files take up the space.",
  helpOther: "At Supabase you see what was used.",
  restricted: "Sync is paused. Supabase has limited your project and gave no reason.",
  restrictedHelp: "Look at the billing page at Supabase.",
  savedStay: "Your changes are safe on this device and sync again later.",
  // H. lock and sign in screens (no account details, no vault contents)
  signInQuota: "You cannot sign in right now. Your Supabase plan has used up its {quota}.",
  opened: "Opened from the copy on this device.",
  noCopy: "There is no copy on this device yet. You can sign in once Supabase opens it again.",
  signInRestricted: "You cannot sign in right now. Supabase has limited your project and gave no reason.",
  // I. quota names for {quota} and {resource}
  qEgress: "data for this month",
  qDb: "storage",
  qFiles: "space for files",
  qMau: "sign ins for this month",
  qRealtime: "live connections",
  qOther: "allowance ({code})",
} as const;

/** Fills {name} marks; a missing value stays visible as its mark (a test catches it). */
export function fill(line: string, v: Record<string, string | number>): string {
  return line.replace(/\{([a-z]+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m));
}

/** The family of a provider quota name (exceed_<x>_quota): it picks the name and the help. */
export type QuotaFamily = "egress" | "db" | "files" | "mau" | "realtime" | "other";
export function quotaFamily(quota: string | null | undefined): QuotaFamily {
  const q = String(quota ?? "");
  if (/^(cached_)?egress$/.test(q)) return "egress";
  // Review r1, 4: a disk restriction (disk_size) is not a database size limit: it gets the general help and its own code.
  if (/^(db|database)(_size)?$/.test(q)) return "db";
  if (/^storage(_size)?$/.test(q)) return "files";
  if (/^(mau|monthly_active_users)$/.test(q)) return "mau";
  if (/^realtime/.test(q)) return "realtime";
  return "other";
}
/** The words for {quota}: a known family, or the code as received. */
export function quotaName(quota: string | null | undefined, code: string): string {
  switch (quotaFamily(quota)) {
    case "egress": return CW.qEgress;
    case "db": return CW.qDb;
    case "files": return CW.qFiles;
    case "mau": return CW.qMau;
    case "realtime": return CW.qRealtime;
    default: return fill(CW.qOther, { code });
  }
}
