# To do

## Once the project is billable

- **Pose-sequence files.** A `.showtape` file that holds one sequence of
  poses, so a run of moves can be built and kept on its own.
- **Production shows.** A show assembled from an ordered list of those
  files, played back to back, in the editor and in `showtape-play`.

## Name

- **Consider renaming to "Hitec Motion Studio".** It is a Hitec project,
  so the Hitec name fits; confirm with Hitec before using it. The app
  name, window title, icon and menu entry are easy. The settings folder
  (`~/.config/Showtape`) holds `poses.json`, so a rename needs a one-time
  migration or the pose library comes up empty. Keep the `.showtape`
  extension and `showtape-play`, which existing shows, the Pi's systemd
  unit and the file association rely on. A new .deb name or `/opt` path
  means uninstalling the old package first.
