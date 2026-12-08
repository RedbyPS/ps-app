import assert from "node:assert/strict";
import { test } from "node:test";
import { listWeather } from "../src/core/rain.ts";

test("turning off the update snow restores the saved effect and its exact intensity", () => {
  const previous = Object.freeze({ tmRain: "windy", tmRainAmount: 27 });
  assert.deepEqual(listWeather(previous, null, true), { kind: "snowfall", amount: 50 });
  assert.deepEqual(listWeather(previous, null, false), { kind: "windy", amount: 27 });
  assert.deepEqual(listWeather({}, null, false), { kind: "off", amount: 50 });
});

test("the weather preview is temporary even while the update snow is active", () => {
  const previous = Object.freeze({ tmRain: "glass", tmRainAmount: 0 });
  assert.deepEqual(listWeather(previous, { kind: "mist", amount: 65 }, true), { kind: "mist", amount: 65 });
  assert.deepEqual(listWeather(previous, null, true), { kind: "snowfall", amount: 50 });
  assert.deepEqual(listWeather(previous, null, false), { kind: "glass", amount: 0 });
});
