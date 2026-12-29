// Which Settings a device shows: the new ones (this folder) with the phone design, and on the Mac while "New design" is on. Off, and on the
// website: 1.94's (views/SettingsScreen.tsx), unchanged.
import { MASTER } from "../../gos/master/on";
import { useMacDesign } from "../mac/store";
export const useNewSettings = (): boolean => { const mac = useMacDesign(); return MASTER || mac; };
