import type { SessionId } from '@deepseek-ai/dsh-session/types'

export interface JumpResult {
  readonly draft: string | null
  readonly images: readonly unknown[]
}

type Jump = (sessionId: SessionId, node: number, summarize: boolean) => Promise<JumpResult>
type Label = (sessionId: SessionId, node: number, label: string) => Promise<void>
type Cancel = (sessionId: SessionId, node: number) => Promise<void>

let jump: Jump | undefined
let label: Label | undefined
let cancel: Cancel | undefined

/** Bind the mounted plugin's tree actions; the panel calls them without importing the remote stack. */
export function setJump(next: Jump | undefined): void {
  jump = next
}

export function setLabel(next: Label | undefined): void {
  label = next
}

export function setCancel(next: Cancel | undefined): void {
  cancel = next
}

export async function jumpTo(sessionId: SessionId, node: number, summarize: boolean): Promise<JumpResult> {
  if (jump === undefined) throw new Error('session tree is not mounted')
  return jump(sessionId, node, summarize)
}

export async function labelNode(sessionId: SessionId, node: number, text: string): Promise<void> {
  if (label === undefined) throw new Error('session tree is not mounted')
  await label(sessionId, node, text)
}

export async function cancelCompaction(sessionId: SessionId, node: number): Promise<void> {
  if (cancel === undefined) throw new Error('session tree is not mounted')
  await cancel(sessionId, node)
}
