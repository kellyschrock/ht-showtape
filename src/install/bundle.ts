/**
 * An installation bundle: everything a small Linux box needs to play a
 * production on the figure at every boot, in one folder to copy across.
 *
 * The bundle holds the player, copies of the shows, the production pointing
 * at them, and shell scripts that install it as a systemd service. Nothing
 * here touches the disk: planBundle lists the files, with their text or the
 * file each is copied from, and the main process writes them. So the plan,
 * and every script in it, can be tested as text.
 *
 * An offline bundle, the default, also carries Node.js and the native
 * libraries (serialport and koffi) built for the target, so the machine
 * needs nothing installed and no internet. An online one is smaller: the
 * target needs Node 20 or later, and install.sh fetches the libraries with
 * npm.
 */

import runtime from './runtime.json'

export type PlatformId = 'pi-arm64' | 'pi-armhf' | 'linux-x64' | 'esp32' | 'stm32'

export interface Platform {
  id: PlatformId
  label: string
  hint: string
  /** What `uname -m` says on it. */
  machines: string[]
  /** A Raspberry Pi, where raspi-config can make the system read-only. */
  pi: boolean
  ready: boolean
}

export const PLATFORMS: readonly Platform[] = [
  {
    id: 'pi-arm64',
    label: 'Raspberry Pi, 64-bit OS',
    hint: 'Pi 3, 4, 5, Zero 2 W or Compute Module 4 or 5, running 64-bit Raspberry Pi OS. The usual choice.',
    machines: ['aarch64'],
    pi: true,
    ready: true,
  },
  {
    id: 'pi-armhf',
    label: 'Raspberry Pi, 32-bit OS',
    hint: 'A Pi 2 or later running 32-bit Raspberry Pi OS. Not the original Pi Zero or Pi 1, which Node no longer supports.',
    machines: ['armv7l', 'armv8l'],
    pi: true,
    ready: true,
  },
  {
    id: 'linux-x64',
    label: 'Linux PC, x86-64',
    hint: 'A mini PC, NUC or thin client running Debian or Ubuntu.',
    machines: ['x86_64'],
    pi: false,
    ready: true,
  },
  {
    id: 'esp32',
    label: 'ESP32 firmware',
    hint: 'Driving CAN directly from an ESP32, with no computer or adapter. Planned.',
    machines: [],
    pi: false,
    ready: false,
  },
  {
    id: 'stm32',
    label: 'STM32 firmware',
    hint: 'Driving CAN directly from an STM32 board. Planned.',
    machines: [],
    pi: false,
    ready: false,
  },
]

export function platformOf(id: PlatformId): Platform {
  return PLATFORMS.find((p) => p.id === id)!
}

/** The Node.js an offline bundle carries. */
export const NODE_VERSION = runtime.node.version

type Target = (typeof runtime.targets)[keyof typeof runtime.targets]

/** What an offline bundle carries for a platform; null where it cannot be made. */
export function offlineRuntime(id: PlatformId): { nodeArchive: string; nodeSha256: string; nodeUrl: string } | null {
  const target = (runtime.targets as Record<string, Target | undefined>)[id]
  if (!target) return null
  const nodeArchive = `node-v${NODE_VERSION}-linux-${target.nodeArch}.tar.gz`
  return {
    nodeArchive,
    nodeSha256: (runtime.node.sha256 as Record<string, string>)[target.nodeArch]!,
    nodeUrl: `https://nodejs.org/dist/v${NODE_VERSION}/${nodeArchive}`,
  }
}

/** The versions the player was built and tested against, as in package.json. */
export const PLAYER_DEPENDENCIES = { serialport: '13.0.0', koffi: '3.3.2' } as const

export const INSTALL_DIR = '/opt/showtape'
export const SERVICE = 'showtape-play'

export interface InstallOptions {
  platform: PlatformId
  /** The user the player runs as. Null: whoever runs install.sh with sudo. */
  user: string | null
  /** The adapter's serial port. Null: the first that looks like a DPC-20. */
  port: string | null
  /** Play at every boot. Off, it is installed and started by hand. */
  startAtBoot: boolean
  /** Offer to make a Pi's system read-only, so pulling the power cannot corrupt it. */
  readOnly: boolean
  /** Carry Node.js and the libraries, so installing needs no internet. */
  offline: boolean
}

export const DEFAULT_OPTIONS: InstallOptions = {
  platform: 'pi-arm64',
  user: null,
  port: null,
  startAtBoot: true,
  readOnly: false,
  offline: true,
}

export interface BundleShow {
  /** Where the show file is now. */
  path: string
  name: string
  gapMs: number
}

