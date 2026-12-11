// HowItWorks — one-line explainer under the header so a first-time viewer can
// read the dashboard in under a minute (AGENTS.md §1.7): what runs, who checks
// it, and what the score means.
import { Bot, ChevronRight, Gauge, ListChecks, ShieldCheck } from 'lucide-react'

const STEPS = [
  { icon: ListChecks, text: 'Pick a task-allocation policy' },
  { icon: Bot, text: '5 robots run the warehouse mission' },
  { icon: ShieldCheck, text: '3 validators check the mission evidence' },
  { icon: Gauge, text: 'PoPW score (prototype) — accepted or rejected' },
] as const

export function HowItWorks() {
  return (
    <nav aria-label="How this dashboard works" className="px-3 pt-3">
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-xl border border-line/60 bg-panel px-3 py-2 text-xs text-muted transition-colors duration-200">
        {STEPS.map(({ icon: Icon, text }, index) => (
          <li key={text} className="flex items-center gap-1.5">
            {index > 0 && <ChevronRight className="h-3.5 w-3.5 text-subtle" aria-hidden="true" />}
            <span className="font-mono text-[10px] text-subtle">{index + 1}</span>
            <Icon className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
            <span>{text}</span>
          </li>
        ))}
      </ol>
    </nav>
  )
}
