export const MAX_PARTICIPANTS = 4

export type ParticipantSeat = {
  model: string
  effort: string
  access: 'repo' | 'opinion'
}
