export type RoleType = 'SUPER_ADMIN' | 'BRANCH_ADMIN' | 'STAFF' | 'TEACHER' | 'STUDENT' | 'PARENT';

export type StudentStatus = 'ACTIVE' | 'INACTIVE' | 'COMPLETED' | 'LEFT';
export type StudentType = 'HOSTELLER' | 'TRAVELLING';
export type ArchiveSource = 'MANUAL' | 'BRANCH_CASCADE' | 'BATCH_CASCADE';
export type FeeStatus = 'PAID' | 'PENDING' | 'PARTIAL' | 'OVERDUE' | 'REFUNDED' | 'CANCELLED';
export type PaymentMethod = 'CASH' | 'UPI' | 'BANK_TRANSFER' | 'CHEQUE' | 'ONLINE_GATEWAY';
export type PaymentRecordStatus =
  | 'VERIFIED'
  | 'PENDING_VERIFICATION'
  | 'FAILED'
  | 'CANCELLED'
  | 'REVERSED'
  | 'REFUNDED';

export interface StaffPermissions {
  canViewStudents: boolean;
  canRegisterStudents: boolean;
  canEditStudents: boolean;
  canCollectFees: boolean;
  canApplyDiscounts: boolean;
  canIssueReceipts: boolean;
  canImportExcel: boolean;
  canExportData: boolean;
  canViewReports: boolean;
  canManageBatches: boolean;
}

export interface AuthUser {
  id: string;
  email: string;
  mobile: string | null;
  fullName: string;
  avatarUrl: string | null;
  roleType: RoleType;
  isActive?: boolean;
  lastLoginAt?: string | null;
  showOnboardingWelcome?: boolean;
  branch: { id: string; name: string; code: string } | null;
  permissions: StaffPermissions;
  studentProfile?: { id: string; studentCode: string } | null;
  linkedChildren?: {
    id: string;
    studentCode: string;
    fullName: string;
    branch?: { name: string };
    course?: { name: string };
    academicClass?: { name: string };
  }[];
}

export interface BranchItem {
  id: string;
  code: string;
  name: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  email: string;
  isActive: boolean;
  isArchived?: boolean;
  archivedAt?: string | null;
  archiveReason?: string | null;
  _count?: { students: number; teachers: number; batches: number };
  stats?: {
    students: number;
    teachers: number;
    batches: number;
    totalCollected: number;
    totalPending: number;
  };
}

export interface CourseItem {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  defaultFee: number | string;
  durationMonths: number;
  branchId: string | null;
  isActive: boolean;
  branch?: { id: string; name: string } | null;
  _count?: { students: number; batches: number; classes: number };
}

export interface ClassItem {
  id: string;
  name: string;
  level?: string | null;
  courseId: string;
  branchId: string;
  isActive: boolean;
  course?: { id: string; name: string };
  branch?: { id: string; name: string };
  _count?: { batches: number; students: number };
}

export interface AcademicYearItem {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
}

export interface BatchItem {
  id: string;
  code: string;
  name: string;
  timing: string;
  capacity: number;
  courseId?: string | null;
  classId?: string | null;
  branchId: string;
  academicYearId?: string | null;
  startDate: string | null;
  endDate: string | null;
  defaultFee: number;
  isActive: boolean;
  isArchived: boolean;
  archivedAt: string | null;
  deletedAt?: string | null;
  course?: { id: string; name: string } | null;
  academicClass?: { id: string; name: string } | null;
  branch: { id: string; name: string; code: string };
  academicYear?: { id: string; name: string } | null;
  assignedStaff?: { teacherId: string; fullName: string; subject: string | null }[];
  financials?: {
    studentCount: number;
    activeStudentCount?: number;
    totalPayable: number;
    totalCollected: number;
    totalPending: number;
  };
  _count?: { students: number; teachers: number };
}

