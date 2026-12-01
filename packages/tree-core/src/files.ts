import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { factsOf } from './tree.ts'

/** Files a branch's tool calls touched, split by how they were touched. */
export interface FileOperations {
  readonly read: readonly string[]
  readonly modified: readonly string[]
}

/** Every file read or modified by tool calls, deduplicated and sorted; `://` targets are not files. */
export function filesOf(events: readonly SessionEvent[]): FileOperations {
  const read = new Set<string>()
  const modified = new Set<string>()
  const collect = (name: unknown, raw: unknown): void => {
    if (typeof name !== 'string' || typeof raw !== 'string') return
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }
    const args = typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : undefined
    if (name === 'apply_patch') {
      const input = args?.['input']
      if (typeof input === 'string') {
        for (const match of input.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gmu)) {
          const path = match[1]?.trim() ?? ''
          if (path !== '' && !path.includes('://')) modified.add(path)
        }
      }
      return
    }
    const path = args?.['file_path'] ?? args?.['path']
    if (typeof path !== 'string' || path === '' || path.includes('://')) return
    if (name === 'read') read.add(path)
    else if (name === 'write' || name === 'edit') modified.add(path)
  }
  for (const event of events) {
    const facts = factsOf(event)
    if (facts.type === 'tool/call') {
      const data = facts.data as Record<string, unknown> | undefined
      collect(data?.['name'], data?.['arguments'])
      continue
    }
    if (facts.type !== 'assistant/message') continue
    const message = (facts.data as { message?: { content?: readonly unknown[] } } | undefined)?.message
    for (const block of message?.content ?? []) {
      const call = block as { type?: unknown, name?: unknown, arguments?: unknown }
      if (call.type !== 'tool-call') continue
      collect(call.name, call.arguments)
    }
  }
  return { read: [...read].sort(), modified: [...modified].sort() }
}

const FILE_LIST_LIMIT = 20

/** The `<files>` context block; empty when nothing was read or written. */
export function filesBlock(files: FileOperations): string {
  const read = new Set(files.read)
  const modified = new Set(files.modified)
  const all = [...read, ...modified].filter((path, index, list) => list.indexOf(path) === index).sort()
  const shown = all.slice(0, FILE_LIST_LIMIT)
  const reads = shown.filter(path => read.has(path) && !modified.has(path))
  const writes = shown.filter(path => modified.has(path) && !read.has(path))
  const both = shown.filter(path => read.has(path) && modified.has(path))
  const lines: string[] = []
  if (reads.length > 0) lines.push(`Read: ${reads.join(', ')}`)
  if (writes.length > 0) lines.push(`Write: ${writes.join(', ')}`)
  if (both.length > 0) lines.push(`RW: ${both.join(', ')}`)
  if (all.length > FILE_LIST_LIMIT) lines.push(`[…${all.length - FILE_LIST_LIMIT} files elided…]`)
  return lines.length === 0 ? '' : `<files>\n${lines.join('\n')}\n</files>`
}

/** Merge two file sets; read and modified union separately, so a later summary stays cumulative. */
export function mergeFiles(left: FileOperations, right: FileOperations): FileOperations {
  const read = new Set([...left.read, ...right.read])
  const modified = new Set([...left.modified, ...right.modified])
  return { read: [...read].sort(), modified: [...modified].sort() }
}

const FILES_BLOCK = /<files>[\s\S]*?<\/files>\s*/g

/** Drop a `<files>` block a model copied from a prior summary; the freshly computed one replaces it. */
export function withoutFilesBlock(blocks: readonly ContentBlock[]): ContentBlock[] {
  return blocks.map(block => block.type === 'text'
    ? { ...block, text: block.text.replace(FILES_BLOCK, '') }
    : block)
}

/** File operations earlier checkpoints inside a span recorded; only checkpoint messages are parsed. */
export function filesFromEvents(events: readonly SessionEvent[]): FileOperations {
  const texts: string[] = []
  for (const event of events) {
    const facts = factsOf(event)
    if (facts.type !== 'user/message') continue
    const data = facts.data as { content?: unknown, source?: { kind?: unknown } } | undefined
    if (data?.source?.kind !== 'compact-checkpoint' || !Array.isArray(data.content)) continue
    for (const block of data.content) {
      const entry = block as { type?: unknown, text?: unknown }
      if (entry.type === 'text' && typeof entry.text === 'string') texts.push(entry.text)
    }
  }
  return filesFromSummary(texts.join('\n'))
}

/** The file operations a previous summary recorded, so a later summary keeps them. */
export function filesFromSummary(summary: string | undefined): FileOperations {
  const read = new Set<string>()
  const modified = new Set<string>()
  for (const match of (summary ?? '').matchAll(FILES_BLOCK)) {
    for (const line of match[0].split('\n')) {
      const colon = line.indexOf(': ')
      if (colon < 0) continue
      const label = line.slice(0, colon)
      for (const path of line.slice(colon + 2).split(', ').filter(entry => entry !== '')) {
        if (label === 'Read') read.add(path)
        else if (label === 'Write') modified.add(path)
        else if (label === 'RW') { read.add(path); modified.add(path) }
      }
    }
  }
  return { read: [...read].sort(), modified: [...modified].sort() }
}
