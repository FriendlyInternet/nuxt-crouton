// The Pipeline tab's six columns (#4349), shared with the Map tab's status text (#5744).
import type { BoardRow } from './dashboard'

export type PipelineStage = BoardRow['column']

export const PIPELINE_COLUMNS: Array<{ value: PipelineStage, label: string, icon: string }> = [
  { value: 'queued', label: 'Queued', icon: 'i-lucide-hourglass' },
  { value: 'working', label: 'Working', icon: 'i-lucide-hammer' },
  { value: 'review', label: 'In review', icon: 'i-lucide-eye' },
  { value: 'you', label: 'Waits on you', icon: 'i-lucide-hand' },
  { value: 'test', label: 'To test', icon: 'i-lucide-flask-conical' },
  { value: 'done', label: 'Done today', icon: 'i-lucide-check' }
]

/** The column label of a stage ("In review" for `review`). */
export function stageLabel(stage: PipelineStage): string {
  return PIPELINE_COLUMNS.find(c => c.value === stage)?.label ?? stage
}
