/**
 * Bundles the headless player into one file, dist-player/showtape-play.cjs.
 *
 * The show maths, the output and ht-servo's protocol and bus are all
 * inlined, so a Raspberry Pi needs only Node, that file, serialport and
 * koffi (which carry native bindings and so load from node_modules).
 */
import { build } from 'esbuild'
import { rm } from 'node:fs/promises'

// Only the player itself: the libraries beside it are kept between builds.
await rm('dist-player/showtape-play.cjs', { force: true })
await rm('dist-player/showtape-play.cjs.map', { force: true })
await build({
  entryPoints: ['player/main.ts'],
  outfile: 'dist-player/showtape-play.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  sourcemap: true,
  logLevel: 'info',
  external: ['serialport', 'koffi'],
  banner: { js: '#!/usr/bin/env node' },
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0') },
})

// The libraries offline installations carry; fetched once, then kept.
await import('./build-player-modules.mjs')
