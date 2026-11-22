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
  Generate installation…, for 64-bit and 32-bit Pi and x86-64 Linux. Worked
  on a real Pi 4 (2026-11-20), including power loss. Offline bundles
  (2026-11-22) carry Node 22 and the per-platform serialport and koffi, so the
  target needs nothing; not yet tried on a Pi. Later: updating from a USB
  stick, start triggers (GPIO, sensor, show control), a ready-to-flash SD
  image, ESP32 and STM32 firmware.

## Name

- **Renamed to Motion Studio** (2026-11-19). Shows stay `.showtape`, and
  `showtape-play` keeps its name. "Hitec Motion Studio" in full is still
  open, for Hitec to confirm. Remaining old names are internal: the
  `hitec-showtape` format IDs inside show and pose files (changing them
  would break every saved show), `window.showtape`, and the repository.
