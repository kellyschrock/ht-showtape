# To do

## Once the project is billable

- **Pose-sequence files.** A `.showtape` file that holds one sequence of
  poses, so a run of moves can be built and kept on its own.
- **Productions.** `showtape-play` plays them (2026-11-19): a production
  file lists shows and the pause after each, matched across shows by servo.
  The editor makes, opens and checks them on the Production tab. Still to
  do: playing one in the editor, and opening a `.production` from the file
  manager.
- **Generate Installation wizard.** Built (2026-11-19): Production tab,
  Generate installation…, for 64-bit and 32-bit Pi and x86-64 Linux. The
  target needs Node 20+ and internet once, for npm to fetch serialport and
  koffi. Next: bundle Node and those native modules per platform, so installs
  work offline (koffi's binaries are in per-platform @koromix packages; only
  the build machine's own is installed). Not yet tried on a real Pi. Later:
  updating from a USB stick, start triggers (GPIO, sensor, show control), a
  ready-to-flash SD image, ESP32 and STM32 firmware.

## Name

- **Renamed to Motion Studio** (2026-11-19). Shows stay `.showtape`, and
  `showtape-play` keeps its name. "Hitec Motion Studio" in full is still
  open, for Hitec to confirm. Remaining old names are internal: the
  `hitec-showtape` format IDs inside show and pose files (changing them
  would break every saved show), `window.showtape`, and the repository.
