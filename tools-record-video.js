#!/usr/bin/env node
/* Records a short vertical video (1080×1920) of a past Typeset board being
   solved, for the Ash Solves social account.

   Never today's board: the default is yesterday, and --day refuses today or
   later so a video can't spoil the live puzzle. Archive plays don't post to the
   leaderboard anyway; the script also blocks the Firebase hosts as a safety net.

   Usage:
     node tools-record-video.js                       # yesterday, "solve" format
     node tools-record-video.js --format guess        # freeze + countdown before the last block
     node tools-record-video.js --format leaderboard  # hook quotes yesterday's best time (no names)
     node tools-record-video.js --day 70 --theme dark --hook "Custom hook text"

   Options:
     --day N          puzzle day index (puzzle #N+1); default yesterday
     --format F       solve | guess | leaderboard   (default solve)
     --hook TEXT      override the opening hook line
     --theme T        light | dark                  (default light)
     --handle TEXT    end-card handle               (default @ashsolves)
     --out DIR        output root (default ~/WebDev/social-videos/typeset)
     --voice V        add the voiceover and save video-voice.mp4, ready to upload:
                        elevenlabs  generate each line with the ElevenLabs API (needs ELEVENLABS_API_KEY)
                        mac         use a built-in macOS voice (a quick preview; pick one with --mac-voice)
                        DIR         a folder of your own clips named 1.mp3, 2.mp3, … one per voiceover line
     --voice-id ID    ElevenLabs voice to use (default: a stock voice)
     --mac-voice N    macOS voice for --voice mac (default Samantha)
     --no-rules       skip the how-to-play section (on by default: every video may reach people new to the game)
     --speed X        the solve is played at human pace and shown X× faster with a label (default 2; 1 = real time)
     --no-bounce      skip the deliberate wrong move that shows a non-word bouncing back
     --keep-frames    keep the raw frame folder for debugging

   Output folder <out>/<date>-p<N>-<format>/ holds:
     video.mp4  — 1080×1920, 30 fps, H.264 + AAC, with click/slam sound effects
     post.txt   — voiceover prompt, caption and hashtags

   Needs: puppeteer (global install) and ffmpeg on PATH. */
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");

const PUPPETEER = "/Users/akashram/.nvm/versions/node/v24.11.1/lib/node_modules/puppeteer";
const puppeteer = require(fs.existsSync(PUPPETEER) ? PUPPETEER : "puppeteer");

const GAME_FILE = path.join(__dirname, "index.html");
const LB_URL = d => `https://tumbler-51e42-default-rtdb.asia-southeast1.firebasedatabase.app/typeset/daily/${d}.json`;
const EPOCH = new Date(2026, 8, 14);              // same as the game: day 0 = puzzle #1
const todayIndex = () => Math.floor((new Date() - EPOCH) / 86400000);
const VIEW = { width: 405, height: 720, deviceScaleFactor: 8 / 3 };   // 9:16 → 1080×1920
const FPS = 30;

/* ---------- args ---------- */
function parseArgs(argv) {
  const a = { day: todayIndex() - 1, format: "solve", hook: null, theme: "light",
              handle: "@ashsolves", voice: null, voiceId: ELEVEN_DEFAULT_VOICE, macVoice: "Samantha", rules: true, speed: 2, bounce: true, out: path.join(os.homedir(), "WebDev/social-videos/typeset"), keepFrames: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = () => argv[++i];
    if (k === "--day") a.day = parseInt(v(), 10);
    else if (k === "--format") a.format = v();
    else if (k === "--hook") a.hook = v();
    else if (k === "--theme") a.theme = v();
    else if (k === "--handle") a.handle = v();
    else if (k === "--out") a.out = v();
    else if (k === "--voice") a.voice = v();
    else if (k === "--voice-id") a.voiceId = v();
    else if (k === "--mac-voice") a.macVoice = v();
    else if (k === "--keep-frames") a.keepFrames = true;
    else if (k === "--no-rules") a.rules = false;
    else if (k === "--no-bounce") a.bounce = false;
    else if (k === "--speed") a.speed = parseFloat(v());
    else { console.error(`Unknown option ${k}`); process.exit(1); }
  }
  if (!["solve", "guess", "leaderboard"].includes(a.format)) { console.error("--format must be solve, guess or leaderboard"); process.exit(1); }
  if (a.voice && !["mac", "elevenlabs"].includes(a.voice) && !fs.existsSync(a.voice)) { console.error(`--voice ${a.voice}: not mac, elevenlabs or an existing folder`); process.exit(1); }
  if (a.voice === "elevenlabs" && !process.env.ELEVENLABS_API_KEY) { console.error("--voice elevenlabs needs ELEVENLABS_API_KEY set in the environment"); process.exit(1); }
  if (!(a.speed >= 1 && a.speed <= 4)) { console.error("--speed must be between 1 and 4"); process.exit(1); }
  if (!Number.isInteger(a.day) || a.day < 0) { console.error("--day must be a puzzle index ≥ 0"); process.exit(1); }
  if (a.day >= todayIndex()) { console.error(`Day ${a.day} is today's puzzle or later. Only past boards can be recorded.`); process.exit(1); }
  return a;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmtClock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/* The fastest finished solve on that day's public board. Only the time is
   used — never a player's name. */
async function bestTime(day) {
  try {
    const res = await fetch(LB_URL(day), { signal: AbortSignal.timeout(8000) });
    const rows = Object.values((await res.json()) || {}).filter(r => r && typeof r.t === "number" && r.t > 0);
    const finished = rows.filter(r => r.m > 0);     // medal 0 = a proof (unfinished page), not a solve
    if (!finished.length) return null;
    return { t: Math.min(...finished.map(r => r.t)), players: rows.length };
  } catch (e) { return null; }
}

/* ---------- sound: synthesised to a WAV at the logged event times ---------- */
function synthAudio(events, duration, file) {
  const sr = 44100, n = Math.ceil(duration * sr), buf = new Float32Array(n);
  const add = (t0, len, fn) => {
    const s0 = Math.floor(t0 * sr), m = Math.floor(len * sr);
    for (let i = 0; i < m && s0 + i < n; i++) if (s0 + i >= 0) buf[s0 + i] += fn(i / sr);
  };
  let seed = 7; const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
  const sweep = (f0, f1, len) => { let ph = 0; return t => { const f = f0 * Math.pow(f1 / f0, Math.min(1, t / len)); ph += 2 * Math.PI * f / sr; return ph; }; };
  for (const ev of events) {
    if (ev.type === "rot") {                       // light tick
      add(ev.t, .04, t => .14 * Math.sin(2 * Math.PI * 1900 * t) * Math.exp(-t * 120));
    } else if (ev.type === "pick") {               // soft lift
      add(ev.t, .05, t => .05 * noise() * Math.exp(-t * 90));
    } else if (ev.type === "place") {              // wooden thock
      const ph = sweep(240, 110, .09);
      add(ev.t, .14, t => .38 * Math.sin(ph(t)) * Math.exp(-t * 32) + .09 * noise() * Math.exp(-t * 260));
    } else if (ev.type === "thud") {               // the bounce (matches the game's thud)
      const ph = sweep(90, 38, .16);
      add(ev.t, .22, t => .5 * Math.sin(ph(t)) * Math.exp(-t * 14));
    } else if (ev.type === "beep") {
      add(ev.t, .14, t => .17 * Math.sin(2 * Math.PI * (ev.f || 880) * t) * Math.min(1, t * 200) * Math.exp(-t * 18));
    } else if (ev.type === "slam") {               // the press coming down (matches the game's pressSlam)
      let ph = 0;
      add(ev.t, .55, t => {
        const f = 120 * Math.pow(30 / 120, Math.min(1, t / .35)); ph += 2 * Math.PI * f / sr;
        const tri = 2 / Math.PI * Math.asin(Math.sin(ph));
        return .55 * tri * Math.exp(-t * 7) + .22 * noise() * Math.exp(-t * 40);
      });
    } else if (ev.type === "chime") {
      for (const [f, d] of [[784, 0], [1046.5, .09]])
        add(ev.t + d, .6, t => .1 * Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 5));
    }
  }
  writeWav(buf, file);
  return buf;
}
function writeWav(buf, file, sr = 44100) {
  const n = buf.length, pcm = Buffer.alloc(44 + n * 2);
  pcm.write("RIFF", 0); pcm.writeUInt32LE(36 + n * 2, 4); pcm.write("WAVE", 8);
  pcm.write("fmt ", 12); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(sr, 24); pcm.writeUInt32LE(sr * 2, 28); pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34);
  pcm.write("data", 36); pcm.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf[i])) * 32767), 44 + i * 2);
  fs.writeFileSync(file, pcm);
}

