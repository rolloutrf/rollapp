import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/modules/runtime/api.js";
import { RollsHistory } from "./rolls-history.jsx";

export function FundraiserRollsHistory({ accountId, ownerId, refreshKey, onOpenReceipt }) {
  const [history, setHistory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState(null);
  const request = useRef(null);
  const load = useCallback(async (offset = 0) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setFailure(null);
    try {
      const result = await api.get(`/rolls/fundraiser-accounts/${encodeURIComponent(accountId)}/history?offset=${offset}`, {
        accountId: ownerId, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setHistory(current => {
        if (!offset || !current) return result;
        const seen = new Set(current.transactions.map(item => item.id));
        return { ...result, transactions: [...current.transactions, ...result.transactions.filter(item => !seen.has(item.id))] };
      });
    } catch (error) {
      if (!controller.signal.aborted) setFailure({ message: error.message, offset });
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [accountId, ownerId]);

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load, refreshKey]);

  return <>
    {failure && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center justify-between gap-3">
      <span>{failure.message}</span><Button variant="outline" onClick={() => load(failure.offset)}>Повторить</Button>
    </AlertDescription></Alert>}
    <RollsHistory transactions={history?.transactions ?? null} hasMore={history?.nextOffset != null}
      loading={loading} loadingMore={loading} onLoadMore={() => load(history.nextOffset)}
      onOpenReceipt={(event, kind, id) => onOpenReceipt(event, kind, id, { fundraiserAccount: true })} />
  </>;
}
