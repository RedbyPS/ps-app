// The small words of core/settingsback.ts that a control says in its own file.
import { everyLabel } from "./chkremind.ts";
export const chkCleanEvery = (v: unknown): string => everyLabel(v as number);
