import { useCallback, useEffect, useRef, useState } from "react";
import { GROUP_INTENT_DELAY_MS, resolveConfirmedGroupDrop } from "@/lib/card-order";

// Every grouped collection uses the same delayed, visibly armed drop contract.
// The caller still owns collection-specific ordering, while this hook owns the
// timer, stale-target guard and final confirmation.
export function useConfirmedGroupIntent() {
  const timer = useRef(null);
  const intentTarget = useRef("");
  const armedTargetRef = useRef("");
  const [armedTarget, setArmedTarget] = useState("");

  const clear = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = null;
    intentTarget.current = "";
    armedTargetRef.current = "";
    setArmedTarget("");
  }, []);

  const arm = useCallback((target, isStillActive = () => true) => {
    if (!target || intentTarget.current === target) return;
    clearTimeout(timer.current);
    intentTarget.current = target;
    armedTargetRef.current = "";
    setArmedTarget("");
    timer.current = window.setTimeout(() => {
      timer.current = null;
      if (intentTarget.current !== target || !isStillActive()) return;
      armedTargetRef.current = target;
      setArmedTarget(target);
      navigator.vibrate?.(12);
    }, GROUP_INTENT_DELAY_MS);
  }, []);

  const confirmed = useCallback((dragTarget, groupingEnabled = true) => resolveConfirmedGroupDrop({
    groupingEnabled,
    armedTarget: armedTargetRef.current,
    dragTarget,
  }), []);

  useEffect(() => () => {
    clearTimeout(timer.current);
  }, []);

  return { armedTarget, arm, clear, confirmed };
}
