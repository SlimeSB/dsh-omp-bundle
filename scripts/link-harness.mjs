// 类型检查读 harness 构建产物，链接让 tsc 按 Node 规则解析 @deepseek-ai/*。
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const harness = join(root, '..', 'deepseek-harness')
const target = join(root, 'node_modules', '@deepseek-ai')
const packages = {
  cordis: 'vendor/cordis',
  'dsh-agent': 'packages/core/agent',
  'dsh-attachment': 'packages/attachment/attachment',
  'dsh-client-ui-tool': 'packages/client/ui-tool',
  'dsh-user-questions': 'packages/interaction/user-questions',
  'dsh-api-gateway': 'packages/api/gateway',
  'dsh-brand': 'packages/util/brand',
  'dsh-api-remotes': 'packages/api/remotes',
  'dsh-client-locale': 'packages/client/locale',
  'dsh-client-ui-conversation': 'packages/client/ui-conversation',
  'dsh-client-ui-renderer': 'packages/client/ui-renderer',
  'dsh-client-ui-sidebar-right': 'packages/client/ui-sidebar-right',
  'dsh-client-ui-workspace': 'packages/client/ui-workspace',
  'dsh-client-ui-slots': 'packages/client/ui-slots',
  'dsh-compaction': 'packages/compaction/compaction',
  'dsh-commands': 'packages/interaction/commands',
  'dsh-tools': 'packages/core/tools',
  'dsh-token-meter': 'packages/llm/token-meter',
  schemastery: 'vendor/schemastery',
  'dsh-client-ui-commands': 'packages/client/ui-commands',
  'dsh-client-ui-input-trigger': 'packages/client/ui-input-trigger',
  'dsh-client-ui-primitives': 'packages/client/ui-primitives',
  'dsh-client-store': 'packages/client/store',
  'dsh-llm': 'packages/llm/llm',
  'dsh-session': 'packages/core/session',
  'dsh-session-projection': 'packages/session/session-projection',
  'dsh-typert-protocol': 'packages/typert/protocol',
  'dsh-util-values': 'packages/util/values',
}

mkdirSync(target, { recursive: true })
for (const [name, dir] of Object.entries(packages)) {
  const source = join(harness, dir)
  const declared = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')).name
  if (declared !== `@deepseek-ai/${name}`) throw new Error(`${dir} declares ${declared}, expected @deepseek-ai/${name}`)
  const link = join(target, name)
  if (!existsSync(link)) symlinkSync(source, link, 'junction')
}
