import React, { useEffect, useState } from 'react';
import { Wallet } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

const formatAmount = (amount) =>
  amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/**
 * Personal Settings card for the amount taken off the closing balance.
 * @param {number} amount - Amount currently in effect
 * @param {number} defaultAmount - SUBTRACTION value from the backend's .env
 * @param {boolean} isDefault - Whether the .env value is in effect
 * @param {Function} onSave - Called with the new amount, or null to go back to .env
 */
export const BalanceSubtractionCard = ({ amount, defaultAmount, isDefault, onSave }) => {
  const [draft, setDraft] = useState(String(amount));
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => setDraft(String(amount)), [amount]);

  const draftAmount = parseFloat(draft);
  const canSave = !isSaving && Number.isFinite(draftAmount) && draftAmount !== amount;

  const save = async (value) => {
    setIsSaving(true);
    await onSave(value);
    setIsSaving(false);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (canSave) save(draftAmount);
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start gap-3 space-y-0 pb-3">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Wallet className="h-4 w-4" />
        </div>
        <div className="space-y-1">
          <CardTitle className="text-sm">Balance subtraction</CardTitle>
          <CardDescription className="text-xs">
            Taken off your latest closing balance before it is compared with your bucket total.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-2 border-t border-border pt-4">
        <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2">
          <Label htmlFor="balance-subtraction" className="text-sm text-foreground">
            Amount ($)
          </Label>
          <Input
            id="balance-subtraction"
            type="number"
            step="0.01"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="h-8 w-32 text-right text-sm"
          />
          <Button type="submit" size="sm" disabled={!canSave}>
            {isSaving ? 'Saving...' : 'Save'}
          </Button>
          {!isDefault && (
            <Button type="button" size="sm" variant="ghost" disabled={isSaving} onClick={() => save(null)}>
              Reset to default
            </Button>
          )}
        </form>
        <p className="text-xs text-muted-foreground">
          {isDefault
            ? 'Using the default from the server .env file.'
            : `Overriding the server .env default of ${formatAmount(defaultAmount)}.`}
        </p>
      </CardContent>
    </Card>
  );
};

export default BalanceSubtractionCard;
