import { useEffect, useRef, useState } from 'react'
import { nativeExperience, type ExperiencePort } from './experience'

export function useSpeechDraft(port: ExperiencePort | null, enabled: boolean, append: (text: string) => void) {
  const [partial, setPartial] = useState('')
  const [recording, setRecording] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const generation = useRef(0)
  const active = useRef(false)
  const stopping = useRef(false)
  const appendRef = useRef(append)
  useEffect(() => { appendRef.current = append }, [append])

  useEffect(() => {
    if (!enabled && active.current) {
      generation.current += 1
      active.current = false
      stopping.current = false
      setRecording(false)
      setFinishing(false)
      setError(null)
      void port?.cancelSpeech().catch(() => undefined)
    }
  }, [enabled, port])
  useEffect(() => () => {
    generation.current += 1
    if (active.current) void port?.cancelSpeech().catch(() => undefined)
    active.current = false
    stopping.current = false
  }, [port])

  useEffect(() => {
    if (!port || port !== nativeExperience || !port.addListener) return
    let disposed = false
    const listener = nativeExperience.addListener('speechPartial', ({ text }) => {
      if (!disposed && active.current) setPartial(text)
    })
    return () => {
      disposed = true
      void listener?.then(handle => handle.remove()).catch(() => undefined)
    }
  }, [port])

  const toggle = async (stopOnly = false) => {
    if (stopOnly && !active.current) return
    if (port === null || !enabled) return
    if (active.current) {
      if (stopping.current) return
      const current = generation.current
      stopping.current = true
      setFinishing(true)
      try { await port.stopSpeech() } catch {
        if (generation.current === current && active.current) {
          stopping.current = false
          setFinishing(false)
          setError('无法停止语音，请重试')
        }
      }
      return
    }
    const current = ++generation.current
    active.current = true
    stopping.current = false
    setPartial('')
    setRecording(true)
    setFinishing(false)
    setError(null)
    try {
      const result = await port.recognize()
      if (generation.current !== current) return
      if (result.cancelled) return
      if (result.text.trim() !== '') appendRef.current(result.text)
      else setError('未识别到文字，请重试')
    } catch {
      if (generation.current === current) setError('语音不可用，请检查系统麦克风、语音识别权限及网络后重试')
    } finally {
      if (generation.current === current) {
        active.current = false
        stopping.current = false
        setRecording(false)
        setFinishing(false)
      }
    }
  }
  return { partial: recording ? partial : '', recording, finishing, error, toggle, clearError: () => setError(null) }
}
