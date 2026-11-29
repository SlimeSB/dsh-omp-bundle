// Tab 在 Lexical 之前被接管并只改写字，因为 pick 通道不区分 Tab 与点击、裸命令一点就执行；高亮行只能从菜单 DOM 读。
import { useEffect } from 'react'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'

type DockProps = PropsRuntime<'conversation.input.dock'>

/** Any highlighted slash row; the '/' token below keeps this off the '@' sources. */
const HIGHLIGHTED_ROW = '[id^="dsh-slash-option-"][aria-selected="true"]'

/** The typed slash token ending at the caret, without a leading space. */
const TOKEN_AT_CARET = /(?:^|\s)\/[^\s/]*$/

/** The alias span carries the catalog name whenever the name span shows a localized title. */
function catalogName(row: Element, typed: string): string | undefined {
  const alias = row.querySelector('[class*="itemAlias"]')?.textContent?.trim()
  if (alias !== undefined && alias !== '') return alias
  const name = row.querySelector('[class*="itemName"]')?.textContent?.trim()
  if (name === undefined || name === '') return undefined
  // A title that only differs from the name by case (`Plan` for `/plan`) is the one span with no alias.
  return typed === typed.toLowerCase() ? name.toLowerCase() : name
}

function TabComplete({ inputActions, session }: DockProps) {
  const sessionId = session.sessionId
  useEffect(() => {
    const complete = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey
        || event.isComposing || event.repeat || event.defaultPrevented) return
      const focused = event.target
      if (!(focused instanceof HTMLElement) || !focused.isContentEditable) return
      // The menu may be portaled, so the row stays document-wide; the session anchor keeps another composer's Tab out.
      const host = focused.closest('[data-conversation-session]')
      if (host === null || host.getAttribute('data-conversation-session') !== String(sessionId)) return
      const row = document.querySelector(HIGHLIGHTED_ROW)
      if (row === null || row.querySelector('kbd') !== null) return
      const selection = window.getSelection()
      const node = selection?.focusNode
      if (selection === null || !selection.isCollapsed || node?.nodeType !== Node.TEXT_NODE) return
      const token = TOKEN_AT_CARET.exec((node.textContent ?? '').slice(0, selection.focusOffset))?.[0].trimStart()
      if (token === undefined) return
      const name = catalogName(row, token.slice(1))
      if (name === undefined) return
      // A fuzzy query (`/cmp`) must land on the row the user sees, so the whole token is replaced.
      event.preventDefault()
      event.stopImmediatePropagation()
      const span = inputActions.captureInsertion()
      inputActions.insertText(`/${name} `, {
        start: span.start - token.length,
        end: span.end,
        draftRev: span.draftRev,
      })
    }
    document.addEventListener('keydown', complete, true)
    return () => { document.removeEventListener('keydown', complete, true) }
  }, [inputActions, sessionId])
  return null
}

export const inject = ['slots']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'omp-tab-complete',
    order: 90,
  }, TabComplete)), 'omp-tab-complete: dock')
}
