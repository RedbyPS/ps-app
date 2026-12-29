/// <reference types="vite/client" />

/** The Master version and its keyword, from ps-version.json at build time (vite.config.ts). */
declare const __MASTER_VERSION__: { name: string; keyword: string };
/** This build's source fingerprint, the same as its version.json "src" (empty on the dev server). */
declare const __WEB_SRC__: string;
/** When this build was made (ISO), the same as its version.json "built" (empty on the dev server). */
declare const __WEB_BUILT__: string;
/** The What's new panel's notes for this version (vite.config.ts psWhatsNew): only words the developer approved, else none. */
declare const __MASTER_WHATSNEW__: { version: string; keyword: string; notes: string[]; code: string; built: string; history?: { version: string; keyword: string; notes: string[] }[] };
/** V1.58: which build this is (vite.config.ts masterBuild, written by core tools/assemble.mjs). All null in a build made
 *  without the assembler (the private tree, the dev server): the code then keeps its per account answers.
 *  `profile` is the full profile JSON (profiles/<name>.json), `version` is ps-version.json as it is. */
declare const __MASTER_BUILD__: { flavour: string | null; core: string | null; layer: { name: string; owner: string } | null; profile: Record<string, unknown> | null; features: unknown[]; version: Record<string, unknown> | null; own?: { othersShared: unknown; features: unknown } | null };
