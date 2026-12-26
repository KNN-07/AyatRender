# AyatRender brand

![AyatRender, real-time 2D avatar studio](banner.png)

| Asset | Size | Use |
| --- | --- | --- |
| [banner.png](banner.png) | 1600 × 345, transparent corners | README header |
| [social.png](social.png) | 1280 × 640 | Repository social preview and link cards |
| [icon.png](icon.png) | 512 × 512, transparent corners | Raster app icon |
| [icon.svg](../../public/icon.svg) | Vector | Source app icon and favicon |
| [AppIcon.png](../../ios/AyatLink/Assets.xcassets/AppIcon.appiconset/AppIcon.png) | 1024 × 1024 | AyatLink on iPhone and iPad |

## Mark

<img src="icon.png" width="112" alt="AyatRender icon">

A fox ear that is also a peak and an A, with the sun setting in its notch. Keep the ear apricot and the sun cream, and place the mark on ink. The wordmark is AyatRender, one word with a capital A and R.

## Kiko

<img src="../../public/puppets/kiko.png" width="220" alt="Kiko in the tangerine jacket"> <img src="../../public/puppets/kiko-mint.png" width="220" alt="Kiko Mint in the mint jacket">

Transparent portraits: [Kiko](../../public/puppets/kiko.png) and [Kiko Mint](../../public/puppets/kiko-mint.png). The layered art and rig are in [puppet](../../puppet/README.md). Stage art: [Apricot](../../public/art/apricot.svg), [Midnight](../../public/art/midnight.svg) and [Lagoon](../../public/art/lagoon.svg).

![Share card with Kiko on the Midnight stage](social.png)

## Color

| Name | Hex | Role |
| --- | --- | --- |
| Ink | `#131316` | Background |
| Chrome | `#19191c` | Panels and icon tile |
| Cream | `#f4f0eb` | Text and the sun |
| Soft | `#b8b2ac` | Secondary text |
| Apricot | `#ffa264` | Mark, selection, primary accent |
| Apricot light | `#ffb685` | Highlights |
| Cocoa | `#2c1406` | Text and line art on apricot |
| Sky | `#8ecbea` | Incoming signal, secondary accent |

The live tokens are in [app.css](../../src/ui/app.css).

## Type and glyphs

[Manrope](https://fontsource.org/fonts/manrope) Variable, under the [SIL Open Font License 1.1](https://openfontlicense.org), is used for the interface and the wordmark. The wordmark uses weight 750 with −0.05 em tracking.

The fox expression and motion glyphs are drawn in [glyphs.tsx](../../src/ui/glyphs.tsx).

## Rebuild

From the project root, after `npm ci` and `npx playwright install chromium`:

```sh
node scripts/brand.mjs
```

[The script](../../scripts/brand.mjs) reads the mark, glyphs, font, portrait and stage art from the project and writes the three PNG files here.