export interface FeeAssignmentItem {
  id: string;
  studentId: string;
  enrollmentId?: string | null;
  title: string;
  feeType: string;
  frequency: string;
  baseAmount: number | string;
  additionalCharges: number | string;
  discountAmount: number | string;
  scholarshipAmount: number | string;
  lateFeeAmount: number | string;
  totalPayable: number | string;
  paidAmount: number | string;
  remainingAmount: number | string;
  status: FeeStatus;
  dueDate: string;
  notes: string | null;
  enrollment?: {
    id: string;
    batchId: string;
    branchId: string;
    rollNumber?: string | null;
    studentReferenceSnapshot?: string | null;
    status?: StudentStatus;
    isActive?: boolean;
    isArchived?: boolean;
    branch?: { id: string; name: string; isActive?: boolean; isArchived?: boolean } | null;
    batch?: { id: string; code?: string; name: string; isActive?: boolean; isArchived?: boolean; deletedAt?: string | null } | null;
  } | null;
  student?: {
    id: string;
    studentCode: string;
    rollNumber?: string | null;
    studentReference?: string;
    fullName: string;
    mobile: string;
    studentType?: StudentType | null;
    academicYearId?: string;
    classId?: string;
    branch?: { id: string; name: string };
    course?: { id?: string; name: string };
    academicClass?: { id?: string; name: string };
    batch?: { id: string; code?: string; name: string };
  };
  academicYear?: { id?: string; name: string };
}

export interface ReceiptItem {
  id: string;
  receiptNumber: string;
  feePaymentId: string;
  studentId: string;
  enrollmentId?: string | null;
  branchId: string;
  studentName: string;
  studentCode: string;
  studentReference?: string;
  rollNumberSnapshot?: string | null;
  studentReferenceSnapshot?: string | null;
  className?: string;
  courseName?: string;
  batchName: string | null;
  totalCourseFees: number | string | null;
  previouslyPaid: number | string | null;
  amountPaid: number | string;
  amountInWords: string | null;
  paymentMethod: string;
  previousBalance: number | string;
  remainingBalance: number | string;
  transactionRef: string | null;
  paymentDate: string;
  issuedBy: string;
  branch?: BranchItem;
  enrollment?: {
    id: string;
    batchId: string;
    branchId?: string;
    rollNumber?: string | null;
    studentReferenceSnapshot?: string | null;
    branch?: { id?: string; name: string } | null;
    batch?: { id?: string; code?: string; name: string } | null;
  } | null;
  student?: {
    id?: string;
    studentCode?: string;
    rollNumber?: string | null;
    mobile?: string | null;
    fatherName?: string | null;
    studentType?: StudentType | null;
    academicYearId?: string;
    classId?: string;
    batchId?: string;
    branch?: { id?: string; name: string } | null;
    academicClass?: { id?: string; name: string } | null;
    batch?: { id?: string; code?: string; name: string } | null;
    academicYear?: { name: string } | null;
    parents?: { parent: { fullName: string; mobile: string } }[];
  } | null;
  feePayment?: {
    feeAssignmentId?: string;
    status: PaymentRecordStatus;
    isRefund?: boolean;
    feeAssignment?: {
      id: string;
      status?: FeeStatus;
      remainingAmount: number | string;
      discountAmount?: number | string;
      scholarshipAmount?: number | string;
      academicYear?: { name: string } | null;
    } | null;
  } | null;
}

export interface PaymentItem {
  id: string;
  studentId: string;
  enrollmentId?: string | null;
  feeAssignmentId: string;
  amount: number | string;
  paymentDate: string;
  paymentMethod: PaymentMethod;
  referenceNumber: string | null;
  status: PaymentRecordStatus;
  notes: string | null;
  isCorrection: boolean;
  isRefund: boolean;
  correctionReason: string | null;
  recordedBy?: { fullName: string } | null;
  enrollment?: {
    id: string;
    batchId: string;
    rollNumber?: string | null;
    studentReferenceSnapshot?: string | null;
    batch?: { id?: string; code?: string; name: string } | null;
    branch?: { id?: string; name: string } | null;
  } | null;
  student?: {
    id: string;
    studentCode: string;
    rollNumber?: string | null;
    studentReference?: string;
    fullName: string;
    studentType?: StudentType | null;
    academicYearId?: string;
    classId?: string;
    course?: { name: string };
    academicClass?: { id?: string; name: string };
    batch?: { id?: string; code?: string; name: string };
  };
  branch?: { id?: string; name: string; code?: string };
  feeAssignment?: { id: string; title: string; remainingAmount: number | string; status: FeeStatus };
  receipt?: ReceiptItem | null;
}