/* ---------- voiceover: one clip per script line, placed at its time ---------- */
const ELEVEN_DEFAULT_VOICE = "JBFqnCBsd6RMkjVDRZzb";      // a stock ElevenLabs voice; pick your own with --voice-id
async function makeClip(text, i, args, dir) {
  if (args.voice === "mac") {
    const f = path.join(dir, `${i + 1}.aiff`);
    execFileSync("say", ["-v", args.macVoice, "-r", "190", "-o", f, text]);
    return f;
  }
  if (args.voice === "elevenlabs") {
    // Cache by voice + text: lines that repeat (the rules, the sign-off) are paid for once.
    const cacheDir = path.join(args.out, "..", "voices", "cache", args.voiceId);
    const cached = path.join(cacheDir, require("crypto").createHash("sha1").update(text).digest("hex").slice(0, 16) + ".mp3");
    const f = path.join(dir, `${i + 1}.mp3`);
    if (fs.existsSync(cached)) { fs.copyFileSync(cached, f); return f; }
    const key = process.env.ELEVENLABS_API_KEY;
    if (!key) throw new Error("Set ELEVENLABS_API_KEY to use --voice elevenlabs.");
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${args.voiceId}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: "eleven_multilingual_v2" }),
    });
    if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 300)}`);
    fs.writeFileSync(f, Buffer.from(await res.arrayBuffer()));
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.copyFileSync(f, cached);
    return f;
  }
  // a folder of clips you made yourself: 1.mp3, 2.mp3, … (any audio type), one per script line
  const f = fs.readdirSync(args.voice).find(n => path.parse(n).name === String(i + 1));
  if (!f) throw new Error(`No clip named ${i + 1}.* in ${args.voice} for line: ${text}`);
  return path.join(args.voice, f);
}
// Decode any audio file to mono 44.1 kHz floats, optionally sped up a little to fit its slot.
function decodeAudio(file, tempo = 1) {
  const af = tempo > 1.001 ? ["-filter:a", `atempo=${tempo.toFixed(3)}`] : [];
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, ...af, "-f", "f32le", "-ac", "1", "-ar", "44100", "pipe:1"],
                           { maxBuffer: 1 << 28 });
  return new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
}

/* ---------- the video-mode layer injected into the page ---------- */
const VIDEO_CSS = `
  body.vid{padding-top:180px; gap:16px; height:720px; min-height:0; overflow:hidden;}
  body.vid > *:not(.stage):not(.tray-card):not(.ghost):not(.toast):not([id^="vid"]){display:none !important;}
  body.vid .toast{bottom:auto; top:calc(var(--vid-tray-top, 600px) - 54px); font-size:1rem; padding:10px 18px;}
  body.vid .tray-card{transition:box-shadow .3s ease;}
  body.vid .tray-card.vid-glow{box-shadow:0 0 0 3px var(--accent), 0 8px 26px rgba(47,93,138,.25);}
  body.vid #board .cell{transition:background .25s ease, box-shadow .25s ease;}
  body.vid #board .cell.vid-line{background:var(--accent-soft); box-shadow:inset 0 0 0 3px var(--accent);}
  body.vid #board .cell.stamped.vid-pulse{animation:vidPulse .7s ease 3;}
  @keyframes vidPulse{50%{transform:scale(1.14); box-shadow:0 0 0 4px var(--gold-glow);}}
  #vidSpeed{position:fixed; z-index:55; display:flex; align-items:center; gap:6px; height:28px; padding:0 11px 0 8px;
    border-radius:999px; background:var(--ink); color:var(--paper); font:800 .8rem var(--font-ui); letter-spacing:.02em;
    opacity:0; transition:opacity .2s ease; pointer-events:none;}
  #vidSpeed.on{opacity:.92;}
  #vidSpeed svg{width:14px; height:14px; fill:currentColor;}
  #vidSpeed .vs-clock{font-weight:700; opacity:.75; margin-left:4px; font-variant-numeric:tabular-nums;}
  body.vid .tray-head{display:none;}
  body.vid .tray-card{padding-top:14px; padding-bottom:14px;}
  #vidTop{position:fixed; left:0; right:0; top:4px; padding:28px 26px 0; text-align:center; z-index:50; pointer-events:none;}
  #vidTop .vt-meta{font:700 .74rem var(--font-ui); letter-spacing:.16em; text-transform:uppercase; color:var(--ink-muted);
    display:flex; justify-content:center; align-items:center; gap:8px;}
  #vidTop .vt-game{font:800 1.02rem var(--font-display); letter-spacing:-.01em; text-transform:none; color:var(--ink);}
  #vidTop .vt-stars{color:var(--gold); letter-spacing:.04em;}
  #vidTop .vt-hook{margin-top:16px; font:800 1.86rem/1.12 var(--font-display); letter-spacing:-.02em; color:var(--ink);
    transition:opacity .25s ease, transform .25s ease; text-wrap:balance;}
  #vidTop .vt-hook.swap{opacity:0; transform:translateY(-6px);}
  #vidTop .vt-hook em{font-style:normal; color:var(--accent);}
  #vidTop .vt-rule{margin:12px -14px 0; height:38px; display:flex; justify-content:center;}
  #vidTop .vt-cap{display:inline-flex; align-items:center; gap:9px; height:38px; padding:0 16px 0 6px; border-radius:999px;
    background:var(--surface); box-shadow:0 0 0 1px var(--rule), 0 4px 14px rgba(27,25,22,.08);
    font:700 1.02rem var(--font-ui); color:var(--ink); white-space:nowrap;
    opacity:0; transform:translateY(5px); transition:opacity .22s ease, transform .22s ease;}
  #vidTop .vt-cap.on{opacity:1; transform:none;}
  #vidTop .vt-cap i{font-style:normal; width:26px; height:26px; border-radius:50%; background:var(--accent); color:#fff;
    font:800 .78rem var(--font-ui); display:flex; align-items:center; justify-content:center;}
  #vidCount{position:fixed; display:flex; align-items:center; justify-content:center; z-index:60; pointer-events:none; opacity:0; transition:opacity .2s;}
  #vidCount.on{opacity:1;}
  #vidCount b{font:900 3.4rem/1 var(--font-display); color:var(--accent);}
  #vidCount b.pop{animation:vidPop .5s ease;}
  @keyframes vidPop{from{transform:scale(1.35); opacity:.2} to{transform:scale(1); opacity:1}}
  #vidFinger{position:fixed; left:0; top:0; width:44px; height:44px; margin:-22px 0 0 -22px; border-radius:50%;
    background:rgba(27,25,22,.16); border:2px solid rgba(255,255,255,.75); box-shadow:0 2px 10px rgba(0,0,0,.18);
    z-index:70; pointer-events:none; opacity:0; transition:opacity .15s, transform .12s;}
  #vidFinger.on{opacity:1;} #vidFinger.down{transform:scale(.82);}
  #vidEnd{position:fixed; inset:0; z-index:80; background:var(--paper); border-top:4px solid var(--accent);
    display:flex; flex-direction:column; align-items:center; justify-content:center; gap:14px; text-align:center;
    opacity:0; transition:opacity .35s ease; pointer-events:none; padding:0 30px;}
  #vidEnd.on{opacity:1;}
  #vidEnd .ve-name{font:800 3.6rem/1 var(--font-display); letter-spacing:-.03em; color:var(--ink);}
  #vidEnd .ve-sub{font:600 .8rem var(--font-ui); letter-spacing:.16em; text-transform:uppercase; color:var(--ink-muted);}
  #vidEnd .ve-words{margin-top:6px; font:700 1rem var(--font-ui); color:var(--ink-soft); letter-spacing:.04em; max-width:320px; line-height:1.6;}
  #vidEnd .ve-cta{margin-top:18px; background:var(--accent); color:#fff; font:700 1.15rem var(--font-ui); padding:14px 28px; border-radius:999px;}
  #vidEnd .ve-handle{position:absolute; bottom:44px; font:700 1rem var(--font-ui); color:var(--ink-muted); letter-spacing:.02em;}
