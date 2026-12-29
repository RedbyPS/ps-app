// A few rows another build can add under More (gos/master/MasterSheet.tsx). The real app adds none, so nothing shows. The test
// version puts its own here.
export interface ExtraRow { id: string; label: string; line: string; icon: string; run: () => void }
export const extras: { name: string | null; version: string | null; rows: ExtraRow[] } = { name: null, version: null, rows: [] };
