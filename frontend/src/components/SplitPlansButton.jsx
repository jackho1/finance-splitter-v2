import React, { useState } from 'react';
import { formatMoney } from '../utils/money';
import { calculatePlan, findChangedCosts, findPendingDeposits } from '../utils/splitPlan';
import { createEmptyPlan, SplitPlanEditor } from './SplitPlanEditor';

const formatDay = (date) => new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

const PlanCard = ({ plan, onEdit }) => (
  <div className="app-card">
    <div className="app-row spread">
      <strong>{plan.name}</strong>
      <button type="button" className="app-button" aria-label={`Edit ${plan.name}`} onClick={onEdit}>Edit</button>
    </div>
    <div className="app-muted">
      {formatMoney(calculatePlan(plan).leftover)} left over to <strong>{plan.leftover_bucket}</strong>
    </div>
    <div className="app-muted">{plan.auto_apply ? 'Splits automatically after a bank feed refresh' : 'Splits when you press Split'}</div>
  </div>
);

const DepositCard = ({ deposit, isSplitting, onSplit, onAdjust }) => {
  const { transaction, contributor, split } = deposit;
  return (
    <div className="app-card">
      <div className="app-row spread">
        <span><strong>{contributor}</strong> · {formatDay(transaction.date)}</span>
        <strong>{formatMoney(transaction.amount)}</strong>
      </div>
      <div className="app-muted">{transaction.description}</div>
      {split.error ? <div className="app-error">{split.error}</div> : (
        <>
          {[{ amount: split.remainingAmount, category: split.category }, ...split.splits].map(part => (
            <div key={part.category} className="app-row spread app-muted">
              <span>{part.category}</span>
              <span>{formatMoney(part.amount)}</span>
            </div>
          ))}
          <div className="app-row" style={{ marginTop: '6px' }}>
            <button type="button" className="app-button primary" disabled={isSplitting} onClick={onSplit}>Split</button>
            {split.splits.length > 0 && (
              <button type="button" className="app-button" disabled={isSplitting} onClick={onAdjust}>Adjust...</button>
            )}
          </div>
        </>
      )}
    </div>
  );
};

/**
 * Button for the Offset page's split plans, next to the bucket title like the automation
 * buttons of the Personal page. Its popup lists the plans, the deposits waiting to be split
 * and repayments that changed at the bank.
 * @param {Array} users - Active users, who can be contributors
 * @param {Function} onSavePlan - Saves a plan; resolves to whether it worked
 * @param {Function} onSplit - Splits a list of pending deposits
 * @param {Function} onAdjust - Opens a pending deposit in the split dialog to change it first
 */
export const SplitPlansButton = ({
  plans, buckets, transactions, users, onSavePlan, onDeletePlan, onSplit, onAdjust
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [isSplitting, setIsSplitting] = useState(false);

  const pending = findPendingDeposits(plans, transactions);
  const ready = pending.filter(deposit => !deposit.split.error);
  const changes = plans.flatMap(plan => findChangedCosts(plan, transactions).map(change => ({ plan, ...change })));
  const attentionCount = pending.length + changes.length;

  const addPlan = () => setEditing(createEmptyPlan(users));

  const split = async (deposits) => {
    setIsSplitting(true);
    await onSplit(deposits);
    setIsSplitting(false);
  };

  const applyActualAmount = ({ plan, index, actualAmount }) => onSavePlan({
    ...plan, costs: plan.costs.map((cost, i) => (i === index ? { ...cost, amount: actualAmount } : cost)),
  });

  return (
    <div style={{ position: 'relative' }}>
      <button
        type="button"
        className="automation-button blue"
        title={plans.length ? 'View split plans and deposits to split' : 'Split recurring deposits into your buckets'}
        aria-expanded={plans.length ? isOpen : undefined}
        onClick={plans.length ? () => setIsOpen(!isOpen) : addPlan}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="3" />
          <circle cx="12" cy="12" r="8" strokeDasharray="3 3" />
          <path d="M12 2v6m0 6v6m10-8h-6m-6 0H2" />
        </svg>
        {plans.length ? `${plans.length} Split Plan${plans.length > 1 ? 's' : ''}` : 'Add Split Plan'}
        {attentionCount > 0 && (
          <span className="automation-badge" aria-label={`${attentionCount} need attention`}>{attentionCount}</span>
        )}
      </button>

      {isOpen && plans.length > 0 && (
        <div className="app-popup" role="region" aria-label="Split plans">
          <div className="app-popup-header">
            <h4>Split Plans</h4>
            <button type="button" className="app-modal-close" aria-label="Close" onClick={() => setIsOpen(false)}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          {plans.map(plan => <PlanCard key={plan.id} plan={plan} onEdit={() => setEditing(plan)} />)}

          {changes.map(change => (
            <div key={`${change.plan.id}-${change.index}`} className="app-warning" style={{ marginBottom: '8px' }}>
              {change.cost.name} was {formatMoney(change.actualAmount)} on {formatDay(`${change.date}T00:00:00`)}, but &quot;{change.plan.name}&quot;
              uses {formatMoney(change.cost.amount)}.
              <button type="button" className="app-button" style={{ display: 'block', marginTop: '6px' }} onClick={() => applyActualAmount(change)}>
                Update to {formatMoney(change.actualAmount)}
              </button>
            </div>
          ))}

          {pending.map(deposit => (
            <DepositCard
              key={deposit.transaction.id}
              deposit={deposit}
              isSplitting={isSplitting}
              onSplit={() => split([deposit])}
              onAdjust={() => {
                setIsOpen(false);
                onAdjust(deposit);
              }}
            />
          ))}

          {ready.length > 1 && (
            <button type="button" className="app-button primary" style={{ width: '100%', marginBottom: '8px' }} disabled={isSplitting} onClick={() => split(ready)}>
              Split all {ready.length}
            </button>
          )}
          <button type="button" className="app-button" style={{ width: '100%' }} onClick={addPlan}>+ New plan</button>
        </div>
      )}

      {editing && (
        <SplitPlanEditor
          initialPlan={editing}
          buckets={buckets}
          users={users}
          transactions={transactions}
          onSave={async (plan) => {
            const isSaved = await onSavePlan(plan);
            if (isSaved) {
              setEditing(null);
              setIsOpen(true); // show the deposits it recognised
            }
            return isSaved;
          }}
          onDelete={async (plan) => {
            if (await onDeletePlan(plan)) setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
};

export default SplitPlansButton;
