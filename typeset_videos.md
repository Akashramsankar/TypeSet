---
name: typeset-videos
description: Make a daily Typeset short video (9:16, ~45 s, voiced) for the Ash Solves account from yesterday's or an archive board, using tools-record-video.js. Use when asked to make, re-record or voice a Typeset video, or to write its caption.
---

# Typeset videos (Ash Solves)

How to turn a past Typeset board into a vertical video that is ready to upload, with voiceover, caption and hashtags. A single command does all of it: `tools-record-video.js` in this repo.

## Rules (do not break these)

1. **Only yesterday's board or an archive board. Never today's.** The script defaults to yesterday and refuses `--day` for today or later. Firebase is blocked during recording, so nothing reaches the leaderboard.
2. **The challenge is the whole page.** Every row and every column has to read as a word. The pause before the last three blocks is a moment for viewers to play along. It is not the puzzle itself, and copy must never call it "the 3 blocks".
3. **Don't invent hooks or mechanics the game doesn't have.** No hidden letters and no fake twists. Anything on screen has to be something a player really does.
4. **Explain the rules first, every time.** Each video can reach people who have never seen the game, so the rules come right after the hook.
5. **Keep the pace honest.** The fastest real solve is about 51 s. The solve is played at human pace with think pauses and is shown sped up, with a visible "2× speed" badge and the real game clock. Never cut it down so it looks impossibly fast.
6. **No player names.** The leaderboard format shows only the fastest time.

## The template: video structure (~45–50 s, 1080×1920)

| # | Beat | On screen | Voice line (guess format) |
|---|------|-----------|---------------------------|
| 1 | Hook (2.4 s, hook alone) | Big headline, e.g. "Can you fill the **whole page**?" | "Can you fill the whole page?" |
| 2 | Rules (~9 s) | Numbered caption pill, each rule shown in the real game: 1 "Drag blocks into the press": the tray glows and a finger traces from tray to board. 2 "Tap a block to turn it": a real rotation. 3 "Every row and column is a word": a row and a crossing column are outlined. 4 "Gold letters are fixed in place": the gold cells pulse. | "Quick rules: drag blocks into the grid, tap to turn them. Every row and column must be a word. Gold letters stay put." |
| 3 | Solve (2× speed badge, game clock reset to 0) | Human-paced placements with 1.1–2.2 s think pauses, sometimes trying another block first | "Yesterday's page. *<first word>* across to start." |
| 4 | Bounce (one) | A real wrong placement that makes a non-word, which bounces back. Caption: "Not a word? It bounces back" | "*<Non-word>*? Not a word. It bounces straight back." |
| 5 | Progress | More placements | "Then *<word>* and *<word>* fall into place." |
| 6 | Freeze (5 s) | "Your turn. **Where do the last three go?**" plus "Pause and try it" and a 5→1 countdown in the tray | "Your turn. Where do the last three blocks go? Five seconds." |
| 7 | Answer (1× speed) | The last three blocks placed, then the press slams | "*<Words>*, and the rest. Then the press comes down." |
| 8 | End card (3.8 s, held longer if the voice runs over) | "Free daily word puzzle / Typeset / the day's words / Solve today's page · link in bio / @ashsolves" | "That's yesterday's page. Can you solve today's? Link in bio." |

The voice lines are generated from what really happened in the recording: which words were completed, which non-word bounced, and when each beat started. A word count check (2.8 words per second) warns if a line won't fit its slot. Clips that are slightly long are sped up by at most 1.15×.

### Formats

| `--format` | Hook | Use for |
|-----------|------|---------|
| `guess` (main daily) | "Can you fill the *whole page*?" | Play-along freeze before the last three blocks. These are chosen as the ones whose shapes are hardest to tell apart, so the last placement isn't obvious. |
| `solve` | "Can you find all *N* words?" | A straight satisfying solve, with no freeze |
| `leaderboard` | "Yesterday's fastest solve: *m:ss*. Can you beat it?" | Days with a notable best time (time only, never names) |

`--hook "..."` overrides the hook. Wrap the key phrase in `<em>…</em>` to show it in the accent colour.

## The skill: how to make one

### Daily command (yesterday, voiced, ready to upload)

