import { type IncomingMessage, type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'


/** One request the fake server received. */
export interface ReceivedRequest {
    method: string
    url: string
    headers: IncomingMessage['headers']
    body: string
}


/** A running fake server: its address, what it received, and how to stop it. */
export interface FakeServer {
    url: string
    received: ReceivedRequest[]
    close(): Promise<void>
}


/** Starts a local HTTP server on a free port that answers by the handler. */
export async function startFakeServer(handler: (request: ReceivedRequest, response: ServerResponse) => void): Promise<FakeServer> {
    const received: ReceivedRequest[] = []
    const server = createServer(async (incoming, response) => {
        const chunks: Buffer[] = []
        for await (const chunk of incoming) {
            chunks.push(chunk as Buffer)
        }
        const request = { method: incoming.method ?? '', url: incoming.url ?? '', headers: incoming.headers, body: Buffer.concat(chunks).toString() }
        received.push(request)
        handler(request, response)
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    return {
        url: `http://127.0.0.1:${port}`,
        received,
        close: () => new Promise(resolve => server.close(() => resolve()))
    }
}
