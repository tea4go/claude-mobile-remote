import { Toast, unstableSetRender } from 'antd-mobile'
import { createRoot } from 'react-dom/client'

unstableSetRender((node, container) => {
  const root = createRoot(container)
  root.render(node)
  return async () => { root.unmount() }
})

export { Toast }
