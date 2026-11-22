// Promotion evidence for AI-generated drafts (#367 review): the decision must
// work from what the record persists, because in-memory state is lost on restart.
import assert from 'node:assert/strict';
import { getPromotionDecision } from '../dist/confidence-manager.js';

let n = 0;
const decide = (stats, extra = {}) => getPromotionDecision(`rec-${++n}`, {
  currentStatus: 'draft',
  lifecycle: 'semantic',
  executionStats: stats,
  tags: ['cold_start', 'ai_generated', 'needs_confirmation'],
  confidence: 0.8,
  ...extra,
});
const base = { successful_executions: 3, total_executions: 3, operators: ['op-a', 'op-b'], verified_executions: 3 };

// All evidence present: promoted.
{
  const d = decide(base);
  assert.equal(d.shouldPromote, true, d.blockers?.join('; '));
  assert.equal(d.targetStatus, 'active');
}

// Before the fix this was the state every AI draft stayed in.
{
  const d = decide({ successful_executions: 3, total_executions: 3 });
  assert.equal(d.shouldPromote, false);
  assert.ok(d.blockers.some((b) => b.startsWith('ai_needs_verification')));
  assert.ok(d.blockers.some((b) => b.startsWith('ai_needs_cross_operator')));
}

// One operator is not enough for AI proposals.
{
  const d = decide({ ...base, operators: ['op-a'] });
  assert.equal(d.shouldPromote, false);
  assert.ok(d.blockers.some((b) => b.startsWith('ai_needs_cross_operator')));
}

// Unverified fills do not count as verification.
{
  const d = decide({ ...base, verified_executions: 0 });
  assert.ok(d.blockers.some((b) => b.startsWith('ai_needs_verification')));
}

// Too few successes.
{
  const d = decide({ ...base, successful_executions: 2, total_executions: 2 });
  assert.ok(d.blockers.some((b) => b.startsWith('insufficient_executions')));
}

// Failures lower correctness: 3 of 5 = 0.6 < 0.7.
{
  const d = decide({ ...base, total_executions: 5 });
  assert.ok(d.blockers.some((b) => b.startsWith('low_mapping_correctness')));
}

// Persisted corrections block AI promotion even after a restart.
{
  const d = decide(base, { correctionHistory: [{ is_critical: false }] });
  assert.ok(d.blockers.some((b) => b.startsWith('ai_has_corrections')));
}
{
  const d = decide(base, { correctionHistory: [{ is_critical: true }] });
  assert.ok(d.blockers.some((b) => b.startsWith('critical_field_error')));
}

// Non-AI drafts do not need the AI-only evidence.
{
  const d = decide({ successful_executions: 3, total_executions: 3 }, { tags: [] });
  assert.equal(d.shouldPromote, true, d.blockers?.join('; '));
}

// Operator confirmation + one verified fill promotes, even with a single operator.
{
  const d = decide({ successful_executions: 1, total_executions: 1, operators: ['op-a'], verified_executions: 1, human_confirmed: true });
  assert.equal(d.shouldPromote, true, d.blockers?.join('; '));
  assert.equal(d.targetStatus, 'active');
}
// ...but not without a verified fill,
{
  const d = decide({ successful_executions: 1, total_executions: 1, operators: ['op-a'], verified_executions: 0, human_confirmed: true });
  assert.equal(d.shouldPromote, false);
}
// ...not after a correction,
{
  const d = decide({ successful_executions: 1, total_executions: 1, operators: ['op-a'], verified_executions: 1, human_confirmed: true },
    { correctionHistory: [{ is_critical: false }] });
  assert.ok(d.blockers.some((b) => b.startsWith('ai_has_corrections')));
}
// ...and never for active -> validated, which still needs two operators.
{
  const d = decide({ successful_executions: 3, total_executions: 3, operators: ['op-a'], verified_executions: 3, human_confirmed: true },
    { currentStatus: 'active' });
  assert.equal(d.shouldPromote, false);
}

console.log('svc-learning promotion tests ok');
