import { webSocket } from '@kit.NetworkKit'
import { PCRequests } from '../protocol/pcRequests'
import { remainingTimeout } from '../protocol/networkTimeout'

export interface PCSocketRequest {
  type: string
  version: number
  requestId: string
}

interface PCSocketReply {
  version: number
  requestId: string
  error?: string
}

export class PCSocketRequests {
  readonly pending: PCRequests = new PCRequests()
  private sequence: number = 0

  accept(raw: string): PCSocketReply | null {
    const reply = JSON.parse(raw) as PCSocketReply
    if (reply.version !== 1) return null
    this.pending.finish(reply.requestId, raw, reply.error)
    return reply
  }

  send(socket: webSocket.WebSocket | null, request: PCSocketRequest, deadline: number, maxMs: number): Promise<string> {
    if (!socket) return Promise.reject(new Error('电脑未连接'))
    request.requestId = request.type + '-' + Date.now() + '-' + (++this.sequence)
    const pending = this.pending.wait(request.requestId, remainingTimeout(deadline, maxMs))
    const failed = (): void => this.pending.finish(request.requestId, '', '电脑请求失败')
    try { socket.send(JSON.stringify(request)).then((sent: boolean) => { if (!sent) failed() }).catch(failed) }
    catch (_) { failed() }
    return pending
  }

  disconnect(): void { this.pending.disconnect() }
}
