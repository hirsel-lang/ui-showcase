# Good Fences

**Three windows that will not behave.** All three are at work in the gallery. Point at one and it takes more of the room, click it and it takes all of it.

![The gallery: controls grazing on a hill, a sagging window with its letters fallen off, and a heap of messages, side by side](docs/gallery.png)

**The controls got out.** A dull Preferences window, until you untick "Keep controls inside this window". Then its sliders, switches and buttons grow wool and legs and run for the hills. Your pointer is the sheepdog.

![Controls loose on an engraved hill, half of them back in the window](docs/hill.png)

![Two windows, day in one and night in the other, with controls in both](docs/next.png)

**The Terms are binding.** An agreement about the window it is in. Strike out "The window shall remain rectangular" and it sags.

![The Terms: on the left the window sags and its letters fall, on the right it is pink, has 14 Agree buttons, and a sheep is eating it](docs/terms.png)

**The Inbox is full.** It shows nine of 100,000 messages, until you ask for all of them. They pour out and bury the window, the button that marks them as read included.

![A mountain of messages in coloured layers over the Inbox, dug open down to the Mark all as read button](docs/inbox.png)

One [Hirsel](https://hirsel.ai) app, drawn by [Hirsel UI](https://github.com/hirsel-lang/ui) in a native macOS window, a native Linux window and a browser tab.

## Play

**← Gallery**, or Escape, goes back from any of them, and each stays as you left it. On the web they have addresses of their own: `#preferences`, `#terms` and `#inbox`.

### Preferences

- Untick the box. Move the pointer behind a control and push it to the red gate. Or pick one up by its wool and carry it.
- They still work out there. Change **Wind**, **Gravity**, **Legs**, **Dye** or **Wool** and look at the hill. Drag the sun, or **Time** once it's home.
- Click the ground to bark. The arrow keys and Space also work the dog.
- **Next field →** on the signpost opens a second window, where it is another day. They cross into it, and take what they say along: the Time slider brings its hour. Fetch them back, or shut that window on them.
- Turn your sound up. Every control bleats its own note, the sliders sing their value, and all eight home make a chord.
- OK jumps the gate. Bring it back and press it.
- **Send the picture** makes one of your hill, with your time and how far the dog ran.

### Terms

- Click a **§** number to strike a clause out, and again to put it back. Each one holds something up: the letters, the type, the paper, the button, the sheep.
- Or write your own. "The paper is pink", "This window is round", "There are 40 Agree buttons" and "Three sheep may enter" all do what they say.
- With the sheep clause gone, a sheep comes in and eats the agreement from the end, and each clause it finishes stops applying. The pointer shoos it. **Undo** brings the words back.
- **Agree**, then **Keep a copy** for a picture of what you signed.

### Inbox

- **Show all**. Each grain is one message, and they lie in layers by year.
- Move the pointer through the pile to read them, or press to read a lot at once. One is held up now and then. Dig down to **Mark all as read** and press it.
- Then somebody writes. **Reply** or **Reply all**, at your own risk.
- **Send the picture** makes one of your dig, with how many you read.

**Stats**, top right, shows the frame rate and the work behind each frame. It can add 1,000 rams, and show who is scared of the dog and how much.

## Run it

```sh
git clone https://github.com/hirsel-lang/ui-showcase.git
cd ui-showcase
```

You need a `hirsel` compiler built from Hirsel's `main`. `dbd780be0541` is known to work. The first command fetches Hirsel UI from GitHub, so you need access to it. Every command runs from the top of this repository, and so do the programs, which read their fonts from it.

**Linux** (x86-64, Wayland, Vulkan 1.3)

```sh
hirsel build hosts/linux --release -o dist/good-fences && ./dist/good-fences
```

It plays through PulseAudio, or PipeWire standing in for it, at `/run/user/1000/pulse/native`. If `id -u` says something other than 1000, change that number in `hosts/linux/pulse.hirsel` and `hosts/linux/hirsel.hdata`; until then the app runs in silence. Pictures go to `pictures/`.

**Web** (WebGPU, or WebGL2 without it)

```sh
hirsel sdk ts hosts/web --target wasm32-unknown-unknown -o dist/web/sdk
hirsel assets export hosts/web --from ui_host_web --output dist/web/ui
cp -r hosts/web/index.html hosts/web/page.js hosts/web/icon.* assets/fonts dist/web/
python3 -m http.server -d dist/web 8080
```

Open http://localhost:8080. A phone gets one window; everything else is the same. If the compiler "cannot verify existing SDK file", delete `dist/web/sdk` first.

**macOS** (Apple Silicon, Metal)

```sh
hirsel build hosts/macos --release -o dist/good-fences && ./dist/good-fences
```

`6f05002f661c` is known to work here, on macOS 27.3 in a virtual machine. The window opens and stays up, and Metal draws the same pictures as the reference renderer. Nobody has tried the pointer, the keyboard or the sounds on a Mac yet. If `hirsel` stops with "Overflow" while it fetches Hirsel UI, run `hirsel vendor . --output store` on Linux, copy `store` over and add `--frozen --package-store store`. The [state of each target](https://github.com/hirsel-lang/ui/blob/feat/retained-interactions/README.md#commands) is in Hirsel UI's README.

## Check it

| Command | What it does |
| --- | --- |
| `hirsel test check --all --grant Fs` | Plays whole rounds at desk and phone size through the real UI root: lets everything out, herds all eight home, drags the time to midnight, looks at the pixels of the sky and presses OK. Another carries a control into the next field and shuts the window on it. One goes in and out of all three by keyboard alone. For the Terms, one reads sentences and compares what they are taken to mean, and one strikes clauses, undoes them and lets the sheep finish the lot. For the Inbox, one pours all 100,000, changes the window's shape under them, digs to the button and accounts for every message. Passes on Linux. The whole rounds also pass on an Apple Silicon Mac; none of this needs a window. |
| `hirsel build check --release -o dist/fence-check && mkdir -p out && dist/fence-check` | Writes pictures of a round to `out/`. Add `tall` for a phone, `gallery` for the gallery, `terms` for the Terms, `inbox` for the Inbox, `next` for the two windows, or `sounds` for every sound as a WAV file. |
| `CHROME=/path/to/chrome node check/web.mjs http://localhost:8080 out/web` | Plays it in a real browser with a real pointer: into each from the gallery and back, by the browser's own Back too, the Terms struck, rewritten, signed and kept, the Inbox emptied, then a round, into a second window and back, all eight home, the picture made. `PART=terms`, `PART=inbox`, `PART=next` or `PART=round` plays one part, and `SIZE=390x844` is a phone. |

## Inside

| Path | |
| --- | --- |
| `app/` | All of the app: the gallery, the flock, the hill, the drawings, the window, the Terms, the Inbox and the Stats panel. It has no access to anything outside itself. |
| `hosts/` | The three small programs that put it in windows or on a page, play its sounds and keep its pictures. |

Hirsel UI comes from GitHub as ordinary packages, all from one commit, `d699909f3d69123cbaa1db8b4c1109732564395a`, on the branch **`feat/retained-interactions`**, not `main`. The `hirsel.hdata` files fix that commit and the hash of every package, so a clone always gets what was tested. To move to a newer commit, change both in every `hirsel.hdata`, run `hirsel lock .`, then the checks.

The look and some of the drawings come from Hirsel's own site and brand (MIT, © 2026 Samuel Galanakis). The typeface is [Geist](assets/fonts/OFL.txt), under the SIL Open Font License.