export interface BundleInput {
  name: string
  loop: boolean
  homeSpeed: number | null
  shows: readonly BundleShow[]
  options: InstallOptions
  /** The built player, showtape-play.cjs. */
  playerPath: string
  /** For an offline bundle: Node.js's own archive for the platform, and the libraries packed for it. */
  nodeArchivePath: string
  modulesArchivePath: string
  appVersion: string
  builtAt: Date
}

export interface BundleFile {
  /** Relative to the bundle folder, with forward slashes. */
  path: string
  text?: string
  copyFrom?: string
  /** Scripts are executable. */
  executable?: boolean
}

/** A name safe for a file or folder on any system: letters, digits, dash and underscore. */
export function safeName(name: string, fallback = 'production'): string {
  const s = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
  return s || fallback
}

/** The folder the bundle is written to. */
export function bundleFolderName(name: string): string {
  return `${safeName(name)}-installation`
}

const base = (path: string) => path.split(/[\\/]/).pop() || path

/**
 * Each distinct show file gets one copy under shows/. A show listed twice
 * is copied once; two different files with one name are told apart.
 */
function showFiles(shows: readonly BundleShow[]): Map<string, string> {
  const named = new Map<string, string>()
  const taken = new Set<string>()
  for (const s of shows) {
    if (named.has(s.path)) continue
    const file = base(s.path)
    const dot = file.lastIndexOf('.')
    const stem = safeName(dot > 0 ? file.slice(0, dot) : file, 'show')
    const ext = dot > 0 ? file.slice(dot).toLowerCase().replace(/[^a-z0-9.]/g, '') : '.showtape'
    let pick = `${stem}${ext}`
    for (let n = 2; taken.has(pick); n++) pick = `${stem}-${n}${ext}`
    taken.add(pick)
    named.set(s.path, `shows/${pick}`)
  }
  return named
}

/** Quoted for a POSIX shell, so any value is taken literally. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** The offline runtime this bundle carries, or null for one that fetches it. */
function offlineOf(options: InstallOptions) {
  return options.offline ? offlineRuntime(options.platform) : null
}

export function planBundle(input: BundleInput): BundleFile[] {
  const files = showFiles(input.shows)
  const offline = offlineOf(input.options)
  const production = {
    format: 'hitec-showtape-production',
    version: 1,
    name: input.name,
    entries: input.shows.map((s) => ({ file: files.get(s.path)!, gapMs: s.gapMs })),
    loop: input.loop,
    homeSpeed: input.homeSpeed,
  }
  const pkg = {
    name: 'showtape-play-installation',
    private: true,
    description: `${input.name}, played by showtape-play`,
    dependencies: PLAYER_DEPENDENCIES,
  }
  return [
    { path: 'showtape-play.cjs', copyFrom: input.playerPath },
    ...(offline
      ? [
          { path: `runtime/${offline.nodeArchive}`, copyFrom: input.nodeArchivePath },
          { path: 'runtime/node_modules.tar.gz', copyFrom: input.modulesArchivePath },
        ]
      : []),
    ...[...files].map(([from, to]) => ({ path: to, copyFrom: from })),
    { path: 'production.production', text: JSON.stringify(production, null, 2) + '\n' },
    { path: 'package.json', text: JSON.stringify(pkg, null, 2) + '\n' },
    { path: 'showtape-play.service', text: serviceUnit(input) },
    { path: 'install.sh', text: installScript(input), executable: true },
    { path: 'uninstall.sh', text: uninstallScript(input), executable: true },
    { path: 'play-once.sh', text: playOnceScript(), executable: true },
    { path: 'README.txt', text: readme(input, files) },
  ]
}

function playerArgs(options: InstallOptions): string {
  return options.port ? ` --port ${shellQuote(options.port)}` : ''
}

/** The systemd unit. install.sh fills in @USER@ and @NODE@ on the target. */
export function serviceUnit(input: BundleInput): string {
  return `# ${input.name}, played at boot by showtape-play. Made by Motion Studio ${input.appVersion}.
# Installed by install.sh, which fills in the user and the path to node.
# Logs: journalctl -u ${SERVICE} -f

[Unit]
Description=Motion Studio player: ${input.name.replace(/[\r\n]/g, ' ').replace(/%/g, '%%')}

[Service]
Type=simple
User=@USER@
SupplementaryGroups=dialout
WorkingDirectory=${INSTALL_DIR}
ExecStart=@NODE@ ${INSTALL_DIR}/showtape-play.cjs ${INSTALL_DIR}/production.production${playerArgs(input.options)}
# A stop eases the figure to rest first; allow it the time.
TimeoutStopSec=30
# An unplugged adapter ends the player with an error; try again shortly.
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
`
}

