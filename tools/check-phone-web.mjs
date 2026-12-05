import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const [apk, builtWeb] = process.argv.slice(2);
if (!apk) throw new Error("Supply the phone APK to verify its web app.");

const archive = resolve(apk);
const webPrefix = "assets/client/";
const index = `${webPrefix}index.html`;
const files = execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" }).trim().split("\n");
const unique = new Set(files);
if (unique.size !== files.length) throw new Error("The phone APK contains duplicate entries.");
const read = (file) => execFileSync("unzip", ["-p", archive, file], { maxBuffer: 64 * 1024 * 1024 });
if (!unique.has(index)) throw new Error("The phone APK is missing its web index.");

const html = read(index).toString("utf8");
const entryScripts = [...html.matchAll(/<script\b[^>]*\bsrc=["'](\/client\/assets\/[A-Za-z0-9._/-]+\.js)["'][^>]*>/gi)];
if (!entryScripts.length) throw new Error("The phone web index has no local entry script.");

const refs = [...html.matchAll(/\b(?:src|href)=["']\/client\/(assets\/[A-Za-z0-9._/-]+)["']/gi)];
for (const [, asset] of refs) {
  if (!unique.has(`${webPrefix}${asset}`) || !read(`${webPrefix}${asset}`).length) throw new Error(`The phone APK is missing a nonempty web index asset: ${asset}`);
}

if (builtWeb) {
  const source = resolve(builtWeb);
  const sourceFiles = readdirSync(source, { recursive: true }).filter((file) => statSync(join(source, file)).isFile());
  const apkFiles = files.filter((file) => file.startsWith(webPrefix) && !file.endsWith("/"));
  if (sourceFiles.length !== apkFiles.length) throw new Error("The phone APK web file count differs from the build.");
  for (const file of sourceFiles) {
    const asset = `${webPrefix}${file}`;
    if (!unique.has(asset) || !read(asset).equals(readFileSync(join(source, file)))) {
      throw new Error(`The phone APK does not contain the exact built web file: ${file}`);
    }
  }
  console.log(`Verified all ${sourceFiles.length} built web files in the phone APK.`);
} else console.log(`Verified the phone APK web index and ${refs.length} referenced assets.`);
