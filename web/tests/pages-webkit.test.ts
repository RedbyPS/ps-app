// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/pages-webkit.test.ts
// Always skipped. All of it drew the V1.55 list pages in Playwright's WebKit, which cannot be muted and is not Brave, so it was taken out
// on 23 Dec 2026 (the developer: "make sure it's muted so no volume"). No test may start such a browser (tests/silent-preload.mjs).
// What it looked at, for a check by eye: a sideways trackpad move that starts on a task goes to the next page, an up and down
// scroll never does, the Left and Right keys do, a page's own look goes on as it lands, and an empty page has its + in the middle.
console.log("skip - pages-webkit: it needed a browser that is not allowed in tests");
