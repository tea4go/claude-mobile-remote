import home from '../assets/icons/svgs/home.svg'

const mask = `url("${home}") center / contain no-repeat`

export default function HomeButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className="mobile-icon-button" aria-label="返回首页" onClick={onClick}>
    <span aria-hidden="true" style={{ width: '1.1em', height: '1.1em', display: 'inline-block', flexShrink: 0, backgroundColor: 'currentColor', mask, WebkitMask: mask }} />首页
  </button>
}
