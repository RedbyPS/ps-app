// node tools/snow-page.mjs <snow-scene.js> : puts the shared drawing code (the web app's src/boot/snow-scene.js) into ui/snow.html,
// between its two marks. The Mac's page is one file because its rules allow no other script. Run it when the shared code changes.
import { readFileSync, writeFileSync } from 'node:fs';
const page = new URL('../ui/snow.html', import.meta.url), A = '/* scene:begin */\n', B = '/* scene:end */';
const html = readFileSync(page, 'utf8'), code = readFileSync(process.argv[2], 'utf8').trimEnd() + '\n', a = html.indexOf(A), b = html.indexOf(B);
if (a < 0 || b < a || code.includes('</script')) throw new Error('ui/snow.html has lost its marks, or the code cannot be put in a page');
writeFileSync(page, html.slice(0, a + A.length) + code + html.slice(b));