export interface StudentBatchEnrollmentItem {
  id: string;
  studentId: string;
  branchId: string;
  batchId: string;
  rollNumber?: string | null;
  studentReferenceSnapshot?: string | null;
  studentReference: string;
  admissionDate: string;
  totalCourseFees: number | string;
  discount: number | string;
  feeFrequency: string;
  status: StudentStatus;
  isActive: boolean;
  isPrimary: boolean;
  isArchived: boolean;
  isArchivedScope?: boolean;
  isOperational?: boolean;
  archivedAt?: string | null;
  archiveSource?: ArchiveSource | null;
  archiveReason?: string | null;
  withdrawnAt?: string | null;
  withdrawnReason?: string | null;
  completedAt?: string | null;
  promotedFromEnrollmentId?: string | null;
  branch: { id: string; name: string; code: string; isActive?: boolean; isArchived?: boolean };
  batch: {
    id: string;
    name: string;
    code: string;
    timing?: string;
    isActive?: boolean;
    isArchived?: boolean;
    deletedAt?: string | null;
  };
  academicYear?: AcademicYearItem | null;
  feeSummary?: {
    totalPayable: number;
    totalPaid: number;
    totalRemaining: number;
    rawRemaining?: number;
    status: FeeStatus;
  };
}

export interface StudentMatchEnrollmentSummary {
  id: string;
  batchId: string;
  batchName: string;
  batchCode: string;
  branchId: string;
  branchName: string;
  academicYearName: string | null;
  rollNumber: string | null;
  studentReference: string;
  admissionDate: string;
  status: StudentStatus;
  isActive: boolean;
  isArchived: boolean;
  isOperational: boolean;
}

export interface StudentMatchItem {
  id: string;
  studentCode: string;
  fullName: string;
  firstName: string | null;
  fatherName: string | null;
  surname: string | null;
  mobile: string;
  alternateMobile: string | null;
  email: string | null;
  branchId: string;
  branchName: string;
  currentBatchId: string;
  currentBatchName: string;
  currentBatchCode: string;
  currentRollNumber: string | null;
  status: StudentStatus;
  isActive: boolean;
  isArchived: boolean;
  alreadyEnrolledInTargetBatch: boolean;
  targetBatchEnrollmentStatus: string | null;
  matchReasons: string[];
  recommendedAction:
    | 'BLOCK_DUPLICATE_BATCH'
    | 'PROMOTE_OR_ENROLL'
    | 'ENROLL_NEW_BATCH'
    | 'SEPARATE_SIBLING_ALLOWED';
  enrollments: StudentMatchEnrollmentSummary[];
}

export interface StudentMatchCheckResponse {
  hasMatches: boolean;
  matches: StudentMatchItem[];
}

export interface EnrollExistingStudentResponse {
  student: StudentListItem | null;
  enrollment: StudentBatchEnrollmentItem;
  studentReference: string;
  feeAssignment: FeeAssignmentItem;
  initialReceipt?: { id: string; receiptNumber: string } | null;
}

export interface StudentListItem {
  id: string;
  studentCode: string;
  studentReference?: string;
  rollNumber?: string | null;
  firstName?: string | null;
  fullName: string;
  fatherName: string | null;
  surname?: string | null;
  motherName: string | null;
  mobile: string;
  alternateMobile: string | null;
  email: string | null;
  gender: 'MALE' | 'FEMALE' | 'OTHER';
  dob: string | null;
  address: string | null;
  admissionDate: string;
  totalCourseFees: number | string;
  discount: number | string;
  studentType?: StudentType | null;
  status: StudentStatus;
  isActive: boolean;
  isArchived?: boolean;
  archivedAt?: string | null;
  archiveSource?: ArchiveSource | null;
  archiveReason?: string | null;
  withdrawnAt?: string | null;
  withdrawnReason?: string | null;
  branch: { id: string; name: string; code: string; isActive?: boolean; isArchived?: boolean };
  course?: { id: string; name: string } | null;
  academicClass?: { id: string; name: string } | null;
  batch: {
    id: string;
    name: string;
    code?: string;
    isActive?: boolean;
    isArchived?: boolean;
    deletedAt?: string | null;
  };
  feeSummary: {
    totalFees: number;
    paidFees: number;
    pendingFees: number;
    status: FeeStatus;
  };
}

