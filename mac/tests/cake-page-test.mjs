// Run: node tests/cake-page-test.mjs
// Always skipped. It drew the Cake page (ui/cake.html) in Playwright's own Chromium, which is not Brave and was not started muted, so the
// browser code was taken out on 23 Dec 2026 (the developer: "make sure it's muted so no volume"). The scene is only for older versions. The newer
// scenes are checked in the installed Brave, muted: cake-nebula-page-test.mjs and cake-master-page-test.mjs.
console.log('SKIP - cake-page: it needed a browser that is not allowed in tests');