export function installScript(input: BundleInput): string {
  const platform = platformOf(input.options.platform)
  const machines = platform.machines.join(' ')
  const offerReadOnly = platform.pi && input.options.readOnly
  const offline = offlineOf(input.options)
  return `#!/bin/bash
# Installs "${input.name.replace(/["\\$`\r\n]/g, '')}" to play on this machine with showtape-play.
# Made by Motion Studio ${input.appVersion} on ${input.builtAt.toISOString().slice(0, 10)}, for ${platform.label}.
#
#   sudo bash install.sh [--user NAME] [--start | --no-start] [--force]
#
# --user NAME  run the player as NAME (default: whoever ran sudo)
# --start      start playing as soon as it is installed, without asking
# --no-start   do not start it now, and do not ask
# --force      install even on a machine this bundle was not made for
set -euo pipefail

HERE="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
DIR=${INSTALL_DIR}
SERVICE=${SERVICE}
MACHINES=(${machines})
RUN_USER=${input.options.user ? shellQuote(input.options.user) : '"${SUDO_USER:-}"'}
START=ask
FORCE=no

while [ $# -gt 0 ]; do
  case "$1" in
    --user) RUN_USER="\${2:-}"; shift 2 ;;
    --start) START=yes; shift ;;
    --no-start) START=no; shift ;;
    --force) FORCE=yes; shift ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

