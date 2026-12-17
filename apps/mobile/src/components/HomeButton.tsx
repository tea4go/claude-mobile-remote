import home from '../assets/icons/svgs/home.svg'

export default function HomeButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className="mobile-icon-button" aria-label="返回首页" onClick={onClick}>
    <img src={home} alt="" style={{ width: '1.1em', height: '1.1em', display: 'block', flexShrink: 0 }} />首页
  </button>
}
