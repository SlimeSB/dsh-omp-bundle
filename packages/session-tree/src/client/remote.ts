import { z } from 'zod'
import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol/remote-info'
import type { TypertRemoteCodecSpec, TypertRemoteSpec } from '@deepseek-ai/dsh-typert-protocol/types'

const sessionId: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: '@deepseek-ai/dsh-session/types#SessionId',
  create: () => z.string(),
  jsonSchema: { type: 'string' },
}

const seq: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'number',
  create: () => z.number(),
  jsonSchema: { type: 'number' },
}

const text: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'string',
  create: () => z.string(),
  jsonSchema: { type: 'string' },
}

const settled: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'null',
  create: () => z.null(),
  jsonSchema: { type: 'null' },
}

const flag: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'boolean',
  create: () => z.boolean(),
  jsonSchema: { type: 'boolean' },
}

const moved: TypertRemoteCodecSpec = {
  mode: 'strict',
  typeSymbol: 'omp-session-tree#Moved',
  create: () => z.object({
    draft: z.string().nullable(),
    images: z.array(z.unknown()),
  }),
  jsonSchema: {
    type: 'object',
    properties: {
      draft: { type: ['string', 'null'] },
      images: { type: 'array' },
    },
    required: ['draft', 'images'],
  },
}

const spec: TypertRemoteSpec = {
  package: '@dsh-omp/session-tree',
  methods: {
    'ompSessionTree/move': {
      service: 'ompSessionTree',
      description: 'Move the session-tree leaf to one user-message node.',
      invocation: { kind: 'direct' },
      scope: { context: 'agent', wire: 'agentId' },
      parameters: [
        {
          name: 'agent',
          wire: 'agentId',
          description: 'receiving Agent resolved from the Remote Agent scope.',
          source: 'lookup',
          lookup: 'agent',
          codec: sessionId,
          strictCodec: sessionId,
        },
        {
          name: 'node',
          description: 'tree node the branch continues from.',
          source: 'json',
          codec: seq,
          strictCodec: seq,
        },
        {
          name: 'branchSummary',
          description: 'summarize the abandoned branch before moving.',
          source: 'json',
          codec: flag,
          strictCodec: flag,
        },
      ],
      result: moved,
      sourceLocation: { file: 'packages/session-tree/src/index.ts', line: 80, column: 3 },
    },
    'ompSessionTree/label': {
      service: 'ompSessionTree',
      description: 'Set or clear the tree label of one node.',
      invocation: { kind: 'direct' },
      scope: { context: 'agent', wire: 'agentId' },
      parameters: [
        {
          name: 'agent',
          wire: 'agentId',
          description: 'receiving Agent resolved from the Remote Agent scope.',
          source: 'lookup',
          lookup: 'agent',
          codec: sessionId,
          strictCodec: sessionId,
        },
        {
          name: 'node',
          description: 'tree node that receives the label.',
          source: 'json',
          codec: seq,
          strictCodec: seq,
        },
        {
          name: 'label',
          description: 'label text; an empty string clears it.',
          source: 'json',
          codec: text,
          strictCodec: text,
        },
      ],
      result: settled,
      sourceLocation: { file: 'packages/session-tree/src/index.ts', line: 96, column: 3 },
    },
    'ompSessionTree/cancelCompaction': {
      service: 'ompSessionTree',
      description: 'Cancel one compaction without moving the branch leaf.',
      invocation: { kind: 'direct' },
      scope: { context: 'agent', wire: 'agentId' },
      parameters: [
        {
          name: 'agent',
          wire: 'agentId',
          description: 'receiving Agent resolved from the Remote Agent scope.',
          source: 'lookup',
          lookup: 'agent',
          codec: sessionId,
          strictCodec: sessionId,
        },
        {
          name: 'node',
          description: 'compaction tree node whose shadow is cancelled.',
          source: 'json',
          codec: seq,
          strictCodec: seq,
        },
      ],
      result: settled,
      sourceLocation: { file: 'packages/session-tree/src/index.ts', line: 142, column: 3 },
    },
  },
}

export const TYPERT_REMOTE = createTypertRemoteInfo(spec, z)

/** A hand-written spec's method resolves the raw result envelope; generated clients unwrap it. */
export type RemoteEnvelope<T> =
  | { readonly ok: true, readonly value: T }
  | { readonly ok: false, readonly error: { readonly message?: string } }

export function unwrapRemote<T>(result: unknown): T {
  if (typeof result === 'object' && result !== null && 'ok' in result) {
    const envelope = result as RemoteEnvelope<T>
    if (envelope.ok) return envelope.value
    throw new Error(envelope.error?.message ?? 'remote call failed')
  }
  return result as T
}
