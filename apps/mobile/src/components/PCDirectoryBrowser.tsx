import { networkToast, isMobilePlatform, networkReason } from '../protocol/networkBudget'
import { useEffect, useState } from 'react'
import { Button, List, SpinLoading, Toast } from 'antd-mobile'
import type { PCRemoteConnection } from '../protocol/pcRemote'
import './PCDirectoryBrowser.css'

interface DirectoryListing {
  currentPath: string
  parentPath: string
  entries: { name: string; path: string }[]
}

export default function PCDirectoryBrowser({ connection, onSelect }: {
  connection?: PCRemoteConnection
  onSelect(path: string): void
}) {
  const [navigation, setNavigation] = useState<{ path?: string }>({})
  const [result, setResult] = useState<{ navigation: typeof navigation; listing?: DirectoryListing; previousPath?: string }>()
  const [showHidden, setShowHidden] = useState(false)
  const [pathInput, setPathInput] = useState('')
  useEffect(() => {
    if (!connection || result?.navigation === navigation) return
    let active = true
    void connection.request({ type: 'browse_directory', directory: navigation.path }).then(data => {
      if (active) setResult({ navigation, listing: data as DirectoryListing })
    }, cause => {
      if (active && isMobilePlatform()) Toast.show(networkToast('读取目录失败：' + networkReason(cause)))
      if (active) setResult(previous => ({ navigation, listing: previous?.listing, previousPath: previous?.listing?.currentPath ?? previous?.previousPath }))
    })
    return () => { active = false }
  }, [connection, navigation, result])

  const loading = !!connection && result?.navigation !== navigation
  const listing = loading ? undefined : result?.listing
  const entries = listing?.entries.filter(entry => showHidden || !entry.name.startsWith('.')) ?? []
  const open = (path?: string) => {
    if (!connection) { Toast.show('电脑连接已断开'); return }
    setNavigation({ path })
  }
  return <div className="pc-directory-browser">
    <div className="pc-directory-browser__navigation">
      <Button size="small" fill="none" disabled={loading} onClick={() => open()}>电脑主目录</Button>
      <Button size="small" fill="none" disabled={!listing?.parentPath} onClick={() => open(listing?.parentPath)}>上一级</Button>
    </div>
    <form className="pc-directory-browser__navigation" onSubmit={event => {
      event.preventDefault()
      if (pathInput && !loading) open(pathInput)
    }}>
      <input aria-label="电脑绝对路径" placeholder="输入电脑绝对路径" autoCapitalize="none" autoCorrect="off"
        value={pathInput} onChange={event => setPathInput(event.target.value)} />
      <Button type="submit" size="small" disabled={!pathInput || loading}>前往</Button>
    </form>
    <label><input type="checkbox" checked={showHidden} onChange={event => setShowHidden(event.target.checked)} />显示隐藏目录</label>
    {loading && <div className="pc-directory-browser__loading" role="status" aria-label="正在读取电脑目录"><SpinLoading /></div>}
    {!loading && connection && (!listing || result?.previousPath) && <div role="alert">
      无法读取此目录
      <Button size="small" fill="none" onClick={() => open(navigation.path)}>重试</Button>
      {result?.previousPath && !listing && <Button size="small" fill="none" onClick={() => open(result?.previousPath)}>返回原目录</Button>}
    </div>}
    {listing && <>
      <p className="pc-directory-browser__path">{listing.currentPath}</p>
      <div className="pc-directory-browser__entries">
        {entries.length ? <List>{entries.map(entry =>
          <List.Item key={entry.path} onClick={() => open(entry.path)}>{entry.name}</List.Item>,
        )}</List> : <p>没有可显示的子目录。</p>}
      </div>
    </>}
    <div className="project-session-list__add pc-session-list__footer"><Button block color="primary" disabled={!listing} onClick={() => {
      if (!connection) { Toast.show('电脑连接已断开'); return }
      if (result?.previousPath) { Toast.show('请先重新读取目录'); return }
      if (listing) onSelect(listing.currentPath)
    }}>使用这个目录</Button></div>
  </div>
}
