import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { Attachment, DomainEvent } from '../protocol/types'

export interface ExperiencePort {
  pickAttachments?(options: { source: 'photo' | 'file'; limit: number }): Promise<{ files: Attachment[] }>
  deviceName?(): Promise<{ name: string }>
  readPasteboard?(): Promise<{ text: string }>
  copyText?(options: { text: string }): Promise<void>
  selectionFeedback?(): Promise<void>
  copyDebugLog?(options: { text: string }): Promise<void>
  exportDebugLog?(options: { text: string }): Promise<{ completed?: boolean; opened?: boolean }>
  syncPushSessions?(options: { sessions: { sessionId: string; pairToken: string; expiresAt: string }[]; viewedSession: string }): Promise<void>
  recognize(): Promise<{ text: string; cancelled?: boolean }>
  stopSpeech(): Promise<void>
  cancelSpeech(): Promise<void>
  notificationStatus(): Promise<{ enabled: boolean; available?: boolean; remoteConfigured?: boolean; remoteEnabled?: boolean; remoteReady?: boolean; vendorConfigured?: boolean; pushError?: string }>
  setNotifications(options: { enabled: boolean }): Promise<{ enabled: boolean }>
  notify(options: { sessionId: string; seq: number; kind: ReminderKind }): Promise<void>
  clearNotifications(options: { sessionId: string }): Promise<void>
  systemFontSize?(): Promise<{ size: number; category?: string }>
  addListener(event: 'notificationOpened', callback: (value: { sessionId: string }) => void): Promise<PluginListenerHandle>
}
export type ReminderKind = 'approval' | 'question' | 'completed' | 'failed' | 'stopped'
interface SpeechEvents {
  addListener(event: 'speechPartial', callback: (value: { text: string }) => void): Promise<PluginListenerHandle>
}
export interface SystemFontEvents {
  addListener(event: 'systemFontSizeChanged', callback: (value: { size: number; category?: string }) => void): Promise<PluginListenerHandle>
}
const plugin = registerPlugin<ExperiencePort & SpeechEvents & SystemFontEvents>('SessionExperience')
export const nativeExperience = ['ios', 'android'].includes(Capacitor.getPlatform()) ? plugin : null

export function reminderKind(event: DomainEvent): ReminderKind | null {
  if (event.kind === 'action_required') return event.pendingAction?.kind === 'tool_approval' ? 'approval' : 'question'
  if (event.kind === 'turn_completed') return event.turnStatus === 'cancelled' ? null : 'completed'
  if (event.kind === 'turn_failed' || event.kind === 'session_failed') return 'failed'
  if (event.kind === 'session_stopped') return 'stopped'
  return null
}

// 每次连接的 Snapshot 建立水位；重连与重复 seq 均不补发提醒。
export class ReminderPolicy {
  private watermarks = new Map<string, number>()
  snapshot(sessionId: string, seq: number): void {
    this.watermarks.set(sessionId, Math.max(seq, this.watermarks.get(sessionId) ?? 0))
  }
  event(event: DomainEvent, viewedSession: string | null): ReminderKind | null {
    const previous = this.watermarks.get(event.sessionId) ?? 0
    if (event.seq <= previous) return null
    this.watermarks.set(event.sessionId, event.seq)
    return event.sessionId === viewedSession ? null : reminderKind(event)
  }
  remove(sessionId: string): void { this.watermarks.delete(sessionId) }
}
