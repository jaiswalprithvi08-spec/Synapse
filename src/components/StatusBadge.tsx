import { AlertTriangle, CheckCircle2, Clock, ShieldCheck } from 'lucide-react';
import { OrderStatus } from '../types/supplyChain';

interface StatusBadgeProps {
  status: OrderStatus;
}

const STATUS_CONFIG: Record<
  OrderStatus,
  {
    label: string;
    className: string;
    Icon: typeof CheckCircle2;
  }
> = {
  COVERED: {
    label: 'COVERED',
    className: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
    Icon: CheckCircle2,
  },
  SAVED: {
    label: 'SAVED',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
    Icon: ShieldCheck,
  },
  AT_RISK: {
    label: 'AT_RISK',
    className: 'bg-rose-500/10 text-rose-400 border-rose-500/35',
    Icon: AlertTriangle,
  },
  DELAYED: {
    label: 'DELAYED',
    className: 'bg-rose-500/15 text-rose-300 border-rose-400/40',
    Icon: Clock,
  },
};

export function StatusBadge({ status }: StatusBadgeProps) {
  const { label, className, Icon } = STATUS_CONFIG[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-semibold tracking-tight whitespace-nowrap shrink-0 ${className}`}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
