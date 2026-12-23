/**
 * The side panel's one state. A view is a screen; exactly one shows at a time and it decides what is
 * visible (body[data-view]). Nothing is hidden by lack of space.
 */
import type { ResultModel } from './result-model';

export type View =
  | 'loading' | 'locked' | 'pick' | 'ready' | 'running' | 'result' | 'error'
  | 'profile' | 'files' | 'settings';

export type Tone = 'info' | 'success' | 'warning' | 'danger';

export interface PageInfo { tabId: number | null; url: string; host: string; fillable: boolean }
export interface RunInfo { startedAt: number; text: string; pct: number }
export interface FillError { code: string; title: string; body: string; detail?: string }

export const state = {
  view: 'loading' as View,
  /** Where Back goes from Profile, Files and Settings. */
  backTo: 'pick' as View,
  locked: null as null | { title: string; body: string },
  operator: '' as string,
  profiles: [] as any[],
  profilesError: '' as string,
  profilesLoading: true,
  recents: [] as string[],
  selected: null as any,
  page: { tabId: null, url: '', host: '', fillable: false } as PageInfo,
  run: null as RunInfo | null,
  result: null as ResultModel | null,
  error: null as FillError | null,
  /** Tab and host of the last fill: its result clears when the operator moves to another tab or site. */
  lastFill: { tabId: null as number | null, host: '' },
  pendingApprovals: 0,
  versionMismatch: false,
};

type Listener = (changed: string[]) => void;
const listeners: Listener[] = [];

export function setState(patch: Partial<typeof state>) {
  Object.assign(state, patch);
  const changed = Object.keys(patch);
  for (const l of listeners) l(changed);
}

export function onState(l: Listener) { listeners.push(l); }

/** Open a side screen (Profile, Files, Settings) and remember the screen to go back to. */
export function openSide(view: View) {
  const base = ['profile', 'files', 'settings'].includes(state.view) ? state.backTo : state.view;
  setState({ backTo: base, view });
}

export function goBack() { setState({ view: state.backTo || 'pick' }); }