fail() { echo "install.sh: $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "run it with sudo: sudo bash install.sh"

MACHINE="$(uname -m)"
if [[ " \${MACHINES[*]} " != *" $MACHINE "* ]]; then
  [ "$FORCE" = yes ] || fail "this bundle was made for ${platform.label} (\${MACHINES[*]}), but this machine is $MACHINE. Make one for this machine in Motion Studio, or pass --force."
  echo "Installing on $MACHINE anyway (--force)."
fi

[ -n "$RUN_USER" ] && [ "$RUN_USER" != root ] || fail "name the user to run the player as: sudo bash install.sh --user NAME"
id "$RUN_USER" >/dev/null 2>&1 || fail "there is no user called $RUN_USER"

${
  offline
    ? `# This bundle carries its own Node.js and libraries, so needs no internet.
NODE_ARCHIVE="$HERE/runtime/${offline?.nodeArchive}"
[ -f "$NODE_ARCHIVE" ] && [ -f "$HERE/runtime/node_modules.tar.gz" ] || fail "the runtime folder is missing from the bundle. Copy the whole folder across."
if command -v sha256sum >/dev/null; then
  echo "${offline?.nodeSha256}  $NODE_ARCHIVE" | sha256sum -c --status || fail "$NODE_ARCHIVE is damaged. Copy the bundle across again."
fi
# Tried here first, so a bundle for another machine stops before anything is replaced.
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
tar -xzf "$NODE_ARCHIVE" -C "$STAGE" --strip-components=1 --no-same-owner \\
  "${offline?.nodeArchive.replace(/\.tar\.gz$/, '')}/bin/node" "${offline?.nodeArchive.replace(/\.tar\.gz$/, '')}/LICENSE"
"$STAGE/bin/node" --version >/dev/null 2>&1 || fail "the Node.js in this bundle does not run on this machine ($MACHINE). Make a bundle for it in Motion Studio."
NODE="$DIR/node/bin/node"

`
    : `node_major() { "$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
# The run-as user's default Node from nvm, which sudo does not see.
nvm_node() {
  sudo -u "$RUN_USER" -H bash -c '. "\${NVM_DIR:-$HOME/.nvm}/nvm.sh" >/dev/null 2>&1 && nvm which default 2>/dev/null' 2>/dev/null | tail -n 1 || true
}
NODE="$(command -v node || true)"
if [ -z "$NODE" ] || [ "$(node_major "$NODE")" -lt 20 ]; then
  CANDIDATE="$(nvm_node)"
  if [ -n "$CANDIDATE" ] && [ -x "$CANDIDATE" ] && [ "$(node_major "$CANDIDATE")" -ge 20 ]; then NODE="$CANDIDATE"; fi
fi
NODE_HELP="Install Node.js 22 first, either system-wide (on Raspberry Pi OS or Debian):
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt install -y nodejs
or with nvm, as $RUN_USER, made the default:
  nvm install 22 && nvm alias default 22
(The nodejs in Debian 12's own packages is version 18, which is too old.)"
[ -n "$NODE" ] || fail "Node.js is not installed. $NODE_HELP"
NODE_MAJOR="$(node_major "$NODE")"
[ "$NODE_MAJOR" -ge 20 ] || fail "Node.js $("$NODE" --version) is too old; showtape-play needs 20 or later. $NODE_HELP"
NODE_BIN="$(dirname "$NODE")"
[ -x "$NODE_BIN/npm" ] || command -v npm >/dev/null || fail "npm is not installed. $NODE_HELP"
sudo -u "$RUN_USER" test -x "$NODE" || fail "$RUN_USER cannot run $NODE, so the service could not either. Install Node where $RUN_USER can reach it."
echo "Using Node.js $("$NODE" --version) at $NODE."
if [[ "$NODE" == */.nvm/* ]]; then
  echo "That is nvm's: if you remove or replace that version, run install.sh again."
fi

`
}if systemctl is-active --quiet "$SERVICE"; then
  echo "Stopping the player that is running now (the figure eases to rest)..."
  systemctl stop "$SERVICE"
fi

echo "Copying to $DIR..."
mkdir -p "$DIR"
rm -rf "$DIR/shows"
cp -r "$HERE/shows" "$DIR/"
cp "$HERE/showtape-play.cjs" "$HERE/production.production" "$HERE/package.json" "$HERE/play-once.sh" "$HERE/uninstall.sh" "$DIR/"
chmod +x "$DIR/play-once.sh" "$DIR/uninstall.sh"
sed -i "s|@NODE@|$NODE|" "$DIR/play-once.sh"

${
  offline
    ? `echo "Unpacking Node.js ${NODE_VERSION} and the libraries..."
rm -rf "$DIR/node" "$DIR/node_modules"
chmod 755 "$STAGE"
mv "$STAGE" "$DIR/node"
tar -xzf "$HERE/runtime/node_modules.tar.gz" -C "$DIR" --no-same-owner
echo "Using Node.js $("$NODE" --version), carried in the bundle."`
    : `rm -rf "$DIR/node"
echo "Fetching serialport and koffi (needs internet, once)..."
if ! (cd "$DIR" && PATH="$NODE_BIN:$PATH" npm install --omit=dev --no-audit --no-fund --loglevel=error); then
  fail "npm could not fetch serialport and koffi. Check this machine is online, then run install.sh again."
fi`
}
chown -R "$RUN_USER": "$DIR"

usermod -aG dialout "$RUN_USER"

sed -e "s|@USER@|$RUN_USER|" -e "s|@NODE@|$NODE|" "$HERE/showtape-play.service" > "/etc/systemd/system/$SERVICE.service"
systemctl daemon-reload
${
  input.options.startAtBoot
    ? `systemctl enable "$SERVICE" >/dev/null 2>&1
echo "Installed. It plays at every boot."`
    : `systemctl disable "$SERVICE" >/dev/null 2>&1 || true
echo "Installed. It does not start at boot: sudo systemctl enable $SERVICE to make it."`
}
${
  offerReadOnly
    ? `
if command -v raspi-config >/dev/null; then
  echo
  echo "A read-only system cannot be corrupted by pulling the power, but every"
  echo "later change, including installing a new production, means turning it"
  echo "off first: sudo raspi-config, Performance Options, Overlay File System."
  read -r -p "Make the system read-only now? It takes effect after a reboot. [y/N] " RO || RO=
  if [[ "$RO" =~ ^[Yy] ]]; then
    raspi-config nonint do_overlayfs 0
    echo "Read-only after the next reboot."
  fi
fi
`
    : ''
}
if [ "$START" = ask ]; then
  echo
  echo "The figure moves as soon as the player starts: it eases from wherever it is"
  echo "to the first pose at the go-live speed. Make sure nothing is in its way."
  # With no terminal to answer from, it is not started.
  read -r -p "Start playing now? [y/N] " ANSWER || ANSWER=
  [[ "$ANSWER" =~ ^[Yy] ]] && START=yes || START=no
fi
if [ "$START" = yes ]; then
  systemctl restart "$SERVICE"
  echo "Playing. Watch it with: journalctl -u $SERVICE -f"
fi

cat <<EOF

  Logs:       journalctl -u $SERVICE -f
  Stop:       sudo systemctl stop $SERVICE     (eases to rest first)
  Start:      sudo systemctl start $SERVICE
  Play once:  sudo $DIR/play-once.sh           (stops the service first)
  Uninstall:  sudo $DIR/uninstall.sh
EOF
`
}

export function uninstallScript(_input: BundleInput): string {
  return `#!/bin/bash
# Removes the player installed by install.sh: the service and ${INSTALL_DIR}.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run it with sudo: sudo bash uninstall.sh" >&2; exit 1; }
SERVICE=${SERVICE}
if systemctl list-unit-files "$SERVICE.service" >/dev/null 2>&1; then
  echo "Stopping the player (the figure eases to rest)..."
  systemctl stop "$SERVICE" 2>/dev/null || true
  systemctl disable "$SERVICE" 2>/dev/null || true
fi
rm -f "/etc/systemd/system/$SERVICE.service"
systemctl daemon-reload
rm -rf ${INSTALL_DIR}
echo "Removed. Node.js and the dialout group membership are left as they were."
`
}

export function playOnceScript(): string {
  return `#!/bin/bash
# Plays the production through once, here in the terminal, for trying it out.
# Stops the service first, so the two do not fight over the adapter, and
# starts it again afterwards if it was running. Ctrl+C eases to rest.
set -uo pipefail
DIR=${INSTALL_DIR}
SERVICE=${SERVICE}
WAS_ACTIVE=no
if systemctl is-active --quiet "$SERVICE"; then
  WAS_ACTIVE=yes
  echo "Stopping the service while this plays..."
  sudo systemctl stop "$SERVICE"
fi
# The Node install.sh found, nvm's included; run from the bundle folder
# itself, whichever node comes first.
NODE='@NODE@'
[[ -x "$NODE" ]] || NODE="$(command -v node)"
"$NODE" "$DIR/showtape-play.cjs" "$DIR/production.production" --once "$@"
CODE=$?
if [ "$WAS_ACTIVE" = yes ]; then sudo systemctl start "$SERVICE"; fi
exit $CODE
`
}

function readme(input: BundleInput, files: Map<string, string>): string {
  const platform = platformOf(input.options.platform)
  const offline = offlineOf(input.options)
  const folder = bundleFolderName(input.name)
  const list = input.shows
    .map((s, i) => `  ${i + 1}. ${s.name} (${files.get(s.path)})${s.gapMs > 0 ? `, then ${s.gapMs / 1000} s` : ''}`)
    .join('\n')
  return `${input.name}
${'='.repeat(Math.max(4, input.name.length))}

An installation of a Motion Studio production, made by Motion Studio
${input.appVersion} on ${input.builtAt.toISOString().slice(0, 16).replace('T', ' ')} UTC, for ${platform.label}.

Shows, in order${input.loop ? ', looping' : ''}:
${list}

Home speed: ${input.homeSpeed == null ? "each show's go-live speed" : `${input.homeSpeed} deg/s`}
Adapter: ${input.options.port ?? 'the first port that looks like a DPC-20'}
At boot: ${input.options.startAtBoot ? 'plays' : 'does not start'}


What the machine needs
----------------------
- ${platform.label}${platform.pi ? ' (Raspberry Pi OS, Debian based)' : ', running Debian or Ubuntu'}.
${
    offline
      ? `- Nothing else installed, and no internet: this bundle carries Node.js
  ${NODE_VERSION} and the serial port libraries, installed beside the player.`
      : `- Node.js 20 or later. On Raspberry Pi OS or Debian:
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt install -y nodejs
  Or with nvm, as the user it runs as: nvm install 22 && nvm alias default 22
  (install.sh finds nvm's default Node; reinstall if you change it).
- Internet once, while installing, to fetch serialport and koffi.`
  }
- The DPC-20 adapter on USB, and the servos on their own power supply,
  sharing only ground with the computer.


Installing
----------
Copy this folder, or ${folder}.tar.gz, to the machine, for example:

    scp ${folder}.tar.gz pi@raspberrypi.local:
    ssh pi@raspberrypi.local
    tar xzf ${folder}.tar.gz
    cd ${folder}
    sudo bash install.sh

From a USB stick, run it with bash as shown, since a stick formatted FAT
does not keep the scripts executable.

install.sh copies everything to ${INSTALL_DIR}, adds the user to the dialout
group so the player can open the adapter, installs the ${SERVICE} systemd
service, and asks before starting the figure. Running it again replaces the
production with this one.


Using it
--------
    journalctl -u ${SERVICE} -f            watch what it is doing
    sudo systemctl stop ${SERVICE}         stop; the figure eases to rest
    sudo systemctl start ${SERVICE}        start again
    sudo ${INSTALL_DIR}/play-once.sh       play through once, in the terminal
    sudo ${INSTALL_DIR}/uninstall.sh       remove it

Before leaving a figure to play on its own, set each servo's own limits in
Motion Studio (Channel tab, Servo limits, Write to servo). They protect the
figure whatever drives it.
`
}
