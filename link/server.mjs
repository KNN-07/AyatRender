import { createLink } from './relay.mjs'

const usbOnly = process.argv.includes('--usb-only')
const link = createLink({usbOnly})
link.server.on('error', error => {
  console.error(`AyatLink could not listen on TCP 8123 (${error.code}).`)
  process.exitCode = 1
  link.close()
})
link.server.listen(8123, usbOnly?'127.0.0.1':'0.0.0.0', () => {
  if(usbOnly){
    console.log('AyatLink USB • Local studio only. Open Face Lab and enable Phone link, then tap Start in AyatLink.')
    return
  }
  const { hosts, code } = link.status()
  console.log('AyatLink • Trusted private LAN only. Pairing and face data travel in cleartext.')
  console.log('Studio    ws://127.0.0.1:8123/studio')
  for (const host of hosts) console.log(`Phone     ws://${host}:8123/phone`)
  if (!hosts.length) console.warn('No private IPv4 address found. USB tracking is still available.')
  console.log(`Pair code ${code}`)
})
