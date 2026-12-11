import { useState } from 'react';
import {
  Check,
  ClipboardCopy,
  PhoneCall,
  Printer,
  Store,
  Truck,
} from 'lucide-react';
import {
  formatINR,
  formatMinutesToDateTime,
  SCENARIO_META,
} from '../data/initialDataset';
import {
  Shop,
  ShopId,
  StaffHandoffSlips,
} from '../types/supplyChain';
import { StatusBadge } from './StatusBadge';

interface StaffActionSlipsProps {
  slips: StaffHandoffSlips;
  shops: Record<ShopId, Shop>;
  approvedPlanId: 'A' | 'B' | null;
  disruptionActive: boolean;
}

type SlipTab = 'dispatch' | 'receiving' | 'reschedule';

const SHOP_LIST: ShopId[] = ['rau', 'vijay'];

export function StaffActionSlips({
  slips,
  shops,
  approvedPlanId,
  disruptionActive,
}: StaffActionSlipsProps) {
  const [activeTab, setActiveTab] = useState<SlipTab>('dispatch');
  const [copied, setCopied] = useState(false);

  const handleCopySlips = () => {
    const lines: string[] = [];
    lines.push(
      `SAVE THE ORDERS // STAFF HANDOFF SLIPS (PLAN ${approvedPlanId ?? 'DRAFT'})`
    );
    lines.push(`Product: ${SCENARIO_META.product}`);
    lines.push('');
    lines.push('[DISPATCH SLIP]');
    if (slips.dispatchSlips.length === 0) {
      lines.push('  No backup dispatches scheduled.');
    } else {
      for (const d of slips.dispatchSlips) {
        lines.push(
          `  - ${d.quoteId} (${d.sourceName} -> ${d.shopName}): ${d.units}u · ETA ${formatMinutesToDateTime(d.etaMinutes)} · ${formatINR(d.totalCost)}`
        );
      }
    }
    lines.push('');
    lines.push('[SHOP RECEIVING]');
    for (const shopId of SHOP_LIST) {
      lines.push(`  ${shops[shopId].name}:`);
      for (const item of slips.receivingByShop[shopId]) {
        lines.push(
          `  - ${item.orderId}: ${item.units}u due ${formatMinutesToDateTime(item.deadlineMinutes)} [${item.status}] (${item.fulfillmentSource})`
        );
      }
    }
    lines.push('');
    lines.push('[CUSTOMER RESCHEDULE]');
    if (slips.customerCallList.length === 0) {
      lines.push('  Zero delayed pickups.');
    } else {
      for (const c of slips.customerCallList) {
        lines.push(
          `  - ${c.orderId} (${c.shopName}): Short ${c.shortfall}u · Orig ${formatMinutesToDateTime(c.originalDeadlineMinutes)} -> Proposed ${formatMinutesToDateTime(c.suggestedRescheduleMinutes)}`
        );
      }
    }

    navigator.clipboard.writeText(lines.join('\n')).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  const totalSafe =
    slips.receivingByShop.rau.length + slips.receivingByShop.vijay.length;

  return (
    <section
      aria-label="Staff Handoff Slips"
      className="rounded-lg border border-slate-800 bg-[#0F1623] p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <h2 className="font-mono text-sm font-semibold text-slate-100">
            STAFF HANDOFF SLIPS
          </h2>
          <p className="font-mono text-[11px] text-slate-400">
            {approvedPlanId
              ? `PLAN ${approvedPlanId} EXECUTED · DISPATCH LOCKED`
              : disruptionActive
              ? 'DRAFT PREVIEW · APPROVE PLAN A OR B TO DISPATCH'
              : 'NORMAL SUPPLY · ZERO BACKUP TRANSFERS'}
          </p>
        </div>

        <div className="flex items-center gap-2 no-print">
          <button
            type="button"
            onClick={handleCopySlips}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-[#090D16] px-2.5 py-1 font-mono text-[11px] text-slate-300 hover:border-slate-500 hover:text-white cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                <span>COPIED</span>
              </>
            ) : (
              <>
                <ClipboardCopy className="h-3 w-3" aria-hidden="true" />
                <span>COPY</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-[#090D16] px-2.5 py-1 font-mono text-[11px] text-slate-300 hover:border-slate-500 hover:text-white cursor-pointer"
          >
            <Printer className="h-3 w-3" aria-hidden="true" />
            <span>PRINT</span>
          </button>
        </div>
      </div>

      {/* Tabbed Navigation */}
      <div
        role="tablist"
        aria-label="Handoff slip categories"
        className="mt-3 grid grid-cols-3 gap-1 rounded border border-slate-800 bg-[#090D16] p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'dispatch'}
          onClick={() => setActiveTab('dispatch')}
          className={`inline-flex items-center justify-center gap-1.5 rounded px-2 py-1.5 font-mono text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'dispatch'
              ? 'bg-slate-800 text-emerald-300'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Truck className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Dispatch ({slips.dispatchSlips.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'receiving'}
          onClick={() => setActiveTab('receiving')}
          className={`inline-flex items-center justify-center gap-1.5 rounded px-2 py-1.5 font-mono text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'receiving'
              ? 'bg-slate-800 text-emerald-300'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Store className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Receiving ({totalSafe})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'reschedule'}
          onClick={() => setActiveTab('reschedule')}
          className={`inline-flex items-center justify-center gap-1.5 rounded px-2 py-1.5 font-mono text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'reschedule'
              ? 'bg-slate-800 text-rose-300'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <PhoneCall className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Reschedule ({slips.customerCallList.length})</span>
        </button>
      </div>

      {/* Tab Content */}
      <div className="mt-3">
        {activeTab === 'dispatch' && (
          <div>
            {slips.dispatchSlips.length === 0 ? (
              <div className="rounded border border-dashed border-slate-800 bg-[#090D16] px-4 py-6 text-center font-mono text-xs text-slate-500">
                {approvedPlanId
                  ? 'Zero transfers required under approved plan.'
                  : 'No transfers dispatched yet. Approve Plan A or Plan B to generate dispatch slips.'}
              </div>
            ) : (
              <ul className="space-y-2">
                {slips.dispatchSlips.map((slip) => (
                  <li
                    key={slip.id}
                    className="rounded border border-slate-800 bg-[#090D16] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-emerald-300">
                        {slip.quoteId} · {slip.sourceName} → {slip.shopName}
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-100 tabular-nums">
                        {formatINR(slip.totalCost)}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
                      <span>
                        {slip.units}u · {SCENARIO_META.product}
                        {slip.dispatchFee ? ` (+${formatINR(slip.dispatchFee)} rush fee)` : ''}
                      </span>
                      <span>ETA {formatMinutesToDateTime(slip.etaMinutes)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {activeTab === 'receiving' && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {SHOP_LIST.map((shopId) => {
              const items = slips.receivingByShop[shopId];
              return (
                <div
                  key={shopId}
                  className="rounded border border-slate-800 bg-[#090D16] p-3"
                >
                  <div className="mb-2 flex items-center justify-between border-b border-slate-800 pb-1.5">
                    <span className="font-mono text-xs font-semibold text-slate-200">
                      {shops[shopId].name}
                    </span>
                    <span className="font-mono text-[11px] text-emerald-400 tabular-nums">
                      {items.length} SAFE
                    </span>
                  </div>
                  {items.length === 0 ? (
                    <div className="font-mono text-[11px] text-slate-500">
                      No confirmed pickups at this location.
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-800/80">
                      {items.map((item) => (
                        <li key={item.orderId} className="py-2 first:pt-0 last:pb-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-semibold text-slate-100 tabular-nums">
                              {item.orderId} · {item.units}u ·{' '}
                              {formatMinutesToDateTime(item.deadlineMinutes)}
                            </span>
                            <StatusBadge status={item.status} />
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400">
                            {item.fulfillmentSource}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {activeTab === 'reschedule' && (
          <div>
            {slips.customerCallList.length === 0 ? (
              <div className="rounded border border-emerald-500/20 bg-emerald-500/5 px-4 py-6 text-center font-mono text-xs text-emerald-400">
                ALL PICKUPS ON SCHEDULE — ZERO RESCHEDULE CALLS NEEDED
              </div>
            ) : (
              <ul className="space-y-2">
                {slips.customerCallList.map((call) => (
                  <li
                    key={call.orderId}
                    className="rounded border border-rose-500/30 bg-[#090D16] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-rose-300">
                        {call.orderId} · {call.shopName}
                        {call.isVip ? ' [VIP]' : ''}
                      </span>
                      <span className="font-mono text-xs font-semibold text-rose-400 tabular-nums">
                        -{call.shortfall}u short
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                      Orig:{' '}
                      <span className="line-through">
                        {formatMinutesToDateTime(call.originalDeadlineMinutes)}
                      </span>{' '}
                      → New:{' '}
                      <span className="font-semibold text-amber-300">
                        {formatMinutesToDateTime(call.suggestedRescheduleMinutes)}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400">
                      {call.rescheduleReason}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
