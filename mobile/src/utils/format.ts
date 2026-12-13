export function formatINR(value: number | string | null | undefined, showDecimals = false): string {
  const num = Number(value ?? 0);
  if (Number.isNaN(num)) return '₹0';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(num);
}

export function formatShortINR(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 10000000) return `${sign}₹${(abs / 10000000).toFixed(2)}Cr`;
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(2)}L`;
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(1)}k`;
  return formatINR(value);
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatPaymentMethod(method?: string | null): string {
  if (!method) return '—';
  switch (method) {
    case 'CASH':
      return 'Cash';
    case 'ONLINE_GATEWAY':
    case 'ONLINE':
      return 'Online';
    case 'BANK_TRANSFER':
      return 'Online (Bank Transfer)';
    case 'UPI':
      return 'Online (UPI)';
    case 'CHEQUE':
      return 'Online (Cheque)';
    default:
      return method.replace(/_/g, ' ');
  }
}

export function formatStudentType(studentType?: string | null): string {
  if (studentType === 'HOSTELLER') return 'Hosteller';
  if (studentType === 'TRAVELLING') return 'Travelling';
  return 'Not Classified';
}
