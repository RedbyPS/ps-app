import Foundation
// The wider list as pure code, with made up names only (.example, .test and .invalid belong to nobody). No real adult site is named here.
var passed = 0, failed = 0
func ok(_ n: String, _ c: Bool, _ why: @autoclosure () -> String = "") { if c { passed += 1; print("ok - \(n)") } else { failed += 1; print("FAIL - \(n) \(why())") } }
let H = SiteAddress.host
ok("the host of an address", H("https://www.Example.com/watch?v=1#t") == "example.com" && H("http://user:pw@shop.example.com:8080/a@b") == "shop.example.com" && H("example.com/path") == "example.com" && H("example.com:443") == "example.com" && H("https://example.com.") == "example.com")
ok("nothing for what is no web site", ["", "   ", "about:blank", "brave://settings", "chrome-extension://abc/x.html", "file:///Users/x/a.html", "data:text/html,hi", "mailto:a@b.example", "http://localhost:3000", "http://192.168.0.1/x", "http://[::1]/", "https://", "https:///x", "just words", "a..b"].allSatisfy { H($0) == nil } && H(nil) == nil, "\(["about:blank", "brave://settings", "chrome-extension://abc/x.html", "file:///Users/x/a.html", "data:text/html,hi", "mailto:a@b.example", "http://localhost:3000", "http://192.168.0.1/x", "http://[::1]/", "https://", "https:///x", "just words", "a..b"].filter { H($0) != nil })")
ok("whole parts only", SiteAddress.steps("a.b.example.com") == ["a.b.example.com", "b.example.com", "example.com"] && SiteAddress.steps("example.com") == ["example.com"])

let made = ["blue-lamp.example", "night.velvet.test", "xn--bcher-kva.example"]
let pack = SitePack(SitePack.pack(made + made, day: 20261224))!
ok("the pack knows its own, its day and how many", pack.count == 3 && pack.day == 20261224 && made.allSatisfy(pack.has))
let fromTool = (try? Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) ?? Data()
ok("the tool and the app write the same pack to the byte", fromTool == SitePack.pack(made, day: 20261224), "\(fromTool.count)")
ok("a damaged file is no list", SitePack(Data()) == nil && SitePack(Data("MSL1".utf8)) == nil && SitePack(SitePack.pack(made, day: 1).dropLast()) == nil && SitePack(Data(SitePack.pack(made, day: 1).dropFirst())) == nil && SitePack(SitePack.pack(made, day: 1) + [0]) == nil)
ok("an empty list is a list that knows nothing", { let p = SitePack(SitePack.pack([], day: 1)); return p?.count == 0 && p?.has("blue-lamp.example") == false }())
ok("no name can be read in it", { let d = SitePack.pack(made, day: 1); return !made.contains { d.range(of: Data($0.utf8)) != nil } && d.range(of: Data("velvet".utf8)) == nil }())

let list = SiteList(adult: pack)
let hit = list.look("https://www.blue-lamp.example/some/page?q=1")
ok("a page on the list: a hit without a name", hit == SiteHit(kind: .adult, name: nil))
ok("and nothing in it says which one", !"\(hit!)".contains("lamp") && hit!.key == list.look("https://night.velvet.test/")!.key && !hit!.key.contains("lamp"))
ok("the part of a site that is listed, not the rest of it", list.look("https://pictures.night.velvet.test/") != nil && list.look("https://velvet.test/") == nil && list.look("https://day.velvet.test/") == nil)
ok("a name that only looks alike is not a hit", ["https://notblue-lamp.example", "https://blue-lamp.example.shop.test", "https://blue-lamp.test", "https://shop.test/blue-lamp.example", "https://shop.test/?u=https://blue-lamp.example", "https://blue-lamp.example@shop.test/"].allSatisfy { list.look($0) == nil })
ok("he says no: never again", SiteList(adult: pack, never: ["blue-lamp.example"]).look("https://www.blue-lamp.example/") == nil)

ok("entertainment has its name", list.look("https://www.youtube.com/watch?v=x")?.name == "YouTube" && list.look("https://m.youtube.com/")?.name == "YouTube" && list.look("https://www.netflix.com/title/1")?.name == "Netflix" && list.look("https://clips.twitch.tv/x")?.name == "Twitch")
ok("the working side of those sites is not", ["https://studio.youtube.com/channel/x", "https://ads.tiktok.com/i18n/", "https://seller.tiktok.com/", "https://dashboard.twitch.tv/u/x"].allSatisfy { list.look($0) == nil })
let work = ["https://admin.shopify.com/store/x", "https://maple-street.myshopify.com/", "https://maplestreet.example/collections/all", "https://mail.google.com/mail/u/0/", "https://docs.google.com/", "https://www.google.com/search?q=youtube", "https://github.com/", "https://claude.ai/", "https://chatgpt.com/", "https://app.netlify.com/", "https://supabase.com/dashboard", "https://www.figma.com/", "https://www.notion.so/", "https://www.instagram.com/", "https://x.com/", "https://www.reddit.com/", "https://www.linkedin.com/", "https://vimeo.com/", "https://open.spotify.com/", "https://music.youtube.com/", "https://preply.com/", "https://calendly.com/", "https://meet.google.com/", "https://web.whatsapp.com/"]
ok("nothing he works with, and no shop, is a hit (\(work.count) addresses)", work.allSatisfy { list.look($0) == nil }, "\(work.filter { list.look($0) != nil })")
ok("the list by hand has only plain hosts, each with a name, no shared address among them", SiteList.shows.allSatisfy { H($0.key) == $0.key && !$0.value.isEmpty } && !["com", "co.uk", "github.io", "myshopify.com", "blogspot.com", "tumblr.com", "wordpress.com"].contains { SiteList.shows[$0] != nil })

typealias A = SiteApps
ok("a web site kept as an app is known", A.isWebApp("com.brave.Browser.app.abcdefgh") && A.isWebApp("com.google.Chrome.app.x") && A.isWebApp("com.apple.Safari.WebApp.1234") && !A.isWebApp("com.brave.Browser") && !A.isWebApp("com.example.app.tool") && !A.isWebApp(nil))
ok("Screen time: such an app is not counted when it is adult, has no name when it does not say what it is", A.count(id: "com.brave.Browser.app.x", address: "https://blue-lamp.example/", list: list) == .not && A.count(id: "com.brave.Browser.app.x", address: nil, list: list) == .withoutName
   && A.count(id: "com.brave.Browser.app.x", address: "https://calendar.example.com/", list: list) == .asItIs && A.count(id: "com.apple.finder", address: nil, list: list) == .asItIs)

// How fast one look is, with a list as long as the longest public ones.
let big = SitePack(SitePack.pack((0..<500_000).map { "s\($0).example" }, day: 1))!, full = SiteList(adult: big)
let t0 = DispatchTime.now().uptimeNanoseconds; var found = 0
for i in 0..<20_000 { if full.look("https://www.a.b.t\(i).example/path/to?x=\(i)") != nil { found += 1 } }
let us = Double(DispatchTime.now().uptimeNanoseconds - t0) / 20_000 / 1000
ok("half a million sites: no wrong hit in 20,000 looks, \(String(format: "%.1f", us)) millionths of a second each, \((12 + big.count * 8) / 1_000_000) MB", found == 0 && us < 500 && big.has("s499999.example") && big.has("s0.example"))
print("sitelist-test: \(passed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
