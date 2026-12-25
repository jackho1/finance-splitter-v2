import React, { useState } from 'react';
import { formatMoney } from '../utils/money';
import { calculatePlan, findChangedCosts, findMatchingDeposits } from '../utils/splitPlan';
import { withCurrentOption } from '../utils/buckets';
import { Modal } from './Modal';

const newContributor = (user) => ({ user_id: user.id, name: user.display_name, match_text: '', deposit: '', allocations: [{ bucket: '', amount: '' }] });
const newCost = () => ({ name: '', bucket: '', amount: '', match_text: '' });

/** A blank plan with everyone who uses the app as a contributor. */
export const createEmptyPlan = (users) => ({
  name: '',
  auto_apply: false,
  contributors: users.map(newContributor),
  costs: [newCost()],
  leftover_bucket: '',
  leftover_mode: 'equal',
});

/** Copy of a list with one item changed (object), or removed (null). */
const replaceAt = (list, index, changes) => list.flatMap((item, i) => {
  if (i !== index) return [item];
  return changes ? [{ ...item, ...changes }] : [];
});

const Field = ({ label, children, style }) => (
  <label className="app-field" style={style}>{label}{children}</label>
);

const AmountInput = ({ value, onChange }) => (
  <input
    type="number" min="0" step="0.01" className="app-input" style={{ width: '110px' }}
    value={value} onChange={(e) => onChange(e.target.value)}
  />
);

const BucketSelect = ({ value, buckets, onChange }) => (
  <select className="app-input" value={value || ''} onChange={(e) => onChange(e.target.value)}>
    <option value="">Choose a bucket...</option>
    {withCurrentOption(buckets, value).map(bucket => <option key={bucket} value={bucket}>{bucket}</option>)}
  </select>
);

/** Picks one of the app's users, leaving out those who already contribute. */
const ContributorSelect = ({ contributor, availableUsers, onChange }) => {
  // The current user stays listed even after being made inactive
  const current = { id: contributor.user_id, display_name: contributor.name };
  const options = [current, ...availableUsers].sort((a, b) => a.display_name.localeCompare(b.display_name));
  return (
    <select
      className="app-input"
      value={contributor.user_id}
      onChange={(e) => {
        const user = options.find(option => option.id === Number(e.target.value));
        onChange({ user_id: user.id, name: user.display_name });
      }}
    >
      {options.map(user => <option key={user.id} value={user.id}>{user.display_name}</option>)}
    </select>
  );
};

const RemoveButton = ({ label, onClick }) => (
  <button type="button" className="app-button danger" style={{ alignSelf: 'flex-end' }} aria-label={label} title={label} onClick={onClick}>✕</button>
);

const MatchFeedback = ({ contributor, transactions }) => {
  if (!contributor.match_text.trim() || !contributor.deposit) return null;
  const matches = findMatchingDeposits(contributor, transactions);
  return (
    <div className="app-muted">
      {matches.length
        ? `Recognises ${matches.length} past deposit${matches.length === 1 ? '' : 's'}, most recently "${matches[0].description}"`
        : 'No past deposits have this text and amount. Check the description in your transactions.'}
    </div>
  );
};

/** How the plan divides one round of deposits, or why it cannot. */
const PlanPreview = ({ plan }) => {
  const isStarted = plan.contributors.some(c => parseFloat(c.deposit) > 0);
  if (!isStarted) return null;
  const { error, leftover, contributors } = calculatePlan(plan);
  return (
    <div className="app-panel" aria-live="polite">
      <h3>Result</h3>
      {error ? <div className="app-error">{error}</div> : (
        <>
          <p style={{ margin: '0 0 8px' }}>
            {formatMoney(leftover)} is left over after savings and shared costs.
          </p>
          {contributors.map((contributor, i) => (
            <div key={i} style={{ marginBottom: '6px' }}>
              <strong>{contributor.name}</strong>
              {': '}
              {contributor.lines
                .filter(line => line.amount > 0)
                .map(line => `${formatMoney(line.amount)} ${line.bucket || '(no bucket yet)'}`)
                .join(' + ')}
            </div>
          ))}
        </>
      )}
    </div>
  );
};

