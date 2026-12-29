// Where someone is in an open workout: the exercise in front, the open "how hard" question and the Undo. The old and the new workout
// screen (Gym.tsx, live.ts) say it as it changes, and when the Mac's design is switched one hands it to the other
// (master/mac/MacGym.tsx). At any other time nobody asks, and both start as they always did. Everything else of a workout is saved.
export interface GymPlace { id: string; ex: string | null; ask: { exId: string; setId: string } | null; undo: { exId: string; ids: string[]; text: string } | null }
let now: GymPlace | null = null, handed: GymPlace | null = null;
export const noteGymPlace = (p: GymPlace) => { now = p; };
export const handGymPlace = () => { handed = now; };
export const gymPlace = (id: string): GymPlace | null => (handed?.id === id ? handed : null);
export const dropGymPlace = () => { handed = null; };
