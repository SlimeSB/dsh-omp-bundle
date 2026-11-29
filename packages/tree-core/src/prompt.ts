import type { ContentBlock } from '@deepseek-ai/dsh-llm'

const OPEN_TAG = '<compacted-summary>'
const CLOSE_TAG = '</compacted-summary>'

/** The instruction rides as the final user message so the conversation prefix stays cacheable. */
export const COMPACTION_INSTRUCTION = [
  'You are now acting as a compaction engine for this AI coding assistant. Condense the conversation ABOVE into a structured checkpoint that lets another model resume the work with no loss of essential context.',
  '',
  'Output EXACTLY the Markdown structure below: keep every section, in order. Write "(none)" for an empty section — never drop a section.',
  '',
  '## Goal',
  '- [the user goals; list each distinct task]',
  '',
  '## Constraints & Preferences',
  '- [requirements, conventions, and corrections the user stated]',
  '',
  '## Progress',
  '### Done',
  '- [completed work]',
  '### In Progress',
  '- [work underway at this checkpoint]',
  '### Blocked',
  '- [what is blocked and why]',
  '',
  '## Key Decisions',
  '- [decision: rationale]',
  '',
  '## Next Steps',
  '1. [ordered next actions]',
  '',
  '## Critical Context',
  '- [paths, identifiers, error strings, numeric values, open questions]',
  '',
  '## Additional Notes',
  '- [anything else that must survive]',
  '',
  'Rules:',
  '- If the conversation ends with an unanswered question or a request awaiting the user, preserve that exact request.',
  '- Preserve exact file paths, commands, error strings, identifiers, and numbers.',
  '- Do NOT mention this summarization request.',
  `- If the conversation already contains a ${OPEN_TAG} block, treat it as a PRIOR checkpoint: keep still-true facts, drop stale ones, merge newer information into one summary.`,
  '- Output only the checkpoint text; call no tools.',
].join('\n')

/** Turn-prefix instruction for a split turn: the retained tail starts mid-turn. */
export const TURN_PREFIX_INSTRUCTION = [
  'Condense ONLY the partial turn above into a few terse bullets so another model can continue it.',
  'Preserve exact file paths, commands, error strings, identifiers, and numbers. Output only the bullets.',
].join('\n')

const CHECKPOINT_PREAMBLE =
  'This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.'

/** Wrap summary text in the durable checkpoint framing the client pairs with `compaction/summary`. */
export function frameSummary(summary: readonly ContentBlock[]): ContentBlock[] {
  return [
    { type: 'text', text: `${CHECKPOINT_PREAMBLE}\n\n${OPEN_TAG}` },
    ...summary,
    { type: 'text', text: CLOSE_TAG },
  ]
}
