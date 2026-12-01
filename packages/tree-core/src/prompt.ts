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

/** Turn-prefix instruction for a split turn: the retained tail starts mid-turn (OMP prompt). */
export const TURN_PREFIX_INSTRUCTION = [
  'Turn prefix too large; recent-work suffix retained.',
  '',
  'MUST summarize prefix for retained suffix:',
  '',
  '## Original Request',
  '',
  '[What did the user ask for in this turn?]',
  '',
  '## Early Progress',
  '- [Key decisions and work done in the prefix]',
  '',
  '## Context for Suffix',
  '- [Information needed to understand the retained recent work]',
  '',
  'MUST output only the structured summary; NEVER extra text.',
  '',
  'MUST concise. MUST preserve exact file paths, function names, error messages, relevant tool outputs, and command results if present. MUST focus on information needed to understand the retained suffix.',
].join('\n')

/** Incremental compaction instruction: a prior checkpoint rides in `<previous-summary>`. */
export const UPDATE_COMPACTION_INSTRUCTION = [
  'Update existing handoff summary in <previous-summary> tags from new messages above for another LLM to resume.',
  '',
  'MUST:',
  '- preserve all previous-summary information; add new progress, decisions, context.',
  '- Progress: move completed "In Progress" items to "Done".',
  '- update "Next Steps" for completed work.',
  '- preserve exact file paths, function names, error messages.',
  '- MAY remove irrelevant content.',
  '- If new messages end with an unanswered user question/request: add it to Critical Context; replace any previous pending question if answered.',
  '- output only the structured summary; NEVER extra text.',
  '- keep sections concise.',
  '- preserve relevant tool outputs/command results.',
  '- include mentioned repository state changes (branch, uncommitted changes).',
  '',
  'Format (omit inapplicable sections):',
  '',
  '## Goal',
  '[Preserve existing goals; add new ones if task expanded]',
  '',
  '## Constraints & Preferences',
  '- [Preserve existing; add new ones discovered]',
  '',
  '## Progress',
  '',
  '### Done',
  '- [x] [Include previously done and newly completed items]',
  '',
  '### In Progress',
  '- [ ] [Current work—update based on progress]',
  '',
  '### Blocked',
  '- [Current blockers—remove if resolved]',
  '',
  '## Key Decisions',
  '- **[Decision]**: [Brief rationale] (preserve all previous, add new)',
  '',
  '## Next Steps',
  '1. [Update based on current state]',
  '',
  '## Critical Context',
  '- [Preserve important context; add new if needed]',
  '',
  '## Additional Notes',
  '[Other important info not fitting above]',
].join('\n')

/** Display-only summary instructions: one PR-style description of the compacted span. */
export const SHORT_SUMMARY_INSTRUCTION = [
  'Summarize conversation changes as a pull request description.',
  'MUST 2–3 sentences; first person (`I added…`, `I fixed…`); describe changes, not process.',
  'NEVER mention tests, builds, or other validation steps; explain user request; ask questions.',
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
