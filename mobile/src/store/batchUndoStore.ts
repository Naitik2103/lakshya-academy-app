import { create } from 'zustand';

export const BATCH_UNDO_WINDOW_SECONDS = 60;
const RESTORED_CONFIRMATION_MS = 4000;

export type BatchUndoToastMode = 'idle' | 'undo' | 'restored';

interface BatchUndoState {
  mode: BatchUndoToastMode;
  batchId: string | null;
  batchName: string | null;
  batchCode: string | null;
  startedAt: number | null;
  expiresAt: number | null;
  isRestoring: boolean;
  errorMessage: string | null;
  showBatchDeleted: (params: {
    id: string;
    name: string;
    code?: string;
    undoWindowSeconds?: number;
  }) => void;
  setRestoring: (restoring: boolean) => void;
  showBatchRestored: (batchName: string) => void;
  setRestoreError: (message: string | null) => void;
  clearToast: () => void;
}

export const useBatchUndoStore = create<BatchUndoState>((set) => ({
  mode: 'idle',
  batchId: null,
  batchName: null,
  batchCode: null,
  startedAt: null,
  expiresAt: null,
  isRestoring: false,
  errorMessage: null,

  showBatchDeleted: ({ id, name, code, undoWindowSeconds }) => {
    const windowSec = Math.max(1, undoWindowSeconds ?? BATCH_UNDO_WINDOW_SECONDS);
    const now = Date.now();
    set({
      mode: 'undo',
      batchId: id,
      batchName: name,
      batchCode: code ?? null,
      startedAt: now,
      expiresAt: now + windowSec * 1000,
      isRestoring: false,
      errorMessage: null,
    });
  },

  setRestoring: (isRestoring) => set({ isRestoring }),

  showBatchRestored: (batchName) => {
    const now = Date.now();
    set({
      mode: 'restored',
      batchId: null,
      batchName,
      batchCode: null,
      startedAt: now,
      expiresAt: now + RESTORED_CONFIRMATION_MS,
      isRestoring: false,
      errorMessage: null,
    });
  },

  setRestoreError: (errorMessage) => set({ errorMessage, isRestoring: false }),

  clearToast: () =>
    set({
      mode: 'idle',
      batchId: null,
      batchName: null,
      batchCode: null,
      startedAt: null,
      expiresAt: null,
      isRestoring: false,
      errorMessage: null,
    }),
}));
