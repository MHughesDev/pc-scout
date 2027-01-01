import { useEffect, useReducer, useRef, useState } from 'react';
import { inventoryUrl, pageReducer, readInventory } from '../lib/inventory.js';
import type { InventoryPage } from '../lib/inventory.js';

/** Remount this hook's owner when the filters or selected offer change. */
export function useInventory(filters: string, id?: number) {
  const [state, dispatch] = useReducer(pageReducer, { request: 0, loading: true });
  const counter = useRef(0);
  const [cursor, setCursor] = useState<{ before?: string }>({});
  useEffect(() => {
    const controller = new AbortController();
    const request = ++counter.current;
    dispatch({ type: 'load', request, append: Boolean(cursor.before) });
    const url = inventoryUrl(new URLSearchParams(filters), cursor.before, id);
    void readInventory<InventoryPage>(url, controller.signal).then((page) => {
      if (!controller.signal.aborted) dispatch({ type: 'data', request, page, history: id !== undefined });
    }).catch(() => {
      if (!controller.signal.aborted) dispatch({ type: 'error', request, error: 'Saved offers could not be loaded.' });
    });
    return () => controller.abort();
  }, [filters, id, cursor]);
  return {
    ...state, more: () => { if (state.page?.next) setCursor({ before: state.page.next }); },
    retry: () => setCursor({ ...cursor }),
  };
}
