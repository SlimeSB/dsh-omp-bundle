import type { SessionId } from '@deepseek-ai/dsh-session/types'

export interface JumpResult {
  readonly draft: string | null
  readonly images: readonly unknown[]
}

export interface PreviewResult {
  readonly text: string
  readonly kind: string
}

type Jump = (sessionId: SessionId, node: number, summarize: boolean, customInstructions?: string) => Promise<JumpResult>
type Label = (sessionId: SessionId, node: number, label: string) => Promise<void>
type Cancel = (sessionId: SessionId, node: number) => Promise<void>
type Preview = (sessionId: SessionId, node: number) => Promise<PreviewResult>
type CancelMove = (sessionId: SessionId) => Promise<void>
type Images = (sessionId: SessionId, node: number) => Promise<readonly unknown[]>
type Draft = (sessionId: SessionId, node: number) => Promise<string | null>
type Features = (sessionId: SessionId) => Promise<{ branchSummary: boolean }>

let jump: Jump | undefined
let label: Label | undefined
let cancel: Cancel | undefined
let preview: Preview | undefined
let cancelMoveBinding: CancelMove | undefined
let imagesBinding: Images | undefined
let draftBinding: Draft | undefined
let featuresBinding: Features | undefined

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

export function setPreview(next: Preview | undefined): void {
  preview = next
}

export function setCancelMove(next: CancelMove | undefined): void {
  cancelMoveBinding = next
}

export function setImages(next: Images | undefined): void {
  imagesBinding = next
}

export function setDraft(next: Draft | undefined): void {
  draftBinding = next
}

export function setFeatures(next: Features | undefined): void {
  featuresBinding = next
}

export async function jumpTo(sessionId: SessionId, node: number, summarize: boolean, customInstructions?: string): Promise<JumpResult> {
  if (jump === undefined) throw new Error('session tree is not mounted')
  return jump(sessionId, node, summarize, customInstructions)
}

export async function labelNode(sessionId: SessionId, node: number, text: string): Promise<void> {
  if (label === undefined) throw new Error('session tree is not mounted')
  await label(sessionId, node, text)
}

export async function cancelCompaction(sessionId: SessionId, node: number): Promise<void> {
  if (cancel === undefined) throw new Error('session tree is not mounted')
  await cancel(sessionId, node)
}

export async function previewNode(sessionId: SessionId, node: number): Promise<PreviewResult> {
  if (preview === undefined) throw new Error('session tree is not mounted')
  return preview(sessionId, node)
}

export async function cancelMove(sessionId: SessionId): Promise<void> {
  if (cancelMoveBinding === undefined) throw new Error('session tree is not mounted')
  await cancelMoveBinding(sessionId)
}

export async function imagesOf(sessionId: SessionId, node: number): Promise<readonly unknown[]> {
  if (imagesBinding === undefined) throw new Error('session tree is not mounted')
  return imagesBinding(sessionId, node)
}

export async function draftOf(sessionId: SessionId, node: number): Promise<string | null> {
  if (draftBinding === undefined) throw new Error('session tree is not mounted')
  return draftBinding(sessionId, node)
}

export async function featuresOf(sessionId: SessionId): Promise<{ branchSummary: boolean }> {
  if (featuresBinding === undefined) throw new Error('session tree is not mounted')
  return featuresBinding(sessionId)
}
