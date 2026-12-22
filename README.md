# Good Fences

**The controls got out.** A dull Preferences window, until you untick "Keep controls inside this window". Then its sliders, switches and buttons grow wool and legs and run for the hills. Your pointer is the sheepdog.

![Controls loose on an engraved hill, half of them back in the window](docs/hill.png)

One [Hirsel](https://hirsel.ai) app, drawn by [Hirsel UI](https://github.com/hirsel-lang/ui) in a native macOS window, a native Linux window and a browser tab.

## Play

- Untick the box. Move the pointer behind a control and push it to the red gate. Or pick one up by its wool and carry it.
- They still work out there. Change **Wind**, **Gravity**, **Legs**, **Dye** or **Wool** and look at the hill. Drag the sun, or **Time** once it's home.
- Click the ground to bark. The arrow keys and Space also work the dog.
- OK jumps the gate. Bring it back and press it.
- **Stats**, top right, shows the frame rate and the work behind each frame. It can add 1,000 rams, and show who is scared of the dog and how much.

## Run it

```sh
git clone --recursive https://github.com/hirsel-lang/ui-showcase.git
cd ui-showcase
```

You need a `hirsel` compiler built from Hirsel's `main`. `e16677f281` is known to work. Every command runs from the top of this repository, and so do the programs, which read their fonts and shaders from it.

**Linux** (x86-64, Wayland, Vulkan 1.3)

```sh
hirsel build hosts/linux --release -o dist/good-fences && ./dist/good-fences
```

**Web** (WebGPU, or WebGL2 without it)

```sh
hirsel sdk ts hosts/web --target wasm32-unknown-unknown -o dist/web/sdk
cp -r hosts/web/index.html assets/fonts vendor/ui/ui_host_web/web dist/web/
python3 -m http.server -d dist/web 8080
```

Open http://localhost:8080. If the compiler "cannot verify existing SDK file", delete `dist/web/sdk` first.

**macOS** (Apple Silicon, Metal)

```sh
hirsel build hosts/macos --release -o dist/good-fences && ./dist/good-fences
```

This passes `hirsel check` but does not build yet: no released compiler can put Hirsel UI's native macOS archive into a program so far. The [state of each target](https://github.com/hirsel-lang/ui/blob/feat/retained-interactions/README.md#commands) is in Hirsel UI's README.

## Check it

| Command | What it does |
| --- | --- |
| `hirsel test check --all --grant Fs` | Plays whole rounds at desk and phone size through the real UI root: lets everything out, herds all eight home, drags the time to midnight, looks at the pixels of the sky and presses OK. Passes on Linux and on an Apple Silicon Mac, where it needs no window. |
| `hirsel build check --release -o dist/fence-check && mkdir -p out && dist/fence-check` | Writes pictures of a round to `out/`. Add `tall` for a phone. |
| `CHROME=/path/to/chrome node check/web.mjs http://localhost:8080 out/web` | Plays the opening in a real browser with a real pointer. Set `SIZE=390x844` for a phone. |

## Inside

| Path | |
| --- | --- |
| `app/` | All of the app: the flock, the hill, the drawings, the window and the Stats panel. It has no access to anything outside itself. |
| `hosts/` | The three small programs that put it in a window or on a page. |
| `vendor/ui` | Hirsel UI, a submodule. |

`vendor/ui` follows the branch **`feat/retained-interactions`**, not `main`, and all three hosts build from that one checkout. The commit is fixed by this repository, so a clone always gets the revision that was tested. To move to the branch's tip, run the following, then the checks, and commit `vendor/ui`:

```sh
git submodule update --remote vendor/ui
```

The look and some of the drawings come from Hirsel's own site and brand (MIT, © 2026 Samuel Galanakis). The typeface is [Geist](assets/fonts/OFL.txt), under the SIL Open Font License.
