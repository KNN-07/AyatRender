// Renders docs/brand/*.png from the product's own artwork: node scripts/brand.mjs
import { chromium } from 'playwright'
import { mkdir, readFile, stat } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const out = new URL('docs/brand/', root)
const text = path => readFile(new URL(path, root), 'utf8')
const data = async (path, type) => `data:${type};base64,${(await readFile(new URL(path, root))).toString('base64')}`

const icon = await text('public/icon.svg')
const glyphs = await text('src/ui/glyphs.tsx')
const markPaths = icon.match(/<path.*?\/>/g)
const head = glyphs.match(/const HEAD = '(.+?)'/)?.[1]
const faces = Object.fromEntries([...glyphs.matchAll(/^ {2}(\w+): <>(.*)<\/>,$/gm)]
  .map(([, name, body]) => [name, body.replaceAll('className', 'class')]))
if (markPaths?.length !== 2 || !head || !faces.wink) throw Error('Brand paths have moved. Check public/icon.svg and src/ui/glyphs.tsx.')

const font = await data('node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2', 'font/woff2')
const kiko = await data('public/puppets/kiko.png', 'image/png')
const night = await data('public/art/midnight.svg', 'image/svg+xml')

// Cropped to the drawn bounds, so the mark lines up with type optically.
const mark = height => `<svg class="mark" height="${height}" viewBox="2.4 2.8 27.2 26.2">${markPaths.join('')}</svg>`
const fox = (name, x, y, width, kind = '', turn = 0) => {
  const s = width / 32.4
  return `<g class="fox ${kind}" transform="translate(${x} ${y}) rotate(${turn}) scale(${s}) translate(-20 -19.3)">
    <path class="head" d="${head}"/>${kind === 'ghost' ? '' : faces[name]}</g>`
}

const css = `
  @font-face { font-family: Manrope; font-weight: 200 800; src: url(${font}) format('woff2-variations'); }
  :root { --bg: #131316; --edge: #3b3b42; --text: #f4f0eb; --soft: #b8b2ac; --accent: #ffa264; --accent-hi: #ffb685; --on-accent: #2c1406; --sky: #8ecbea; }
  * { box-sizing: border-box; margin: 0; }
  body { background: transparent; font-family: Manrope; color: var(--text); -webkit-font-smoothing: antialiased; }
  .art { position: relative; overflow: hidden; background: var(--bg); }
  .art > * { position: absolute; }
  .mark { display: block; }
  .fox { fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; color: var(--text); }
  .fox .head { fill: #202024; }
  .fox .ink { fill: currentColor; stroke: none; }
  .fox .cheek { fill: var(--accent); stroke: none; }
  .fox.live { color: var(--on-accent); }
  .fox.live .head { fill: var(--accent); stroke: var(--accent); }
  .fox.ghost .head { fill: var(--accent); stroke: var(--accent); }
`

// Raw tracking on the left, eased motion on the right: what the studio does to a signal.
const raw = Array.from({ length: 66 }, (_, i) => {
  const x = i * 10
  const calm = 1 - i / 65
  const y = 306 + calm * (Math.sin(i * 2.1) * 9 + Math.sin(i * 0.83) * 8 + Math.sin(i * 4.7) * 5)
  return `${x} ${y.toFixed(1)}`
}).join('L')

const banner = `<div class="art" style="width:1600px;height:345px;border-radius:28px">
  <svg width="1600" height="345" viewBox="0 0 1600 345">
    <defs>
      <radialGradient id="glow"><stop stop-color="#ffa264" stop-opacity=".34"/><stop offset=".5" stop-color="#ffa264" stop-opacity=".1"/><stop offset="1" stop-color="#ffa264" stop-opacity="0"/></radialGradient>
      <linearGradient id="signal" gradientUnits="userSpaceOnUse" x1="0" x2="1400" y1="0" y2="0"><stop stop-color="#8ecbea" stop-opacity="0"/><stop offset=".12" stop-color="#8ecbea"/><stop offset=".45" stop-color="#8ecbea"/><stop offset=".72" stop-color="#ffa264"/><stop offset="1" stop-color="#ffb685"/></linearGradient>
    </defs>
    <ellipse cx="1410" cy="160" rx="390" ry="300" fill="url(#glow)"/>
    <path d="M${raw}C850 306 950 300 1046 250S1190 196 1236 182 1330 160 1410 160 1540 176 1600 196" fill="none" stroke="url(#signal)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    <g opacity=".12">${fox('', 1296, 173, 184, 'ghost', -4)}</g>
    <g opacity=".22">${fox('', 1350, 168, 210, 'ghost', 0)}</g>
    ${fox('neutral', 1046, 243, 88, '', -10)}
    ${fox('happy', 1186, 193, 134, '', -9)}
    ${fox('wink', 1410, 166, 236, 'live', 5)}
  </svg>
  <div style="left:64px;top:56px">${mark(162)}</div>
  <div style="left:254px;top:36px;font-size:134px;line-height:1;font-weight:750;letter-spacing:-.05em">AyatRender</div>
  <div style="left:263px;top:196px;font-size:42px;line-height:1;font-weight:550;letter-spacing:-.02em;color:var(--soft)">Real-time 2D avatar studio</div>
</div>`

// The stage edge follows the slope of the mark's right side (10.4 across, 20.2 down).
const social = `<div class="art" style="width:1280px;height:640px">
  <div style="inset:0;clip-path:polygon(500px 0,1280px 0,1280px 640px,829px 640px)">
    <img src="${night}" style="position:absolute;height:940px;right:-60px;top:-230px">
  </div>
  <svg width="1280" height="640" viewBox="0 0 1280 640"><path d="M500 0 829 640" stroke="#ffa264" stroke-width="6"/></svg>
  <img src="${kiko}" style="width:640px;left:668px;top:28px">
  <div style="left:64px;top:64px">${mark(92)}</div>
  <div style="left:60px;top:216px;font-size:98px;line-height:1;font-weight:750;letter-spacing:-.05em">AyatRender</div>
  <div style="left:64px;top:346px;font-size:38px;line-height:1.25;font-weight:550;letter-spacing:-.02em;color:var(--soft)">Real-time 2D<br>avatar studio</div>
  <svg style="left:64px;top:506px" width="420" height="80" viewBox="0 0 420 80">${['wink', 'happy', 'surprise', 'blush'].map((name, i) => fox(name, 36 + i * 100, 40, 70, i ? '' : 'live')).join('')}</svg>
</div>`

const iconArt = `<div style="width:512px;height:512px">${icon.replace('<svg ', '<svg width="512" height="512" style="display:block" ')}</div>`

await mkdir(out, { recursive: true })
const browser = await chromium.launch()
try {
  for (const [name, width, height, html] of [
    ['banner', 1600, 345, banner],
    ['social', 1280, 640, social],
    ['icon', 512, 512, iconArt],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    await page.setContent(`<!doctype html><style>${css}</style>${html}`)
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.images].map(img => img.decode()))
    })
    const path = new URL(`${name}.png`, out).pathname
    await page.screenshot({ path, omitBackground: true })
    await page.close()
    console.log(name, `${width}x${height}`, `${Math.round((await stat(path)).size / 1024)} KB`)
  }
} finally {
  await browser.close()
}
