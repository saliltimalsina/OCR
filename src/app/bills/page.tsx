'use client';

import { useMemo, useState } from 'react';
import { AppShell, PageBody, PageHeading } from '@/components/AppShell';
import { BillList } from '@/components/BillList';
import { Card, Chip, EmptyState, LinkButton, LoadingState, SearchField } from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import { useBills } from '@/lib/store/hooks';
import { matchesFilter, STATUS_FILTERS } from '@/lib/store/status';
import type { BillStatus } from '@/lib/store/db';

export default function BillsPage() {
  const { t } = useI18n();
  const { data: bills, loading, error } = useBills();
  const [filter, setFilter] = useState<BillStatus | 'all'>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (bills ?? []).filter((bill) => {
      if (!matchesFilter(bill.status, filter)) return false;
      if (!needle) return true;
      // Search across the things a person would actually remember: who, how much,
      // and the identifiers printed on the bill.
      return [bill.sellerName, bill.billNo, bill.sellerPan, bill.total?.toString()]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(needle));
    });
  }, [bills, filter, query]);

  return (
    <AppShell current="/bills">
      <PageBody>
        <PageHeading title={t('billsTitle')} />

        {/* Chips, search and list all come from shared primitives — this screen used to
            hand-roll each one, which is how it drifted furthest from the design system
            while being the page people open most. */}
        <div className="flex flex-wrap items-center gap-2">
          {STATUS_FILTERS.map((option) => (
            <Chip
              key={option.id}
              selected={filter === option.id}
              onClick={() => setFilter(option.id)}
            >
              {t(option.label)}
            </Chip>
          ))}
        </div>

        <SearchField
          label={t('searchPlaceholder')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />

        <Card className="overflow-hidden">
          {error ? (
            <EmptyState title={t('errorTitle')} hint={t('storageUnavailable')} />
          ) : loading ? (
            <LoadingState />
          ) : filtered.length === 0 ? (
            <EmptyState
              title={t('noBillsYet')}
              hint={t('noBillsHint')}
              action={<LinkButton href="/scan">{t('scanCta')}</LinkButton>}
            />
          ) : (
            <BillList bills={filtered} />
          )}
        </Card>
      </PageBody>
    </AppShell>
  );
}
