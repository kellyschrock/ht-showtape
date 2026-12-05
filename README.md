# Motion Studio

Formerly Showtape. Shows are still `.showtape` files, and the headless
player is still `showtape-play`, so existing shows and systemd units keep
working.

A show editor for Hitec CAN servos. Build a timeline of servo moves, as in
an audio or video editor, then play it back to the servos in sync.

Built as a desktop app with Electron. It drives the servos through a DPC-20
or DPC-CAN adapter, using the protocol, transport and design system from
[ht-servo](https://github.com/kellyschrock/ht-servo), checked out as a
submodule in `ht-servo/`.

## State

| Piece | State |
|---|---|
| Timeline editor: channels, keyframes, smooth/linear/hold curves, undo, snapping | Done |
| Time source: a plain clock, with an optional tempo grid | Done |
| Servo output: per-channel protocol, limits, speed limiting, live scrubbing | Done against the simulator |
| Show files (`.showtape`) | Done |
| Audio source | Planned |
| MIDI source (`.mid` files) | Planned |
| SMPTE source (LTC and MIDI timecode) | Planned |

## Getting started

Requires Node 22 or newer. Clone with the submodule, or fetch it after:

```bash
git clone --recurse-submodules https://github.com/kellyschrock/ht-showtape.git
git submodule update --init        # in a clone made without it
```

On Linux, the open and save dialogs use `zenity` (standard on Ubuntu)
when it is installed, because Electron's own dialog treats Enter and
double-click as Cancel.

```bash
npm install
npm run dev:electron -- --simulator   # desktop app, with the simulated adapter
npm run dev                           # browser only, at the printed URL
```

`--simulator` offers ht-servo's simulated adapter, with three servos on it
(two on CAN 2.0A, one on DroneCAN), while no real port is present.

## Using it

- **Source** in the app bar picks what the timeline is synchronized to.
- **Servos** tab: connect the adapter, scan, then **Add channel** for each
  servo you want in the show.
- Double-click a lane to add a key, or press **K** to add one at the
  playhead. Drag keys to move them. Shift-click selects several. The arrow
  keys nudge the selected keys, with Shift for bigger steps.
- **Space** plays and pauses. **Home** and **End** jump to either end.
  **Ctrl+Z** undoes, and **Ctrl+S** saves. **Ctrl+N** starts a new show and
  **Ctrl+O** opens one; both ask first if there are unsaved changes, and
  turn **Servos live** off.
- The speed menu beside Loop plays the show slower, down to 0.1×, for
  testing: every move slows with it, servos and Monitor alike. It shows
  amber while slowed. It is not saved in the show, and `showtape-play`
  always plays as drawn.
- The mouse wheel scrolls along the timeline over the lanes, and through
  the channels over their names. **Shift** swaps the two, and **Ctrl**
  zooms about the pointer.
- A red band marks a move faster than the channel's **Max speed**, and a
  dashed line shows where the servo really goes there, since output never
  exceeds that speed. Select a key to see the speed into and out of it.
- The **Monitor** tab shows a simulated servo per channel, its horn
  turning as the show plays or scrubs. It runs the same limits, speed
  limit, mute and solo as live output, so no adapter is needed to watch.
  **Pop out** moves it to its own window, for another screen; closing that
  window docks it again.
- **Duplicate channel** in the Inspector, or **Ctrl+D**, copies the
  selected channel with its keys and limits. The copy goes on the next
  free servo and node IDs, so retarget it before playing.
- **Servos live** sends the show to the servos. It keeps sending while
  paused, so scrubbing or dragging a key moves the real figure.
- **Servo limits**, on the Channel tab while an adapter is connected,
  reads the minimum and maximum stored in the channel's servo and compares
  them with the channel's own, through its trim and invert. **Use servo's
  limits** copies them to the channel; **Write to servo** stores the
  channel's in the servo, saves them and resets it (output must be off).
  **Move** is a slider, with nudge buttons, that takes the channel off the
  timeline and moves its servo at up to 30°/s, past the channel's limits
  but not the servo's. It warns when the servo settles short of the
  slider, as it does against a stop. **Set min here** and **Set max here**
  take the servo's actual position. Pressing play, **Back to timeline**,
  or leaving the channel hands it back.

## Poses

A pose is a named position for some of the figure's servos, like "Arms
out". Poses live in a library outside any show, so every show for the
figure can use them.

- **Poses** tab, **New pose**: starts from every channel at the playhead.
  Clear the servos the pose should leave alone.
- **Hold this pose** sends the pose to the figure instead of the timeline,
  so each slider moves its servo, within its limits and max speed. Leaving
  the tab, or pressing play, hands the figure back to the timeline.
- **Go limp**, beside each slider while a pose is held and the servos are
  live, releases that servo's motor so it can be posed by hand. Its slider
  follows it. Click **Limp** to hold it where it is; ending the hold,
  opening another pose or turning the servos off does the same.
- **Place at playhead**, or double-click the Poses lane under the ruler,
  puts the open pose on the timeline as a cue. Drag a cue to move it, or
  select it to set a **Hold**, how long the figure stays in the pose. The
  arrow keys nudge it and Delete removes it.
- A cue refers to its pose, so changing the pose changes every cue that
  uses it. Its keys show gold on the lanes; click one to pick the cue.
  Hand-drawn keys inside a hold are set aside, drawn faded, until the cue
  moves off them.
- Servos are matched by channel name, so keep a joint's name the same in
  every show.

The library is `poses.json` in the app's settings folder
(on Linux, `~/.config/Motion Studio` installed, `~/.config/hitec-motion-studio`
run from source). The first run under the new name copies the pose library,
settings and live logs over from the old Showtape folder, and leaves that folder
as it was. A show file keeps a copy of each pose it uses, so it plays on its
own in `showtape-play`. Opening a show adds poses the library lacks, and
where the library has a pose, its version wins.

## Protocols

Each channel's protocol is either **Show default**, set on the Show tab, or
its own choice of CAN 2.0A, CAN 2.0B or DroneCAN. One show can mix them.
The bitrate is per show, because one adapter runs one bitrate.

## Safety

Every value sent is clamped to the channel's minimum and maximum, then
limited to its maximum speed.

Going live, each servo's present position is read first, and every servo
ramps from there to where the show has it: eased in and out, no faster than
the **Go-live speed** on the Show tab (15°/s unless set), and timed so they
all arrive together. Going live pauses the show, and play waits until the
ramp is done; the button reads **Going live** meanwhile. A servo whose
position cannot be read is sent nothing, and is listed as **No reply**. It
is asked again every few seconds and ramped in once it answers.

The same ramp is used whenever the target jumps while the show is not
playing: holding a pose, switching poses, ending the hold, letting go of
the Move slider, clicking the ruler. Play waits for it here too. Pressing
play while a pose is held, or the Move slider has a channel, lets go and
eases the figure back to the timeline first; the show starts when it
arrives, and pressing play again meanwhile cancels the start. Small
moves, such as dragging a pose slider, follow at the channel's max speed,
and while playing the timeline is followed as drawn. Between loops the
player eases back to the first pose the same way. A show file with a missing or malformed limit loads with the safe default
rather than none.

While live, the output reads one servo's actual position each update, in
turn. A servo that stays more than 3° short of where it was sent, beyond
what its speed explains, for 0.4 s, is blocked: by the desk, a hand, or
its own stored limit. It is **stalled**: held where it stopped and sent
nothing else, rather than left pushing, and the transport bar shows
**Stalled** with its name. Clear what is in the way and click **Resume**
to ease it back to the show. Going live again also clears it.

Every time the servos go live, everything sent to and read from them is
logged, with the show time and what the editor did (play, seek, holding a
pose), to `logs/live-<date>-<time>.log` in the app's settings folder. The
last 20 are kept. When a figure does something it should not, the log
shows whether it was told to.

The channel's limits only hold while this app is driving the servo. The
servo's own limits hold whatever drives it, the config tool and a crashed
player included, so the Channel tab warns when they are unset or narrower
than the channel's, where the figure would stop short of the timeline.

## Playing a finished show

`showtape-play` plays a show with no screen, for the figure once it is built:
a Raspberry Pi with the DPC-20 on USB, say, started at boot. It sends through
the same output as Servos live, so the figure moves as it did in the editor.

```bash
npm run build:player                     # writes dist-player/showtape-play.cjs
node dist-player/showtape-play.cjs show.showtape --loop --gap 10
node dist-player/showtape-play.cjs show.showtape --simulator   # no hardware
```

Before playing it ramps every servo, as going live does, from wherever it
is to the show's first pose, at the show's go-live speed (`--home-speed`
overrides it). A servo it cannot read is sent nothing until it answers. When the show ends,
or on Ctrl+C or `systemctl stop`, it eases them back to rest before letting
go; a second Ctrl+C quits at once. Solo is ignored and mute is kept. A
servo that stalls is held where it stopped until the player is restarted,
and `--log <file>` appends everything sent and read to a file. If the
adapter goes away it exits with an error, for systemd to restart it.

On the Pi, Node 20 or later, the bundle, serialport and koffi are all it needs; the
rest of this repo and ht-servo are only for building it:

```bash
mkdir -p /opt/showtape && cd /opt/showtape
cp /path/to/showtape-play.cjs /path/to/show.showtape .
npm install serialport@13 koffi@3.3.2
```

`player/showtape-play.service` is a systemd unit to start it at boot.

### Productions

Several shows play one after another, each easing from the end of the last
to its own start at the go-live speed.

The **Production** tab in Motion Studio makes them: add shows (**Add this
show** for the one open, or **Add shows…**), order them, set the gap after
each, loop and home speed, and save a `.production` file. **Edit** opens a
show in the editor; saving it there updates the production. Its **Check**
section shows what the player will make of it before it reaches the figure:
shows that cannot be read or run at different bitrates, a servo named
differently in two shows or left out of some, and the biggest move between
each show and the next, with how long it takes.

The player takes the file, or a list of shows:

```bash
node dist-player/showtape-play.cjs intro.showtape wave.showtape --loop --gap 5
node dist-player/showtape-play.cjs lobby.production
node dist-player/showtape-play.cjs lobby.production --once   # once through, to try it
```

A production file lists the shows, with paths relative to it, the pause
after each in milliseconds, whether to loop, and optionally the home speed
(null for each show's go-live speed):

```json
{
  "format": "hitec-showtape-production",
  "version": 1,
  "name": "Lobby",
  "entries": [
    { "file": "intro.showtape", "gapMs": 2000 },
    { "file": "wave.showtape", "gapMs": 10000 }
  ],
  "loop": true,
  "homeSpeed": null
}
```

`--gap` and `--home-speed` override the file's. Shows are matched by the
servo each channel drives (its node and servo ID), not by channel name, so
one servo is one joint across the whole production. A servo a show leaves
out is held at its rest while that show plays, and one that stalls stays
held into the shows after. Every show must use the same bitrate, since one
adapter runs one bitrate.

### Generating an installation

**Generate installation…** on the Production tab turns the open production
into a folder to copy to the figure's computer:

1. **Platform:** Raspberry Pi with a 64-bit or 32-bit OS, or an x86-64 Linux
   PC. ESP32 and STM32 firmware are listed as planned.
2. **Setup:** the user to run as (blank: whoever runs sudo), the adapter's
   port (blank: found by itself), whether to play at every boot, whether it
   needs internet to install, and, on a Pi, whether to offer a read-only
   system.
3. **Review:** the production's checks, a warning if a show in it has
   unsaved changes in the editor, and the files that go in.
4. **Save:** pick a folder. It writes `<name>-installation/` and
   `<name>-installation.tar.gz` beside it.

The folder holds the player, copies of the shows, a production pointing at
them, `install.sh`, `uninstall.sh`, `play-once.sh`, the systemd unit and a
README. On the target, `sudo bash install.sh` checks it is the kind of
machine the bundle was made for, copies everything to `/opt/showtape`, adds
the user to `dialout`, installs the `showtape-play` service, and asks before
starting the figure. Installing another bundle replaces it.

**Offline** (the default, "Needs no internet"): the bundle also carries
Node.js 22 (`runtime/node-v…-linux-<arch>.tar.gz`, as published on
nodejs.org) and serialport and koffi built for the target
(`runtime/node_modules.tar.gz`), about 60 MB in all. `install.sh` checks Node
against its published checksum, tries it, and only then replaces anything;
the target needs nothing installed and no internet. Node is downloaded once
per platform by Motion Studio, checked against the checksum pinned in
`src/install/runtime.json`, and kept in the settings folder under
`runtimes/`, so the computer making the first bundle for a platform needs to
be online.

**Online**: smaller. The target needs Node 20 or later (system-wide, or
nvm's default for the user it runs as), and `install.sh` fetches serialport
and koffi with npm, so it needs internet once.

`npm run build:player` (run by `npm run dev:electron` and `npm start`) builds
the player and, the first time, fetches serialport and koffi for each
platform with npm and packs them into `dist-player/modules/`. The packaged
app carries both. To move to a newer Node, change the version and checksums
in `src/install/runtime.json`.

## Installing the app

```bash
npm run dist:linux                 # builds everything, then writes dist/motion-studio_<version>_amd64.deb
sudo apt install ./dist/motion-studio_0.1.0_amd64.deb
```

The .deb needs Linux to build. `npm run dist` packages for the machine it runs on: the
.deb on Linux, and on Windows a setup program, `dist/motion-studio_<version>_setup_x64.exe`.
It asks who to install for and where, adds a Start menu entry, and opens
`.showtape` files double-clicked in Explorer. It is not code-signed, so Windows
SmartScreen warns before running it.

The .deb installs to `/opt/Motion Studio` with a `motion-studio` command and a menu entry,
and opens `.showtape` files double-clicked in the file manager. With the app
already open, they open in its window, which asks about unsaved changes
first. zenity comes with it as a recommended package.

The package was `hitec-showtape` before the rename, and installed to
`/opt/Showtape`. Remove it first: `sudo apt remove hitec-showtape`. The
pose library is not lost; it lives in the settings folder, not in `/opt`.

To reach the adapter, the user must be in the `dialout` group:
`sudo usermod -aG dialout $USER`, then log out and back in.

## Updating ht-servo

Motion Studio builds against the ht-servo commit the submodule is pinned to, not
whatever is checked out elsewhere. To take in newer ht-servo work:

```bash
git -C ht-servo fetch && git -C ht-servo checkout <commit or branch>
npm test && npm run typecheck
git add ht-servo && git commit -m "Update ht-servo"
```

To try uncommitted ht-servo changes, make them in `ht-servo/` itself, or
point its remote at a local checkout.

## How it fits together

```
electron/        main process and preload. The serial host and the htservo
                 bridge are ht-servo's own, imported from ht-servo/
build/           the app icon (icon.svg), and the PNGs made from it
ht-servo/        the ht-servo submodule
player/          showtape-play's command line and its serial link
src/
  show/          the show document, curve sampling, limits, timecode. Pure
  clock/         timeline clocks. The time source today, audio/MIDI/SMPTE next
  playback/      ServoOutput: samples the show and writes positions to the bus
  player/        Player: homes, plays, loops and rests, for showtape-play
  stores/        the open show (with undo), the pose library, the transport
  ui/            app bar, transport, timeline, inspector
```

`@ht/*` resolves to `ht-servo/src/*`, in both Vite and TypeScript.

## Checks

```bash
npm test
npm run typecheck
npm run lint
npm run build:web && npm run build:electron && npm run build:player
```