export type BatchImportMatchStatus =
  | 'NEW_STUDENT'
  | 'EXISTING_STUDENT_MATCH'
  | 'ALREADY_ENROLLED_IN_TARGET_BATCH'
  | 'ROLL_NUMBER_CONFLICT';

export type BatchImportResolutionAction =
  | 'NEW_STUDENT'
  | 'ENROLL_EXISTING'
  | 'CREATE_NEW_STUDENT'
  | 'SKIP';

export interface BatchImportPreviewRow {
  rowNumber: number;
  firstName: string;
  fatherName: string;
  surname: string;
  fullName: string;
  rollNumber: string;
  mobile: string;
  alternateMobile?: string;
  dob: string;
  gender: 'MALE' | 'FEMALE' | 'OTHER' | '';
  address: string;
  studentType: StudentType | '';
  email?: string;
  branchName?: string;
  courseName?: string;
  className?: string;
  batchName?: string;
  studentReference?: string;
  isValid: boolean;
  isDuplicate: boolean;
  duplicateReason?: string;
  matchStatus?: BatchImportMatchStatus;
  needsResolution?: boolean;
  suggestedAction?: BatchImportResolutionAction;
  matchedStudents?: StudentMatchItem[];
  errors: string[];
}

export interface BatchImportPreviewResponse {
  fileName: string;
  detectedFormat: 'XLSX' | 'XLS' | 'CSV';
  batch: {
    id: string;
    code: string;
    name: string;
    branchId: string;
    branchName: string;
    courseName?: string;
    className?: string;
    academicYearName?: string;
    capacity: number;
    enrolledCount: number;
    remainingCapacity: number;
  };
  totalRows: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  matchedExistingCount?: number;
  needsResolutionCount?: number;
  importableCount: number;
  capacityExceeded: boolean;
  capacityMessage?: string;
  rows: BatchImportPreviewRow[];
}

export interface BatchImportCommitResponse {
  importedCount: number;
  createdNewCount?: number;
  enrolledExistingCount?: number;
  skippedCount?: number;
  failedCount: number;
  failedRows: { rowNumber: number; fullName: string; reason: string }[];
  batch: {
    id: string;
    code: string;
    name: string;
    branchName: string;
    courseName?: string;
    className?: string;
    academicYearName?: string;
    capacity: number;
    previousEnrolledCount: number;
    updatedEnrolledCount: number;
  };
  importedStudents: {
    id: string;
    studentCode: string;
    studentReference?: string;
    rollNumber: string;
    fullName: string;
    mobile: string;
    studentType: StudentType;
    action?: 'CREATED' | 'CREATED_SHARED_CONTACT' | 'ENROLLED_EXISTING';
    enrollmentId?: string;
  }[];
}

export interface BatchStudentItem {
  id: string;
  studentCode: string;
  studentReference?: string;
  rollNumber?: string | null;
  firstName?: string | null;
  fatherName?: string | null;
  surname?: string | null;
  fullName: string;
  mobile: string;
  alternateMobile?: string | null;
  email?: string | null;
  studentType?: StudentType | null;
  status: StudentStatus;
  isActive: boolean;
  admissionDate: string;
  feeSummary: {
    totalPayable: number;
    paidAmount: number;
    remainingAmount: number;
    status: FeeStatus;
  };
}

