/* ORIGIN launch door — click the logo, the steel doors part, confetti, "launched successfully".
   Usage (right after <body>):
   <script src="…/assets/launch/launch.js" data-key="main"
           data-hint="Click the logo to launch ORIGIN's website"
           data-done="Website successfully launched" data-sub="Welcome to ORIGIN"></script>
   Shows on every page load. Add ?nolaunch to the URL to skip it. */
(function () {
  var me = document.currentScript; if (!me) return;
  var D = me.dataset, key = "origin-launch:" + (D.key || location.pathname);
  var q = location.search;
  if (/[?&]nolaunch\b/.test(q)) return;

  var base = me.src.replace(/[^/]*$/, "");
  var LOGO_SRC = D.logo || (base + "../origin-logo.png");          // white ORIGIN hexagon (transparent PNG)
  // procedural textures (no photos): fine grain + patchy grime, as tiny inline SVGs
  var GRAIN = "url(\"data:image/svg+xml," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='220' height='220'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='3' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 .6 0'/></filter><rect width='100%' height='100%' filter='url(#n)'/></svg>") + "\")";
  var GRIME = "url(\"data:image/svg+xml," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='900' height='700'><filter id='g'><feTurbulence type='fractalNoise' baseFrequency='.008 .014' numOctaves='5' seed='7' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .12 0 0 0 0 .12 0 0 0 0 .12 0 0 0 -1.6 .95'/></filter><rect width='100%' height='100%' filter='url(#g)'/></svg>") + "\")";
  var STREAK = "url(\"data:image/svg+xml," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='600' height='600'><filter id='s'><feTurbulence type='fractalNoise' baseFrequency='.12 .0025' numOctaves='3' seed='11' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -1.1 .55'/></filter><rect width='100%' height='100%' filter='url(#s)'/></svg>") + "\")";
  var RUST = "url(\"data:image/svg+xml," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='700' height='700'><filter id='r'><feTurbulence type='fractalNoise' baseFrequency='.05' numOctaves='4' seed='5' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .05 0 0 0 0 .05 0 0 0 0 .05 0 0 0 -8 3.6'/></filter><rect width='100%' height='100%' filter='url(#r)'/></svg>") + "\")";
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  var css = [
    "#olaunch{position:fixed;inset:0;z-index:2147483000;background:#050505;overflow:hidden;perspective:1600px;font-family:Poppins,system-ui,sans-serif;color:#f2f2ee;-webkit-tap-highlight-color:transparent;transition:opacity .7s ease,visibility .7s,background-color .5s ease .35s}",
    "#olaunch.open{background-color:transparent}",
    "#olaunch.gone{opacity:0;visibility:hidden}",
    "#olaunch .od{position:absolute;top:0;bottom:0;width:50%;overflow:hidden;transition:transform 1.25s cubic-bezier(.7,0,.2,1);will-change:transform}",
    "#olaunch .od.l{left:0;transform-origin:left center}#olaunch .od.r{right:0;transform-origin:right center}",
    "#olaunch .face{position:absolute;top:0;bottom:0;width:200%;overflow:hidden;background:" +
      "radial-gradient(ellipse 60% 70% at 28% 30%,rgba(255,255,255,.22),transparent 70%)," +
      "radial-gradient(ellipse 50% 90% at 100% 60%,rgba(0,0,0,.75),transparent 70%)," +
      "repeating-linear-gradient(90deg,rgba(255,255,255,.035) 0 1px,transparent 1px 3px,rgba(0,0,0,.04) 3px 4px)," +
      "linear-gradient(180deg,#b4b6b8 0%,#9a9c9f 34%,#7c7e81 70%,#545658 100%)}",
    "#olaunch .od.l .face{left:0}#olaunch .od.r .face{right:0}",
    "#olaunch .face::before{content:'';position:absolute;inset:0;z-index:0;background:" + GRIME + " center/900px 700px," + STREAK + " 0 0/600px 600px;mix-blend-mode:multiply;opacity:.7}",
    "#olaunch .face::after{content:'';position:absolute;inset:0;background:" + GRAIN + ",radial-gradient(ellipse 90% 80% at 50% 45%,transparent 55%,rgba(0,0,0,.55));opacity:.55;mix-blend-mode:multiply;z-index:1;pointer-events:none}",
    "#olaunch .face>*{z-index:2}#olaunch .face>.pb{z-index:3}",
    /* frame lines, recessed panels, window, seam, rivets */
    "#olaunch .rail{position:absolute;left:0;right:0;top:6%;height:2px;background:rgba(0,0,0,.55);box-shadow:0 1px 0 rgba(255,255,255,.18)}",
    "#olaunch .pnl::after{content:'';position:absolute;inset:-6px;background:" + RUST + " 0 0/520px 520px;-webkit-mask:linear-gradient(#000,#000) content-box,linear-gradient(#000,#000);-webkit-mask-composite:xor;mask-composite:exclude;padding:14px;opacity:.55;mix-blend-mode:multiply}",
    "#olaunch .pnl{position:absolute;box-shadow:inset 2px 2px 0 rgba(0,0,0,.55),inset -2px -2px 0 rgba(255,255,255,.14),2px 2px 0 rgba(255,255,255,.12),-1px -1px 0 rgba(0,0,0,.45)}",
    "#olaunch .pnl.a{left:1.5%;width:39%;top:10%;bottom:3%}",
    "#olaunch .pnl.b{left:59.5%;width:38%;top:10%;bottom:3%;background:repeating-linear-gradient(90deg,rgba(0,0,0,.05) 0 2px,transparent 2px 7px)}",
    "@media (orientation:portrait){#olaunch .pnl.a{width:40%}#olaunch .pnl.b{left:58.5%;width:39.5%}}",
    "#olaunch .seam{position:absolute;top:0;bottom:0;left:50%;width:4px;margin-left:-2px;background:linear-gradient(90deg,rgba(255,255,255,.18),#0d0d0d 30%,#0d0d0d 70%,rgba(255,255,255,.12))}",
    "#olaunch .rv{position:absolute;width:clamp(9px,1vw,15px);height:clamp(9px,1vw,15px);margin:-.5em;border-radius:50%;font-size:clamp(9px,1vw,15px);background:radial-gradient(circle at 35% 30%,#e6e7e8 0,#8b8d8f 35%,#2b2c2d 80%);box-shadow:1px 2px 2px rgba(0,0,0,.6)}",
    /* logo plate on the seam */
    /* push-button: LED glow (wrap filter) > steel bezel > recess > raised logo plate */
    "#olaunch .pb{position:absolute;left:50%;top:50%;width:calc(var(--lw) * 1.3);height:calc(var(--lw) * 1.3 * 1.1547);transform:translate(-50%,-50%);filter:drop-shadow(0 10px 14px rgba(0,0,0,.65)) drop-shadow(0 0 var(--led,6px) rgba(255,255,255,var(--ledA,.55)));animation:olLed 2.4s ease-in-out infinite;transition:filter .25s}",
    "@keyframes olLed{0%,100%{--ledA:.25;--led:4px}50%{--ledA:.75;--led:16px}}",
    "#olaunch .pb .bz,#olaunch .pb .rc,#olaunch .pb .pl{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%)}",
    "#olaunch .pb .bz{width:100%;height:100%;background:conic-gradient(from 210deg,#e9eaeb,#8c8e90 18%,#3d3e40 36%,#a9abad 52%,#f2f3f3 66%,#6d6f71 84%,#e9eaeb)}",
    "#olaunch .pb .bz::after{content:'';position:absolute;inset:0;background:repeating-conic-gradient(from 0deg,rgba(255,255,255,.07) 0 2deg,rgba(0,0,0,.07) 2deg 4deg)}",
    "#olaunch .pb .rc{width:84%;height:84%;background:radial-gradient(circle at 50% 40%,#101011,#000 70%)}",
    "#olaunch .pb .pl{width:76%;height:76%;background:linear-gradient(160deg,#2a2a2b,#0b0b0b 55%,#000);transition:transform .14s ease,filter .14s ease;box-shadow:none}",
    "#olaunch .pb .pl::before{content:'';position:absolute;inset:0;background:linear-gradient(160deg,rgba(255,255,255,.16),transparent 35%,transparent 70%,rgba(0,0,0,.4))}",
    "#olaunch .pb .pl::after{content:'';position:absolute;inset:0;background:url('" + LOGO_SRC + "') center/84% auto no-repeat;transition:filter .3s}",
    "#olaunch .pb i{position:absolute;width:5.5%;height:4.8%;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fafafa,#7b7d7f 45%,#1d1d1e 85%);box-shadow:0 1px 1px rgba(0,0,0,.6)}",
    "#olaunch .pb i::after{content:'';position:absolute;left:18%;right:18%;top:46%;height:12%;background:rgba(0,0,0,.55);transform:rotate(35deg)}",
    "#olaunch .pb i:nth-of-type(1){left:47.2%;top:3.2%}#olaunch .pb i:nth-of-type(2){left:47.2%;bottom:3.2%}#olaunch .pb i:nth-of-type(3){left:6%;top:47.6%}#olaunch .pb i:nth-of-type(4){right:6%;top:47.6%}",
    /* hover / press / unlocked */
    "#olaunch.hover .pb{animation:none;--led:22px;--ledA:.95}",
    "#olaunch.press .pb .pl,#olaunch.go .pb .pl{transform:translate(-50%,-50%) scale(.94);filter:brightness(.8)}",
    "#olaunch.go .pb{animation:none;filter:drop-shadow(0 10px 14px rgba(0,0,0,.65)) drop-shadow(0 0 20px rgba(61,220,132,.95))}",
    "#olaunch.go .pb .pl::after{filter:drop-shadow(0 0 6px rgba(61,220,132,.9))}",
    "#olaunch.open .od.l{transform:translateX(-102%) rotateY(18deg);box-shadow:40px 0 80px rgba(0,0,0,.8)}",
    "#olaunch.open .od.r{transform:translateX(102%) rotateY(-18deg);box-shadow:-40px 0 80px rgba(0,0,0,.8)}",
    "#olaunch.shake .od{animation:olShake .32s linear}",
    "@keyframes olShake{20%{margin-left:-3px}40%{margin-left:3px}60%{margin-left:-2px}80%{margin-left:2px}}",
    "#olaunch .ovig{position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse 70% 60% at 50% 50%,transparent 40%,rgba(0,0,0,.55) 100%);transition:opacity .6s}",
    "#olaunch.open .ovig{opacity:0}",
    "#olaunch .olight{position:absolute;top:0;bottom:0;left:50%;width:2px;margin-left:-1px;background:#fff;opacity:0;box-shadow:0 0 30px 10px rgba(255,255,255,.65);transition:opacity .25s}",
    "#olaunch.crack .olight{opacity:1}#olaunch.open .olight{opacity:0;transition:opacity .9s .3s}",
    "#olaunch .obtn{position:absolute;border:0;background:transparent;border-radius:50%;cursor:pointer;padding:0;outline:none}",
    "#olaunch .obtn{clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%);border-radius:0}",
    "#olaunch .obtn:focus-visible{outline:none}#olaunch.kbd .pb{--led:24px;--ledA:1;animation:none}",
    "@property --led{syntax:'<length>';inherits:true;initial-value:6px}@property --ledA{syntax:'<number>';inherits:true;initial-value:.55}",
    "#olaunch.go .obtn{pointer-events:none}",
    "#olaunch .oflash{position:absolute;border-radius:50%;pointer-events:none;background:radial-gradient(circle,#fff 0,rgba(255,255,255,.6) 30%,transparent 70%);opacity:0;transform:scale(.4)}",
    "#olaunch.go .oflash{animation:olFlash .55s ease-out forwards}",
    "@keyframes olFlash{40%{opacity:1;transform:scale(1.2)}100%{opacity:0;transform:scale(2.2)}}",
    "#olaunch .ohint{position:absolute;left:0;right:0;margin:0;text-align:center;padding:0 20px;font-size:clamp(13px,1.5vw,17px);letter-spacing:.22em;text-transform:uppercase;font-weight:600;text-shadow:0 2px 14px #000,0 0 2px #000;transition:opacity .3s}",
    "#olaunch .ohint b{display:inline-block;animation:olNudge 1.6s ease-in-out infinite}",
    "@keyframes olNudge{50%{transform:translateY(-5px)}}",
    "#olaunch.go .ohint{opacity:0;pointer-events:none}",
    "#olaunch canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}",
    "#olaunch .odone{pointer-events:none;position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(.6);opacity:0;text-align:center;padding:clamp(18px,3vw,30px) clamp(22px,4vw,48px);background:rgba(5,5,5,.82);border:1px solid rgba(255,255,255,.35);box-shadow:0 20px 80px rgba(0,0,0,.6);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);width:max-content;max-width:min(92vw,760px);transition:transform .6s cubic-bezier(.2,1.4,.3,1),opacity .4s}",
    "#olaunch.done .odone{opacity:1;transform:translate(-50%,-50%) scale(1)}",
    "#olaunch .odone b{display:block;font-family:Anton,Impact,sans-serif;font-weight:400;font-size:clamp(28px,5.6vw,64px);line-height:1.02;letter-spacing:.02em;text-transform:uppercase}",
    "#olaunch .odone span{display:block;margin-top:10px;font-size:clamp(12px,1.4vw,15px);letter-spacing:.24em;text-transform:uppercase;color:#cfcfca}",
    "#olaunch .odone i{display:inline-block;width:10px;height:10px;border-radius:50%;background:#3ddc84;box-shadow:0 0 12px #3ddc84;margin-right:12px;vertical-align:middle}",
    "html.olaunch-lock,html.olaunch-lock body{overflow:hidden!important}",
    "@media (prefers-reduced-motion:reduce){#olaunch .od{transition:opacity .4s}#olaunch.open .od{transform:none;opacity:0}#olaunch .pb,#olaunch .ohint b{animation:none}}"
  ].join("\n");

  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
  document.documentElement.classList.add("olaunch-lock");

  var RV = [[3,3],[25,3],[47.6,3],[52.4,3],[75,3],[97,3],[47.6,18],[52.4,18],[47.6,82],[52.4,82],[3,97],[47.6,97],[52.4,97],[97,97],[44,6],[56,6]];
  var FACE = '<div class="face"><div class="rail"></div><div class="pnl a"></div><div class="pnl b"></div><div class="seam"></div>' +
    RV.map(function (p) { return '<i class="rv" style="left:' + p[0] + '%;top:' + p[1] + '%"></i>'; }).join("") +
    '<div class="pb"><div class="bz"></div><div class="rc"></div><div class="pl"></div><i></i><i></i><i></i><i></i></div></div>';
  var hint = D.hint || "Click the logo to launch";
  var el = document.createElement("div");
  el.id = "olaunch"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", hint);
  el.innerHTML =
    '<div class="od l">' + FACE + '</div><div class="od r">' + FACE + '</div><div class="ovig"></div><div class="olight"></div>' +
    '<div class="oflash"></div>' +
    '<button class="obtn" type="button" aria-label="' + hint.replace(/"/g, "&quot;") + '"></button>' +
    '<p class="ohint">' + hint + '</p>' +
    '<canvas></canvas>' +
    '<div class="odone" role="status" aria-live="assertive"><b><i></i>' + (D.done || "Launched successfully") + '</b>' + (D.sub ? "<span>" + D.sub + "</span>" : "") + '</div>';
  (document.body || document.documentElement).appendChild(el);

  var btn = el.querySelector(".obtn"), flash = el.querySelector(".oflash"), hintEl = el.querySelector(".ohint");
  function layout() {
    var vw = innerWidth, vh = innerHeight, w = Math.round(Math.min(vh * 0.27, vw * 0.42, 270)), cx = vw / 2, cy = vh / 2;
    el.style.setProperty("--lw", w + "px");
    var bw = w * 1.3, bh = bw * 1.1547;
    btn.style.width = bw + "px"; btn.style.height = bh + "px"; btn.style.left = (cx - bw / 2) + "px"; btn.style.top = (cy - bh / 2) + "px";
    var fd = w * 1.8; flash.style.width = flash.style.height = fd + "px"; flash.style.left = (cx - fd / 2) + "px"; flash.style.top = (cy - fd / 2) + "px";
    hintEl.style.top = Math.min(vh - 70, cy + bh / 2 + 22) + "px";
  }
  layout(); addEventListener("resize", layout);

  /* ---------- confetti (no library) ---------- */
  var cv = el.querySelector("canvas"), g = cv.getContext("2d"), parts = [], raf = 0;
  var COLORS = ["#ff4d6d", "#ffd23f", "#3ddc84", "#3a86ff", "#ff7b00", "#b388ff", "#00e5ff", "#ffffff", "#f72585"];
  function sizeCanvas() { var r = Math.min(devicePixelRatio || 1, 2); cv.width = innerWidth * r; cv.height = innerHeight * r; g.setTransform(r, 0, 0, r, 0, 0); }
  function burst(x, y, angle, spread, count, power) {
    for (var i = 0; i < count; i++) {
      var a = (angle + (Math.random() - .5) * spread) * Math.PI / 180, v = power * (0.55 + Math.random() * 0.65);
      parts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 4 + Math.random() * 6, rot: Math.random() * 6.28, vr: (Math.random() - .5) * 0.35,
        wob: Math.random() * 6.28, c: COLORS[(Math.random() * COLORS.length) | 0], shape: Math.random() < .6 ? 0 : (Math.random() < .5 ? 1 : 2), life: 0 });
    }
  }
  function tick() {
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (var i = parts.length - 1; i >= 0; i--) {
      var p = parts[i]; p.life++;
      p.vx *= 0.985; p.vy = p.vy * 0.985 + 0.22; p.wob += 0.12; p.x += p.vx + Math.sin(p.wob) * 0.8; p.y += p.vy; p.rot += p.vr;
      if (p.y > innerHeight + 30 || p.life > 420) { parts.splice(i, 1); continue; }
      g.save(); g.translate(p.x, p.y); g.rotate(p.rot); g.fillStyle = p.c; g.globalAlpha = Math.min(1, (420 - p.life) / 60);
      if (p.shape === 0) { g.scale(1, Math.abs(Math.cos(p.wob)) + .1); g.fillRect(-p.r, -p.r * .45, p.r * 2, p.r * .9); }
      else if (p.shape === 1) { g.beginPath(); g.arc(0, 0, p.r * .55, 0, 6.28); g.fill(); }
      else { g.fillRect(-p.r * .2, -p.r * 1.1, p.r * .4, p.r * 2.2); }
      g.restore();
    }
    raf = parts.length ? requestAnimationFrame(tick) : 0;
  }
  function confetti() {
    sizeCanvas();
    var W = innerWidth, H = innerHeight, k = reduce ? 0.3 : (W < 700 ? 0.6 : 1), P = Math.max(12, Math.min(W, H) / 40);
    burst(0, H, -58, 34, 110 * k, P * 1.15);                   // left party-popper
    burst(W, H, -122, 34, 110 * k, P * 1.15);                  // right party-popper
    setTimeout(function () { burst(W / 2, H * 0.42, -90, 200, 120 * k, P * 0.75); }, 280);   // centre pop
    setTimeout(function () { burst(W * 0.15, H, -70, 30, 60 * k, P); burst(W * 0.85, H, -110, 30, 60 * k, P); }, 650);
    if (!raf) raf = requestAnimationFrame(tick);
  }

  /* ---------- sequence ---------- */
  var started = false, ended = false;
  function finish() {
    if (ended) return; ended = true;
    el.classList.add("gone"); document.documentElement.classList.remove("olaunch-lock");
    setTimeout(function () { cancelAnimationFrame(raf); el.remove(); st.remove(); removeEventListener("resize", layout); }, 800);
    try { document.dispatchEvent(new CustomEvent("origin:launched", { detail: { key: D.key } })); } catch (e) {}
  }
  function launch() {
    if (started) return; started = true;
    el.classList.add("go", "shake");
    if (navigator.vibrate) try { navigator.vibrate([30, 40, 60]); } catch (e) {}
    setTimeout(function () { el.classList.add("crack"); }, reduce ? 0 : 260);
    setTimeout(function () { el.classList.add("open"); confetti(); }, reduce ? 50 : 420);
    setTimeout(function () { el.classList.add("done"); }, reduce ? 200 : 1150);
    setTimeout(finish, reduce ? 1800 : 3900);
  }
  btn.addEventListener("click", launch);
  btn.addEventListener("pointerenter", function () { el.classList.add("hover"); });
  btn.addEventListener("pointerleave", function () { el.classList.remove("hover", "press"); });
  btn.addEventListener("pointerdown", function () { el.classList.add("press"); });
  btn.addEventListener("pointerup", function () { el.classList.remove("press"); });
  btn.addEventListener("focus", function () { if (btn.matches(":focus-visible")) el.classList.add("kbd"); });
  btn.addEventListener("blur", function () { el.classList.remove("kbd"); });
  addEventListener("keydown", function k(e) {
    if (ended) return removeEventListener("keydown", k);
    if (e.key === "Escape") { started = true; finish(); }
  });
})();
