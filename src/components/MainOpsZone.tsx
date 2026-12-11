import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Lock,
  RotateCcw,
  SlidersHorizontal,
  Unlock,
} from 'lucide-react';
import {
  formatINR,
  formatMinutesToDateTime,
  getSafetyBufferUnits,
  isoToMinutesFromStart,
  SCENARIO_META,
} from '../data/initialDataset';
import { getNetOpeningStock } from '../engine/simulationEngine';
import {
  BufferProfile,
  PickupOrder,
  ProjectionSummary,
  RecoveryPlan,
  ScheduledDelivery,
  Shop,
  ShopId,
  TransferLeg,
  TransferQuote,
  Warehouse,
} from '../types/supplyChain';
import { StatusBadge } from './StatusBadge';

interface MainOpsZoneProps {
  shops: Record<ShopId, Shop>;
  orders: PickupOrder[];
  scheduledDeliveries: ScheduledDelivery[];
  remainingWarehouse: Warehouse;
  remainingQuotes: TransferQuote[];
  disruptionActive: boolean;
  bufferProfile: BufferProfile;
  recoveryBudget: number;
  onChangeRecoveryBudget: (val: number) => void;
  backupVanDelayMinutes: number;
  onChangeBackupVanDelay: (mins: number) => void;
  onToggleVip: (orderId: string) => void;
  onUpdateDeadline: (orderId: string, deadlineMinutes: number) => void;
  projection: ProjectionSummary;
  planA: RecoveryPlan;
  planB: RecoveryPlan;
  approvedPlanId: 'A' | 'B' | null;
  approvedTransfers: TransferLeg[];
  approvedCost: number;
  remainingBudget: number;
  onApprovePlan: (plan: RecoveryPlan) => void;
  onRevertPlan: () => void;
  onDownloadReport: () => void;
}

type TimelinePreviewMode = 'LIVE' | 'PLAN_A' | 'PLAN_B';

const MIN_DEADLINE_MINS = isoToMinutesFromStart('2027-03-25T10:00');
const MAX_DEADLINE_MINS = isoToMinutesFromStart('2027-03-27T20:00');

const DEADLINE_PRESETS = [
  '2027-03-25T12:00',
  '2027-03-25T17:00',
  '2027-03-25T18:00',
  '2027-03-26T09:00',
  '2027-03-26T10:00',
  '2027-03-26T12:00',
  '2027-03-26T14:00',
  '2027-03-26T16:00',
  '2027-03-26T18:00',
  '2027-03-27T10:00',
  '2027-03-27T12:00',
  '2027-03-27T14:00',
  '2027-03-27T16:00',
  '2027-03-27T18:00',
].map((iso) => ({
  minutes: isoToMinutesFromStart(iso),
  label: formatMinutesToDateTime(isoToMinutesFromStart(iso)),
}));

