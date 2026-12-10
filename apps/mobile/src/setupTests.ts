import '@testing-library/jest-dom'
import { beforeEach } from 'vitest'

// antd-mobile 依赖的 ahooks 会安装 IntersectionObserver polyfill，并在模块加载时覆盖全局实现。
// 详情页用它判断顶部哨兵是否进入可视区，这里在每个用例开始前换成可驱动的替身，
// 测试通过 lastIntersectionObserver() 取到实例后手动触发进入/离开。
const registryKey = '__mockIntersectionObservers'
const registry = ((globalThis as Record<string, unknown>)[registryKey] ??= []) as MockIntersectionObserver[]

export class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null
  readonly rootMargin = ''
  readonly scrollMargin = ''
  readonly thresholds: ReadonlyArray<number> = []
  private targets = new Set<Element>()
  private callback: IntersectionObserverCallback

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback
    this.root = options?.root ?? null
    registry.push(this)
  }

  observe(target: Element) { this.targets.add(target) }
  unobserve(target: Element) { this.targets.delete(target) }
  disconnect() { this.targets.clear() }
  takeRecords(): IntersectionObserverEntry[] { return [] }

  trigger(isIntersecting: boolean) {
    const entries = [...this.targets].map(target => ({ target, isIntersecting }) as IntersectionObserverEntry)
    if (entries.length > 0) this.callback(entries, this)
  }
}

export function lastIntersectionObserver(): MockIntersectionObserver | undefined {
  return registry[registry.length - 1]
}

beforeEach(() => {
  registry.length = 0
  globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver
  if (typeof window !== 'undefined') window.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver
})
