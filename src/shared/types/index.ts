// ============================================================
// Domain types – mirrors the database schema
// ============================================================

export type QuestionType = 'MULTIPLE_CHOICE' | 'OPEN' | 'PROGRESSIVE_HINTS' | 'FOLLOW_UP' | 'PAUSE' | 'SPECIAL' | 'DUEL'
export type SessionStatus = 'LOBBY' | 'RUNNING' | 'FINISHED' | 'CANCELLED'
export type MemberRole = 'OWNER' | 'EDITOR'

export interface UserProfile {
  id: string
  display_name: string
  is_admin: boolean
  created_at: string
}

export interface Quiz {
  id: string
  owner_user_id: string
  name: string
  description: string | null
  created_at: string
  updated_at: string
}

export interface QuizMember {
  quiz_id: string
  user_id: string
  role: MemberRole
  created_at: string
}

export interface QuizOwnerCandidate {
  user_id: string
  email: string
  is_owner: boolean
}

export interface Question {
  id: string
  quiz_id: string
  position: number
  type: QuestionType
  text: string | null
  default_points: number | null
  /** Points deducted for a wrong answer (MULTIPLE_CHOICE / OPEN only) */
  negative_points: number
  created_at: string
  updated_at: string
}

export interface QuestionOption {
  id: string
  question_id: string
  position: number
  text: string
  is_correct: boolean
}

/** Safe version sent to players – no is_correct */
export interface QuestionOptionSafe {
  id: string
  question_id: string
  position: number
  text: string
}

export interface AcceptedAnswer {
  id: string
  question_id: string
  answer: string
  normalized_answer: string
}

export interface QuestionHint {
  id: string
  question_id: string
  position: number
  text: string
  points: number
}

/** One of a duel set's A / B / C questions. Members only; players get just the text, in DuelState. */
export interface DuelQuestion {
  position: number
  text: string
  accepted_answers: string[]
}

/** Duel questions belong to the quiz; a duel draws one from the defender's sets */
export interface DuelSet {
  id: string
  /** Empty when unnamed; players see it above the question once answers open */
  name: string
  questions: DuelQuestion[]
}

/** Portable, ID-free representation used for quiz JSON import/export. */
export interface QuizExport {
  version: 1
  quiz: {
    name: string
    description: string | null
  }
  questions: QuizExportQuestion[]
  duel_sets: Array<Omit<DuelSet, 'id'>>
}

export interface QuizExportQuestion {
  type: QuestionType
  text: string | null
  default_points: number | null
  negative_points: number
  options: Array<Pick<QuestionOption, 'position' | 'text' | 'is_correct'>>
  accepted_answers: string[]
  hints: Array<Pick<QuestionHint, 'position' | 'text' | 'points'>>
}

/** One wheel spin. The winner is decided up front so every client lands on it. */
export interface DuelSpin {
  winner_id: string
  /** Session player IDs on the wheel, in segment order */
  candidate_ids: string[]
  /** Where in the winning segment the pointer stops, -0.5 to 0.5 (0 = centre) */
  offset: number
  /** Also identifies the spin */
  started_at: string
}

/** Live state of a DUEL question; only valid while question_id is the current question */
export interface DuelState {
  question_id: string
  /** Session player IDs, at most two: the attacker, then the defender */
  duelist_ids: string[]
  /** Stake of 1-3, chosen by the attacker */
  points: number | null
  /** Set of the drawn question; null before the draw or when the host asks their own */
  set_id: string | null
  /** Drawn question 1-3 (A-C) of the set; filled in by the database with the stake, and again for high-stakes */
  variant: number | null
  /** The attacker faces the quiz master for triple points; the defender is out */
  high_stakes: boolean
  /** The drawn question, for everyone to read; only there once answers have opened */
  question_text?: string | null
  /** Name of its set, shown with the question; null when unnamed */
  set_name?: string | null
  /** Whether the host has opened answers (high-stakes: marked the result) */
  started: boolean
  spin: DuelSpin | null
}

export interface QuizSession {
  id: string
  quiz_id: string
  host_user_id: string
  join_code: string
  status: SessionStatus
  current_question_id: string | null
  current_hint_index: number | null
  /** When the current question started accepting answers (used to measure answer speed) */
  current_question_started_at: string | null
  accepting_answers: boolean
  duel_state: DuelState | null
  /** Duel questions already played, as "set_id:variant" */
  duel_used: string[]
  /** Sets High-stakes draws from; empty means the host asks their own questions */
  high_stakes_set_ids: string[]
  started_at: string | null
  finished_at: string | null
  created_at: string
  is_featured: boolean
}

export interface FeaturedSession {
  id: string
  quiz_id: string
  quiz_name: string
  created_at: string
  winner_display_name: string | null
  winner_avatar_url: string | null
  winner_score: number | null
}

export interface PlayerProfile {
  id: string
  name: string
  avatar_url: string | null
  user_id: string | null
  created_at: string
}

export interface SessionPlayer {
  id: string
  session_id: string
  player_profile_id: string | null
  display_name: string
  score: number
  /** Cumulative ad-hoc adjustments (FOLLOW_UP/SPECIAL scoring + host points panel) */
  bonus_points: number
  /** Sets to draw from when this player is the defender; empty means any set */
  duel_set_ids: string[]
  joined_at: string
  avatar_url: string | null
}

export interface Answer {
  id: string
  session_id: string
  session_player_id: string
  question_id: string
  answer_text: string | null
  selected_option_id: string | null
  hint_index_at_submission: number | null
  is_correct: boolean | null
  points_awarded: number
  /** When the question started accepting answers, captured at first submission */
  question_started_at: string | null
  submitted_at: string
  updated_at: string
}

// ============================================================
// Realtime event payloads
// ============================================================
export type RealtimeEventType =
  | 'SESSION_STARTED'
  | 'QUESTION_STARTED'
  | 'QUESTION_CLOSED'
  | 'HINT_REVEALED'
  | 'ANSWER_COUNT_UPDATED'
  | 'ANSWERS_REOPENED'
  | 'SCOREBOARD_UPDATED'
  | 'DUEL_UPDATED'
  | 'SESSION_FINISHED'

export interface RealtimeEvent {
  type: RealtimeEventType
  [key: string]: unknown
}

// ============================================================
// Local session storage keys
// ============================================================
export const PLAYER_TOKEN_KEY = 'kvizo_player_token'
export const PLAYER_SESSION_KEY = 'kvizo_session_player_id'
export const PLAYER_SESSION_ID_KEY = 'kvizo_session_id'
