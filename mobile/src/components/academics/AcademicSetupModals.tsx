import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { OptionPicker } from '@/components/ui/OptionPicker';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { BranchItem, ClassItem, CourseItem } from '@/types/api';

export function invalidateAcademicQueries(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ['branches'] });
  void queryClient.invalidateQueries({ queryKey: ['courses'] });
  void queryClient.invalidateQueries({ queryKey: ['classes'] });
  void queryClient.invalidateQueries({ queryKey: ['batches'] });
  void queryClient.invalidateQueries({ queryKey: ['batch-summary'] });
  void queryClient.invalidateQueries({ queryKey: ['academic-years'] });
  void queryClient.invalidateQueries({ queryKey: ['students'] });
  void queryClient.invalidateQueries({ queryKey: ['fee-assignments'] });
  void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  void queryClient.invalidateQueries({ queryKey: ['reports-summary'] });
  void queryClient.invalidateQueries({ queryKey: ['archive'] });
}

interface BranchFormModalProps {
  visible: boolean;
  editing: BranchItem | null;
  onClose: () => void;
}

export function BranchFormModal({ visible, editing, onClose }: BranchFormModalProps) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState(editing?.code ?? '');
  const [name, setName] = useState(editing?.name ?? '');
  const [address, setAddress] = useState(editing?.address ?? '');
  const [city, setCity] = useState(editing?.city ?? '');
  const [stateName, setStateName] = useState(editing?.state ?? 'Gujarat');
  const [pincode, setPincode] = useState(editing?.pincode ?? '');
  const [phone, setPhone] = useState(editing?.phone ?? '');
  const [email, setEmail] = useState(editing?.email ?? '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => {
      const payload = {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        address: address.trim(),
        city: city.trim(),
        state: stateName.trim(),
        pincode: pincode.trim(),
        phone: phone.trim(),
        email: email.trim().toLowerCase(),
      };
      if (editing) {
        return apiRequest<BranchItem>(`/api/branches/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest<BranchItem>('/api/branches', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (saved) => {
      invalidateAcademicQueries(queryClient);
      onClose();
      Alert.alert('Branch Saved', `${saved.name} (${saved.code}) saved successfully.`);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to save branch');
    },
  });

  const handleSave = () => {
    setErrorMsg(null);
    if (code.trim().length < 2 || code.trim().length > 20) {
      setErrorMsg('Branch code must be 2 to 20 characters (e.g., UNAI-01).');
      return;
    }
    if (name.trim().length < 2) {
      setErrorMsg('Branch name is required (at least 2 characters).');
      return;
    }
    if (address.trim().length < 4) {
      setErrorMsg('Branch address must be at least 4 characters.');
      return;
    }
    if (city.trim().length < 2 || stateName.trim().length < 2) {
      setErrorMsg('City and state are required.');
      return;
    }
    if (pincode.trim().length < 4 || pincode.trim().length > 12) {
      setErrorMsg('Enter a valid pincode (4 to 12 characters).');
      return;
    }
    if (phone.trim().length < 7) {
      setErrorMsg('Enter a valid contact phone number (at least 7 digits).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setErrorMsg('Enter a valid branch contact email address.');
      return;
    }
    mutation.mutate();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.sheet}>
          <Text style={typography.h2}>{editing ? 'Edit Branch' : 'Create Branch'}</Text>
          <Text style={styles.sub}>
            Branches organize batches and branch-level access.
          </Text>

          <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
            {errorMsg ? <Text style={styles.errBox}>{errorMsg}</Text> : null}

            <FormField
              label="Branch Code"
              required
              autoCapitalize="characters"
              placeholder="UNAI-01"
              value={code}
              onChangeText={setCode}
            />
            <FormField
              label="Branch Name"
              required
              placeholder="Unai Campus"
              value={name}
              onChangeText={setName}
            />
            <FormField
              label="Address"
              required
              multiline
              placeholder="Campus street & area"
              value={address}
              onChangeText={setAddress}
            />
            <FormField label="City" required placeholder="Unai" value={city} onChangeText={setCity} />
            <FormField label="State" required placeholder="Gujarat" value={stateName} onChangeText={setStateName} />
            <FormField
              label="Pincode"
              required
              keyboardType="number-pad"
              placeholder="396590"
              value={pincode}
              onChangeText={setPincode}
            />
            <FormField
              label="Branch Phone"
              required
              keyboardType="phone-pad"
              placeholder="9876543210"
              value={phone}
              onChangeText={setPhone}
            />
            <FormField
              label="Branch Email"
              required
              keyboardType="email-address"
              autoCapitalize="none"
              placeholder="unai@lakshyaacademy.edu.in"
              value={email}
              onChangeText={setEmail}
            />
          </ScrollView>

          <View style={styles.footerBtns}>
            <Button title="Cancel" variant="secondary" compact onPress={onClose} style={{ flex: 1 }} />
            <Button
              title={editing ? 'Update Branch' : 'Create Branch'}
              compact
              loading={mutation.isPending}
              onPress={handleSave}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface CourseFormModalProps {
  visible: boolean;
  editing: CourseItem | null;
  branches: BranchItem[];
  isSuperAdmin: boolean;
  userBranchId: string;
  onClose: () => void;
}

export function CourseFormModal({
  visible,
  editing,
  branches,
  isSuperAdmin,
  userBranchId,
  onClose,
}: CourseFormModalProps) {
  const queryClient = useQueryClient();
  const firstActiveBranchId = branches.find((b) => b.isActive)?.id || '';
  const initialBranch = editing
    ? editing.branchId ?? '__ALL__'
    : isSuperAdmin
    ? firstActiveBranchId || '__ALL__'
    : userBranchId;

  const [code, setCode] = useState(editing?.code ?? '');
  const [name, setName] = useState(editing?.name ?? '');
  const [description, setDescription] = useState(editing?.description || '');
  const [durationMonths, setDurationMonths] = useState(
    editing ? String(editing.durationMonths) : '12'
  );
  const [defaultFee, setDefaultFee] = useState(editing ? String(editing.defaultFee) : '');
  const [branchId, setBranchId] = useState(initialBranch);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => {
      const payload = {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        description: description.trim() || undefined,
        durationMonths: Number(durationMonths),
        defaultFee: Number(defaultFee),
        branchId: isSuperAdmin ? (branchId === '__ALL__' || !branchId ? null : branchId) : userBranchId,
      };
      if (editing) {
        return apiRequest<CourseItem>(`/api/academics/courses/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest<CourseItem>('/api/academics/courses', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (saved) => {
      invalidateAcademicQueries(queryClient);
      onClose();
      Alert.alert('Course Saved', `${saved.name} (${saved.code}) saved successfully.`);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to save course');
    },
  });

  const handleSave = () => {
    setErrorMsg(null);
    if (code.trim().length < 2 || code.trim().length > 24) {
      setErrorMsg('Course code must be 2 to 24 characters (e.g., SCI-11-12).');
      return;
    }
    if (name.trim().length < 2) {
      setErrorMsg('Course name is required.');
      return;
    }
    const dur = Number(durationMonths);
    if (!Number.isInteger(dur) || dur < 1 || dur > 60) {
      setErrorMsg('Duration must be a whole number between 1 and 60 months.');
      return;
    }
    const fee = Number(defaultFee);
    if (!Number.isFinite(fee) || fee < 0 || defaultFee.trim() === '') {
      setErrorMsg('Enter a valid default course fee (0 or greater).');
      return;
    }
    mutation.mutate();
  };

  const activeBranches = branches.filter((b) => b.isActive || b.id === branchId);
  const branchOptions = [
    ...(isSuperAdmin ? [{ label: 'All Branches (Global Course)', value: '__ALL__' }] : []),
    ...activeBranches.map((b) => ({
      label: `${b.name} (${b.code})`,
      subtitle: `${b.city}, ${b.state}`,
      value: b.id,
    })),
  ];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.sheet}>
          <Text style={typography.h2}>{editing ? 'Edit Course' : 'Create Course'}</Text>
          <Text style={styles.sub}>Courses define curriculum tracks and default fee structures.</Text>

          <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
            {errorMsg ? <Text style={styles.errBox}>{errorMsg}</Text> : null}

            <FormField
              label="Course Code"
              required
              autoCapitalize="characters"
              placeholder="STD-10-FOUND"
              value={code}
              onChangeText={setCode}
            />
            <FormField
              label="Course Name"
              required
              placeholder="Standard 10 Foundation"
              value={name}
              onChangeText={setName}
            />
            <OptionPicker
              label="Branch Scope"
              required
              value={branchId}
              onSelect={setBranchId}
              options={branchOptions}
              disabled={!isSuperAdmin}
              emptyMessage="No active branches found. Create a branch first."
            />
            <FormField
              label="Duration (Months)"
              required
              keyboardType="number-pad"
              placeholder="12"
              value={durationMonths}
              onChangeText={setDurationMonths}
            />
            <FormField
              label="Default Course Fee (INR)"
              required
              keyboardType="numeric"
              placeholder="25000"
              value={defaultFee}
              onChangeText={setDefaultFee}
            />
            <FormField
              label="Description (Optional)"
              multiline
              placeholder="Subjects, board, or track notes"
              value={description}
              onChangeText={setDescription}
            />
          </ScrollView>

          <View style={styles.footerBtns}>
            <Button title="Cancel" variant="secondary" compact onPress={onClose} style={{ flex: 1 }} />
            <Button
              title={editing ? 'Update Course' : 'Create Course'}
              compact
              loading={mutation.isPending}
              onPress={handleSave}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface ClassFormModalProps {
  visible: boolean;
  editing: ClassItem | null;
  branches: BranchItem[];
  courses: CourseItem[];
  isSuperAdmin: boolean;
  userBranchId: string;
  onClose: () => void;
}

export function ClassFormModal({
  visible,
  editing,
  branches,
  courses,
  isSuperAdmin,
  userBranchId,
  onClose,
}: ClassFormModalProps) {
  const queryClient = useQueryClient();
  const initialBranch = editing
    ? editing.branchId
    : isSuperAdmin
    ? branches.find((b) => b.isActive)?.id || ''
    : userBranchId;

  const [branchId, setBranchId] = useState(initialBranch);
  const [courseId, setCourseId] = useState(editing?.courseId ?? '');
  const [name, setName] = useState(editing?.name ?? '');
  const [level, setLevel] = useState(editing?.level || '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const compatibleCourses = courses.filter(
    (c) => (c.isActive || c.id === courseId) && (!branchId || !c.branchId || c.branchId === branchId)
  );

  const mutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: name.trim(),
        level: level.trim() || undefined,
        branchId: isSuperAdmin ? branchId : userBranchId,
        courseId,
      };
      if (editing) {
        return apiRequest<ClassItem>(`/api/academics/classes/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest<ClassItem>('/api/academics/classes', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (saved) => {
      invalidateAcademicQueries(queryClient);
      onClose();
      Alert.alert('Class / Level Saved', `${saved.name} saved successfully.`);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to save class');
    },
  });

  const handleSave = () => {
    setErrorMsg(null);
    const effectiveBranchId = isSuperAdmin ? branchId : userBranchId;
    if (!effectiveBranchId) {
      setErrorMsg('Please select an active branch first.');
      return;
    }
    if (!courseId) {
      setErrorMsg('Please select a course for this class/level.');
      return;
    }
    if (name.trim().length < 2) {
      setErrorMsg('Class / level name is required (e.g., Class 10 or 11th Science).');
      return;
    }
    mutation.mutate();
  };

  const activeBranches = branches.filter((b) => b.isActive || b.id === branchId);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.sheet}>
          <Text style={typography.h2}>{editing ? 'Edit Class / Level' : 'Create Class / Level'}</Text>
          <Text style={styles.sub}>Classes link a branch and course to batches and admissions.</Text>

          <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
            {errorMsg ? <Text style={styles.errBox}>{errorMsg}</Text> : null}

            <OptionPicker
              label="Branch"
              required
              value={branchId}
              onSelect={(val) => {
                setBranchId(val);
                const stillValid = courses.some(
                  (c) => c.id === courseId && c.isActive && (!c.branchId || c.branchId === val)
                );
                if (!stillValid) setCourseId('');
              }}
              options={activeBranches.map((b) => ({
                label: `${b.name} (${b.code})`,
                subtitle: `${b.city}, ${b.state}`,
                value: b.id,
              }))}
              disabled={!isSuperAdmin}
              emptyMessage="No active branches found. Create a branch first."
            />

            <OptionPicker
              label="Course"
              required
              value={courseId}
              onSelect={setCourseId}
              options={compatibleCourses.map((c) => ({
                label: `${c.name} (${c.code})`,
                subtitle: c.branch ? c.branch.name : 'All Branches',
                value: c.id,
              }))}
              disabled={!branchId}
              emptyMessage={
                branchId
                  ? 'No active courses available for this branch. Create a course first.'
                  : 'Select a branch first.'
              }
            />

            <FormField
              label="Class / Level Name"
              required
              placeholder="Standard 10"
              value={name}
              onChangeText={setName}
            />
            <FormField
              label="Level Tag (Optional)"
              placeholder="Board / Foundation / Science"
              value={level}
              onChangeText={setLevel}
            />
          </ScrollView>

          <View style={styles.footerBtns}>
            <Button title="Cancel" variant="secondary" compact onPress={onClose} style={{ flex: 1 }} />
            <Button
              title={editing ? 'Update Class' : 'Create Class'}
              compact
              loading={mutation.isPending}
              onPress={handleSave}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.lg,
    maxHeight: '88%',
  },
  sub: { fontSize: 12.5, color: colors.slateMuted, marginTop: 4, marginBottom: 10 },
  scroll: { maxHeight: 430 },
  errBox: {
    backgroundColor: colors.overdueBg,
    borderWidth: 1,
    borderColor: colors.overdueBorder,
    borderRadius: radius.sm,
    padding: 10,
    color: colors.overdue,
    fontSize: 12.5,
    marginBottom: spacing.md,
  },
  footerBtns: { flexDirection: 'row', gap: 10, marginTop: 12 },
});
