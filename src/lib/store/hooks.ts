'use client';

import { useEffect, useRef, useState } from 'react';
import {
  getBill, getCouponForBill, getImage, listBills, listCoupons, subscribe,
} from './bills';
import { getProfile } from './profile';
import type { BillRecord, CouponRecord, ProfileRecord } from './db';

interface State<T> {
  data: T | undefined;
  loading: boolean;
  error: Error | null;
}

/**
 * One small async-store hook shared by every screen.
 *
 * Deliberately not a data-fetching library: there is no server, reads are
 * sub-millisecond IndexedDB lookups, and every write broadcasts through
 * `subscribe()`. Anything heavier would be ceremony.
 *
 * `key` identifies what is being read, so the subscription is re-established only
 * when the target changes. The reader itself lives in a ref, which keeps the effect's
 * dependency list honest without re-subscribing on every render.
 */
function useStore<T>(key: string, read: () => Promise<T>): State<T> {
  const [state, setState] = useState<State<T>>({
    data: undefined,
    loading: true,
    error: null,
  });

  const readRef = useRef(read);
  useEffect(() => {
    readRef.current = read;
  });

  useEffect(() => {
    let cancelled = false;

    const run = () => {
      readRef.current().then(
        (data) => !cancelled && setState({ data, loading: false, error: null }),
        (error: Error) => !cancelled && setState({ data: undefined, loading: false, error }),
      );
    };

    run();
    const unsubscribe = subscribe(run);

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [key]);

  return state;
}

export function useBills() {
  return useStore<BillRecord[]>('bills', listBills);
}

export function useBill(id: string) {
  return useStore<BillRecord | undefined>(`bill:${id}`, () => getBill(id));
}

export function useCoupons() {
  return useStore<CouponRecord[]>('coupons', listCoupons);
}

export function useCouponForBill(billId: string) {
  return useStore<CouponRecord | undefined>(
    `coupon:${billId}`,
    () => getCouponForBill(billId),
  );
}

export function useProfileRecord() {
  return useStore<ProfileRecord>('profile', getProfile);
}

/** An object URL for a bill's photo, revoked on unmount so blobs don't leak. */
export function useBillImage(billId: string | undefined) {
  const [state, setState] = useState<{
    url?: string;
    size?: { width: number; height: number };
  }>({});

  useEffect(() => {
    if (!billId) return;
    let objectUrl: string | undefined;
    let cancelled = false;

    getImage(billId).then((image) => {
      if (cancelled || !image) return;
      objectUrl = URL.createObjectURL(image.blob);
      setState({
        url: objectUrl,
        size: { width: image.width, height: image.height },
      });
    });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [billId]);

  return state;
}
