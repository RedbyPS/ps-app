import { hexRgb, rgbHex } from "./looks.ts";
import { hexColour } from "./lookfx.ts";

// routineWidgetColour and routineWidgetEffect keep their 1.86 meaning. Master 1.87 adds Rain, Snow and Lightning (the
// island's effects, core/lookfx.ts and views/LookFx.tsx), a text colour (routineWidgetText, null or missing: the theme's)
// and the lightning colour (routineWidgetBolt, missing: core/lookfx.ts BOLT_DEFAULT). A 1.86 device reads a new effect
// as None and, saving only what it changed, never writes over it.
export const ROUTINE_WIDGET_EFFECTS = [
  { id: "none", label: "None" },
  { id: "glow", label: "Glow" },
  { id: "shimmer", label: "Shimmer" },
  { id: "sparkles", label: "Sparkles" },
  { id: "rain", label: "Rain" },
  { id: "snow", label: "Snow" },
  { id: "lightning", label: "Lightning" },
] as const;

export type RoutineWidgetEffect = (typeof ROUTINE_WIDGET_EFFECTS)[number]["id"];
export type RoutineWidgetAppearance = { routineWidgetColour: string | null; routineWidgetEffect: RoutineWidgetEffect;
  routineWidgetText?: string | null; routineWidgetBolt?: string };

export function routineWidgetPatch(value: unknown): Partial<RoutineWidgetAppearance> {
  if (!value || typeof value !== "object") return {};
  const raw = value as Record<string, unknown>;
  const colour = typeof raw.routineWidgetColour === "string" ? hexRgb(raw.routineWidgetColour) : null;
  const effect = ROUTINE_WIDGET_EFFECTS.find(({ id }) => raw.routineWidgetEffect === id);
  const text = hexColour(raw.routineWidgetText), bolt = hexColour(raw.routineWidgetBolt);
  return {
    ...(colour ? { routineWidgetColour: rgbHex(colour) } : raw.routineWidgetColour === null ? { routineWidgetColour: null } : {}),
    ...(effect ? { routineWidgetEffect: effect.id } : {}),
    ...(text ? { routineWidgetText: text } : raw.routineWidgetText === null ? { routineWidgetText: null } : {}),
    ...(bolt ? { routineWidgetBolt: bolt } : {}),
  };
}

export function routineWidgetAppearance(value: unknown): RoutineWidgetAppearance {
  return { routineWidgetColour: null, routineWidgetEffect: "none", ...routineWidgetPatch(value) };
}
