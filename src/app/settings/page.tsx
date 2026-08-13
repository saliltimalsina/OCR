'use client';

import { useEffect, useState } from 'react';
import { AppShell, PageBody, PageHeading } from '@/components/AppShell';
import { Button, Card, Notice, SectionLabel, TextField } from '@/components/ui';
import { ThemeToggle } from '@/components/ThemeToggle';
import { useI18n } from '@/lib/i18n/provider';
import { LOCALES } from '@/lib/i18n/dict';
import { useProfileRecord } from '@/lib/store/hooks';
import { exportAll, wipeAll } from '@/lib/store/bills';
import { isValidMobile, saveProfile } from '@/lib/store/profile';
import { requestPersistence, storageEstimate, type ProfileRecord } from '@/lib/store/db';
import { formatBytes } from '@/lib/image/prepare';

export default function SettingsPage() {
  const { t, locale, setLocale } = useI18n();
  const { data: profile } = useProfileRecord();

  const [usage, setUsage] = useState<{ usedBytes: number; quotaBytes: number } | null>(null);
  const [confirmingWipe, setConfirmingWipe] = useState(false);

  useEffect(() => {
    storageEstimate().then(setUsage).catch(() => setUsage(null));
  }, []);

  const download = async () => {
    const json = await exportAll();
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `bill-export-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AppShell current="/settings">
      <PageBody>
        <PageHeading title={t('settingsTitle')} />

        <Card className="p-5">
          <SectionLabel>{t('settingLanguage')}</SectionLabel>
          <div className="flex gap-2">
            {LOCALES.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLocale(code)}
                aria-pressed={locale === code}
                className={`rounded-control border px-4 py-2 font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-500 ${
                  locale === code
                    ? 'border-crimson-500 bg-crimson-500 text-white'
                    : 'border-paper-300 bg-paper-0 text-ink-700 hover:bg-paper-50'
                }`}
              >
                <span lang={code}>{code === 'ne' ? 'नेपाली' : 'English'}</span>
              </button>
            ))}
          </div>
        </Card>

        {/* The canonical home for the choice. The sidebar copy is for reach; a phone has no
            sidebar at all, so without this entry most users would never find it. */}
        <Card className="p-5">
          <SectionLabel>{t('settingTheme')}</SectionLabel>
          <ThemeToggle />
          <p className="mt-3 text-sm text-ink-500">{t('settingThemeHint')}</p>
        </Card>

        {/* Keyed on the loaded record so the form initialises from real values
            instead of copying them into state inside an effect. */}
        {profile && (
          <ProfileForm
            key={profile.onboardedAt ?? 'new'}
            initial={profile}
          />
        )}

        <Card className="p-5">
          <SectionLabel>{t('settingStorage')}</SectionLabel>
          <p className="text-sm leading-relaxed text-ink-500">{t('settingStorageHint')}</p>

          {usage && (
            <p className="tabular mt-3 font-semibold text-ink-900">
              {formatBytes(usage.usedBytes)}
              {usage.quotaBytes > 0 && ` / ${formatBytes(usage.quotaBytes)}`}
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-3">
            <Button variant="secondary" onClick={download}>
              {t('settingExport')}
            </Button>
            {confirmingWipe ? (
              <div className="w-full">
                <Notice
                  tone="warn"
                  title={t('settingWipeConfirm')}
                  action={
                    <div className="flex gap-3">
                      <Button
                        variant="danger"
                        onClick={async () => {
                          await wipeAll();
                          setConfirmingWipe(false);
                        }}
                      >
                        {t('settingWipe')}
                      </Button>
                      <Button variant="ghost" onClick={() => setConfirmingWipe(false)}>
                        {t('cancel')}
                      </Button>
                    </div>
                  }
                />
              </div>
            ) : (
              <Button variant="danger" onClick={() => setConfirmingWipe(true)}>
                {t('settingWipe')}
              </Button>
            )}
          </div>
        </Card>

        <Card className="p-5">
          <SectionLabel>{t('disclaimerTitle')}</SectionLabel>
          <p className="text-sm text-ink-500">
            {t('disclaimerLink')}{' '}
            <a
              href="https://prize.ird.gov.np"
              target="_blank"
              rel="noreferrer noopener"
              className="font-semibold text-crimson-500 underline decoration-1 underline-offset-2"
            >
              prize.ird.gov.np
            </a>
          </p>
        </Card>
      </PageBody>
    </AppShell>
  );
}

/**
 * The three fields the portal asks for on every enrollment. Filling them once is
 * what turns enrollment into photo -> confirm -> paste.
 */
function ProfileForm({ initial }: { initial: ProfileRecord }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState({
    name: initial.name,
    mobile: initial.mobile,
    address: initial.address,
  });
  const [saved, setSaved] = useState(false);

  const mobileError =
    draft.mobile.trim() && !isValidMobile(draft.mobile) ? t('fieldMobile') : null;

  const save = async () => {
    await saveProfile({ ...draft, onboardedAt: initial.onboardedAt ?? Date.now() });
    // Ask the browser not to evict us once there is data worth keeping.
    void requestPersistence();
    setSaved(true);
  };

  return (
    <Card className="p-5">
      <SectionLabel>{t('settingYourDetails')}</SectionLabel>
      <p className="mb-4 text-sm text-ink-500">{t('settingYourDetailsHint')}</p>

      <div className="space-y-4">
        <TextField
          label={t('fieldName')}
          value={draft.name}
          onChange={(event) => {
            setDraft((d) => ({ ...d, name: event.target.value }));
            setSaved(false);
          }}
        />
        <TextField
          label={t('fieldMobile')}
          value={draft.mobile}
          inputMode="numeric"
          placeholder="98XXXXXXXX"
          error={mobileError}
          onChange={(event) => {
            setDraft((d) => ({ ...d, mobile: event.target.value }));
            setSaved(false);
          }}
        />
        <TextField
          label={t('fieldAddress')}
          value={draft.address}
          onChange={(event) => {
            setDraft((d) => ({ ...d, address: event.target.value }));
            setSaved(false);
          }}
        />
      </div>

      <Button className="mt-4" onClick={save} disabled={Boolean(mobileError)}>
        {saved ? t('done') : t('save')}
      </Button>
    </Card>
  );
}