export function MainOpsZone({
  shops,
  orders,
  scheduledDeliveries,
  remainingWarehouse,
  remainingQuotes,
  disruptionActive,
  bufferProfile,
  recoveryBudget,
  onChangeRecoveryBudget,
  backupVanDelayMinutes,
  onChangeBackupVanDelay,
  onToggleVip,
  onUpdateDeadline,
  projection,
  planA,
  planB,
  approvedPlanId,
  approvedTransfers,
  approvedCost,
  remainingBudget,
  onApprovePlan,
  onRevertPlan,
  onDownloadReport,
}: MainOpsZoneProps) {
  const [whatIfOpen, setWhatIfOpen] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<string>('PU-216');
  const [previewMode, setPreviewMode] = useState<TimelinePreviewMode>('LIVE');

  const hasApprovedPlan = approvedPlanId !== null;
  const netOpening = getNetOpeningStock(shops, bufferProfile);
  const bufferUnits = getSafetyBufferUnits(bufferProfile);
  const delayedOrRisk = projection.atRiskCount + projection.delayedCount;
  const needsRecovery = disruptionActive || delayedOrRisk > 0 || hasApprovedPlan;
  const selectedOrder =
    orders.find((o) => o.id === selectedOrderId) ?? orders[0];

  const displayedTimeline =
    !needsRecovery
      ? projection.timeline
      : previewMode === 'PLAN_A' && !hasApprovedPlan
      ? planA.projectedTimeline
      : previewMode === 'PLAN_B' && !hasApprovedPlan
      ? planB.projectedTimeline
      : projection.timeline;

  const renderPlanCard = (plan: RecoveryPlan, accent: 'emerald' | 'amber') => {
    const isApproved = approvedPlanId === plan.id;
    const anotherApproved = approvedPlanId !== null && approvedPlanId !== plan.id;
    const nothingToDispatch = plan.transfers.length === 0 && !disruptionActive;

    const borderClass = isApproved
      ? 'border-emerald-500 ring-1 ring-emerald-500/40'
      : accent === 'emerald'
      ? 'border-slate-800 hover:border-emerald-500/40'
      : 'border-slate-800 hover:border-amber-500/40';

    const displayCost = isApproved ? approvedCost : plan.totalCost;
    const displayRemainingBudget = isApproved
      ? remainingBudget
      : plan.remainingBudget;
    const displayProtected = isApproved ? projection.onTimeTotal : plan.totalOnTime;
    const displayDelayed = isApproved
      ? projection.delayedCount + projection.atRiskCount
      : plan.pickupsDelayed;
    const displayUnitsRescued = isApproved
      ? plan.unitsRescued +
        approvedTransfers.reduce((sum, tr) => sum + tr.units, 0)
      : plan.unitsRescued;
    const displayVipsCovered = isApproved ? projection.vipsOnTime : plan.vipsCovered;

    const budgetRatio =
      recoveryBudget > 0 ? Math.min(1, displayCost / recoveryBudget) : 0;
    const budgetBarWidth = Math.round(budgetRatio * 400);
    const protectedRatio =
      orders.length > 0 ? Math.min(1, displayProtected / orders.length) : 0;
    const protectedBarWidth = Math.round(protectedRatio * 400);

    return (
      <div
        className={`flex flex-col justify-between rounded-lg border bg-[#0F1623] p-6 transition-colors ${borderClass}`}
      >
        <div>
          <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <div
                className={`font-mono text-[11px] font-semibold ${
                  accent === 'emerald' ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {plan.id === 'A'
                  ? 'PLAN A // MAX ON-TIME PROTECTION'
                  : 'PLAN B // LOWEST COST / BUDGET SAVER'}
              </div>
              <p className="mt-1 text-xs text-slate-400">{plan.subtitle}</p>
            </div>
            {isApproved && (
              <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300 shrink-0">
                <Check className="h-3 w-3" aria-hidden="true" />
                <span>ACTIVE</span>
              </span>
            )}
          </div>

          {/* Key Metrics */}
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <div className="font-mono text-[10px] text-slate-500">COST</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-slate-100 tabular-nums">
                {formatINR(displayCost)}
              </div>
            </div>
            <div>
              <div className="font-mono text-[10px] text-slate-500">BUDGET LEFT</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-slate-200 tabular-nums">
                {formatINR(displayRemainingBudget)}
              </div>
            </div>
            <div>
              <div className="font-mono text-[10px] text-slate-500">SAVED</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-emerald-400 tabular-nums">
                {displayProtected}/{orders.length}
                {!isApproved && (
                  <span className="ml-1 text-xs font-normal text-slate-400">
                    (+{plan.pickupsSaved})
                  </span>
                )}
              </div>
            </div>
            <div>
              <div className="font-mono text-[10px] text-slate-500">DELAYED</div>
              <div
                className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${
                  displayDelayed > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {displayDelayed}
              </div>
            </div>
          </div>

          {/* Integrated SVG Telemetry Comparison Bars */}
          <div className="my-4 space-y-3.5 border-y border-slate-800 py-4">
            <div>
              <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] tabular-nums">
                <span className="text-slate-400">Budget Used</span>
                <span className="font-semibold text-amber-400">
                  {formatINR(displayCost)} / {formatINR(recoveryBudget)}
                </span>
              </div>
              <svg
                role="img"
                aria-label={`Plan ${plan.id} budget used ${formatINR(displayCost)} of ${formatINR(recoveryBudget)}`}
                viewBox="0 0 400 8"
                preserveAspectRatio="none"
                className="block h-2 w-full overflow-hidden rounded-full bg-slate-800"
              >
                <rect x="0" y="0" width="400" height="8" fill="#1E293B" />
                {budgetBarWidth > 0 && (
                  <rect
                    x="0"
                    y="0"
                    width={budgetBarWidth}
                    height="8"
                    fill="#F59E0B"
                  />
                )}
              </svg>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] tabular-nums">
                <span className="text-slate-400">Orders Protected</span>
                <span className="font-semibold text-emerald-400">
                  {displayProtected} / {orders.length}
                </span>
              </div>
              <svg
                role="img"
                aria-label={`Plan ${plan.id} orders protected ${displayProtected} of ${orders.length}`}
                viewBox="0 0 400 8"
                preserveAspectRatio="none"
                className="block h-2 w-full overflow-hidden rounded-full bg-slate-800"
              >
                <rect x="0" y="0" width="400" height="8" fill="#1E293B" />
                {protectedBarWidth > 0 && (
                  <rect
                    x="0"
                    y="0"
                    width={protectedBarWidth}
                    height="8"
                    fill="#10B981"
                  />
                )}
              </svg>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-300">
            {plan.tradeoffExplanation}
          </p>

          {/* Transfer Legs */}
          <div className="mt-4">
            <div className="mb-2 flex items-center justify-between font-mono text-[11px] text-slate-400">
              <span>TRANSFER LEGS</span>
              <span className="tabular-nums">
                VIPs: {displayVipsCovered}/{plan.vipsTotal}
              </span>
            </div>
            {(isApproved ? approvedTransfers : plan.transfers).length === 0 ? (
              <div className="rounded border border-dashed border-slate-800 bg-[#090D16] px-3 py-3 text-center font-mono text-[11px] text-slate-500">
                {disruptionActive
                  ? 'No feasible transfers within constraints.'
                  : 'Supplier active — zero transfers needed.'}
              </div>
            ) : (
              <div className="overflow-x-auto rounded border border-slate-800 bg-[#090D16]">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-500">
                      <th className="px-3 py-2 font-medium">Quote / Target</th>
                      <th className="px-2 py-2 text-right font-medium">Qty</th>
                      <th className="px-3 py-2 text-right font-medium">Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {(isApproved ? approvedTransfers : plan.transfers).map((tr) => (
                      <tr key={tr.id}>
                        <td className="px-3 py-2 text-slate-200">
                          {tr.quoteId} → {shops[tr.shopId].name}{' '}
                          <span className="text-slate-500">({tr.targetOrderId})</span>
                          {tr.dispatchFee && (
                            <span className="ml-1 text-[10px] text-amber-400">
                              +{formatINR(tr.dispatchFee)} fee
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right text-slate-200 tabular-nums">
                          {tr.units}u
                        </td>
                        <td className="px-3 py-2 text-right text-slate-100 tabular-nums">
                          {formatINR(tr.totalCost)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Plan Action Footer */}
        <div className="mt-5 flex items-center justify-between gap-2 border-t border-slate-800 pt-4">
          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            +{displayUnitsRescued}u rescued
          </span>

          {isApproved ? (
            <button
              type="button"
              onClick={onRevertPlan}
              className="inline-flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 font-mono text-xs font-semibold text-rose-300 hover:bg-rose-500/20 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>[REJECT / REVERT]</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={anotherApproved || nothingToDispatch}
              onClick={() => onApprovePlan(plan)}
              className={`inline-flex items-center gap-1.5 rounded border px-3.5 py-1.5 font-mono text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${
                accent === 'emerald'
                  ? 'border-emerald-500/60 bg-emerald-600 text-white hover:bg-emerald-500'
                  : 'border-amber-500/60 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
              }`}
            >
              <span>[APPROVE PLAN {plan.id}]</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  const activeTransfersForBars = hasApprovedPlan
    ? approvedTransfers
    : !needsRecovery
    ? []
    : previewMode === 'PLAN_A'
    ? planA.transfers
    : previewMode === 'PLAN_B'
    ? planB.transfers
    : [];

  const storeSummaries = (['rau', 'vijay'] as const).map((shopId) => {
    const label = shopId === 'rau' ? 'Rau Shop' : 'Vijay Nagar Shop';
    const openingNet = netOpening[shopId];
    const scheduledInbound = disruptionActive
      ? 0
      : scheduledDeliveries
          .filter((d) => d.shopId === shopId)
          .reduce((sum, d) => sum + d.units, 0);
    const transferInbound = activeTransfersForBars
      .filter((t) => t.shopId === shopId)
      .reduce((sum, t) => sum + t.units, 0);
    const availableStock = openingNet + scheduledInbound + transferInbound;
    const totalDemand = orders
      .filter((o) => o.shopId === shopId)
      .reduce((sum, o) => sum + o.units, 0);
    const shortfallGap = Math.max(0, totalDemand - availableStock);
    const surplusUnits = Math.max(0, availableStock - totalDemand);

    const stockRatio =
      totalDemand > 0 ? Math.min(1, availableStock / totalDemand) : 1;
    const stockWidth = Math.round(stockRatio * 400);
    const gapWidth = Math.max(0, 400 - stockWidth);

    return {
      shopId,
      label,
      availableStock,
      totalDemand,
      shortfallGap,
      surplusUnits,
      stockWidth,
      gapWidth,
    };
  });

  return (
    <div className="space-y-8">
      {/* Unified Store Summary Header with Integrated SVG Stock vs. Demand Bars */}
      <section
        aria-label="Store Summary Header"
        className="rounded-lg border border-slate-800 bg-[#0F1623] p-6"
      >
        <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
          <div>
            <div className="font-mono text-[10px] text-slate-400">
              ON-TIME PICKUPS
            </div>
            <div className="mt-1 font-mono text-xl font-semibold text-emerald-400 tabular-nums">
              {projection.onTimeTotal}/{projection.totalOrders}
              <span className="ml-2 text-xs font-normal text-slate-400">
                VIP {projection.vipsOnTime}/{projection.vipsTotal}
              </span>
            </div>
          </div>

          <div>
            <div className="font-mono text-[10px] text-slate-400">
              {hasApprovedPlan ? 'DELAYED' : 'AT RISK'}
            </div>
            <div
              className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
                delayedOrRisk > 0 ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {delayedOrRisk}
              <span className="ml-2 text-xs font-normal text-slate-400">
                (-{projection.unitsShortfall}u)
              </span>
            </div>
          </div>

          <div>
            <div className="font-mono text-[10px] text-slate-400">
              BUDGET AVAILABLE
            </div>
            <div className="mt-1 font-mono text-xl font-semibold text-slate-100 tabular-nums">
              {formatINR(remainingBudget)}
              <span className="ml-1.5 text-xs font-normal text-slate-500">
                /{formatINR(recoveryBudget)}
              </span>
            </div>
          </div>

          <div>
            <div className="font-mono text-[10px] text-slate-400">
              INDORE WAREHOUSE
            </div>
            <div className="mt-1 font-mono text-xl font-semibold text-slate-100 tabular-nums">
              {remainingWarehouse.stock}u
              <span className="ml-2 text-xs font-normal text-slate-400">
                Buf -{bufferUnits}u
              </span>
            </div>
          </div>
        </div>

        {/* Integrated Rau Shop & Vijay Nagar Shop Status Headers with Wide Horizontal SVG Bars */}
        <div className="my-6 grid grid-cols-1 gap-8 border-t border-slate-800 pt-6 md:grid-cols-2">
          {storeSummaries.map((store) => (
            <div key={store.shopId}>
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-100">
                  {store.label}
                </h2>
                <span
                  className={`font-mono text-xs font-semibold tabular-nums ${
                    store.shortfallGap > 0
                      ? 'text-[#EF4444]'
                      : 'text-[#10B981]'
                  }`}
                >
                  {store.shortfallGap > 0
                    ? `SHORTFALL -${store.shortfallGap}u`
                    : 'STOCK COVERED'}
                </span>
              </div>

              <svg
                role="img"
                aria-label={`${store.label} available stock ${store.availableStock} units versus total pickup demand ${store.totalDemand} units${
                  store.shortfallGap > 0
                    ? `, shortfall ${store.shortfallGap} units`
                    : ''
                }`}
                viewBox="0 0 400 10"
                preserveAspectRatio="none"
                className="mt-3 block h-2.5 w-full overflow-hidden rounded-full bg-slate-800"
              >
                <rect x="0" y="0" width="400" height="10" fill="#1E293B" />
                {store.stockWidth > 0 && (
                  <rect
                    x="0"
                    y="0"
                    width={store.stockWidth}
                    height="10"
                    fill="#10B981"
                  />
                )}
                {store.shortfallGap > 0 && store.gapWidth > 0 && (
                  <rect
                    x={store.stockWidth}
                    y="0"
                    width={store.gapWidth}
                    height="10"
                    fill="#EF4444"
                    fillOpacity="0.88"
                  />
                )}
                {store.stockWidth > 0 && store.gapWidth > 0 && (
                  <rect
                    x={Math.max(0, store.stockWidth - 1)}
                    y="0"
                    width="2"
                    height="10"
                    fill="#090D16"
                  />
                )}
              </svg>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-xs tabular-nums">
                <span className="text-slate-300">
                  Available:{' '}
                  <span className="font-semibold text-emerald-400">
                    {store.availableStock}u
                  </span>
                </span>
                <span className="text-slate-400">
                  Demand:{' '}
                  <span className="font-semibold text-slate-200">
                    {store.totalDemand}u
                  </span>
                  <span className="mx-2 text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  {store.shortfallGap > 0 ? (
                    <span className="font-semibold text-rose-400">
                      Gap -{store.shortfallGap}u
                    </span>
                  ) : store.surplusUnits > 0 ? (
                    <span className="text-emerald-400">
                      +{store.surplusUnits}u buffer
                    </span>
                  ) : (
                    <span className="text-emerald-400">0u gap</span>
                  )}
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* Inline Supplier & Backup Quotes Metadata Line */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4 font-mono text-[11px] text-slate-400">
          <div>
            <span className="font-semibold text-slate-200">
              {SCENARIO_META.supplier}:
            </span>{' '}
            {scheduledDeliveries.map((d) => (
              <span key={d.id} className="mr-3 tabular-nums">
                {d.id} ({shops[d.shopId].name},{' '}
                {disruptionActive ? (
                  <span className="text-rose-400">0u CANCELLED</span>
                ) : (
                  <span className="text-emerald-400">+{d.units}u</span>
                )}
                )
              </span>
            ))}
          </div>
          <div className="tabular-nums">
            {remainingQuotes.map((q) => (
              <span key={q.id} className="ml-0 mr-3 sm:ml-3 sm:mr-0">
                <span className="font-semibold text-slate-200">{q.id}</span>:{' '}
                {q.kind === 'warehouse transfer'
                  ? Math.min(q.capacity, remainingWarehouse.stock)
                  : q.capacity}
                u @ {formatINR(q.costPerUnit)}/u
                {q.dispatchFee ? ` + ${formatINR(q.dispatchFee)} fee` : ''} (ETA{' '}
                {formatMinutesToDateTime(q.baseEtaMinutes + backupVanDelayMinutes)})
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Active Approved Plan Banner */}
      {hasApprovedPlan && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-6 py-4">
          <div className="font-mono text-xs text-emerald-200 tabular-nums">
            <span className="font-semibold text-emerald-300">
              [PLAN {approvedPlanId} EXECUTED]
            </span>{' '}
            {formatINR(approvedCost)} committed · {projection.onTimeTotal}/
            {projection.totalOrders} pickups confirmed · Staff handoff slips live
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onDownloadReport}
              className="inline-flex items-center gap-1.5 rounded border border-emerald-400/50 bg-[#090D16] px-3 py-1.5 font-mono text-[11px] font-semibold text-emerald-300 hover:bg-emerald-950/60 cursor-pointer whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>[DOWNLOAD REPORT]</span>
            </button>
            <button
              type="button"
              onClick={onRevertPlan}
              className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-[#090D16] px-3 py-1.5 font-mono text-[11px] font-semibold text-rose-300 hover:bg-rose-950/60 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>[REVERT]</span>
            </button>
          </div>
        </div>
      )}

      {/* Live Risk & Order Timeline */}
      <div className="rounded-lg border border-slate-800 bg-[#0F1623]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-6 py-5">
          <div>
            <h2 className="font-mono text-sm font-semibold text-slate-100">
              LIVE PICKUP TIMELINE ({SCENARIO_META.product})
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Strict deadline order · Toggle VIP lock or adjust any pickup deadline inline
            </p>
          </div>

          {!hasApprovedPlan && needsRecovery && (
            <div
              role="group"
              aria-label="Timeline preview mode"
              className="inline-flex items-center rounded border border-slate-800 bg-[#090D16] p-0.5 font-mono text-[11px]"
            >
              <button
                type="button"
                onClick={() => setPreviewMode('LIVE')}
                className={`rounded px-2.5 py-1 whitespace-nowrap cursor-pointer ${
                  previewMode === 'LIVE'
                    ? 'bg-slate-800 font-semibold text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                LIVE RISK
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('PLAN_A')}
                className={`rounded px-2.5 py-1 whitespace-nowrap cursor-pointer ${
                  previewMode === 'PLAN_A'
                    ? 'bg-emerald-500/20 font-semibold text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                PREVIEW A
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('PLAN_B')}
                className={`rounded px-2.5 py-1 whitespace-nowrap cursor-pointer ${
                  previewMode === 'PLAN_B'
                    ? 'bg-amber-500/20 font-semibold text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                PREVIEW B
              </button>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#090D16]/60 font-mono text-[11px] text-slate-400">
                <th className="px-6 py-3">ORDER / SHOP</th>
                <th className="px-3 py-3">DUE DEADLINE</th>
                <th className="px-3 py-3 text-right">QTY</th>
                <th className="px-3 py-3 text-right">AVAIL</th>
                <th className="px-3 py-3 text-right">AFTER</th>
                <th className="px-3 py-3">PRIORITY</th>
                <th className="px-6 py-3">STATUS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {displayedTimeline.map((row) => {
                const hasCustomOption = DEADLINE_PRESETS.some(
                  (d) => d.minutes === row.order.deadlineMinutes
                );
                return (
                  <tr key={row.order.id} className="hover:bg-slate-800/30">
                    <td className="px-6 py-3.5">
                      <div className="font-mono font-semibold text-slate-100">
                        {row.order.id}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {shops[row.order.shopId].name}
                      </div>
                    </td>
                    <td className="px-3 py-3.5">
                      <select
                        aria-label={`Deadline for ${row.order.id}`}
                        value={row.order.deadlineMinutes}
                        disabled={hasApprovedPlan}
                        onChange={(e) =>
                          onUpdateDeadline(row.order.id, Number(e.target.value))
                        }
                        className="rounded border border-slate-700 bg-[#090D16] px-2.5 py-1.5 font-mono text-[11px] text-slate-200 tabular-nums disabled:opacity-50"
                      >
                        {!hasCustomOption && (
                          <option value={row.order.deadlineMinutes}>
                            {formatMinutesToDateTime(row.order.deadlineMinutes)}
                          </option>
                        )}
                        {DEADLINE_PRESETS.map((opt) => (
                          <option key={opt.minutes} value={opt.minutes}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono font-semibold text-slate-100 tabular-nums">
                      {row.order.units}u
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-slate-300 tabular-nums">
                      {row.availableAtDeadline}u
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-slate-400 tabular-nums">
                      {row.stockAfterOrder}u
                    </td>
                    <td className="px-3 py-3.5">
                      <button
                        type="button"
                        disabled={hasApprovedPlan}
                        onClick={() => onToggleVip(row.order.id)}
                        className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-mono text-[11px] font-medium whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                          row.order.isVip
                            ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                            : 'border-slate-700 bg-[#090D16] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {row.order.isVip ? (
                          <>
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            <span>VIP</span>
                          </>
                        ) : (
                          <>
                            <Unlock className="h-3 w-3" aria-hidden="true" />
                            <span>STD</span>
                          </>
                        )}
                      </button>
                    </td>
                    <td className="px-6 py-3.5">
                      <div className="flex flex-col items-start gap-1">
                        <StatusBadge status={row.status} />
                        {row.shortfall > 0 && row.suggestedRescheduleMinutes && (
                          <span className="font-mono text-[10px] text-rose-400 tabular-nums">
                            -{row.shortfall}u · New{' '}
                            {formatMinutesToDateTime(row.suggestedRescheduleMinutes)}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Collapsible What-If Sliders */}
      <div className="rounded-lg border border-slate-800 bg-[#0F1623]">
        <button
          type="button"
          onClick={() => setWhatIfOpen((prev) => !prev)}
          aria-expanded={whatIfOpen}
          className="flex w-full items-center justify-between gap-3 px-6 py-4 text-left hover:bg-slate-800/30 cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-amber-400 shrink-0" aria-hidden="true" />
            <span className="font-mono text-xs font-semibold text-slate-100">
              WHAT-IF SIMULATION SLIDERS
            </span>
            <span className="hidden font-mono text-[11px] text-slate-400 sm:inline tabular-nums">
              · Budget {formatINR(recoveryBudget)} · Delay +
              {(backupVanDelayMinutes / 60).toFixed(1)}h · Deadline {selectedOrder?.id}
            </span>
          </div>
          {whatIfOpen ? (
            <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
          )}
        </button>

        {whatIfOpen && (
          <div className="grid grid-cols-1 gap-6 border-t border-slate-800 p-6 md:grid-cols-3">
            <div>
              <div className="flex items-center justify-between font-mono text-[11px]">
                <label htmlFor="soc-budget-slider" className="text-slate-300">
                  RECOVERY BUDGET
                </label>
                <span className="font-semibold text-emerald-400 tabular-nums">
                  {formatINR(recoveryBudget)}
                </span>
              </div>
              <input
                id="soc-budget-slider"
                type="range"
                min={0}
                max={2400}
                step={40}
                value={recoveryBudget}
                disabled={hasApprovedPlan}
                onChange={(e) => onChangeRecoveryBudget(Number(e.target.value))}
                className="mt-2.5 w-full accent-emerald-500 cursor-pointer disabled:opacity-50"
              />
              <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500 tabular-nums">
                <span>₹0</span>
                <span>₹1,200</span>
                <span>₹2,400</span>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between font-mono text-[11px]">
                <label htmlFor="soc-delay-slider" className="text-slate-300">
                  BACKUP VAN DELAY
                </label>
                <span className="font-semibold text-amber-400 tabular-nums">
                  +{(backupVanDelayMinutes / 60).toFixed(1)}h ({backupVanDelayMinutes}m)
                </span>
              </div>
              <input
                id="soc-delay-slider"
                type="range"
                min={0}
                max={360}
                step={30}
                value={backupVanDelayMinutes}
                disabled={hasApprovedPlan}
                onChange={(e) => onChangeBackupVanDelay(Number(e.target.value))}
                className="mt-2.5 w-full accent-amber-500 cursor-pointer disabled:opacity-50"
              />
              <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500 tabular-nums">
                <span>+0h</span>
                <span>+3h</span>
                <span>+6h</span>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between font-mono text-[11px]">
                <label htmlFor="soc-order-select" className="text-slate-300">
                  PICKUP DEADLINE
                </label>
                {selectedOrder && (
                  <span className="font-semibold text-slate-200 tabular-nums">
                    {formatMinutesToDateTime(selectedOrder.deadlineMinutes)}
                  </span>
                )}
              </div>
              <div className="mt-2.5 flex items-center gap-2">
                <select
                  id="soc-order-select"
                  value={selectedOrderId}
                  onChange={(e) => setSelectedOrderId(e.target.value)}
                  className="w-1/2 rounded border border-slate-700 bg-[#090D16] px-2 py-1 font-mono text-[11px] text-slate-200"
                >
                  {orders.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.id}
                    </option>
                  ))}
                </select>
                {selectedOrder && (
                  <input
                    aria-label="Pickup deadline slider"
                    type="range"
                    min={MIN_DEADLINE_MINS}
                    max={MAX_DEADLINE_MINS}
                    step={30}
                    value={selectedOrder.deadlineMinutes}
                    disabled={hasApprovedPlan}
                    onChange={(e) =>
                      onUpdateDeadline(selectedOrder.id, Number(e.target.value))
                    }
                    className="w-1/2 accent-emerald-500 cursor-pointer disabled:opacity-50"
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Nominal Operations Banner OR Side-by-Side Plan A vs Plan B */}
      {!needsRecovery ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-6 py-4 font-mono text-xs font-semibold text-emerald-300"
        >
          [SYSTEM NOMINAL // NO RECOVERY ACTION REQUIRED — ALL {projection.totalOrders} PICKUPS COVERED BY BASELINE INVENTORY]
        </div>
      ) : (
        <div className="grid grid-cols-1 items-stretch gap-6 md:grid-cols-2">
          {renderPlanCard(planA, 'emerald')}
          {renderPlanCard(planB, 'amber')}
        </div>
      )}
    </div>
  );
}
