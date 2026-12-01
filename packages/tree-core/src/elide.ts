import type { ContentBlock, Message, ToolResultMessage } from '@deepseek-ai/dsh-llm'

/** Replace one `[start, end)` span of a text block with a placeholder. */
export interface ElisionRegion {
  readonly block: number
  readonly start: number
  readonly end: number
  readonly replacement: string
}

/** One model-facing reduction written as a plugin record; `tokens` is its estimated saving. */
export type TreeElisionInput =
  | {
    readonly node: number
    readonly kind: 'tool-result'
    readonly replacement: string
    readonly tokens: number
    readonly preview: string
  }
  | {
    readonly node: number
    readonly kind: 'text'
    readonly regions: readonly ElisionRegion[]
    readonly tokens: number
    readonly preview: string
  }

/** A committed elision record, valid only while its log seq is on the live branch. */
export type TreeElision = TreeElisionInput & { readonly seq: number }

const PREVIEW_LIMIT = 160
// Mirrors prompt.ts top-level XML detection: lowercase tags only, conservative by design.
const OPENING_XML = /^<([a-z_-]+)(?:\s+[^>]*)?>$/u
const CLOSING_XML = /^<\/([a-z_-]+)>$/u

/** Sort by start and keep the outermost of any nested span. */
function mergeRanges(ranges: readonly { readonly start: number, readonly end: number }[]): readonly { readonly start: number, readonly end: number }[] {
  if (ranges.length <= 1) return ranges
  const sorted = [...ranges].sort((left, right) => left.start - right.start)
  const kept: { start: number, end: number }[] = []
  let lastEnd = -1
  for (const range of sorted) {
    if (range.start < lastEnd) continue
    kept.push({ start: range.start, end: range.end })
    lastEnd = range.end
  }
  return kept
}

/** Full fenced and top-level XML spans, `[start, end)` in UTF-16 offsets; unterminated blocks yield nothing. */
export function scanTextBlocks(text: string): readonly { readonly start: number, readonly end: number }[] {
  const ranges: { start: number, end: number }[] = []
  let inFence = false
  let fenceStart = -1
  const tagStack: string[] = []
  let xmlStart = -1
  let lineStart = 0
  for (let at = 0; at <= text.length; at += 1) {
    if (at !== text.length && text[at] !== '\n') continue
    const line = text.slice(lineStart, at)
    const lineEnd = at
    const trimmed = line.trimStart()
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      if (!inFence) {
        inFence = true
        fenceStart = lineStart
      } else {
        inFence = false
        ranges.push({ start: fenceStart, end: lineEnd })
        fenceStart = -1
      }
      lineStart = at + 1
      continue
    }
    if (!inFence) {
      if (line.length === trimmed.length && OPENING_XML.test(trimmed)) {
        const tag = OPENING_XML.exec(trimmed)?.[1]
        if (tag !== undefined) {
          if (tagStack.length === 0) xmlStart = lineStart
          tagStack.push(tag)
        }
      } else {
        const tag = CLOSING_XML.exec(trimmed)?.[1]
        if (tag !== undefined && tagStack.length > 0 && tagStack[tagStack.length - 1] === tag) {
          tagStack.pop()
          if (tagStack.length === 0 && xmlStart >= 0) {
            ranges.push({ start: xmlStart, end: lineEnd })
            xmlStart = -1
          }
        }
      }
    }
    lineStart = at + 1
  }
  return mergeRanges(ranges)
}

function elideToolResult(message: ToolResultMessage, replacement: string): Message {
  const first = message.content.findIndex(block => block.type === 'text' && block.text.length > 0)
  if (first < 0) return message
  const content: ContentBlock[] = []
  for (const [index, block] of message.content.entries()) {
    if (block.type !== 'text') content.push(block)
    else if (index === first) content.push({ type: 'text', text: replacement })
  }
  return { ...message, content }
}

function elideText(message: Message, regions: readonly ElisionRegion[]): Message {
  const byBlock = new Map<number, ElisionRegion[]>()
  for (const region of regions) {
    const list = byBlock.get(region.block)
    if (list === undefined) byBlock.set(region.block, [region])
    else list.push(region)
  }
  let changed = false
  const content = message.content.map((block, index) => {
    if (block.type !== 'text') return block
    const list = byBlock.get(index)
    if (list === undefined) return block
    let text = block.text
    for (const region of [...list].sort((left, right) => right.start - left.start)) {
      if (region.start < 0 || region.end > text.length || region.start > region.end) continue
      text = text.slice(0, region.start) + region.replacement + text.slice(region.end)
    }
    if (text === block.text) return block
    changed = true
    return { type: 'text', text } satisfies ContentBlock
  })
  return changed ? { ...message, content } : message
}

/** Reduce one message in place for the model; the durable log and every other reader keep the original. */
export function elideMessage(message: Message, elision: TreeElision): Message {
  if (elision.kind === 'tool-result') {
    return message.role === 'tool' ? elideToolResult(message, elision.replacement) : message
  }
  return elideText(message, elision.regions)
}

/** One-line row text of a reduced message, so the tree shows what the model sees. */
export function previewOfMessage(message: Message): string {
  const text = message.content
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('\n')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, PREVIEW_LIMIT)
  return text === '' ? '(no content)' : text
}
