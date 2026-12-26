export type EventOperation = 'create' | 'update' | 'delete'

export interface EventChange {
  fieldName: string
  oldValue: string | null
  newValue: string | null
}

export interface CroutonEvent {
  id: string
  timestamp: string | Date
  operation: EventOperation
  collectionName: string
  itemId: string
  userId: string
  userName: string
  changes: EventChange[]
  metadata?: Record<string, unknown>
}

/** One change a timeline line names instead of its title (#5798), e.g. « Titre FR » with « old » → « new ». */
export interface ActivityLineChange {
  label: string
  locale?: string
  detail?: string
}

export interface FilterState {
  collectionName?: string
  operation?: EventOperation | ''
  userId?: string
  dateFrom?: Date
  dateTo?: Date
}
