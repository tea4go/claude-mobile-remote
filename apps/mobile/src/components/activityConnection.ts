import { createContext } from 'react'

// 让已打开的步骤抽屉及子工具随会话连接变化，不改写历史记录。
export const ActivityConnected = createContext(true)
