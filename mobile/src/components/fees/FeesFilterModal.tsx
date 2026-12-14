import React, { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Button } from '@/components/ui/Button';
import { OptionPicker } from '@/components/ui/OptionPicker';
import { colors, radius, spacing } from '@/theme/tokens';
import type {
  BatchItem,
  BranchItem,
  StudentListItem,
} from '@/types/api';
import { getStudentDisplayReference } from '@/utils/studentReference';

export type FeeFilterStudentType = 'ALL' | 'HOSTELLER' | 'TRAVELLING';
export type FeeFilterStatus = 'ALL' | 'PAID' | 'PARTIAL' | 'PENDING' | 'OVERDUE';
export type FeeFilterPaymentMode = 'ALL' | 'CASH' | 'ONLINE';

export interface FeesFilterState {
  branchId: string;
  batchId: string;
  studentId: string;
  studentType: FeeFilterStudentType;
  status: FeeFilterStatus;
  paymentMode: FeeFilterPaymentMode;
}

export const EMPTY_FEES_FILTERS: FeesFilterState = {
  branchId: 'ALL',
  batchId: 'ALL',
  studentId: 'ALL',
  studentType: 'ALL',
  status: 'ALL',
  paymentMode: 'ALL',
};

export function countActiveFeesFilters(filters: FeesFilterState): number {
  let count = 0;
  if (filters.branchId !== 'ALL') count += 1;
  if (filters.batchId !== 'ALL') count += 1;
  if (filters.studentId !== 'ALL') count += 1;
  if (filters.studentType !== 'ALL') count += 1;
  if (filters.status !== 'ALL') count += 1;
  if (filters.paymentMode !== 'ALL') count += 1;
  return count;
}

interface FeesFilterModalProps {
  visible: boolean;
  onClose: () => void;
  value: FeesFilterState;
  onApply: (next: FeesFilterState) => void;
  onClear: () => void;
  branches: BranchItem[];
  batches: BatchItem[];
  students: StudentListItem[];
  lockedBranchId?: string | null;
}

export function FeesFilterModal(props: FeesFilterModalProps) {
  const { visible, onClose } = props;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        {visible ? <FeesFilterSheetContent {...props} /> : null}
      </Pressable>
    </Modal>
  );
}

