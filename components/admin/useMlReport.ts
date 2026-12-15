"use client";

import { useEffect, useState } from "react";

export const mlDate = (d?: string | null) => d ? d.slice(0, 4) + "." + d.slice(4, 6) + "." + d.slice(6) : "-";

export function useMlReport<T>(url: string) {
  const [result, setResult] = useState<{ url: string; value: T | "failed" }>();
  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { cache: "no-store", signal: controller.signal })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(value => { if (!controller.signal.aborted) setResult({ url, value }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ url, value: "failed" }); });
    return () => controller.abort();
  }, [url]);
  return result?.url === url ? result.value : undefined;
}
