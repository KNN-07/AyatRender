import { createRelay } from './relay.mjs'

const server = createRelay(process.env.AYAT_STUDIO_ORIGINS)
server.on('error', error => {
  console.error('Could not start the AyatRender bridge:', error.message)
  process.exitCode = 1
})
server.listen(8001, '127.0.0.1', () => {
  console.log('AyatRender plugin API listening on ws://127.0.0.1:8001. Enable API in the studio to connect.')
})