export interface BatchStudentsPageResponse {
  batch: {
    id: string;
    code: string;
    name: string;
  };
  data: BatchStudentItem[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface WithdrawStudentResponse {
  withdrawn: boolean;
  student: {
    id: string;
    studentCode: string;
    studentReference: string;
    rollNumber: string | null;
    fullName: string;
    batchId: string;
    branchId: string;
    status: StudentStatus;
    isActive: boolean;
    withdrawnAt: string;
    withdrawnReason: string;
  };
  batch: {
    id: string;
    code: string;
    name: string;
  };
  financialSummary: {
    preservedPaidAmount: number;
    cancelledUnpaidAmount: number;
    cancelledAssignmentCount: number;
    preservedPaymentCount: number;
    preservedReceiptCount: number;
  };
}

export interface StudentDetailResponse extends Omit<StudentListItem, 'feeSummary'> {
  userId?: string | null;
  user?: { id: string; isActive: boolean } | null;
  academicYear?: AcademicYearItem | null;
  parents: {
    id: string;
    relation: string;
    parent: { id: string; fullName: string; mobile: string; email: string | null };
  }[];
  enrollments?: StudentBatchEnrollmentItem[];
  feeAssignments: FeeAssignmentItem[];
  payments: PaymentItem[];
  receipts: ReceiptItem[];
  feeSummary?: {
    totalPayable: number;
    totalPaid: number;
    totalRemaining: number;
  };
  historicalFeeSummary?: {
    totalPayable: number;
    totalPaid: number;
    totalRemaining: number;
  };
}

export interface AdminDashboardResponse {
  dateRange: {
    todayStart: string;
    monthStart: string;
    yearStart: string;
    upcomingWindowEnd: string;
  };
  metricDefinitions: Record<string, string>;
  kpis: {
    totalStudents: number;
    totalTeachers: number;
    totalBranches: number;
    totalFeesExpected: number;
    totalFeeCollection: number;
    totalPendingFees: number;
    monthlyCollection: number;
    collectionToday: number;
    overdueFees: number;
    totalTransactions: number;
  };
  charts: {
    monthlyRevenue: { month: string; collected: number; admissions: number }[];
    paidVsPending: { name: string; value: number }[];
    batchCollection: {
      batchId: string;
      batchName: string;
      code: string;
      courseName: string;
      expected: number;
      collected: number;
      pending: number;
    }[];
    feeStatusBreakdown: { paid: number; partial: number; pending: number; overdue: number };
  };
  recent: {
    payments: PaymentItem[];
    upcomingInstallments: {
      assignmentId: string;
      title: string;
      dueDate: string;
      remainingAmount: number;
      status: FeeStatus;
      student: {
        id: string;
        studentCode: string;
        studentReference?: string;
        rollNumber?: string | null;
        fullName: string;
        mobile: string;
        branch?: { name: string };
        batch: { code?: string; name: string };
      };
    }[];
    overdueStudents: {
      assignmentId: string;
      title: string;
      dueDate: string;
      remainingAmount: number;
      status: FeeStatus;
      student: {
        id: string;
        studentCode: string;
        studentReference?: string;
        rollNumber?: string | null;
        fullName: string;
        mobile: string;
        branch?: { name: string };
        batch: { code?: string; name: string };
      };
    }[];
  };
}

export interface TeacherDashboardResponse {
  teacher: {
    id: string;
    fullName: string;
    email: string;
    mobile: string;
    subjects?: string[];
    branch?: { id: string; name: string; code: string } | null;
  };
  batches: {
    id: string;
    code: string;
    name: string;
    timing: string;
    capacity: number;
    assignedSubject: string | null;
    course?: { id: string; name: string } | null;
    academicClass?: { id: string; name: string } | null;
    _count: { students: number };
  }[];
  students: {
    id: string;
    studentCode: string;
    studentReference?: string;
    rollNumber?: string | null;
    fullName: string;
    mobile: string;
    email: string | null;
    branch?: { name: string };
    course?: { name: string } | null;
    academicClass?: { name: string } | null;
    batch: { code?: string; name: string; timing: string };
  }[];
}

export interface OfficialReceiptBranding {
  academyName: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  gstNumber: string | null;
  gstDisplay: string;
  footerNote: string;
  authorizedSignatory: string;
}

export interface AcademySettingsData {
  settings: {
    id: string;
    academyName: string;
    tagline: string;
    logoUrl: string | null;
    email: string;
    phone: string;
    website: string;
    address: string;
    gstNumber: string | null;
    defaultCurrency: string;
    receiptPrefix: string;
    receiptFormat: 'ACADEMIC_YEAR_SLASH' | 'LEGACY_DASH';
    receiptFooterNote: string;
    authorizedSignatory: string;
    defaultLateFee: number | string;
    reminderDaysBefore: number;
    reminderOnDueDate: boolean;
    reminderDaysAfter: number;
    enableSmsReminders: boolean;
    enableWhatsappReminders: boolean;
    updatedAt?: string;
  } | null;
  academicYears: AcademicYearItem[];
  integrations: {
    googleSignInConfigured: boolean;
    cashCollectionOnly?: boolean;
    gstConfigured?: boolean;
    pushNotificationsConfigured: boolean;
  };
}

export interface StudentPortalData {
  id: string;
  studentCode: string;
  studentReference?: string;
  rollNumber?: string | null;
  fullName: string;
  email: string | null;
  mobile: string;
  branch: { id: string; name: string; code: string };
  course?: { id: string; name: string } | null;
  academicClass?: { id: string; name: string } | null;
  batch: { id: string; code?: string; name: string; timing?: string };
  academicYear?: { id: string; name: string } | null;
  feeAssignments: FeeAssignmentItem[];
  payments: PaymentItem[];
  receipts: ReceiptItem[];
}

export interface StudentDashboardResponse {
  student: StudentPortalData;
  feeOverview: {
    totalFees: number;
    paidFees: number;
    pendingFees: number;
    nextDueDate: string | null;
    status: FeeStatus;
  };
}

export interface ParentDashboardResponse {
  children: {
    id: string;
    studentCode: string;
    studentReference?: string;
    rollNumber?: string | null;
    fullName: string;
    branchName: string;
    courseName: string;
    className: string;
    batchName: string;
    totalFees: number;
    paidFees: number;
    pendingFees: number;
  }[];
  activeChild: StudentPortalData | null;
}

export interface DeleteBatchResponse {
  deleted: boolean;
  id: string;
  name: string;
  code: string;
  deletedAt: string;
  undoWindowSeconds: number;
  preservedStudentCount: number;
}

export interface RestoreBatchResponse {
  restored: boolean;
  id: string;
  name: string;
  code: string;
  restoredAt: string;
  restoredStudentCount?: number;
  batch?: BatchItem | null;
}

export interface ArchivedBranchRecord {
  id: string;
  code: string;
  name: string;
  city: string;
  state: string;
  phone: string;
  email: string;
  isActive: boolean;
  isArchived: boolean;
  archivedAt: string | null;
  archiveReason: string | null;
  archivedStudentCount: number;
  archivedBatchCount: number;
}

export interface ArchivedStudentRecord {
  id: string;
  enrollmentId?: string;
  studentCode: string;
  studentReference: string;
  rollNumber: string | null;
  fullName: string;
  mobile: string;
  studentType?: StudentType | null;
  status: StudentStatus;
  isArchived: boolean;
  archivedAt: string | null;
  archiveSource: ArchiveSource | null;
  archiveReason: string | null;
  branchId: string;
  batchId: string;
  branch: { id: string; code: string; name: string; isActive: boolean; isArchived: boolean };
  batch: {
    id: string;
    code: string;
    name: string;
    isActive: boolean;
    isArchived: boolean;
    deletedAt: string | null;
  };
  canRestoreDirectly: boolean;
  restoreBlocker: string | null;
  feeSummary: {
    totalPayable: number;
    paidAmount: number;
    remainingAmount: number;
    status: FeeStatus;
  };
}

export interface ArchivedBatchRecord {
  id: string;
  code: string;
  name: string;
  timing: string;
  branchId: string;
  branch: { id: string; code: string; name: string; isActive: boolean; isArchived: boolean };
  isActive: boolean;
  isArchived: boolean;
  deletedAt: string | null;
  archivedAt: string | null;
  archiveSource: ArchiveSource | null;
  archiveReason: string | null;
  archivedStudentCount: number;
  totalStudentCount: number;
  canRestoreDirectly: boolean;
  restoreBlocker: string | null;
}

export interface ArchiveListResponse {
  permissions: {
    canManageBranches: boolean;
  };
  counts: {
    branches: number;
    students: number;
    batches: number;
  };
  archivedBranches: ArchivedBranchRecord[];
  archivedStudents: ArchivedStudentRecord[];
  archivedBatches: ArchivedBatchRecord[];
}

export interface ArchiveBranchResponse {
  archived: boolean;
  branch: BranchItem | null;
  cascadedBatchCount: number;
  cascadedStudentCount: number;
}

export interface RestoreBranchResponse {
  restored: boolean;
  branch: BranchItem | null;
  restoredBatchCount: number;
  restoredStudentCount: number;
}

export interface ArchiveStudentResponse {
  archived: boolean;
  student: StudentListItem | null;
  studentReference: string;
  financialSummary: {
    preservedPaidAmount: number;
    excludedOutstandingAmount: number;
    preservedPaymentCount: number;
    preservedReceiptCount: number;
  };
}

export interface RestoreStudentResponse {
  restored: boolean;
  student: StudentListItem | null;
  studentReference: string;
}
