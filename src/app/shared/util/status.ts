import { Tone } from '../ui/basics';

const TONES: Record<string, Tone> = {
  draft: 'neutral',
  planned: 'neutral',
  open: 'info',
  submitted: 'info',
  pending: 'warning',
  qc_pending: 'warning',
  released: 'info',
  in_progress: 'info',
  started: 'info',
  counting: 'info',
  shipped: 'info',
  in_transit: 'info',
  computed: 'info',
  locked: 'info',
  approved: 'success',
  posted: 'success',
  paid: 'success',
  received: 'success',
  completed: 'success',
  done: 'success',
  delivered: 'success',
  matched: 'success',
  closed: 'neutral',
  partially_received: 'warning',
  partly_paid: 'warning',
  partial: 'warning',
  within_tolerance: 'warning',
  short: 'warning',
  variance: 'danger',
  error: 'danger',
  rejected: 'danger',
  cancelled: 'danger',
  reversed: 'danger',
  overdue: 'danger',
};

/** Badge colour of a document or task status. */
export function statusTone(status: string | null | undefined): Tone {
  return TONES[status ?? ''] ?? 'neutral';
}

/** "partially_received" → "Partially received". */
export function statusLabel(status: string | null | undefined): string {
  if (!status) return '';
  if (status === 'qc_pending') return 'Waiting for check';
  const s = status.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
