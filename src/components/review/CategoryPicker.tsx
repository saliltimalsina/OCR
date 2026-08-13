'use client';

import { Chip, SectionLabel } from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import { isExcludedCategory } from '@/lib/rules/categorise';
import type { Category } from '@/lib/rules/types';
import type { Key } from '@/lib/i18n/dict';

/**
 * The bill's category, in one tap.
 *
 * Immediate rather than buried, because choosing it is what teaches the app: a category set by
 * hand is remembered against the seller's PAN, so every later bill from that shop inherits it
 * with no model call at all. Making this cheap to correct is the single highest-leverage thing
 * in the whole categorisation design.
 *
 * The Rule C exclusions — telecom, electricity, transport, airline — are deliberately absent.
 * They are a verdict on eligibility rather than a label, they are decided from the shop name by
 * rule, and offering them here would let someone disqualify their own bill with a stray tap.
 */
const CHOICES: Array<{ id: Category; label: Key }> = [
  { id: 'groceries', label: 'categoryGroceries' },
  { id: 'food', label: 'categoryFood' },
  { id: 'shopping', label: 'categoryShopping' },
  { id: 'health', label: 'categoryHealth' },
  { id: 'household', label: 'categoryHousehold' },
  { id: 'other', label: 'categoryOther' },
];

export function CategoryPicker({
  value,
  onChange,
}: {
  value: Category | null;
  onChange: (next: Category) => void;
}) {
  const { t } = useI18n();

  // An excluded bill's category is a ruling, not a preference; showing chips would invite an
  // edit that the rules would immediately overrule.
  if (isExcludedCategory(value)) return null;

  return (
    <div className="mt-6">
      <SectionLabel>{t('categoryTitle')}</SectionLabel>
      <div className="flex flex-wrap gap-2">
        {CHOICES.map((choice) => (
          <Chip
            key={choice.id}
            selected={value === choice.id}
            onClick={() => onChange(choice.id)}
          >
            {t(choice.label)}
          </Chip>
        ))}
      </div>
    </div>
  );
}
