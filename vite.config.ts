import { defineConfig } from 'vite'
// @ts-expect-error plain JS, shared with `node server/rooms.mjs`
import { createRooms } from './server/rooms.mjs'

// Invite codes for online 1v1 work on the dev and preview servers with nothing else running.
const rooms = () => {
  const handle = createRooms()
  const use = (server: { middlewares: { use(f: (req: unknown, res: unknown, next: () => void) => void): void } }) => { server.middlewares.use((req, res, next) => { if (!handle(req, res)) next() }) }
  return { name: 'flowstate-rooms', configureServer: use, configurePreviewServer: use }
}

export default defineConfig({
  plugins: [rooms()],
  server: {
    allowedHosts: ['.trycloudflare.com'],
  },
  preview: {
    allowedHosts: ['.trycloudflare.com'],
  },
})
