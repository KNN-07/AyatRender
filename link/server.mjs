import { createLink } from './relay.mjs'

const link = createLink()
link.server.on('error', error => {
  console.error(`AyatLink could not listen on TCP 8123 (${error.code}).`)
  process.exitCode = 1
  link.close()
})
link.server.listen(8123, '0.0.0.0', () => {
  const { hosts, code } = link.status()
  console.log('AyatLink • Trusted private LAN only. Pairing and face data travel in cleartext.')
  console.log('Studio    ws://127.0.0.1:8123/studio')
  for (const host of hosts) console.log(`Phone     ws://${host}:8123/phone`)
  if (!hosts.length) console.warn('No private IPv4 address found. Connect to your LAN.')
  console.log(`Pair code ${code}`)
})