function FeesFilterSheetContent({
  onClose,
  value,
  onApply,
  onClear,
  branches,
  batches,
  students,
  lockedBranchId,
}: FeesFilterModalProps) {
  const [draft, setDraft] = useState<FeesFilterState>(() => ({
    ...value,
    branchId: lockedBranchId || value.branchId,
  }));

  const effectiveBranchId = lockedBranchId || draft.branchId;

  const filteredBatches = useMemo(() => {
    return batches.filter((b) => {
      if (effectiveBranchId !== 'ALL' && b.branchId !== effectiveBranchId) return false;
      return true;
    });
  }, [batches, effectiveBranchId]);

  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      if (effectiveBranchId !== 'ALL' && s.branch.id !== effectiveBranchId) return false;
      if (draft.batchId !== 'ALL' && s.batch.id !== draft.batchId) return false;
      if (draft.studentType !== 'ALL' && s.studentType !== draft.studentType) return false;
      return true;
    });
  }, [students, effectiveBranchId, draft.batchId, draft.studentType]);

  return (
    <Pressable style={styles.sheet} onPress={() => undefined}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>Filter Fees & Payments</Text>
              <Text style={styles.sub}>Narrow dues, payments, and receipts accurately</Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <Ionicons name="close" size={20} color={colors.slate} />
            </Pressable>
          </View>

          <ScrollView style={styles.scrollBody} keyboardShouldPersistTaps="handled">
            <OptionPicker
              label="Branch"
              value={effectiveBranchId}
              disabled={Boolean(lockedBranchId)}
              onSelect={(nextBranch) =>
                setDraft((prev) => ({
                  ...prev,
                  branchId: nextBranch,
                  batchId: 'ALL',
                  studentId: 'ALL',
                }))
              }
              options={[
                { label: 'All Branches', value: 'ALL' },
                ...branches.map((b) => ({ label: `${b.name} (${b.code})`, value: b.id })),
              ]}
            />

            <OptionPicker
              label="Batch"
              value={draft.batchId}
              onSelect={(nextBatch) =>
                setDraft((prev) => ({
                  ...prev,
                  batchId: nextBatch,
                  studentId: 'ALL',
                }))
              }
              options={[
                { label: 'All Batches', value: 'ALL' },
                ...filteredBatches.map((b) => ({ label: `${b.name} (${b.code})`, value: b.id })),
              ]}
            />

            <OptionPicker
              label="Student"
              value={draft.studentId}
              onSelect={(nextStudent) => setDraft((prev) => ({ ...prev, studentId: nextStudent }))}
              options={[
                { label: 'All Students', value: 'ALL' },
                ...filteredStudents.map((s) => ({
                  label: `${s.fullName} (${getStudentDisplayReference(s)})`,
                  subtitle: `${s.batch.name} • ${s.mobile}`,
                  value: s.id,
                })),
              ]}
            />

            <Text style={styles.pillSectionLabel}>Student Type</Text>
            <View style={styles.pillRow}>
              {(
                [
                  { label: 'All', value: 'ALL' },
                  { label: 'Hosteller', value: 'HOSTELLER' },
                  { label: 'Travelling', value: 'TRAVELLING' },
                ] as const
              ).map((opt) => {
                const active = draft.studentType === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => setDraft((prev) => ({ ...prev, studentType: opt.value }))}
                    style={[styles.pill, active && styles.pillActive]}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.pillSectionLabel}>Fee Status</Text>
            <View style={styles.pillWrap}>
              {(
                [
                  { label: 'All', value: 'ALL' },
                  { label: 'Paid', value: 'PAID' },
                  { label: 'Partial', value: 'PARTIAL' },
                  { label: 'Pending', value: 'PENDING' },
                  { label: 'Overdue', value: 'OVERDUE' },
                ] as const
              ).map((opt) => {
                const active = draft.status === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => setDraft((prev) => ({ ...prev, status: opt.value }))}
                    style={[styles.pillCompact, active && styles.pillActive]}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.pillSectionLabel}>Payment Mode</Text>
            <View style={styles.pillRow}>
              {(
                [
                  { label: 'All Modes', value: 'ALL' },
                  { label: 'Cash', value: 'CASH' },
                  { label: 'Online', value: 'ONLINE' },
                ] as const
              ).map((opt) => {
                const active = draft.paymentMode === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => setDraft((prev) => ({ ...prev, paymentMode: opt.value }))}
                    style={[styles.pill, active && styles.pillActive]}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>

          <View style={styles.footer}>
            <Button
              title="Clear Filters"
              variant="secondary"
              compact
              onPress={() => {
                const cleared: FeesFilterState = {
                  ...EMPTY_FEES_FILTERS,
                  branchId: lockedBranchId || 'ALL',
                };
                setDraft(cleared);
                onClear();
              }}
              style={{ flex: 1 }}
            />
            <Button
              title="Apply Filters"
              compact
              onPress={() => onApply(draft)}
              style={{ flex: 1 }}
            />
          </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.48)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    maxHeight: '88%',
    paddingBottom: spacing.base,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.base,
    paddingTop: spacing.base,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: { fontSize: 16.5, fontWeight: '700', color: colors.ink },
  sub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollBody: { paddingHorizontal: spacing.base, paddingTop: spacing.md },
  pillSectionLabel: { fontSize: 12.5, fontWeight: '700', color: colors.ink, marginBottom: 6 },
  pillRow: { flexDirection: 'row', gap: 8, marginBottom: spacing.md },
  pillWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md },
  pill: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  pillCompact: {
    minHeight: 38,
    paddingHorizontal: 13,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  pillText: { fontSize: 12.5, fontWeight: '600', color: colors.slate },
  pillTextActive: { color: colors.white, fontWeight: '700' },
  footer: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: spacing.base,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
});
