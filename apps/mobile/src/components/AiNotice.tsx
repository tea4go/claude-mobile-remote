import './AiNotice.css'

export default function AiNotice({ execution = false }: { execution?: boolean }) {
  return <div className={`ai-notice${execution ? ' ai-notice--execution' : ''}`}>
    <span className="ai-notice__tag">{execution
      ? '含AI生成内容，工具结果来自电脑执行'
      : '内容均由AI生成，仅供参考'}</span>
  </div>
}
