// language: TS, file: apps/admin/src/lib/useAdminList.ts, target: Next.js admin
// Hook de listagem do painel (padrão data-provider do Refine em miniatura):
// status + loading/erro/aviso + busyId + load, iguais em toda tela de fila
// (avaliações, perguntas…). A página só define endpoint, extrator e textos.
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { adminJson, messageOf } from "./api";
import { useGateRedirect } from "./useGate";

export function useAdminList<T>(args: {
  pathForStatus: (status: string) => string;
  extract: (json: unknown) => T[];
  loadErrorMessage: string;
  initialStatus?: string;
}) {
  const argsRef = useRef(args);
  argsRef.current = args;

  const [items, setItems] = useState<T[]>([]);
  const [status, setStatus] = useState(args.initialStatus ?? "pendente");
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  useGateRedirect(failure);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const json = await adminJson(argsRef.current.pathForStatus(status));
      setItems(argsRef.current.extract(json));
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, argsRef.current.loadErrorMessage));
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  return {
    items,
    status,
    setStatus,
    loading,
    error,
    setError,
    notice,
    setNotice,
    busyId,
    setBusyId,
    load,
    setFailure,
  };
}
