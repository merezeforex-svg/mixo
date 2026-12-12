// MIXO LIVE FX: upright camera + filters + face effects. Load AFTER app.js.
// LiveFX.create(rawStream) -> { canvas, stream, track, list, set(id), rotate(), stop() }
(function () {
  "use strict";
  var MP = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
  var MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
  var landmarkerP = null;
  function loadLandmarker() {
    if (landmarkerP) return landmarkerP;
    landmarkerP = import(MP + "/vision_bundle.mjs").then(function (m) {
      return m.FilesetResolver.forVisionTasks(MP + "/wasm").then(function (fs) {
        var mk = function (d) { return m.FaceLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: MODEL, delegate: d }, runningMode: "IMAGE", numFaces: 1 }); };
        return mk("GPU").catch(function () { return mk("CPU"); });
      });
    }).catch(function () { landmarkerP = null; return null; });
    return landmarkerP;
  }

  // color filters: [ctx.filter string, overlay color, blend mode, overlay alpha]
  var COLOR = {
    original: ["", null],
    glow: ["brightness(1.12) contrast(1.05) saturate(1.15) blur(0px)", "#ffe9e0", "soft-light", 0.35, true],
    smooth: ["brightness(1.08) saturate(1.1)", null, null, 0, "smooth"],
    warm: ["saturate(1.2) contrast(1.05)", "#ff9a3c", "soft-light", 0.4],
    cool: ["saturate(1.1) brightness(1.05)", "#3c8bff", "soft-light", 0.4],
    noir: ["grayscale(1) contrast(1.25) brightness(1.05)", null]
  };
  // face effects drawn with vector shapes on top of the video
  function ellipse(c, x, y, rx, ry, fill) { c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, 6.2832); c.fillStyle = fill; c.fill(); }
  function grad(c, x0, y0, x1, y1, a, b) { var g = c.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, a); g.addColorStop(1, b); return g; }
  function ear(c, x, y, w, h, out, inn) {
    c.beginPath(); c.moveTo(x - w, y); c.quadraticCurveTo(x - w * .9, y - h, x, y - h * 1.15); c.quadraticCurveTo(x + w * .9, y - h, x + w, y); c.closePath();
    c.fillStyle = out; c.fill(); c.beginPath(); c.moveTo(x - w * .55, y); c.quadraticCurveTo(x - w * .5, y - h * .7, x, y - h * .85); c.quadraticCurveTo(x + w * .5, y - h * .7, x + w * .55, y); c.closePath(); c.fillStyle = inn; c.fill();
  }
  function nose(c, x, y, r, col) { ellipse(c, x, y, r, r * .75, col); ellipse(c, x - r * .3, y - r * .3, r * .3, r * .18, "rgba(255,255,255,.7)"); }
  function lens(c, x, y, w, h, a, b) { c.beginPath(); c.roundRect(x - w / 2, y - h / 2, w, h, h * .35); c.fillStyle = grad(c, x, y - h / 2, x, y + h / 2, a, b); c.fill(); c.lineWidth = h * .09; c.strokeStyle = "#111"; c.stroke(); c.beginPath(); c.moveTo(x - w * .3, y - h * .3); c.lineTo(x - w * .05, y - h * .3); c.strokeStyle = "rgba(255,255,255,.55)"; c.lineWidth = h * .08; c.stroke(); }
  var FACE = {
    dog: function (c, f) {
      ear(c, -f.w * .62, -f.h * .5, f.w * .2, f.w * .45, "#6b4423", "#c98c5a"); ear(c, f.w * .62, -f.h * .5, f.w * .2, f.w * .45, "#6b4423", "#c98c5a");
      nose(c, 0, f.nose, f.w * .1, "#1a1a1a");
      c.beginPath(); c.ellipse(0, f.mouth + f.w * .14, f.w * .09, f.w * .13, 0, 0, 3.1416); c.fillStyle = "#ff6b8a"; c.fill();
    },
    cat: function (c, f) {
      ear(c, -f.w * .5, -f.h * .5, f.w * .2, f.w * .38, "#2b2b34", "#ff9bb5"); ear(c, f.w * .5, -f.h * .5, f.w * .2, f.w * .38, "#2b2b34", "#ff9bb5");
      nose(c, 0, f.nose, f.w * .06, "#ff7aa0"); c.strokeStyle = "rgba(255,255,255,.9)"; c.lineWidth = Math.max(2, f.w * .012); c.lineCap = "round";
      [-1, 1].forEach(function (s) { [-.06, 0, .06].forEach(function (d, i) { c.beginPath(); c.moveTo(s * f.w * .16, f.nose + f.w * .02 + i * f.w * .03); c.lineTo(s * f.w * .62, f.nose + d * f.w * 1.1 + i * f.w * .02); c.stroke(); }); });
    },
    crown: function (c, f) {
      var y = -f.h * .62, w = f.w * .55, h = f.w * .38; c.beginPath(); c.moveTo(-w, y); c.lineTo(-w, y - h * .55); c.lineTo(-w * .5, y - h * .2); c.lineTo(0, y - h); c.lineTo(w * .5, y - h * .2); c.lineTo(w, y - h * .55); c.lineTo(w, y); c.closePath();
      c.fillStyle = grad(c, 0, y - h, 0, y, "#fff2a8", "#e0a800"); c.fill(); c.lineWidth = 3; c.strokeStyle = "#a87600"; c.stroke();
      ellipse(c, 0, y - h * .35, f.w * .05, f.w * .05, "#ff3a5e"); ellipse(c, -w * .55, y - h * .2, f.w * .035, f.w * .035, "#46d3ff"); ellipse(c, w * .55, y - h * .2, f.w * .035, f.w * .035, "#46d3ff");
    },
    shades: function (c, f) {
      var w = f.w * .42, h = f.w * .26; lens(c, -f.eye, f.eyeY, w, h, "#1b1f3a", "#000"); lens(c, f.eye, f.eyeY, w, h, "#1b1f3a", "#000");
      c.beginPath(); c.moveTo(-f.eye + w / 2, f.eyeY - h * .1); c.lineTo(f.eye - w / 2, f.eyeY - h * .1); c.lineWidth = f.w * .03; c.strokeStyle = "#111"; c.stroke();
    },
    devil: function (c, f) {
      [-1, 1].forEach(function (s) { c.beginPath(); c.moveTo(s * f.w * .22, -f.h * .5); c.quadraticCurveTo(s * f.w * .5, -f.h * .55, s * f.w * .42, -f.h * .98); c.quadraticCurveTo(s * f.w * .26, -f.h * .72, s * f.w * .1, -f.h * .5); c.closePath(); c.fillStyle = grad(c, 0, -f.h, 0, -f.h * .5, "#ff5a3a", "#9c0a1e"); c.fill(); });
    },
    stache: function (c, f) {
      var y = f.nose + f.w * .1; c.beginPath(); c.moveTo(0, y - f.w * .02);
      c.bezierCurveTo(f.w * .1, y - f.w * .1, f.w * .3, y - f.w * .05, f.w * .36, y + f.w * .08); c.bezierCurveTo(f.w * .2, y + f.w * .02, f.w * .1, y + f.w * .06, 0, y + f.w * .04);
      c.bezierCurveTo(-f.w * .1, y + f.w * .06, -f.w * .2, y + f.w * .02, -f.w * .36, y + f.w * .08); c.bezierCurveTo(-f.w * .3, y - f.w * .05, -f.w * .1, y - f.w * .1, 0, y - f.w * .02);
      c.fillStyle = "#2a1a10"; c.fill();
    }
  };
  var LIST = [
    { id: "original", name: "Original", icon: "🎥", t: "c" }, { id: "glow", name: "Glow", icon: "✨", t: "c" }, { id: "smooth", name: "Smooth", icon: "🌸", t: "c" },
    { id: "warm", name: "Warm", icon: "🌅", t: "c" }, { id: "cool", name: "Cool", icon: "🧊", t: "c" }, { id: "noir", name: "Noir", icon: "🎞️", t: "c" },
    { id: "dog", name: "Puppy", icon: "🐶", t: "f" }, { id: "cat", name: "Kitty", icon: "🐱", t: "f" }, { id: "crown", name: "Crown", icon: "👑", t: "f" },
    { id: "shades", name: "Shades", icon: "😎", t: "f" }, { id: "devil", name: "Devil", icon: "😈", t: "f" }, { id: "stache", name: "Stache", icon: "🥸", t: "f" }
  ];

  function tint(c, W, H, id) {
    function fill(col, op, a) { c.save(); c.globalCompositeOperation = op; c.globalAlpha = a; c.fillStyle = col; c.fillRect(0, 0, W, H); c.restore(); }
    if (id === "glow") { fill("#ffe9e0", "soft-light", .45); fill("#ffffff", "screen", .12); }
    else if (id === "smooth") { fill("#ffd6d0", "soft-light", .3); fill("#ffffff", "screen", .08); }
    else if (id === "warm") { fill("#ff9a3c", "soft-light", .5); fill("#ff8a2a", "overlay", .12); }
    else if (id === "cool") { fill("#3c8bff", "soft-light", .5); fill("#2a6bff", "overlay", .12); }
    else if (id === "noir") { fill("#808080", "saturation", 1); fill("#888888", "overlay", .45); }
  }
  var THUMBS = {};
  function thumb(id) {   // a small drawn portrait wearing the filter (no emoji, no downloaded photos)
    if (THUMBS[id]) return THUMBS[id];
    var c = document.createElement("canvas"); c.width = c.height = 96; var x = c.getContext("2d"), g;
    g = x.createLinearGradient(0, 0, 0, 96); g.addColorStop(0, "#4b4fb5"); g.addColorStop(1, "#1a1d5c"); x.fillStyle = g; x.fillRect(0, 0, 96, 96);
    ellipse(x, 48, 104, 38, 28, "#6a78e8"); x.fillStyle = "#d9a07e"; x.fillRect(42, 64, 12, 16); ellipse(x, 48, 44, 23, 28, "#2a1b14");
    g = x.createLinearGradient(30, 30, 66, 70); g.addColorStop(0, "#f6d2b4"); g.addColorStop(1, "#e2a985"); ellipse(x, 48, 48, 19, 24, g); ellipse(x, 48, 28, 20, 10, "#2a1b14");
    ellipse(x, 40.5, 47, 2.6, 1.7, "#2a1a14"); ellipse(x, 55.5, 47, 2.6, 1.7, "#2a1a14");
    x.lineCap = "round"; x.strokeStyle = "#2a1a14"; x.lineWidth = 1.4; x.beginPath(); x.moveTo(36, 41.5); x.lineTo(44, 40.8); x.moveTo(52, 40.8); x.lineTo(60, 41.5); x.stroke();
    x.strokeStyle = "#b9805f"; x.beginPath(); x.moveTo(48, 48); x.lineTo(46.5, 55); x.lineTo(49.5, 55.5); x.stroke();
    x.beginPath(); x.arc(48, 59, 5, .15 * Math.PI, .85 * Math.PI); x.strokeStyle = "#a8435a"; x.lineWidth = 1.8; x.stroke();
    tint(x, 96, 96, id);
    if (FACE[id]) { x.save(); x.translate(48, 48); FACE[id](x, { w: 38, h: 24, nose: 6, mouth: 11, eye: 8, eyeY: -1 }); x.restore(); }
    return (THUMBS[id] = c.toDataURL());
  }

  function create(raw, opts) {
    opts = opts || {};
    var vid = document.createElement("video"); vid.muted = true; vid.playsInline = true; vid.autoplay = true; vid.srcObject = raw;
    var canvas = document.createElement("canvas"), c = canvas.getContext("2d"); canvas.dataset.facing = opts.screen ? "screen" : "user";
    var tiny = document.createElement("canvas"), tc = tiny.getContext("2d");
    var S = { contain: !!opts.screen, facing: opts.screen ? "screen" : "user", filter: "original", rot: 0, auto: !opts.screen, t0: Date.now(), miss: 0, face: null, n: 0, lm: null, dead: false };
    var hasFilter = "filter" in c;
    vid.play().catch(function () {});
    loadLandmarker().then(function (l) { S.lm = l; });

    function draw(target, w, h, rot) {  // video drawn upright into target ctx, cover-fit
      var vw = vid.videoWidth, vh = vid.videoHeight, sw = rot % 2 ? vh : vw, sh = rot % 2 ? vw : vh, k = S.contain ? Math.min(w / sw, h / sh) : Math.max(w / sw, h / sh);
      target.save(); target.translate(w / 2, h / 2); target.rotate(rot * Math.PI / 2); target.drawImage(vid, -vw * k / 2, -vh * k / 2, vw * k, vh * k); target.restore();
    }
    function faceGeom(pts, W, H) {
      var P = function (i) { return { x: pts[i].x * W, y: pts[i].y * H }; };
      var L = P(33), R = P(263), a = Math.atan2(R.y - L.y, R.x - L.x), cl = P(234), cr = P(454), top = P(10), ch = P(152), nz = P(1), lip = P(13);
      var w = Math.hypot(cr.x - cl.x, cr.y - cl.y), h = Math.hypot(top.x - ch.x, top.y - ch.y) / 2, cx = (top.x + ch.x) / 2, cy = (top.y + ch.y) / 2, ca = Math.cos(-a), sa = Math.sin(-a);
      var loc = function (p) { var dx = p.x - cx, dy = p.y - cy; return { x: dx * ca - dy * sa, y: dx * sa + dy * ca }; };
      return { cx: cx, cy: cy, a: a, w: w, h: h, nose: loc(nz).y, mouth: loc(lip).y, eye: w * .24, eyeY: (loc(L).y + loc(R).y) / 2 };
    }
    function dims(rot) {
      var vw = vid.videoWidth, vh = vid.videoHeight, sw = rot % 2 ? vh : vw, sh = rot % 2 ? vw : vh, sc = Math.min(1, 1280 / Math.max(sw, sh));
      return [Math.round(sw * sc) & ~1, Math.round(sh * sc) & ~1];
    }
    function detect() {
      if (!S.lm || !vid.videoWidth) return;
      var tries = (S.auto && !S.found) ? [0, 1, 2, 3] : [0], i, cand, d, r, pts;
      for (i = 0; i < tries.length; i++) {
        cand = (S.rot + tries[i]) % 4; d = dims(cand);
        tiny.width = 256; tiny.height = Math.round(256 * d[1] / d[0]); draw(tc, tiny.width, tiny.height, cand);
        try { r = S.lm.detect(tiny); } catch (e) { return; }
        pts = r && r.faceLandmarks && r.faceLandmarks[0];
        if (pts) { S.rot = cand; S.face = faceGeom(pts, d[0], d[1]); S.found = true; return; }   // only ever turns the picture when a face proves which way is up
      }
      S.face = null;
      if (S.auto && !S.found && Date.now() - S.t0 > 9000) S.auto = false;
    }
    var sm = document.createElement("canvas"), sx = sm.getContext("2d");
    function frame() {
      if (S.dead) return;
      if (vid.videoWidth) {
        var d = dims(S.rot), W = d[0], H = d[1]; if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
        if (S.contain) { c.fillStyle = "#000"; c.fillRect(0, 0, W, H); }
        draw(c, W, H, S.rot);
        if (S.filter === "smooth") { sm.width = W / 8 | 0; sm.height = H / 8 | 0; sx.drawImage(canvas, 0, 0, sm.width, sm.height); c.save(); c.globalAlpha = .55; c.imageSmoothingEnabled = true; c.imageSmoothingQuality = "high"; c.drawImage(sm, 0, 0, W, H); c.restore(); }
        tint(c, W, H, S.filter);
        S.n++; if (!S.contain && S.n % (FACE[S.filter] ? 2 : 6) === 0 && (FACE[S.filter] || (S.auto && !S.found))) detect();
        var f = S.face, fn = FACE[S.filter];
        if (fn && f) { c.save(); c.translate(f.cx, f.cy); c.rotate(f.a); fn(c, f); c.restore(); }
      }
      requestAnimationFrame(frame);
    }
    frame();
    var stream = canvas.captureStream(30);
    var api = {
      canvas: canvas, stream: stream, track: stream.getVideoTracks()[0], list: LIST,
      set: function (id) { S.filter = id; if (FACE[id] && !S.lm) loadLandmarker().then(function (l) { S.lm = l; }); return !!(FACE[id] && !S.lm && landmarkerP === null); },
      rotate: function () { S.rot = (S.rot + 1) % 4; S.auto = false; },
      flip: function () {
        var nf = S.facing === "user" ? "environment" : "user";
        return navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: nf }, width: { ideal: 1440 }, height: { ideal: 1080 } }, audio: false }).then(function (nr) {
          raw.getTracks().forEach(function (t) { t.stop(); }); raw = nr; vid.srcObject = nr; vid.play().catch(function () {});
          S.facing = nf; canvas.dataset.facing = nf; S.rot = 0; S.auto = false; return nf;
        }).catch(function () { return S.facing; });
      },
      stop: function () { S.dead = true; if (api.au) { try { api.au.stop(); } catch (e) {} } try { raw.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} vid.srcObject = null; }
    };
    return api;
  }

  // ---- microphone: voice changer + sound effects, mixed into one track you broadcast ----
  var VOICES = [["normal", "🙂", "Normal"], ["deep", "👹", "Deep"], ["chip", "🐿️", "Chipmunk"], ["monster", "🧌", "Monster"], ["robot", "🤖", "Robot"], ["echo", "🏔️", "Echo"]];
  var SFX = [["clap", "👏", "Clap"], ["cheer", "🎉", "Cheers"], ["horn", "📣", "Airhorn"], ["drum", "🥁", "Drumroll"], ["boo", "👎", "Boo"], ["ding", "🔔", "Ding"]];
  function audio(mic) {
    var AC = window.AudioContext || window.webkitAudioContext, ctx = new AC(), src = ctx.createMediaStreamSource(mic), dest = ctx.createMediaStreamDestination();
    var fxIn = ctx.createGain(), bus = ctx.createGain(), mon = ctx.createGain(), nodes = [], sp = null; mon.gain.value = .35;
    src.connect(fxIn); bus.connect(dest); bus.connect(mon); mon.connect(ctx.destination);
    function pitch(rate) {
      var G = 1536, M = 8191, buf = new Float32Array(8192), wi = 0, d = 0; sp = ctx.createScriptProcessor(2048, 1, 1);
      sp.onaudioprocess = function (e) {
        var inp = e.inputBuffer.getChannelData(0), out = e.outputBuffer.getChannelData(0);
        for (var i = 0; i < inp.length; i++) {
          buf[wi & M] = inp[i]; var d2 = (d + G / 2) % G, a1 = Math.sin(Math.PI * d / G), a2 = Math.sin(Math.PI * d2 / G);
          out[i] = buf[Math.floor(wi - d) & M] * a1 * a1 + buf[Math.floor(wi - d2) & M] * a2 * a2;
          d += 1 - rate; if (d >= G) d -= G; if (d < 0) d += G; wi++;
        }
      };
      fxIn.connect(sp); sp.connect(dest); nodes.push(sp);
    }
    function setVoice(id) {
      nodes.forEach(function (n) { try { n.disconnect(); } catch (e) {} }); if (sp) { sp.onaudioprocess = null; sp = null; } nodes = []; try { fxIn.disconnect(); } catch (e) {}
      if (id === "deep") pitch(.72); else if (id === "chip") pitch(1.45); else if (id === "monster") pitch(.55);
      else if (id === "robot") { var o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 55; g.gain.value = 0; o.connect(g.gain); fxIn.connect(g); g.connect(dest); o.start(); nodes.push(o, g); }
      else if (id === "echo") { var dl = ctx.createDelay(1), fb = ctx.createGain(); dl.delayTime.value = .24; fb.gain.value = .42; fxIn.connect(dest); fxIn.connect(dl); dl.connect(fb); fb.connect(dl); dl.connect(dest); nodes.push(dl, fb); }
      else fxIn.connect(dest);
    }
    setVoice("normal");
    function noise(dur) { var b = ctx.createBuffer(1, ctx.sampleRate * dur | 0, ctx.sampleRate), d = b.getChannelData(0); for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; var n = ctx.createBufferSource(); n.buffer = b; return n; }
    function path(a, g, t, peak, dur) { var gn = ctx.createGain(); gn.gain.setValueAtTime(0, t); gn.gain.linearRampToValueAtTime(peak, t + .01); gn.gain.exponentialRampToValueAtTime(.001, t + dur); a.connect(gn); gn.connect(bus); return gn; }
    function sfx(id) {
      if (ctx.state === "suspended") ctx.resume(); var t = ctx.currentTime, f, n, o;
      if (id === "clap") [0, .04, .09].forEach(function (k) { n = noise(.2); f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 1500; n.connect(f); path(f, 0, t + k, 1, .13); n.start(t + k); });
      else if (id === "cheer") { n = noise(2.4); f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.setValueAtTime(900, t); f.frequency.linearRampToValueAtTime(2200, t + 1); f.Q.value = .4; n.connect(f); var gn = ctx.createGain(); gn.gain.setValueAtTime(0, t); gn.gain.linearRampToValueAtTime(.9, t + .4); gn.gain.linearRampToValueAtTime(0, t + 2.4); f.connect(gn); gn.connect(bus); n.start(t); }
      else if (id === "horn") [392, 494, 587].forEach(function (fr) { o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = fr; f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 2600; o.connect(f); path(f, 0, t, .25, 1.1); o.start(t); o.stop(t + 1.2); });
      else if (id === "drum") { n = noise(1.9); f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 500; n.connect(f); var g2 = ctx.createGain(); for (var i = 0; i < 40; i++) { g2.gain.setValueAtTime(.9, t + i * .04); g2.gain.linearRampToValueAtTime(.15, t + i * .04 + .035); } g2.gain.setValueAtTime(0, t + 1.6); f.connect(g2); g2.connect(bus); n.start(t); var c2 = noise(.8), hf = ctx.createBiquadFilter(); hf.type = "highpass"; hf.frequency.value = 5000; c2.connect(hf); path(hf, 0, t + 1.6, .8, .7); c2.start(t + 1.6); }
      else if (id === "boo") { o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.setValueAtTime(170, t); o.frequency.linearRampToValueAtTime(85, t + 1.3); f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 600; o.connect(f); path(f, 0, t, .5, 1.4); o.start(t); o.stop(t + 1.5); }
      else { [880, 1320, 1760].forEach(function (fr, i) { o = ctx.createOscillator(); o.frequency.value = fr; path(o, 0, t, .4 / (i + 1), 1.3); o.start(t); o.stop(t + 1.4); }); }
    }
    return { track: dest.stream.getAudioTracks()[0], setVoice: setVoice, sfx: sfx, stop: function () { try { mic.getTracks().forEach(function (x) { x.stop(); }); ctx.close(); } catch (e) {} } };
  }
  var _audio = audio; audio = function (m) { return _audio(m); };
  window.LiveFX = { thumb: thumb, create: create, list: LIST, audio: audio, voices: VOICES, sfx: SFX };
})();