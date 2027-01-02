/** Data that backend and frontend exchange */

export interface TiptapNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
}

/** Where the spoken text comes from. Texts marked "slide" should be checked by the author. */
export type NoteSource = 'notes' | 'slide' | 'manual';

export interface Slide {
  id: string;
  title: string;
  /** Picture of an imported slide */
  image: string | null;
  /** Editable content of a slide without picture */
  content: TiptapNode | null;
  note: string;
  noteSource: NoteSource;
  /** Own recording that replaces the generated voice */
  recording: string | null;
  /** Identifies the slide in the presentation file, used when a new version is imported */
  sourceKey: string | null;
  sourceText: string | null;
}

export interface Question {
  id: string;
  question: string;
  answers: string[];
  correctAnswer: number;
}

export interface WebinarDocument {
  title: string;
  description: string;
  slides: Slide[];
  questions: Question[];
  /** Percentage needed to pass */
  passPercent: number;
  /** Time a new slide is shown at least */
  minSeconds: number;
}

export interface WebinarSummary {
  id: string;
  title: string;
  cover: string | null;
  slideCount: number;
  questionCount: number;
  active: boolean;
  inviteOnly: boolean;
  publishedAt: string | null;
  hasChanges: boolean;
  updatedAt: string;
  resultCount: number;
}

export interface AdminWebinar {
  id: string;
  draft: WebinarDocument;
  /** Increased with every change, prevents overwriting the changes of another window */
  version: number;
  active: boolean;
  inviteOnly: boolean;
  publishedAt: string | null;
  hasChanges: boolean;
  sourceFile: string | null;
  importJob: Job | null;
}

export interface Job {
  id: number;
  type: 'import' | 'mail';
  status: 'queued' | 'running' | 'done' | 'failed';
  progress: number;
  message: string;
}

export interface PublicSlide {
  id: string;
  title: string;
  image: string | null;
  html: string | null;
  note: string;
}

export interface PublicWebinar {
  id: string;
  title: string;
  description: string;
  passPercent: number;
  minSeconds: number;
  slides: PublicSlide[];
  questions: { id: string; question: string; answers: string[] }[];
  /** Changes whenever the questions change */
  quizVersion: string;
  /** Set if the participant was invited personally */
  participant: { name: string; email: string } | null;
}

export interface Cue {
  text: string;
  start: number;
  end: number;
}

export interface SubmitResponse {
  score: number;
  totalQuestions: number;
  percentage: number;
  passed: boolean;
  /** Per question whether the answer was right */
  correct: Record<string, boolean>;
  certificateUrl: string | null;
}

export interface Result {
  id: string;
  webinarId: string;
  webinarTitle: string;
  name: string;
  email: string;
  score: number;
  totalQuestions: number;
  percentage: number;
  passed: boolean;
  confirmed: boolean;
  completedAt: string;
  certificateUrl: string | null;
}

export interface Invitation {
  id: string;
  name: string;
  email: string;
  url: string;
  createdAt: string;
  sentAt: string | null;
  completedAt: string | null;
  passed: boolean | null;
}

export interface PublicSettings {
  headerTitle: string;
  logoPath: string | null;
}

export interface SmtpSettings {
  host: string;
  port: number;
  username: string;
  from: string;
  recipient: string;
  rejectUnauthorized: boolean;
  hasPassword: boolean;
}

export interface AdminSettings extends PublicSettings {
  /** Results are deleted after this number of months, 0 keeps them */
  retentionMonths: number;
  /** Pronunciation: written form -> spoken form */
  dictionary: Record<string, string>;
  smtp: SmtpSettings;
}
