#!/bin/bash
# The converter at the search bar, offline: a fake Spotlight, a fake field, a fake clock, fake answers from the rate sources. Reads no real window,
# no real key, asks for no permission, sends nothing. PS_WEB_DIR: the web tree with core/currency.ts. MONEY_PICTURES=<folder>: also draws the sheet.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"; WEB="$(cd "${PS_WEB_DIR:-$HERE/../currency-web}" && pwd)"
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
"$WEB/node_modules/.bin/esbuild" "$WEB/src/money-mac.ts" --bundle --minify --format=iife --target=safari16 --log-level=warning --outfile="$OUT/money.js"
# The same inputs through node first: both must say the same, to the last digit.
cat "$WEB/tests/currency-good.txt" "$WEB/tests/currency-silent.txt" > "$OUT/lists.txt"
node -e '
const fs=require("fs"),vm=require("vm"),[js,rates,lists,out]=process.argv.slice(1),c=vm.createContext({});vm.runInContext(fs.readFileSync(js,"utf8"),c);
if(!c.money.rates(fs.readFileSync(rates,"utf8")))throw 1;
const all=fs.readFileSync(lists,"utf8").split("\n").filter(l=>l&&!l.startsWith("# ")).map(l=>l.split(" ; ")[0]);
fs.writeFileSync(out,JSON.stringify(all.flatMap(t=>[false,true].map(turn=>({text:t,turn,say:c.money.read(t,"USD,GBP,EUR,GEL","",turn)})))));' "$OUT/money.js" "$WEB/src/core/money-rates.json" "$OUT/lists.txt" "$OUT/node.json"
cp "$HERE/tests/money-test.swift" "$OUT/main.swift"
swiftc -O -target arm64-apple-macos13 "$HERE"/Sources/Money{Core,Reader,Fetch,SheetView}.swift "$OUT/main.swift" -o "$OUT/test"
cd "$HERE"   # the last checks read Sources/MoneyBar.swift
"$OUT/test" "$OUT/money.js" "$WEB/src/core/money-rates.json" "$OUT/node.json" "$OUT/state" "${MONEY_PICTURES:-}"
# What must never be in the parts that see text: a log line with it, a file, a request.
for f in MoneyCore MoneyReader MoneyBar; do ! grep -nE 'print\(|NSLog|URLSession|write\(' "$HERE/Sources/$f.swift" || { echo "STOP: $f"; exit 1; }; done
test "$(grep -c 'masterLog(' "$HERE/Sources/MoneyBar.swift")" = 4
grep -Fq 'if MoneyBar.takes(type, e) { return nil }' "$HERE/Sources/main.swift"
