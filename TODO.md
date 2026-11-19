# To do

## Once the project is billable

- **Pose-sequence files.** A `.showtape` file that holds one sequence of
  poses, so a run of moves can be built and kept on its own.
- **Productions.** `showtape-play` plays them (2026-11-19): a production
  file lists shows and the pause after each, matched across shows by servo.
  The editor makes, opens and checks them on the Production tab. Still to
  do: playing one in the editor, and opening a `.production` from the file
  manager.
- **Generate Installation wizard.** Pick the platform (64-bit Pi, x86-64
  Linux, later ESP32 or STM32 firmware) and the production, check it
  (bitrate, servo IDs across shows, servo limits written, the moves between
  shows), and save a bundle: the player built for that platform with Node
  and its native modules inside, the shows, the production, `install.sh`
  (copies to /opt, dialout, systemd unit, optionally a read-only root) and a
  README. Later: updating from a USB stick, start triggers (GPIO, sensor,
  show control), a ready-to-flash SD image.

## Name

- **Renamed to Motion Studio** (2026-11-19). Shows stay `.showtape`, and
  `showtape-play` keeps its name. "Hitec Motion Studio" in full is still
  open, for Hitec to confirm. Remaining old names are internal: the
  `hitec-showtape` format IDs inside show and pose files (changing them
  would break every saved show), `window.showtape`, and the repository.
