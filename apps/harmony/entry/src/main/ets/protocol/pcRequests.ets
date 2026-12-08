interface PendingReply {
  timer: number
  resolve: (raw: string) => void
  reject: (reason: Error) => void
}

export class PCRequests {
  private pending = new Map<string, PendingReply>()

  wait(id: string, timeout: number): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => this.finish(id, '', '电脑请求超时'), timeout)
      this.pending.set(id, { timer, resolve, reject })
    })
  }
  finish(id: string, raw: string, error: string = ''): void {
    const wait = this.pending.get(id)
    if (!wait) return
    this.pending.delete(id)
    clearTimeout(wait.timer)
    if (error) wait.reject(new Error(error))
    else wait.resolve(raw)
  }
  disconnect(): void {
    this.pending.forEach((wait: PendingReply) => {
      clearTimeout(wait.timer)
      wait.reject(new Error('电脑连接已断开'))
    })
    this.pending.clear()
  }
}
