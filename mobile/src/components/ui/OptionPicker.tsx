import React, { useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '@/theme/tokens';

export interface PickerOption {
  label: string;
  value: string;
  subtitle?: string;
}

interface OptionPickerProps {
  label: string;
  value: string;
  options: PickerOption[];
  onSelect: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  error?: string;
  emptyMessage?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  disabled?: boolean;
}

export function OptionPicker({
  label,
  value,
  options,
  onSelect,
  placeholder = 'Select option',
  required,
  error,
  emptyMessage = 'No options available',
  emptyActionLabel,
  onEmptyAction,
  disabled = false,
}: OptionPickerProps) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value);

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>
        {label}
        {required ? <Text style={styles.req}> *</Text> : null}
      </Text>
      <Pressable
        onPress={() => {
          if (!disabled) setOpen(true);
        }}
        disabled={disabled}
        style={[
          styles.trigger,
          Boolean(error) && styles.errorBorder,
          disabled && styles.triggerDisabled,
        ]}
      >
        <Text style={[styles.triggerText, !selected && styles.placeholder]} numberOfLines={1}>
          {selected ? selected.label : placeholder}
        </Text>
        <Ionicons name="chevron-down" size={18} color={colors.slateMuted} />
      </Pressable>
      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => undefined}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>{label}</Text>
              <Pressable onPress={() => setOpen(false)} hitSlop={8}>
                <Ionicons name="close" size={22} color={colors.slate} />
              </Pressable>
            </View>
            <FlatList
              data={options}
              keyExtractor={(item) => item.value}
              renderItem={({ item }) => {
                const isSelected = item.value === value;
                return (
                  <Pressable
                    onPress={() => {
                      onSelect(item.value);
                      setOpen(false);
                    }}
                    style={[styles.optionRow, isSelected && styles.optionSelected]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.optionLabel, isSelected && styles.optionLabelSelected]}>
                        {item.label}
                      </Text>
                      {item.subtitle ? <Text style={styles.optionSub}>{item.subtitle}</Text> : null}
                    </View>
                    {isSelected ? <Ionicons name="checkmark" size={19} color={colors.primary} /> : null}
                  </Pressable>
                );
              }}
              ListEmptyComponent={
                <View style={styles.emptyWrap}>
                  <Text style={styles.empty}>{emptyMessage}</Text>
                  {emptyActionLabel && onEmptyAction ? (
                    <Pressable
                      onPress={() => {
                        setOpen(false);
                        onEmptyAction();
                      }}
                      style={styles.emptyBtn}
                    >
                      <Text style={styles.emptyBtnText}>{emptyActionLabel}</Text>
                    </Pressable>
                  ) : null}
                </View>
              }
            />
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: spacing.md },
  label: { fontSize: 13, fontWeight: '600', color: colors.ink, marginBottom: 6 },
  req: { color: colors.overdue },
  trigger: {
    minHeight: 48,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  errorBorder: { borderColor: colors.overdue },
  triggerDisabled: { opacity: 0.6, backgroundColor: colors.surfaceAlt },
  triggerText: { flex: 1, fontSize: 14, color: colors.ink },
  placeholder: { color: colors.slateLight },
  errorText: { marginTop: 4, fontSize: 12, color: colors.overdue, fontWeight: '500' },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    maxHeight: '68%',
    paddingBottom: 24,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.base,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  sheetTitle: { fontSize: 16, fontWeight: '700', color: colors.ink },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.base,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceAlt,
  },
  optionSelected: { backgroundColor: colors.primarySoft },
  optionLabel: { fontSize: 14, fontWeight: '500', color: colors.ink },
  optionLabelSelected: { fontWeight: '700', color: colors.primaryDark },
  optionSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  emptyWrap: { padding: spacing.lg, alignItems: 'center', gap: 10 },
  empty: { textAlign: 'center', color: colors.slateMuted, fontSize: 13.5 },
  emptyBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
  },
  emptyBtnText: { fontSize: 13, fontWeight: '700', color: colors.primaryDark },
});
