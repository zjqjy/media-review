import { useContext } from 'react'
import { Handle, Position } from '@xyflow/react'
import { CanvasContext } from './context.js'

// 不分端口类型：loose 模式下左右把手都能起连线。
function Ports() {
  return (
    <>
      <Handle type="source" position={Position.Left} />
      <Handle type="source" position={Position.Right} />
    </>
  )
}

export function ShotNode({ data }) {
  const canvas = useContext(CanvasContext)
  const row = canvas?.rowsByNo?.[data.rxx] ?? null
  const card = canvas?.cards?.[data.rxx] ?? null
  return (
    <div className="node-card shot-node">
      <div className="node-head">
        <span className={`status-dot ${card === null ? 'no-card' : 'has-card'}`} />
        <span className="shot-no">{row?.no ?? data.rxx}</span>
        <span className="shot-section">{row?.section || '镜头'}</span>
        <span className="head-meta">{card === null ? '未设计' : `v${card.rev}`}</span>
      </div>
      <div className="voice-strip">
        <span className="layer-tag">口播</span>
        <span className="voice-text">{row?.voice || '（无口播原文）'}</span>
      </div>
      <div className="design-block">
        <span className="layer-tag">脚本卡</span>
        {card === null
          ? <div className="design-empty">未设计</div>
          : <div className="design-text">{card.design}</div>}
      </div>
      <Ports />
    </div>
  )
}

export function AiNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  return (
    <div className="node-card ai-node">
      <div className="node-head">
        <span className="ai-title">◆ AI 处理器</span>
        <span className="head-meta">输入按连线顺序</span>
      </div>
      <textarea
        className="ai-instruction nodrag nowheel"
        value={data.instruction ?? ''}
        placeholder="写一句话要求，M4 起可一键处理"
        onChange={event => canvas?.onInstruction?.(id, event.target.value)}
        onBlur={() => canvas?.onInstructionFlush?.(id)}
      />
      <div className="node-foot">
        <span className="ai-model">glm-5.4</span>
        <button type="button" className="ai-run" disabled title="M4 接入多输入处理">» 处理</button>
      </div>
      <Ports />
    </div>
  )
}

export function DeliverableNode({ data }) {
  const rxx = typeof data?.rxx === 'string' && data.rxx !== '' ? data.rxx : ''
  return (
    <div className="node-card deliverable-node">
      <div className="node-head">
        <span className="dl-title">{rxx === '' ? '成品段' : `${rxx} · 成品段`}</span>
        <span className="head-meta approved">v1 · approved</span>
      </div>
      <div className="dl-body">» 待接入 AI 产出</div>
      <Ports />
    </div>
  )
}

export function UnknownNode({ data }) {
  return (
    <div className="node-card unknown-node">
      <div className="node-head">
        <span className="unknown-label">{data.label}</span>
        <span className="head-meta">{data.kind}</span>
      </div>
      <Ports />
    </div>
  )
}
