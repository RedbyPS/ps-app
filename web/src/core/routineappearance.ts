import { hexRgb, rgbHex } from "./looks.ts";

export const ROUTINE_WIDGET_EFFECTS = [
  { id: "none", label: "None" },
  { id: "glow", label: "Glow" },
  { id: "shimmer", label: "Shimmer" },
  { id: "sparkles", label: "Sparkles" },
] as const;

export type RoutineWidgetEffect = (typeof ROUTINE_WIDGET_EFFECTS)[number]["id"];
export type RoutineWidgetAppearance = { routineWidgetColour: string | null; routineWidgetEffect: RoutineWidgetEffect };

export function routineWidgetPatch(value: unknown): Partial<RoutineWidgetAppearance> {
  if (!value || typeof value !== "object") return {};
  const raw = value as Record<string, unknown>;
  const colour = typeof raw.routineWidgetColour === "string" ? hexRgb(raw.routineWidgetColour) : null;
  const effect = ROUTINE_WIDGET_EFFECTS.find(({ id }) => raw.routineWidgetEffect === id);
  return {
    ...(colour ? { routineWidgetColour: rgbHex(colour) } : raw.routineWidgetColour === null ? { routineWidgetColour: null } : {}),
    ...(effect ? { routineWidgetEffect: effect.id } : {}),
  };
}

export function routineWidgetAppearance(value: unknown): RoutineWidgetAppearance {
  return { routineWidgetColour: null, routineWidgetEffect: "none", ...routineWidgetPatch(value) };
}
