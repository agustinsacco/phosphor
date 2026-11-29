import type { Lane, MobileData, StartLane } from './model'

const seed = [
  [
    'review',
    'studio',
    'phosphor',
    'Review the compact lane header',
    'attention',
    'Waiting for your input',
  ],
  ['filters', 'bee', 'client', 'Keep machine filters in thumb reach', 'working', 'Checking layout'],
  ['copy', 'studio', 'phosphor', 'Polish the sign-in copy', 'recent', 'Finished'],
  ['theme', 'bee', 'client', 'Tune the graphite palette', 'recent', 'Finished'],
] as const

export const fixtureData: MobileData = {
  machines: [
    {
      id: 'studio',
      name: 'Studio',
      status: 'Sample Host',
      online: true,
      canCreate: true,
      folders: [
        { id: 'phosphor', name: 'phosphor' },
        { id: 'docs', name: 'docs' },
      ],
    },
    {
      id: 'bee',
      name: 'bee2',
      status: 'Sample Host',
      online: true,
      canCreate: true,
      folders: [{ id: 'client', name: 'client-ui' }],
    },
    {
      id: 'mini',
      name: 'Mini',
      status: 'Offline example',
      online: false,
      canCreate: false,
      folders: [],
    },
  ],
  lanes: seed.map(([key, machineId, folderId, title, state, subtitle], i) => ({
    key,
    machineId,
    folderId,
    title,
    state,
    subtitle,
    updatedAt: 4 - i,
    canSend: true,
    access: 'Local preview',
    messages: [
      { id: 'request', role: 'user', text: title },
      {
        id: 'note',
        role: 'assistant',
        text:
          key === 'review'
            ? 'The lane title now has its own line. Shall we keep the repository beside the status?'
            : `Sample checkpoint: ${subtitle.toLowerCase()}.`,
      },
    ],
    changes:
      key === 'review'
        ? [
            {
              path: 'src/LaneHeader.tsx',
              patch:
                '@@ -12,2 +12,3 @@\n-<Row>{title}{repository}</Row>\n+<Title>{title}</Title>\n+<Metadata repository={repository} />\n </Header>',
            },
          ]
        : [],
  })),
  library: {
    Skills: [
      {
        id: 'review',
        title: 'Review a change',
        detail: 'Compare the change against its test and summarize any remaining risk.',
      },
    ],
    Routines: [
      {
        id: 'summary',
        title: 'Morning summary',
        detail: 'Sample routine · Summarize lanes that are waiting for input.',
      },
    ],
    Artifacts: [
      {
        id: 'notes',
        title: 'Compact layout notes',
        detail: 'Keep machine scope visible and give lane titles the full row.',
      },
    ],
  },
}

export function createFixtureLane(input: StartLane, key: string): Lane {
  return {
    key,
    machineId: input.machineId,
    folderId: input.folderId,
    title: input.prompt.split('\n')[0] ?? input.prompt,
    state: 'recent',
    subtitle: 'Local preview',
    updatedAt: Date.now(),
    access: 'Local preview',
    canSend: true,
    messages: [{ id: 'initial', role: 'user', text: input.prompt }],
    changes: [],
  }
}
