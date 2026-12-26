#!/usr/bin/env bash
# Populate an unpacked Electron distribution with the local studio and native sender.
set -euo pipefail
cd "$(dirname "$0")/.."
root=${1:?Expected staging directory}
sender=${2:?Expected video helper}
test -f dist/index.html || { echo 'Run npm run build first.' >&2; exit 1; }
cmp public/engine/Ayatsuri2D-LICENSE.txt dist/engine/Ayatsuri2D-LICENSE.txt
test -f "$root/resources/default_app.asar"
rm "$root/resources/default_app.asar"
app="$root/resources/app"
mkdir -p "$app"/{desktop,bridge,link,native/bin,node_modules}
cp -r dist "$app/"
cp "$sender" "$app/native/bin/"
cp desktop/{main.mjs,preload.cjs,services.mjs,server.mjs,shortcuts.mjs,outputs.mjs,usb.mjs} "$app/desktop/"
cp bridge/relay.mjs "$app/bridge/"
cp link/{relay,protocol,trackers,usb,usbmux}.mjs "$app/link/"
cp -r node_modules/{ws,plist,xmlbuilder} "$app/node_modules/"
mkdir -p "$app/node_modules/@xmldom"
cp -r node_modules/@xmldom/xmldom "$app/node_modules/@xmldom/"
cp --parents link/USB-LICENSES.txt "$root/"
printf '%s\n' '{"name":"ayatrender","productName":"AyatRender","version":"0.1.0","type":"module","main":"desktop/main.mjs"}' > "$app/package.json"
cp -r docs "$root/"
cp -a --parents README.md desktop/README.md ios/README.md bridge/README.md link/README.md \
  native/{README.md,THIRD-PARTY.txt,camera/README.md,spout/README.md,spout/LICENSE-*.txt,ndi/README.md} \
  engine/{README.md,NOTICE} puppet/README.md src/{lab,tracking}/README.md "$root/"
# Archive documentation should link to packaged assets, including on Windows
# where extracting symlinks from a zip is unreliable.
sed -i 's#](public/#](resources/app/dist/#g' "$root"/README.md
sed -i 's#\.\./public/#../resources/app/dist/#g' "$root"/engine/{README.md,NOTICE}
sed -i 's#\.\./\.\./public/#../../resources/app/dist/#g' "$root"/docs/brand/README.md
cp -a --parents ios/AyatLink/Assets.xcassets/AppIcon.appiconset/AppIcon.png "$root/"
mkdir -p release
