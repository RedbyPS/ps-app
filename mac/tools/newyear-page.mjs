// node tools/newyear-page.mjs <the web app's src/boot> : makes ui/newyear.html out of ui/snow.html. The page round the drawing is the snow's own,
// with the New Year's scene as a second piece of shared code, its words in place of the name and version, and its own two answers.
// Run it after tools/snow-page.mjs when any of the three changes (tests/cake-newyear-wiring-test.sh tells).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const ui = new URL('../ui/', import.meta.url), scene = readFileSync(path.join(process.argv[2], 'newyear-scene.js'), 'utf8').trimEnd() + '\n';
if (scene.includes('</script')) throw new Error('the scene cannot be put in a page');
let page = readFileSync(new URL('snow.html', ui), 'utf8');
const swap = (a, b) => { if (page.split(a).length !== 2) throw new Error('ui/snow.html has changed, look at: ' + a); page = page.replace(a, () => b); };
swap(/\/\* Master: the snowy start scene[\s\S]*?an empty window\. \*\//.exec(page)[0], `/* Master: the New Year start scene (NewYear.swift, Cake.swift, CakeCore.swift). Made by tools/newyear-page.mjs from ui/snow.html, not by hand.
   Silent, see through, and the window only comes in once the first frame is drawn ({type:"shown"}). */`);
swap('/* scene:end */', '/* scene:end */\n/* newyear:begin */\n' + scene + '/* newyear:end */');
swap('<strong id="app"></strong><small><span id="version"></span><span id="release"></span></small>', '<strong>Happy New Year</strong>');
swap("logo, matte, mode: r.mode,", 'logo, matte, make: NewYearScene.create, first: r.first, mode: r.mode,');
swap(/    const text = v =>[\s\S]*?a build with no release name\n/.exec(page)[0], '');
swap("cover: o.cover >= 0 ? o.cover : SnowScene.TIME.made,", "cover: o.cover >= 0 ? o.cover : SnowScene.TIME.made, first: o.first !== false,");
swap("if (r.mode === 'still') names.style.opacity = 1;", "if (r.mode === 'still') { names.style.opacity = 1; names.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500 }); }");
swap('{ duration: SHOW_MS }', "{ duration: r.mode === 'still' ? 500 : SHOW_MS }");
writeFileSync(new URL('newyear.html', ui), page);
