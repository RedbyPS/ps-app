import Foundation

// 2.00: the corner cards in the new Mac design (approved by the developer on 23 Dec 2026): one dark red floor for every kind, plain
// buttons, bigger words; the kind is said by its words and its icon, and only a card that needs attention has a coloured edge.
// The cards' page (Toast.swift) is not touched: with the new design on, one style sheet goes in after the page's own and before
// the colours the person picked per kind (Toast.setLook, #look), so those still win. With it off the sheet is not there at all
// and the page is 1.94's, word for word. The same for the meeting notes card (NotesCard.swift), colours only.
// A rule here is never more specific than the page's own rule for the same thing: it wins by coming later, and loses to #look
// the same way. The mark on a rule's last part (`@`) says whether it is for the cards or for the fading copies on them (`js` below).
enum MacLookCards {
  static let css = #"""
  .card@{background:#1c090a;border:1px solid rgba(251,245,244,.16);border-radius:16px}
  .card.meet@{border-width:1px}
  .t-warn@,.t-msg@,.t-soon-warn@{background:#1c090a;border-color:#ffc46b}
  .t-bad@,.t-cancel@,.t-declined@{background:#3b0f11;border-color:#e3291f}
  .t-mail@,.t-lead@,.t-done@,.t-ok@,.t-info@,.t-booked@,.t-soon@,.t-ai@,.t-squad@{background:#1c090a;border-color:rgba(251,245,244,.16)}
  .in@{padding:15px 16px 16px}
  .t@,.meet .t@,.t-cancel .t@{font-size:17px;font-weight:650;letter-spacing:-.01em;color:#fbf5f4}
  .grp .row .t@{font-size:16px;color:#fbf5f4}.grp .ri@{min-height:23px}
  .when@,.row .ago@{font-size:13.5px;color:rgba(251,245,244,.6)}
  .sub@{font-size:15px;font-weight:550;color:#ff9a90}
  .t-mail .sub@,.t-lead .sub@,.t-done .sub@,.t-ok .sub@,.t-info .sub@,.t-warn .sub@,.t-bad .sub@,.t-booked .sub@,.t-soon .sub@,.t-msg .sub@,.t-soon-warn .sub@,.t-cancel .sub@,.t-declined .sub@,.t-ai .sub@,.t-squad .sub@{color:#ff9a90}
  .t-ai .sub@{font-weight:550}
  .b@{font-size:15px;color:rgba(251,245,244,.8)}
  .go@{font-size:13.5px;font-weight:600;color:rgba(251,245,244,.6)}
  .dot@{background:#e3291f;box-shadow:none}
  .meet .ic svg@{width:17px;height:17px}
  .t-mail .ic@,.t-lead .ic@,.t-done .ic@,.t-ok .ic@,.t-info .ic@,.t-warn .ic@,.t-bad .ic@,.t-booked .ic@,.t-soon .ic@,.t-msg .ic@,.t-soon-warn .ic@,.t-cancel .ic@,.t-declined .ic@,.t-ai .ic@,.t-squad .ic@{background:none;color:#ff9a90}
  .t-warn .ic@,.t-msg .ic@,.t-soon-warn .ic@{color:#ffc46b}
  .meet .cd@{margin-left:24px;font-size:15px;font-weight:700;letter-spacing:0}
  .t-booked .cd@,.t-soon .cd@,.t-msg .cd@,.t-soon-warn .cd@,.t-cancel .cd@,.t-declined .cd@{background:none;color:#fbf5f4}
  .acts@{margin-top:12px}
  .t-mail .acts@,.t-done .acts@,.card.t-lead .acts@,.t-ai .acts@,.t-squad .acts@{gap:8px}
  .acts button@,.t-mail .acts button@,.t-done .acts button@,.card.t-lead .acts button@,.t-ai .acts button@,.t-squad .acts button@{min-height:40px;padding:0 13px;border:1.5px solid rgba(251,245,244,.3);border-radius:12px;font-size:14.5px;background:none;color:#fbf5f4}
  .meet .acts button.dis@,.t-squad .acts button.rep@,.t-squad .acts button.rep@:hover{background:none;border:1.5px solid rgba(251,245,244,.3);color:#fbf5f4}
  .acts button.rem@,.acts button.rem@:hover,.t-lead .acts button.rem@,.t-lead .acts button.rem@:hover,.t-done .acts button.rem@,.t-done .acts button.rem@:hover,.t-ai .acts button.rem@,.t-ai .acts button.rem@:hover{background:none;border-color:rgba(251,245,244,.3)}
  .acts button@:hover,.meet .acts button.dis@:hover,.t-mail .acts button@:hover{background:rgba(251,245,244,.08)}
  .acts button.main@,.acts button.main@:active,.meet .acts button.main@,.t-cancel .acts button.main@,.t-declined .acts button.main@,.t-ai .acts button.done@,.t-ai .acts button.done@:hover{background:#fbf5f4;border-color:transparent;color:#140405}
  .t-ai .acts button.done@,.t-mail .acts button.rep@:first-child{margin-right:120px}
  .x@,.rx@{background:#3a1a1c;color:#fbf5f4}.x@:hover,.rx@:hover{background:#542a2c}.x@:active,.rx@:active{background:#e3291f}
  .bul@{background:#ff9a90;box-shadow:none}.row .tool@{font-size:12px;color:#ff9a90}.t-done .life i@,.t-ai .life i@{background:#ff9a90}
  .t-ai .more@{margin-left:33px;font-size:13.5px;color:#ff9a90}
  .t-squad .sqbox textarea@{font-size:15px;height:62px;border-color:rgba(251,245,244,.3);background:rgba(251,245,244,.08)}
  .t-squad .sqbox textarea@:focus{border-color:#ff9a90;box-shadow:0 0 0 2px rgba(255,154,144,.35)}.t-squad .sqbox .say@{font-size:14px;color:rgba(251,245,244,.8)}
  .meet.discreet@,.card.pill@{background:#1c090a;border-color:rgba(251,245,244,.16)}
  .meet.discreet .ic@{background:none;color:rgba(251,245,244,.8)}.meet.discreet .hid@{font-size:13.5px;color:rgba(251,245,244,.6)}
  .pv .pi@{background:none;color:#ff9a90}.pv b@{font-size:14.5px;font-weight:650;color:#fbf5f4}.pv span@{font-size:13px;font-weight:500;color:rgba(251,245,244,.6)}
  .card.sheen@::after{display:none}
  #bar b@,#bar button@{background:#1c090a;color:#fbf5f4}#bar b@{font-size:13px;font-weight:600;letter-spacing:0;text-transform:none}
  #bar button@:hover{background:#2c1214}#bar #newer@,#bar button@:active{background:#e3291f}#bar #newer@:active{background:#b81f17}
  """#

  /// ASKED OF RED on 23 Dec 2026, no answer yet: may each icon keep the colour it has in 1.94, so a meeting and an email are told apart at a
  /// glance? One switch: true gives the icons back their old colour and its small square, and changes nothing else.
  static let oldIconColours = false
  static let iconCss = #"""
  .t-mail .ic@{background:rgba(236,78,134,.24);color:#f9a8c9}.t-lead .ic@{background:rgba(96,165,250,.24);color:#93c5fd}.t-done .ic@{background:rgba(217,119,87,.24);color:#f2b49b}
  .t-ok .ic@,.t-booked .ic@{background:rgba(52,211,153,.22);color:#6ee7b7}.t-info .ic@,.t-soon .ic@{background:rgba(167,139,250,.22);color:#c4b5fd}
  .t-warn .ic@{background:rgba(251,191,36,.24);color:#fcd34d}.t-msg .ic@,.t-soon-warn .ic@{background:rgba(251,191,36,.24);color:#fcd34d}
  .t-bad .ic@,.t-cancel .ic@,.t-declined .ic@{background:#ef4444;color:#fff}
  .t-ai .ic@{background:rgba(140,160,255,.24);color:#c4ceff}.t-squad .ic@{background:rgba(45,212,191,.24);color:#99f6e4}
  """#
  static var sheet: String { oldIconColours ? css + iconCss : css }

  /// The meeting notes card: colours only, so its size and its place never change.
  static let notesCss = #"""
  #card{background:#1c090a;border-color:rgba(251,245,244,.16)}
  .pill{background:none;color:#ff9a90;padding-left:0}#title,.t{color:#fbf5f4}#left,.rem span,.hint{color:rgba(251,245,244,.6)}
  .tick{border-color:#e3291f}li.done .tick{background:#ff9a90;border-color:#ff9a90}.ev{color:#ff9a90}
  #pick{border-color:rgba(251,245,244,.3);background:none;color:#fbf5f4}#pick:hover{background:rgba(251,245,244,.08)}
  """#

  private static func text(_ s: String) -> String {
    let d = (try? JSONSerialization.data(withJSONObject: [s], options: [.withoutEscapingSlashes])) ?? Data("[\"\"]".utf8)
    return String(data: d, encoding: .utf8)!
  }

  /// Puts the look on or takes it off, on a page that just opened (play: false) or while cards show. Playing takes 200 ms and
  /// nothing on a card is made again: what is typed, its cursor, a card's time and an open list stay. Each card that shows gets a
  /// picture of how it was laid over it, which fades out, while the card grows or shrinks to its new height and the cards under it
  /// move along. With Reduce Motion, or in a page too old for it, it changes at once. `lay`: the page's own words for laying the
  /// cards out again.
  static func js(on: Bool, play: Bool, lay: String) -> String {
    code.replacingOccurrences(of: "LAY()", with: lay) + "(\(on),\(play),\(text(sheet))[0])"
  }
  private static let code = #"""
    (function(on,play,css){
    var d=document,B=d.body,st=d.getElementById('mm');
    if(!!st===on&&!(st&&st.dataset.going))return;
    if(window.__mmEnd)window.__mmEnd();
    st=d.getElementById('mm');if(!!st===on)return;
    var calm=!play||matchMedia('(prefers-reduced-motion: reduce)').matches||d.hidden;
    var sheet=function(who){return css.replace(/@/g,who)};
    var cards=calm?[]:[].filter.call(d.querySelectorAll('#list>.card'),function(c){return !c.classList.contains('stk')&&c.style.pointerEvents!=='none'});
    var was=cards.map(function(c){
      var h=c.offsetHeight,w=d.createElement('div'),k=c.cloneNode(true),a=c.querySelectorAll('input,textarea'),b=k.querySelectorAll('input,textarea');
      [].forEach.call(a,function(x,i){var g=getComputedStyle(x);b[i].value=x.value;b[i].style.borderColor=g.borderColor;b[i].style.boxShadow=g.boxShadow});
      var la=c.querySelector('.life i'),lb=k.querySelector('.life i');if(la){lb.style.animation='none';lb.style.transform=getComputedStyle(la).transform}
      k.classList.remove('sheen','born','drag');k.removeAttribute('data-id');
      k.style.cssText='position:absolute;left:0;top:0;right:auto;margin:0;width:'+c.offsetWidth+'px;height:'+h+'px;transform:none;transition:none;animation:none;box-shadow:none;opacity:1;filter:none';
      w.className='was';w.setAttribute('aria-hidden','true');w.inert=true;w.style.cssText='position:absolute;z-index:9;left:-'+c.clientLeft+'px;top:-'+c.clientTop+'px;pointer-events:none';
      w.appendChild(k);return {c:c,w:w,h:h};
    });
    if(on){if(!st){st=d.createElement('style');st.id='mm';d.head.insertBefore(st,d.getElementById('look'))}delete st.dataset.going;st.textContent=sheet(':where(:not(.was *))')}
    else if(calm||!was.length){st.remove();st=null}
    else{st.dataset.going='1';st.textContent=sheet(':where(.was *)')}
    var t=d.createElement('style');t.id='mmturn';d.head.appendChild(t);
    if(calm){t.textContent='*{transition:none!important}';LAY();void B.offsetHeight;t.remove();return}
    t.textContent='.card{transition:transform .2s ease-in-out,height .2s ease-in-out,opacity .2s linear,border-color .2s linear!important}#badge{transition:top .2s ease-in-out!important}#bar b,#bar button{transition:background-color .2s linear!important}.was{animation:mmwas .2s linear both}@keyframes mmwas{to{opacity:0}}';
    LAY();
    was.forEach(function(o){var s=o.c.style,h=o.c.offsetHeight;s.height=o.h+'px';o.c.appendChild(o.w);void o.c.offsetHeight;s.height=h+'px'});
    var timer=setTimeout(function(){window.__mmEnd&&window.__mmEnd()},220);
    window.__mmEnd=function(){
      clearTimeout(timer);window.__mmEnd=null;t.remove();
      was.forEach(function(o){o.w.remove();o.c.style.height=''});
      var s=d.getElementById('mm');if(s&&s.dataset.going)s.remove();
      LAY();
    };
    })
    """#
  /// The same for the notes card's page: its colours go over in 200 ms.
  static func notesJs(on: Bool, play: Bool) -> String {
    #"(function(on,play,css){var d=document,st=d.getElementById('mm');if(!!st===on)return;if(play&&!matchMedia('(prefers-reduced-motion: reduce)').matches){var t=d.createElement('style');t.textContent='*{transition:background-color .2s linear,border-color .2s linear,color .2s linear!important}';d.head.appendChild(t);void d.body.offsetHeight;setTimeout(function(){t.remove()},220)}if(on){st=d.createElement('style');st.id='mm';st.textContent=css;d.head.appendChild(st)}else st.remove()})"# + "(\(on),\(play),\(text(notesCss))[0])"
  }
}
