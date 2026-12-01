import { useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import css from './panel.module.css'

export interface RewindToastInjected {
  open: (sessionId: SessionId) => void
}

export type RewindToastProps = PropsRuntime<'shell.overlay'> & PropsLocale<'ompTree'> & InjectFace<RewindToastInjected>

interface Notice {
  readonly seq: number
  readonly sessionId: SessionId
  readonly dropped: number
}

let notice: Notice | null = null
let noticeSeq = 0
let noticeTimer: number | undefined
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

/** Show the post-fork Undo affordance for a few seconds. */
export function showRewindToast(sessionId: SessionId, dropped: number): void {
  noticeSeq += 1
  const seq = noticeSeq
  notice = { seq, sessionId, dropped }
  clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => {
    if (notice?.seq !== seq) return
    notice = null
    noticeTimer = undefined
    emit()
  }, 8000)
  emit()
}

function dismissRewindToast(): void {
  if (notice === null) return
  notice = null
  clearTimeout(noticeTimer)
  noticeTimer = undefined
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function snapshot(): Notice | null {
  return notice
}

/** The global post-fork toast; Undo returns to the session the fork came from. */
export function RewindToast(props: RewindToastProps): ReactElement | null {
  const current = useSyncExternalStore(subscribe, snapshot, snapshot)
  if (current === null) return null
  return (
    <div className={css.rewindToast} role="status">
      <span>{current.dropped === 0
        ? props.t('rewound')
        : current.dropped === 1
          ? props.t('rewoundTurn')
          : props.t('rewoundTurns', { count: current.dropped })}</span>
      <button
        type="button"
        className={css.rewindToastButton}
        onClick={() => {
          props.open(current.sessionId)
          dismissRewindToast()
        }}
      >
        {props.t('undo')}
      </button>
      <button type="button" className={css.rewindToastButton} onClick={dismissRewindToast}>
        {props.t('jumpCancel')}
      </button>
    </div>
  )
}