```bash
cd ~/WebDev/typeSet
ELEVENLABS_API_KEY=... node tools-record-video.js --format guess \
  --voice elevenlabs --voice-id TX3LPaxmHKxFdv7VOQHJ
```

- `TX3LPaxmHKxFdv7VOQHJ` is **Liam**, the account's one voice. Always use it so the account sounds consistent.
- Keep the API key in an environment variable only. Never write it into a file or commit it.
- An archive board: add `--day N` (puzzle #N+1).
- A silent version only: leave out `--voice`. A free macOS preview: `--voice mac`.

### Other options

`--theme light|dark`, `--handle @ashsolves`, `--out DIR` (default `~/WebDev/social-videos/typeset`), `--speed X` (1–4, default 2), `--no-rules`, `--no-bounce`, `--keep-frames`. Use `--voice DIR` to supply your own clips named `1.mp3`, `2.mp3` and so on, one per voiceover line.

### Output: `~/WebDev/social-videos/typeset/<date>-p<N>-<format>/`

- `video-voice.mp4`: **the file to upload** (voice plus sound effects)
- `video.mp4`: the same video without voice, if you want to voice it yourself in CapCut
- `voiceover.txt`: the timed script, plus the lines ready to paste into ElevenLabs
- `post.txt`: caption, hashtags, closing asks for each platform, answer words, and the words the last three blocks complete
- `voice/`: the generated clips

### Voice cost and cache

- Each video uses about 460 characters of ElevenLabs credit. The free tier's 10,000 monthly credits cover about 20 videos, and with the cache, repeat lines cost nothing.
- Every clip is cached at `~/WebDev/social-videos/voices/cache/<voiceId>/<sha1(text)[:16]>.mp3`. Lines that repeat, like the rules, hook and sign-off, are never paid for twice.
- **Licensing:** the free ElevenLabs tier is non-commercial and requires attribution. Be on a paid plan before posting.

### Before posting: checklist

- [ ] Watch `video-voice.mp4` once with sound. Check that the voice matches the beat and that each word is pronounced right (puzzle words can be odd).
- [ ] Hook, freeze and end card all present the whole page as the challenge.
- [ ] The board is yesterday's or an archive board, not today's.
- [ ] Caption from `post.txt`. Use the closing ask for the platform: Instagram "Send this to the friend who'd get it first", TikTok "Did you place all three? Tell me in the comments."
- [ ] Hashtags: `#wordgame #wordpuzzle #dailypuzzle #puzzletok #wordletok #brainteaser #typeset`
- [ ] Turn on the **AI-generated** label on TikTok and Instagram, because the voice is synthetic.
- [ ] The link in bio points to Typeset.

### Example caption (Typeset #74)

> Typeset #74 ★★★☆☆. Fill the whole page so every row and column reads as a word. I paused with three blocks left: where does each one go? Solve today's page, link in bio.

## How the recorder works (for changes)

- Puppeteer is installed globally at `~/.nvm/versions/node/v24.11.1/lib/node_modules/puppeteer` and runs with `headless:'shell'`. The viewport is 405×720 at a device scale factor of 8/3, which gives 1080×1920.
- CDP `Page.startScreencast` captures JPEG frames with timestamps. ffmpeg's concat demuxer joins them with a duration for each frame, then `fps=30` and H.264 + AAC.
- The solve is recorded at human pace. A time-remap function plays it S× faster, and the same remap moves the sound effect and voice timings.
- The sound effects (rot, pick, place, thud, beep, slam, chime) are synthesized in JS into a WAV. The voice is mixed over them, with the effects at ×0.45, then peak-normalized.
- A "video mode" CSS layer is injected into `index.html`. It hides everything except `.stage`, `.tray-card`, `.ghost`, `.toast` and the `#vid*` overlays. The board is driven through the game's own globals (`loadDay`, `pieces`, `checkPlacement`, `cellsAt` and others), so every move is a real game move.
- A fit loop shrinks cell and tray sizes until the board and the full tray fit below the hook.
- **Gotchas:** don't hide `.ghost`, because that is the drag clone. Build dates from local time, not `toISOString`, which is a day early in IST. Keep the countdown inside the tray card so it doesn't cover the board.

## Next steps (not built yet)

- The same recorder for Currents, Tumbler, Pathword and Fulcrum, all posted to the one Ash Solves account.
- Re-record the `solve` and `leaderboard` formats with Liam's voice.