`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const lb = args.format === "leaderboard" ? await bestTime(args.day) : null;
  if (args.format === "leaderboard" && !lb) console.warn("No leaderboard entries found for that day; using the solve hook instead.");

  const browser = await puppeteer.launch({ headless: "shell", args: ["--autoplay-policy=no-user-gesture-required"] });
  const page = await browser.newPage();
  await page.setViewport(VIEW);
  if (args.theme === "dark") await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  const cdp = await page.createCDPSession();
  await cdp.send("Network.enable");
  await cdp.send("Network.setBlockedURLs", { urls: ["*firebasedatabase.app*", "*firebaseio.com*"] });   // nothing reaches the leaderboard
  await page.evaluateOnNewDocument(() => {
    try { localStorage.setItem("typeset_seen", "1"); localStorage.setItem("fulcrum_banner_dismissed", "1"); } catch (e) {}
  });
  page.on("pageerror", e => console.warn("page error:", e.message));

  await page.goto("file://" + GAME_FILE, { waitUntil: "load" });
  await page.waitForFunction(() => typeof dictReady === "function" && dictReady(), { timeout: 20000 });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([document.fonts.load("800 40px Fraunces"), document.fonts.load("700 16px 'Libre Franklin'")]).catch(() => {});
  });

  /* Open the archive day, silence everything that could post or pop up, and
     switch the page into video mode. */
  const meta = await page.evaluate((day, css) => {
    loadDay(day);
    document.getElementById("readyModal").classList.remove("show");
    window.showWin = () => {}; window.recordWin = () => {};
    if (typeof lbAfterResult === "function") window.lbAfterResult = () => {};
    const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
    document.body.classList.add("vid");
    const words = spans.length;
    return { day: activeDay, num: activeDay + 1, stars: activePuzzle.stars, words, pieces: pieces.length, gold: givens.length,
             answer: puzzleWords(activePuzzle),
             date: (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(dateForDay(activeDay)) };
  }, args.day, VIDEO_CSS);
  if (meta.day !== args.day) throw new Error(`Game opened day ${meta.day}, expected ${args.day}`);

  const when = args.day === todayIndex() - 1 ? "Yesterday's" : "This page's";
  const starStr = "★".repeat(meta.stars) + "☆".repeat(5 - meta.stars);
  // The rules, taught before play (every video may reach people new to the game), each pointed out on the board.
  const RULES = {
    drag: "Drag blocks into the press",
    turn: "Tap a block to turn it",
    word: "Every row and column is a word",
    gold: "Gold letters are fixed in place",
    bounce: "Not a word? It bounces back",
  };
  const hooks = {
    solve: `Can you find all <em>${meta.words}</em> words?`,
    guess: `Can you fill the <em>whole page</em>?`,
    leaderboard: lb ? `${when} fastest solve: <em>${fmtClock(lb.t)}</em>. Can you beat it?` : `Can you find all <em>${meta.words}</em> words?`,
  };
  const hook = args.hook || hooks[args.format];

  await page.evaluate((m, starStr, hook, rule, handle) => {
    const top = document.createElement("div"); top.id = "vidTop";
    top.innerHTML = `<div class="vt-meta"><span class="vt-game">Typeset</span><span>·</span><span>Puzzle #${m.num}</span><span class="vt-stars">${starStr}</span></div>
      <div class="vt-hook">${hook}</div><div class="vt-rule"><span class="vt-cap"></span></div>`;
    const count = document.createElement("div"); count.id = "vidCount"; count.innerHTML = "<b></b>";
    const finger = document.createElement("div"); finger.id = "vidFinger";
    const end = document.createElement("div"); end.id = "vidEnd";
    end.innerHTML = `<div class="ve-sub">Free daily word puzzle</div><div class="ve-name">Typeset</div>
      <div class="ve-words">${m.answer.join(" · ")}</div>
      <div class="ve-cta">Solve today's page · link in bio</div><div class="ve-handle">${handle}</div>`;
    document.body.append(top, count, finger, end);
    // the finger follows the mouse so drags read like a thumb on a phone
    document.addEventListener("pointermove", e => { finger.style.left = e.clientX + "px"; finger.style.top = e.clientY + "px"; }, true);
    document.addEventListener("pointerdown", () => finger.classList.add("down"), true);
    document.addEventListener("pointerup", () => finger.classList.remove("down"), true);
    // caption pill under the headline: one at a time, numbered for the rules
    window.vidCap = (() => {
      const el = top.querySelector(".vt-cap");
      let timer = 0;
      return {
        show(text, num) {
          clearTimeout(timer);
          const put = () => { el.innerHTML = (num ? `<i>${num}</i>` : "") + text; el.style.paddingLeft = num ? "" : "16px"; el.classList.add("on"); };
          if (el.classList.contains("on")) { el.classList.remove("on"); timer = setTimeout(put, 200); } else put();
        },
        hide() { clearTimeout(timer); el.classList.remove("on"); },
      };
    })();
    // "2× speed" badge with the game's own clock, pinned above the board's top-right corner
    const sp = document.createElement("div"); sp.id = "vidSpeed";
    sp.innerHTML = `<svg viewBox="0 0 24 24"><path d="M3 5l9 7-9 7zM12 5l9 7-9 7z"/></svg><span class="vs-x"></span><span class="vs-clock"></span>`;
    document.body.append(sp);
    setInterval(() => {
      const s = Math.floor(elapsedNow() / 1000);
      sp.querySelector(".vs-clock").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }, 100);
  }, meta, starStr, hook, "", args.handle);

  // The board and tray must fit inside the 720px frame with the mouse able to reach them:
  // step the board and tray tiles down until the tray card clears the bottom, rebuilding the board each time.
  // First sit the board just under the headline band (its height depends on how the hook wraps).
  await page.evaluate(() => {
    document.body.style.paddingTop = Math.ceil(document.getElementById("vidTop").getBoundingClientRect().bottom + 16) + "px";
  });
  for (const [cell, gap, tcell] of [[58, 6, 36], [56, 6, 35], [54, 5, 34], [52, 5, 32], [49, 5, 30], [46, 4, 28]]) {
    const bottom = await page.evaluate((day, cell, gap, tcell) => {
      const root = document.documentElement.style;
      root.setProperty("--cell", cell + "px"); root.setProperty("--gap", gap + "px"); root.setProperty("--tcell", tcell + "px");
      loadDay(day);                                   // re-init so the game re-measures its cell pitch
      document.getElementById("readyModal").classList.remove("show");
      return document.querySelector(".tray-card").getBoundingClientRect().bottom;
    }, args.day, cell, gap, tcell);
    if (bottom <= VIEW.height - 10) break;
  }
  await sleep(500);

  /* Guess format: freeze with the last three blocks still in the tray, letters showing, and ask where each
     one goes. That is the real end-of-page decision, nothing hidden. Pick three whose shapes fit each
     other's gaps, so shape alone doesn't give the answer away. */
  let finalIds = [];
  if (args.format === "guess") {
    const pick = await page.evaluate(() => {
      const norm = cells => {
        const r0 = Math.min(...cells.map(c => c[0])), c0 = Math.min(...cells.map(c => c[1]));
        return cells.map(([r, c]) => [r - r0, c - c0]).sort((x, y) => x[0] - y[0] || x[1] - y[1]).join(";");
      };
      const turnsOf = p => new Set([0, 1, 2, 3].map(k => norm(cellsAt(p, k))));
      const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
      let best = null;
      for (let a = 0; a < pieces.length; a++) for (let b = a + 1; b < pieces.length; b++) for (let c = b + 1; c < pieces.length; c++) {
        const g = [pieces[a], pieces[b], pieces[c]];
        const letters = g.reduce((n, p) => n + p.base.length, 0);
        if (letters < 5) continue;                       // three single tiles is too thin a puzzle
        const fits = (i, j) => turnsOf(g[i]).has(norm(cellsAt(g[j], 0)));
        const ways = perms.filter(pm => pm.every((j, i) => fits(i, j))).length;
        // shapes that swap matter most, then a small group (5–6 letters) so the page is nearly done at the freeze
        const score = ways * 100 - Math.abs(letters - 5.5) * 12 + g.reduce((n, p) => n + p.home[0], 0);
        if (!best || score > best.score) best = { ids: g.map(p => p.id), score, ways, letters };
      }
      return best;
    });
    if (pick) finalIds = pick.ids;
    else console.warn("Fewer than three blocks with five letters between them; the guess freezes before the last block.");
    if (pick && pick.ways < 2) console.warn("On this board the last three blocks only fit their own gaps by shape, so the guess is easy.");
  }

  /* ---------- record ---------- */
  const outDir = path.join(args.out, `${meta.date}-p${meta.num}-${args.format}`);
  const framesDir = path.join(outDir, "frames");
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });
  const frames = [];
  let frameNo = 0, writing = Promise.resolve();
  cdp.on("Page.screencastFrame", f => {
    const file = path.join(framesDir, `f${String(frameNo++).padStart(5, "0")}.jpg`);
    frames.push({ file, t: f.metadata.timestamp });
    writing = writing.then(() => fs.promises.writeFile(file, Buffer.from(f.data, "base64")));
    cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1080, maxHeight: 1920, everyNthFrame: 1 });
  await sleep(150);
  const t0 = Date.now() / 1000;
  const events = [];
  const log = (type, extra) => events.push({ type, t: Date.now() / 1000 - t0, ...extra });
  const marks = {};                                       // raw times (s since t0) of the moments the voiceover hangs on

  // a tiny nudge so the first frames exist even on a still page
  await page.evaluate(() => { document.body.style.outline = "0 solid transparent"; });

  const mouse = page.mouse;
  let cur = { x: VIEW.width * .72, y: VIEW.height + 30 };
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  async function glide(to, ms) {
    const from = { ...cur }, startAt = Date.now();
    for (;;) {
      const u = Math.min(1, (Date.now() - startAt) / ms), k = ease(u);
      await mouse.move(from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k);
      if (u >= 1) break;
      await sleep(8);
    }
    cur = { ...to };
  }
  const center = r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  const rectOf = sel => page.evaluate(s => { const e = document.querySelector(s); return e ? e.getBoundingClientRect().toJSON() : null; }, sel);
  const caption = (text, num) => page.evaluate((t, n) => vidCap.show(t, n), text, num || 0);
  const finger = on => page.evaluate(on => document.getElementById("vidFinger").classList.toggle("on", on), on);
  await page.evaluate(() => {
    const tray = document.querySelector(".tray-card").getBoundingClientRect(), board = document.getElementById("board").getBoundingClientRect();
    document.body.style.setProperty("--vid-tray-top", tray.top + "px");
    const sp = document.getElementById("vidSpeed");
    sp.style.right = (innerWidth - board.right) + "px"; sp.style.top = (board.top - 36) + "px";
  });
  await mouse.move(cur.x, cur.y);

  /* 1. Hook alone, so the first seconds are the challenge (long enough to say it aloud). */
  await sleep(2400);

  /* 2. How to play: each rule pointed out on the board before any move. */
  marks.rules = Date.now() / 1000 - t0;
  if (args.rules) {
    // rule 1: drag — the tray lights up and a thumb traces tray → press
    await caption(RULES.drag, 1);
    await page.evaluate(() => document.querySelector(".tray-card").classList.add("vid-glow"));
    const someBlock = await rectOf(".block.in-tray");
    const boardR = await rectOf("#board");
    await finger(true);
    await glide(center(someBlock), 450);
    await sleep(150);
    await glide({ x: boardR.x + boardR.width * .5, y: boardR.y + boardR.height * .55 }, 700);
    await sleep(900);
    await page.evaluate(() => document.querySelector(".tray-card").classList.remove("vid-glow"));

    // rule 2: turn — tap a real multi-letter block and it turns
    await caption(RULES.turn, 2);
    const demoId = await page.evaluate(() => {
      const ok = p => !p.at && p.base.length > 1;
      const p = pieces.find(p => ok(p) && p.rot % 4 !== 0) || pieces.find(ok);
      return p ? p.id : null;
    });
    if (demoId !== null) {
      await glide(center(await rectOf(`.block.in-tray[data-id="${demoId}"]`)), 550);
      await sleep(250);
      await mouse.down(); await sleep(70); await mouse.up(); log("rot");
      await sleep(900);
    } else await sleep(1400);
    await glide({ x: cur.x + 40, y: VIEW.height + 30 }, 400);
    await finger(false);

    // rule 3: words — light up one row and one column that cross
    await caption(RULES.word, 3);
    await page.evaluate(() => {
      const h = spans.find(sp => sp[0][0] === sp[sp.length - 1][0]);
      const v = spans.find(sp => sp[0][1] === sp[sp.length - 1][1] && sp.some(([r, c]) => h.some(([a, b]) => a === r && b === c))) ||
                spans.find(sp => sp[0][1] === sp[sp.length - 1][1]);
      const light = sp => sp.forEach(([r, c], i) => setTimeout(() =>
        document.querySelector(`#board .cell[data-r="${r}"][data-c="${c}"]`).classList.add("vid-line"), i * 70));
      light(h); setTimeout(() => light(v), 450);
    });
    await sleep(2300);
    await page.evaluate(() => document.querySelectorAll("#board .cell.vid-line").forEach(c => c.classList.remove("vid-line")));

    // rule 4: gold letters — the stamped cells pulse
    const hasGold = await page.evaluate(() => {
      const cells = document.querySelectorAll("#board .cell.stamped");
      cells.forEach(c => c.classList.add("vid-pulse"));
      return cells.length > 0;
    });
    if (hasGold) { await caption(RULES.gold, 4); await sleep(2300); }
    await page.evaluate(() => { vidCap.hide(); document.querySelectorAll("#board .cell.vid-pulse").forEach(c => c.classList.remove("vid-pulse")); });
    await sleep(350);
  }

  // The rules demo may have started the game clock; the solve starts from zero.
  await page.evaluate(() => { elapsed = 0; runningSince = 0; });

  /* 3. The solve, played at human pace and shown at --speed× with a label. */
  const order = await page.evaluate(fin =>
    pieces.map(p => ({ id: p.id, home: p.home, n: p.base.length }))
          .sort((a, b) => fin.includes(a.id) - fin.includes(b.id) || a.home[0] - b.home[0] || a.home[1] - b.home[1]), finalIds);
  const nFinal = Math.max(1, finalIds.length);
  const S = args.speed;
  let speedA = null, speedB = null;
  const speedOn = async () => {
    if (S <= 1 || speedA !== null) return;
    await page.evaluate(x => { const b = document.getElementById("vidSpeed"); b.querySelector(".vs-x").textContent = x + "× speed"; b.classList.add("on"); }, S);
    speedA = Date.now() / 1000 - t0;
  };
  const speedOff = async () => {
    if (speedA === null || speedB !== null) return;
    speedB = Date.now() / 1000 - t0;
    await page.evaluate(() => document.getElementById("vidSpeed").classList.remove("on"));
  };
  const think = i => 1100 + ((i * 7919) % 5) * 280;      // 1.1–2.2 s looking before each move (recorded time)
  let bounced = !args.bounce;
  const wordLog = [];                                     // {t, words:[...], dir:[...]} each time placements complete words
  let doneSpans = new Set();
  const logWords = async () => {
    const now = await page.evaluate(() => {
      const g = boardLetters(null);
      return spans.map((sp, k) => sp.every(([r, c]) => g[r][c])
        ? { k, w: sp.map(([r, c]) => g[r][c]).join(""), dir: sp[0][0] === sp[1][0] ? "across" : "down" } : null).filter(Boolean);
    });
    const fresh = now.filter(x => !doneSpans.has(x.k));
    fresh.forEach(x => doneSpans.add(x.k));
    if (fresh.length) wordLog.push({ t: Date.now() / 1000 - t0, words: fresh.map(x => x.w), dir: fresh.map(x => x.dir) });
  };

  await finger(true);
  await speedOn();
  marks.solve = Date.now() / 1000 - t0;
  for (let i = 0; i < order.length; i++) {
    const pc = order[i], last = i === order.length - 1;
    const inFinal = i >= order.length - nFinal, firstFinal = i === order.length - nFinal;
    const slow = inFinal ? 1 : S;                         // recorded slower by the speed-up factor so it plays back natural

    if (firstFinal) {
      await speedOff();
      marks.freeze = Date.now() / 1000 - t0;
      if (args.format === "guess") {
        // Freeze before the final block: swap the hook and count down beside it.
        await page.evaluate(() => {
          vidCap.hide();
          const h = document.querySelector("#vidTop .vt-hook");
          h.classList.add("swap");
          setTimeout(() => { h.innerHTML = "Your turn. <em>Where do the last three go?</em>"; h.classList.remove("swap"); }, 250);
        });
        await caption("Pause and try it");
        await glide({ x: cur.x, y: VIEW.height + 30 }, 350);
        await finger(false);
        await sleep(600);
        await page.evaluate(() => {
          const t = document.querySelector(".tray-card").getBoundingClientRect(), c = document.getElementById("vidCount");
          // Beside the leftover blocks when there is room; otherwise just under the tray, so it never covers a block.
          const right = Math.max(t.left, ...[...document.querySelectorAll(".block.in-tray")].map(e => e.getBoundingClientRect().right));
          const room = t.right - 10 - (right + 8);
          if (room >= 56) Object.assign(c.style, { left: (right + 8) + "px", width: room + "px", top: t.top + "px", height: t.height + "px" });
          // No room: sit beside the "Pause and try it" pill (the bottom of the frame is under Instagram's caption).
          else { const p = document.querySelector("#vidTop .vt-cap").getBoundingClientRect();
            Object.assign(c.style, { left: (p.right + 6) + "px", width: "64px", top: (p.top + p.height / 2 - 32) + "px", height: "64px" }); }
        });
        for (const n of [5, 4, 3, 2, 1]) {
          await page.evaluate(n => { const c = document.getElementById("vidCount"), b = c.querySelector("b");
            c.classList.add("on"); b.textContent = n; b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop"); }, n);
          log("beep", { f: n === 1 ? 1175 : 880 });
          await sleep(1000);
        }
        await page.evaluate(() => { document.getElementById("vidCount").classList.remove("on"); vidCap.hide(); });
        marks.answer = Date.now() / 1000 - t0;
        await finger(true);
        await sleep(250);
      }
    }

    // Look over the tray first: every other move the thumb considers a different block before the right one.
    const others = await page.evaluate(id => [...document.querySelectorAll(".block.in-tray")]
      .filter(b => +b.dataset.id !== id).map(b => b.getBoundingClientRect().toJSON()), pc.id);
    if (!inFinal && i % 2 === 1 && others.length) {
      await glide(center(others[i % others.length]), 260 * slow);
      await sleep(think(i) * .45);
    }

    // turn it to the solution orientation (single tiles don't turn)
    const rot = await page.evaluate(id => pieces.find(p => p.id === id).rot, pc.id);
    const turns = pc.n > 1 ? (4 - (rot % 4)) % 4 : 0;
    for (let k = 0; k < turns; k++) {
      const r = await rectOf(`.block.in-tray[data-id="${pc.id}"]`);
      await glide(center(r), (k === 0 ? 260 : 70) * slow);
      if (k === 0) await sleep(inFinal ? 250 : think(i) * .5);
      await mouse.down(); await sleep(50); await mouse.up();
      log("rot");
      await sleep(230 * slow);
    }

    const tile = () => page.evaluate(id => {
      const t = document.querySelector(`.block.in-tray[data-id="${id}"] .bcell`);
      return { r: t.getBoundingClientRect().toJSON(), dr: +t.dataset.dr, dc: +t.dataset.dc };
    }, pc.id);
    let grab = await tile();
    await glide(center(grab.r), (turns ? 110 : 260) * slow);
    if (!turns) await sleep(inFinal ? 250 : think(i) * (i % 2 === 1 ? .55 : 1));

    // Once, early on: try a spot that spells a non-word, and let the game bounce it back.
    if (!bounced && i >= 1 && !inFinal) {
      const wrong = await page.evaluate(id => {
        const p = pieces.find(x => x.id === id);
        // A non-word the voice can say: 3–5 letters, a vowel, no clump of three consonants, an English-like start.
        const sayable = w => { w = w.toUpperCase();
          if (w.length < 3 || w.length > 5 || !/[AEIOUY]/.test(w) || /[^AEIOUY]{3}/.test(w)) return false;
          const on = w.slice(0, 2); if (/^[^AEIOUY]{2}$/.test(on) && !/^(BL|BR|CH|CL|CR|DR|FL|FR|GL|GR|PL|PR|SC|SH|SK|SL|SM|SN|SP|ST|SW|TH|TR|WH)$/.test(on)) return false;
          return true; };
        for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) {
          if (r === p.home[0] && c === p.home[1]) continue;
          const res = checkPlacement(p, p.rot, r, c);
          if (!res.ok && res.reason === "word" && sayable(res.word)) return { r, c, word: res.word };
        }
        return null;
      }, pc.id);
      if (wrong) {
        bounced = true;
        marks.bounce = Date.now() / 1000 - t0; marks.bounceWord = wrong.word;
        const bad = await rectOf(`#board .cell[data-r="${wrong.r + grab.dr}"][data-c="${wrong.c + grab.dc}"]`);
        await mouse.down(); log("pick");
        await sleep(60);
        await glide(center(bad), 380 * slow);
        await sleep(120 * slow);
        await mouse.up(); log("thud");
        await caption(RULES.bounce);
        await sleep(1500 * slow);
        grab = await tile();
        await glide(center(grab.r), 300 * slow);
        await sleep(500 * slow);
      }
    }

    const target = await rectOf(`#board .cell[data-r="${pc.home[0] + grab.dr}"][data-c="${pc.home[1] + grab.dc}"]`);
    await mouse.down(); log("pick");
    await sleep(60);
    await glide(center(target), inFinal ? 520 : 380 * slow);
    await sleep(60 * slow);
    await mouse.up(); log("place");
    await logWords();
    await sleep(last ? 100 : inFinal ? 380 : 260 * slow);
    if (bounced && args.bounce) await page.evaluate(() => vidCap.hide());
  }

  const solved = await page.evaluate(() => won);
  if (!solved) throw new Error("The board didn't finish — check the drag targets.");
  log("slam", { t: events.filter(e => e.type === "place").pop().t + .38 });   // the game slams the press 380 ms after the last drop
  marks.slam = Date.now() / 1000 - t0;
  await page.evaluate(() => document.getElementById("vidFinger").classList.remove("on"));
  await sleep(2100);
  await page.evaluate(() => document.getElementById("vidEnd").classList.add("on"));
  marks.end = Date.now() / 1000 - t0;
  log("chime");
  await sleep(3800);
  const tEnd = Date.now() / 1000;
  await cdp.send("Page.stopScreencast");
  await sleep(200);
  await writing;
  await browser.close();

  /* ---------- assemble ---------- */
  if (frames.length < 10) throw new Error(`Only ${frames.length} frames captured`);
  // Times (seconds since t0) between speedA and speedB play back S× faster.
  const A = speedA === null ? Infinity : speedA, B = speedB === null ? A : speedB;
  const remap = t => t < A ? t : t < B ? A + (t - A) / S : A + (B - A) / S + (t - B);
  // concat list: each frame lasts until the next one; the last holds until the stop.
  const list = [];
  const start = Math.max(frames[0].t, t0);
  for (let i = 0; i < frames.length; i++) {
    const a = Math.max(frames[i].t, start), b = i + 1 < frames.length ? frames[i + 1].t : tEnd;
    if (b <= start) continue;
    const d = remap(b - t0) - remap(a - t0);
    if (d < 0.0005) continue;                            // sped-up frames shorter than this add nothing at 30 fps
    list.push(`file '${frames[i].file}'`, `duration ${d.toFixed(4)}`);
  }
  list.push(`file '${frames[frames.length - 1].file}'`);
  const listFile = path.join(outDir, "frames.txt");
  fs.writeFileSync(listFile, list.join("\n") + "\n");
  // frames that arrived before t0 shift the timeline; align audio to the first used frame
  const shift = t0 - start;
  const duration = remap(tEnd - t0) + shift;
  const wav = path.join(outDir, "sfx.wav");     // removed after encoding; the buffer is kept for the voice mix
  const sfx = synthAudio(events.map(e => ({ ...e, t: remap(e.t) + shift })), duration, wav);
  const mp4 = path.join(outDir, "video.mp4");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error",
    "-f", "concat", "-safe", "0", "-i", listFile, "-i", wav,
    "-vf", `fps=${FPS},scale=1080:1920:flags=lanczos,format=yuv420p`,
    "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-profile:v", "high", "-movflags", "+faststart",
    "-c:a", "aac", "-b:a", "160k", "-shortest", mp4], { stdio: "inherit" });

  if (!args.keepFrames) { fs.rmSync(framesDir, { recursive: true, force: true }); fs.rmSync(listFile); }
  fs.rmSync(wav);

  /* ---------- voiceover script + post text ---------- */
  // Every line is built from what actually happened in this recording, at the video time it should start.
  const vt = t => remap(t) + shift;                       // raw recording time → time in the finished video
  const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  const say = w => w.charAt(0) + w.slice(1).toLowerCase();   // "TREAT" → "Treat", so a voice reads it as a word
  const andList = ws => ws.length < 2 ? ws.join("") : ws.slice(0, -1).join(", ") + " and " + ws[ws.length - 1];
  const solveLog = wordLog.filter(e => marks.freeze === undefined || e.t < marks.freeze);
  const finalWords = wordLog.filter(e => marks.freeze !== undefined && e.t >= marks.freeze).flatMap(e => e.words);
  const first = solveLog[0];
  const NUM = ["","One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Eleven","Twelve"];
  let midIdx = solveLog.findIndex(e => e.t >= (marks.solve + ((marks.freeze ?? marks.slam) - marks.solve) * .55));
  // Nothing after the 55% mark: use the first words that land clear of the bounce line and before the pause.
  const midOk = k => k > 0 && vt(solveLog[k].t) >= vt(marks.bounce ?? marks.solve) + 3.8 && vt(solveLog[k].t) <= vt(marks.freeze ?? marks.slam) - 2.8;
  if (midIdx > 0 && !midOk(midIdx)) midIdx = -1;
  if (midIdx <= 0) midIdx = solveLog.findIndex((e, k) => k > 0
    && vt(e.t) >= vt(marks.bounce ?? marks.solve) + 3.8 && vt(e.t) <= vt(marks.freeze ?? marks.slam) - 2.8);
  const mid = midIdx > 0 ? solveLog.slice(midIdx, midIdx + 2).flatMap(e => e.words).slice(0, 2) : [];
  const lines = [];
  const add = (t, text) => { if (t !== undefined && text) lines.push({ at: vt(t), text }); };
  add(0, {
    guess: "Can you fill the whole page?",
    solve: `Can you find all ${meta.words} words?`,
    leaderboard: lb ? `${when === "Yesterday's" ? "Yesterday's" : "This page's"} fastest solve was ${lb.t} seconds. Can you beat it?` : `Can you find all ${meta.words} words?`,
  }[args.format]);
  if (args.rules) add(marks.rules, `Quick rules: drag blocks into the grid, tap to turn them. Every row and column must be a word.${meta.gold ? " Gold letters stay put." : ""}`);
  const opener = when === "Yesterday's" ? "Yesterday's page." : "Here's the page.";
  if (first && first.t < (marks.freeze ?? marks.slam) && first.words[0].length >= 3) add(marks.solve, `${opener} ${say(first.words[0])} ${first.dir[0]} to start.`);
  // Long-word boards (1–2★) can finish every word in the last few drops, leaving nothing to name mid-solve.
  else add(marks.solve, `${opener} ${NUM[meta.pieces] || meta.pieces} blocks to place.`);

  const top3 = ws => ws.slice().sort((x, y) => y.length - x.length).slice(0, 3);
  if (marks.bounce !== undefined) add(marks.bounce, `${say(marks.bounceWord)}? Not a word. It bounces straight back.`);
  if (mid.length) add(solveLog[midIdx].t, `Then ${andList(mid.map(say))} ${mid.length > 1 ? "fall" : "falls"} into place.`);
  else if (!solveLog.length && marks.freeze !== undefined) add(marks.solve + (marks.freeze - marks.solve) * .5, "No word is finished yet. It all comes together at the end.");
  if (args.format === "guess" && marks.freeze !== undefined) {
    add(marks.freeze, "Your turn. Where do the last three blocks go? Five seconds.");
    add(marks.answer, finalWords.length ? `${andList(top3(finalWords).map(say))}${finalWords.length > 3 ? ", and the rest" : ""}. Then the press comes down.` : "And the press comes down.");
  } else if (finalWords.length || marks.slam !== undefined) {
    add(marks.slam - .6, "And the last block finishes the page.");
  }
  add(marks.end, args.format === "leaderboard" && lb
    ? `Think you can beat ${lb.t} seconds? Today's page is live. Link in bio.`
    : `That's ${when === "Yesterday's" ? "yesterday's" : "this"} page. Can you solve today's? Link in bio.`);
  lines.sort((x, y) => x.at - y.at);
  // A line that can't be said before the next one starts gets a warning (about 2.8 spoken words a second).
  const WPS = 2.8;
  const vo = lines.map((l, k) => {
    const room = (k + 1 < lines.length ? lines[k + 1].at : duration) - l.at;
    const need = l.text.split(/\s+/).length / WPS;
    return `${clock(l.at).padStart(5)}  ${l.text}${need > room + .3 ? `   [about ${need.toFixed(0)} s to say, ${room.toFixed(0)} s of room: trim it]` : ""}`;
  });
  const voFile = path.join(outDir, "voiceover.txt");
  fs.writeFileSync(voFile, [
    `TYPESET #${meta.num} · ${args.format} · video ${clock(duration)}`,
    "",
    "TIMED SCRIPT (start each line at the time shown)",
    ...vo,
    "",
    "FOR ELEVENLABS (one line per clip, then drop each clip at its time in CapCut)",
    ...lines.map(l => l.text),
    "",
  ].join("\n"));

  const post = [
    `TYPESET #${meta.num} · ${starStr} · ${meta.date} · format: ${args.format}`,
    "",
    "VOICEOVER: see voiceover.txt",
    "",
    "CLOSING ASK",
    "  Instagram: Send this to the friend who'd get it first.",
    `  TikTok:    ${args.format === "guess" ? "Did you place all three? Tell me in the comments." : "Which word did you spot first? Comment it."}`,
    "",
    "CAPTION",
    `  Typeset #${meta.num} ${starStr}. Fill the whole page so every row and column reads as a word.${args.format === "guess" ? " I paused with three blocks left: where does each one go?" : ""} Solve today's page, link in bio.`,
    "",
    "HASHTAGS",
    "  #wordgame #wordpuzzle #dailypuzzle #puzzletok #wordletok #brainteaser #typeset",
    "",
    `ANSWER WORDS: ${meta.answer.join(", ")}`,
    finalWords.length ? `LAST THREE BLOCKS COMPLETE: ${finalWords.join(", ")}` : "",
    lb ? `LEADERBOARD: fastest finished solve ${fmtClock(lb.t)} from ${lb.players} players (names deliberately not used)` : "",
  ].join("\n");
  fs.writeFileSync(path.join(outDir, "post.txt"), post + "\n");

  /* ---------- voiced video: clips placed at their times, game sounds tucked under ---------- */
  let voiced = null;
  if (args.voice) {
    const clipDir = path.join(outDir, "voice");
    fs.mkdirSync(clipDir, { recursive: true });
    const sr = 44100, clips = [];
    for (let k = 0; k < lines.length; k++) {
      const l = lines[k], lastLine = k + 1 === lines.length;
      const room = (lastLine ? duration : lines[k + 1].at) - l.at - .15;
      const file = await makeClip(lines[k].text, k, args, clipDir);
      let pcm = decodeAudio(file);
      const len = pcm.length / sr;
      if (len > room) {                                   // a little faster, never more than 15%
        pcm = decodeAudio(file, Math.min(1.15, len / room));
        // the last line may run long: the end card is held instead (below)
        if (!lastLine && pcm.length / sr > room + .05) console.warn(`Voice line ${k + 1} runs ${(pcm.length / sr - room).toFixed(1)} s into the next one: "${l.text}"`);
      }
      clips.push({ at: l.at, pcm });
    }
    // Hold the end card long enough for the last line to finish, plus a short beat.
    const voiceEnd = Math.max(...clips.map(c => c.at + c.pcm.length / sr));
    const tail = Math.max(0, voiceEnd + .6 - duration);
    const mix = new Float32Array(Math.ceil((duration + tail) * sr));
    for (let i = 0; i < sfx.length && i < mix.length; i++) mix[i] = sfx[i] * .45;
    for (const { at, pcm } of clips) {
      let peak = 0; for (const x of pcm) peak = Math.max(peak, Math.abs(x));
      const g = peak > 0 ? .85 / peak : 1, s0 = Math.round(at * sr);
      for (let i = 0; i < pcm.length && s0 + i < mix.length; i++) mix[s0 + i] += pcm[i] * g;
    }
    let peak = 0; for (const x of mix) peak = Math.max(peak, Math.abs(x));
    if (peak > .98) for (let i = 0; i < mix.length; i++) mix[i] *= .98 / peak;
    const mixWav = path.join(outDir, "mix.wav");
    writeWav(mix, mixWav);
    voiced = path.join(outDir, "video-voice.mp4");
    const videoArgs = tail > 0
      ? ["-vf", `tpad=stop_mode=clone:stop_duration=${tail.toFixed(2)}`, "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p"]
      : ["-c:v", "copy"];
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", mp4, "-i", mixWav, "-map", "0:v", "-map", "1:a",
      ...videoArgs, "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", voiced], { stdio: "inherit" });
    if (tail > 0) console.log(`End card held ${tail.toFixed(1)} s longer so the last voice line finishes.`);
    fs.rmSync(mixWav);
  }

  if (voiced) console.log(`Saved ${voiced}   <- with voiceover, ready to upload`);
  console.log(`Saved ${mp4}`);
  console.log(`      ${path.join(outDir, "post.txt")}`);
  console.log(`      ${voFile}`);
  console.log(`Puzzle #${meta.num} (${meta.stars}★, ${meta.pieces} blocks), ${duration.toFixed(1)} s video, solve ${speedA === null ? "at 1×" : `recorded ${(B - A).toFixed(1)} s shown at ${S}×`}, ${frames.length} frames captured`);
}

main().catch(e => { console.error(e.stack || e.message); process.exit(1); });
