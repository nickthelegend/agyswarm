import type { State, Task, Worker } from './model.js'
import type { AgyOptions } from './agy.js'
import type { TurnDiff } from './worktrees.js'
import { setTimeout as wait } from 'node:timers/promises'
export const demoModels = ['Gemini Helium', 'Gemini Neon', 'Gemini Hydrogen', 'Gemini Carbon']
export function sampleState(): State {
  const now = Date.now()
  const profiles = ['Atlas', 'Nova', 'Echo', 'Orbit'].map((name, i) => ({
    id: 'demo' + i,
    name,
    runner: i ? ('docker' as const) : ('native' as const),
    model: demoModels[[1, 0, 3, 2][i]],
    models: i === 3 ? [demoModels[0], demoModels[2]] : demoModels,
    plan: ['Ultra', 'Pro', 'Pro', 'Free'][i],
    quota:
      'Gemini · ' +
      [82, 65, 46, 91][i] +
      '% remaining · 5 hours\nGemini · ' +
      [63, 58, 28, 77][i] +
      '% remaining · Weekly',
    checkedAt: now,
  }))
  const project = {
    id: 'demo',
    name: 'horizon-web',
    root: '~/Projects/horizon-web',
    branch: 'main',
    base: 'ad41ea2',
    dirty: false,
  }
  const items: [number, string, Task['status'], string, number][] = [
    [0, 'Add keyboard shortcuts to the command menu', 'running', 'Editing command-menu.tsx', 14790],
    [1, 'Cache workspace search results', 'running', 'Running search tests', 8420],
    [2, 'Update sidebar navigation states', 'review', 'Ready for review', 21604],
    [3, 'Document the local setup flow', 'review', 'Ready for review', 3750],
    [0, 'Cover focus handling in tests', 'queued', '', 0],
    [1, 'Profile large repository imports', 'queued', '', 0],
    [2, 'Fix overflow in the activity feed', 'done', 'Applied', 13450],
    [3, 'Add project switcher icons', 'done', 'Applied', 5764],
    [0, 'Extract reusable menu primitives', 'done', 'Applied', 19635],
  ]
  const tasks = items.map(([i, title, status, activity, total], index): Task => {
    const at = now - (index + 1) * 121000
    return {
      id: 'example' + index,
      project: project.id,
      agent: profiles[i].id,
      mode: 'accept-edits',
      effort: '',
      title,
      status,
      createdAt: at,
      activity,
      dependsOn: [],
      changes: total
        ? {
            added: [48, 27, 86, 17, 0, 0, 13, 44, 121][index],
            removed: [12, 6, 24, 3, 0, 0, 8, 5, 39][index],
            files: (index % 3) + 1,
          }
        : undefined,
      turns: [
        {
          model: profiles[i].model,
          prompt: title + '. Keep the changes scoped and run the relevant tests.',
          startedAt: total ? at : undefined,
          endedAt: ['done', 'review'].includes(status) ? at + 87000 : undefined,
          text:
            status === 'queued'
              ? ''
              : status === 'running'
                ? activity + '…'
                : 'Completed the requested change and checked the related behavior. Open Changes to inspect the sample patch.',
          usage: total
            ? {
                total,
                input: Math.floor(total * 0.75),
                output: Math.ceil(total * 0.25),
                cached: Math.floor(total * 0.46),
                reasoning: Math.floor(total * 0.08),
              }
            : undefined,
        },
      ],
    }
  })
  return {
    profiles,
    projects: [project],
    tasks,
    paused: false,
    demo: true,
    messages: [
      {
        id: 'start',
        project: 'demo',
        time: now - 1700000,
        sender: 'user',
        text: 'What should we prioritize before the next release?',
        recipients: profiles.map((p) => p.id),
      },
      ...[
        'I’ll test keyboard access in the command menu.',
        'Search latency still climbs on larger workspaces. I’ll look at caching.',
        'The sidebar needs clearer active and hover states.',
        'I’ll check the setup guide against a fresh checkout.',
      ].map((text, i) => ({
        id: 'sample' + i,
        sender: profiles[i].id,
        project: 'demo',
        time: now - 1690000 + i * 8000,
        text,
      })),
    ],
  }
}

export async function simulate(options: AgyOptions, workers?: Worker[]) {
  const text = workers
    ? JSON.stringify(
        {
          tasks: workers.map((w, i) => ({
            id: 'part' + i,
            agent: w.agent,
            title:
              [
                'Implement the core behavior',
                'Add integration tests',
                'Review interaction states',
                'Document configuration',
              ][i] ?? 'Check part ' + (i + 1),
            prompt: 'Work on part ' + (i + 1) + ' of the requested change.',
            dependsOn: i === 1 ? ['part0'] : [],
          })),
        },
        null,
        2,
      )
    : 'Demo response. I checked the sample project and prepared a small change for review. No real files were modified.'
  options.onEvent({ type: 'activity', text: 'Reading the project' })
  for (let i = 0; i < text.length; i += 10) {
    await wait(180, undefined, { signal: options.signal })
    options.onEvent({ type: 'text', text: text.slice(i, i + 10) })
    options.onEvent({ type: 'usage', input: 1400, output: i + 10, total: 1410 + i })
  }
}

export function sampleDiff(t: Task): TurnDiff {
  const file = 'src/workspace.ts'
  return {
    added: 2,
    removed: 1,
    files: [{ path: file, status: 'M' }],
    truncated: false,
    patch:
      'diff --git a/' +
      file +
      ' b/' +
      file +
      '\n--- a/' +
      file +
      '\n+++ b/' +
      file +
      '\n@@ -1,3 +1,4 @@\n export function describe() {\n-  return "Workspace"\n+  // ' +
      t.title +
      '\n+  return "Horizon workspace"\n }',
  }
}
