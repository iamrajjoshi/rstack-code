# Brand icons

The three Icon Composer projects are the source of truth for full application icons:

- `dev/app-icon.icon`
- `nightly/app-icon.icon`
- `prod/app-icon.icon`

Each project uses `text.svg` for rstack code's mark, a dot-matrix octopus with a `>_` face over an offset copy of itself, on a flat `#131318` fill with shadow, specular and translucency turned off. The variants differ only in colour: production is magenta over blue, development light over blue, and nightly blue over magenta. Additional layers use semantic names that describe their role and placement.

Dots blur at favicon sizes, so each variant also has an `app-icon-small.icon` project with the same octopus on a 16-pixel grid. The export renders sizes up to 64 pixels from it, which keeps every cell on whole pixels at 16, 32 and 64. The in-app mark in `apps/web/src/components/appMarkPath.ts` is that 16-pixel silhouette in one colour.

Run `vp run icons:export` from the repository root to regenerate the tracked iOS, Linux, Windows, and web assets. The development web exports are also copied to `apps/web/public` for the browser favicon, web app manifest icons, and splash screen. Run `vp run icons:check` to verify that the generated assets and public copies match their sources without changing files.

Exporting requires Icon Composer on macOS. The script selects the newest exporter from Xcode or a standalone Icon Composer installation and pins design generation 26. Icon Composer 1.x (bundled with Xcode 26.3) has no `--design-generation` flag and only renders generation 26, so it is used without the flag when no Icon Composer 2 is installed. Set `ICON_COMPOSER_TOOL` to the full path of `Icon Composer.app/Contents/Executables/ictool` to override automatic discovery.

The tracked assets were exported with Icon Composer 1.2 (76). Icon Composer 2 renders are not byte-identical, so on a machine with Icon Composer 2, `vp run icons:check` reports the assets as stale until `vp run icons:export` is rerun and the result committed.

## macOS exports

Icon Composer's command-line exporter does not expose the `macOS pre-Tahoe` preset. A plain command-line `macOS` export is full bleed and is not suitable for the desktop app, so the export script intentionally leaves the tracked macOS PNGs unchanged and prints a reminder after every run.

After changing an Icon Composer project, open it in Icon Composer and export the macOS PNG with exactly these settings:

- Platform: `macOS pre-Tahoe`
- Appearance: `Default`
- Size: `1024pt`
- Scale: `1×`

Save the three exports to:

- `dev/app-icon.icon` -> `dev/blueprint-macos-1024.png`
- `nightly/app-icon.icon` -> `nightly/nightly-macos-1024.png`
- `prod/app-icon.icon` -> `prod/black-macos-1024.png`

The result must be a 1024×1024 PNG with the classic macOS safe area: the opaque icon body is 824×824, inset 100 pixels on every side, with only the native Icon Composer shadow extending into the surrounding transparent canvas.

The tracked macOS PNGs are currently a stand-in rather than native exports: each is the Icon Composer 1.2 `iOS` rendition exported at 824×824 from the command line, placed at a 100 pixel inset on a transparent 1024×1024 canvas over a black drop shadow (30% opacity, 6 pixels down, 12 pixel Gaussian blur). Replace them with native `macOS pre-Tahoe` exports using the steps above when that preset is available.

To have Codex perform the native exports, paste this prompt into a task opened at the repository root:

```text
Use [@Computer](plugin://computer-use@openai-bundled) and the Icon Composer app to export the three macOS app icons in this repository.

For each project below, use Platform: macOS pre-Tahoe, Appearance: Default, Size: 1024pt, and Scale: 1×, then save the PNG to the exact destination:

- assets/dev/app-icon.icon -> assets/dev/blueprint-macos-1024.png
- assets/nightly/app-icon.icon -> assets/nightly/nightly-macos-1024.png
- assets/prod/app-icon.icon -> assets/prod/black-macos-1024.png

Do not resize, composite, or otherwise post-process the exported PNGs.

Verify every result is 1024×1024 and has the classic macOS safe area: an 824×824 opaque body inset 100px on every side, with only Icon Composer's native shadow extending beyond it.
```

Do not edit the generated PNG or ICO files directly.

The desktop app also ships `nightly/Assets.car` or `prod/Assets.car`, which macOS 26 and newer use instead of the `.icns`. After changing an Icon Composer project, recompile its catalog with Xcode 26 or newer (shown for `nightly`):

```sh
xcrun actool assets/nightly/app-icon.icon --compile assets/nightly --app-icon app-icon \
  --output-partial-info-plist /dev/null --target-device mac --platform macosx \
  --minimum-deployment-target 26.0
rm assets/nightly/app-icon.icns
```

## Android launcher artwork

Android masks the central 72dp of a 108dp adaptive canvas, so the Icon Composer exports cannot be
used directly: their rounded-square silhouette gets framed again and the wordmark is cropped. The
Android artwork is instead rendered from the same Icon Composer SVG sources by
`vp run icons:export:android`:

- `apps/mobile/assets/android-icon-foreground.png` and `android-icon-mark.png`: the shared
  transparent wordmark, sized to stay inside the safe zone for both the adaptive foreground and
  Android's monochrome themed icon
- `apps/mobile/assets/android-icon-background-dev.png` and `-nightly.png`: full-bleed variant
  artwork (blueprint grid and annotations; night sky and clouds). Production uses a solid color.

Rerun the export after changing a layer SVG. The dev and nightly background, annotation and cloud
layers it reads were T3 Code artwork and have been removed, so update the script before rerunning
it.