/**
 * Form to create or change a split plan.
 * @param {Object} initialPlan - Plan to edit; without an id it is a new one
 * @param {string[]} buckets - Active bucket names
 * @param {Array} users - Active users, who can be contributors
 * @param {Array} transactions - Offset transactions, to check the matching texts against
 */
export const SplitPlanEditor = ({ initialPlan, buckets, users, transactions, onSave, onDelete, onClose }) => {
  const [plan, setPlan] = useState(initialPlan);
  const [isSaving, setIsSaving] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  const update = (changes) => setPlan(prev => ({ ...prev, ...changes }));
  const updateContributor = (index, changes) => update({ contributors: replaceAt(plan.contributors, index, changes) });
  const updateCost = (index, changes) => update({ costs: replaceAt(plan.costs, index, changes) });

  const availableUsers = users.filter(user => !plan.contributors.some(c => c.user_id === user.id));

  // Rows left blank are not an error
  const cleaned = {
    ...plan,
    contributors: plan.contributors.map(c => ({ ...c, allocations: c.allocations.filter(a => a.bucket || a.amount) })),
    costs: plan.costs.filter(c => c.name || c.bucket || c.amount),
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    if (!await onSave(cleaned)) setIsSaving(false);
  };

  const footer = (
    <>
      {plan.id && (isConfirmingDelete ? (
        <span className="app-row" style={{ marginRight: 'auto' }}>
          Delete this plan?
          <button type="button" className="app-button danger" onClick={() => onDelete(plan)}>Yes, delete</button>
          <button type="button" className="app-button" onClick={() => setIsConfirmingDelete(false)}>Keep</button>
        </span>
      ) : (
        <button type="button" className="app-button danger" style={{ marginRight: 'auto' }} onClick={() => setIsConfirmingDelete(true)}>
          Delete plan
        </button>
      ))}
      <button type="button" className="app-button" onClick={onClose}>Cancel</button>
      <button type="submit" form="split-plan-form" className="app-button primary" disabled={isSaving || Boolean(calculatePlan(cleaned).error)}>
        {isSaving ? 'Saving...' : 'Save plan'}
      </button>
    </>
  );

  return (
    <Modal title={plan.id ? 'Edit Split Plan' : 'New Split Plan'} onClose={onClose} footer={footer} width={760}>
      <form id="split-plan-form" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <Field label="Plan name">
          <input className="app-input" required maxLength={100} placeholder="e.g. Monthly mortgage and savings" value={plan.name} onChange={(e) => update({ name: e.target.value })} />
        </Field>

        <section>
          <h3>1. Who pays in</h3>
          {plan.contributors.map((contributor, i) => (
            <div key={contributor.user_id} className="app-panel">
              <div className="app-row">
                <Field label="Name">
                  <ContributorSelect contributor={contributor} availableUsers={availableUsers} onChange={(changes) => updateContributor(i, changes)} />
                </Field>
                <Field label="Deposit each time ($)">
                  <AmountInput value={contributor.deposit} onChange={(deposit) => updateContributor(i, { deposit })} />
                </Field>
                <Field label="Bank description contains" style={{ flex: 1 }}>
                  <input className="app-input" required placeholder="e.g. the account number, xx1234" value={contributor.match_text} onChange={(e) => updateContributor(i, { match_text: e.target.value })} />
                </Field>
                {plan.contributors.length > 1 && (
                  <RemoveButton label={`Remove ${contributor.name}`} onClick={() => updateContributor(i, null)} />
                )}
              </div>
              <MatchFeedback contributor={contributor} transactions={transactions} />
              {contributor.allocations.map((allocation, k) => (
                <div key={k} className="app-row" style={{ marginTop: '8px' }}>
                  <Field label="Put aside first ($)">
                    <AmountInput
                      value={allocation.amount}
                      onChange={(amount) => updateContributor(i, { allocations: replaceAt(contributor.allocations, k, { amount }) })}
                    />
                  </Field>
                  <Field label="Into bucket">
                    <BucketSelect
                      value={allocation.bucket} buckets={buckets}
                      onChange={(bucket) => updateContributor(i, { allocations: replaceAt(contributor.allocations, k, { bucket }) })}
                    />
                  </Field>
                  <RemoveButton label="Remove amount" onClick={() => updateContributor(i, { allocations: replaceAt(contributor.allocations, k, null) })} />
                </div>
              ))}
              <button
                type="button" className="app-button" style={{ marginTop: '8px' }}
                onClick={() => updateContributor(i, { allocations: [...contributor.allocations, { bucket: '', amount: '' }] })}
              >
                + Amount to put aside
              </button>
            </div>
          ))}
          {availableUsers.length > 0 && (
            <button
              type="button" className="app-button" style={{ marginTop: '8px' }}
              onClick={() => update({ contributors: [...plan.contributors, newContributor(availableUsers[0])] })}
            >
              + Contributor
            </button>
          )}
        </section>

        <section>
          <h3>2. Costs you cover together</h3>
          {plan.costs.map((cost, i) => {
            const [change] = findChangedCosts({ costs: [cost] }, transactions);
            return (
              <div key={i} className="app-panel">
                <div className="app-row">
                  <Field label="Name">
                    <input className="app-input" style={{ width: '140px' }} placeholder="e.g. Mortgage" value={cost.name} onChange={(e) => updateCost(i, { name: e.target.value })} />
                  </Field>
                  <Field label="Total amount ($)">
                    <AmountInput value={cost.amount} onChange={(amount) => updateCost(i, { amount })} />
                  </Field>
                  <Field label="Bucket">
                    <BucketSelect value={cost.bucket} buckets={buckets} onChange={(bucket) => updateCost(i, { bucket })} />
                  </Field>
                  <Field label="Bank description (optional)" style={{ flex: 1 }}>
                    <input className="app-input" placeholder="e.g. Loan Repayment" value={cost.match_text} onChange={(e) => updateCost(i, { match_text: e.target.value })} />
                  </Field>
                  <RemoveButton label={`Remove ${cost.name || 'cost'}`} onClick={() => updateCost(i, null)} />
                </div>
                {change && (
                  <div className="app-row app-muted" style={{ marginTop: '8px' }}>
                    The last payment was {formatMoney(change.actualAmount)} on {change.date}.
                    <button type="button" className="app-button" onClick={() => updateCost(i, { amount: change.actualAmount })}>Use this amount</button>
                  </div>
                )}
              </div>
            );
          })}
          <div className="app-muted" style={{ margin: '8px 0' }}>
            With part of the payment's bank description, you are told when the amount changes at the bank.
          </div>
          <button type="button" className="app-button" onClick={() => update({ costs: [...plan.costs, newCost()] })}>+ Shared cost</button>
        </section>

        <section>
          <h3>3. What is left over</h3>
          <div className="app-row">
            <Field label="Goes to bucket">
              <BucketSelect value={plan.leftover_bucket} buckets={buckets} onChange={(bucket) => update({ leftover_bucket: bucket })} />
            </Field>
            <Field label="Shared by">
              <select className="app-input" value={plan.leftover_mode} onChange={(e) => update({ leftover_mode: e.target.value })}>
                <option value="equal">Everyone adds the same amount</option>
                <option value="own">Costs are split equally, everyone adds what they have left</option>
              </select>
            </Field>
          </div>
        </section>

        <PlanPreview plan={cleaned} />

        <label style={{ display: 'flex', gap: '8px', cursor: 'pointer' }}>
          <input type="checkbox" checked={plan.auto_apply} onChange={(e) => update({ auto_apply: e.target.checked })} />
          <span>
            Split automatically after a bank feed refresh
            <span className="app-muted" style={{ display: 'block' }}>Otherwise recognised deposits wait for you to press Split.</span>
          </span>
        </label>
      </form>
    </Modal>
  );
};

export default SplitPlanEditor;
