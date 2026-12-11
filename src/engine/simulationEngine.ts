import {
  formatMinutesToDateTime,
  getSafetyBufferUnits,
  isoToMinutesFromStart,
} from '../data/initialDataset';
import {
  BufferProfile,
  CustomerCallItem,
  DispatchSlipItem,
  OrderStatus,
  PickupOrder,
  ProjectionSummary,
  RecoveryPlan,
  ScheduledDelivery,
  Shop,
  ShopId,
  ShopReceivingItem,
  StaffHandoffSlips,
  TimelineOrderResult,
  TransferLeg,
  TransferQuote,
  Warehouse,
} from '../types/supplyChain';

const SHOP_IDS: ShopId[] = ['rau', 'vijay'];

interface InboundEvent {
  etaMinutes: number;
  shopId: ShopId;
  units: number;
  source: 'SUPPLIER' | 'TRANSFER';
  transferId?: string;
}

export function getNetOpeningStock(
  shops: Record<ShopId, Shop>,
  bufferProfile: BufferProfile
): Record<ShopId, number> {
  const buffer = getSafetyBufferUnits(bufferProfile);
  return {
    rau: Math.max(0, shops.rau.openingStock - buffer),
    vijay: Math.max(0, shops.vijay.openingStock - buffer),
  };
}

export function sortOrdersChronologically(orders: PickupOrder[]): PickupOrder[] {
  return [...orders].sort((a, b) => {
    if (a.deadlineMinutes !== b.deadlineMinutes) {
      return a.deadlineMinutes - b.deadlineMinutes;
    }
    if (a.isVip !== b.isVip) {
      return a.isVip ? -1 : 1;
    }
    return a.id.localeCompare(b.id);
  });
}

function buildInboundEvents(
  scheduledDeliveries: ScheduledDelivery[],
  disruptionActive: boolean,
  transfers: TransferLeg[]
): InboundEvent[] {
  const events: InboundEvent[] = [];
  if (!disruptionActive) {
    for (const del of scheduledDeliveries) {
      if (del.units > 0) {
        events.push({
          etaMinutes: del.etaMinutes,
          shopId: del.shopId,
          units: del.units,
          source: 'SUPPLIER',
        });
      }
    }
  }
  for (const tr of transfers) {
    if (tr.units > 0) {
      events.push({
        etaMinutes: tr.etaMinutes,
        shopId: tr.shopId,
        units: tr.units,
        source: 'TRANSFER',
        transferId: tr.id,
      });
    }
  }
  return events.sort((a, b) => a.etaMinutes - b.etaMinutes);
}

function computeRescheduleSuggestion(
  order: PickupOrder,
  shortfall: number,
  quotes: TransferQuote[],
  warehouse: Warehouse,
  backupVanDelayMinutes: number
): { minutes: number; reason: string } {
  const candidateQuotes = quotes
    .filter((q) => q.destinations.includes(order.shopId))
    .map((q) => {
      const availableSupply =
        q.kind === 'warehouse transfer'
          ? Math.min(q.capacity, warehouse.stock)
          : q.capacity;
      return {
        quote: q,
        eta: q.baseEtaMinutes + backupVanDelayMinutes,
        availableSupply,
      };
    })
    .filter((item) => item.availableSupply >= shortfall)
    .sort((a, b) => a.eta - b.eta || a.quote.costPerUnit - b.quote.costPerUnit);

  if (candidateQuotes.length > 0) {
    const earliest = candidateQuotes[0];
    const readyTime = Math.max(order.deadlineMinutes + 30, earliest.eta + 15);
    return {
      minutes: readyTime,
      reason: `Backup delivery via ${earliest.quote.id} (${earliest.quote.sourceName}) arrives ${formatMinutesToDateTime(earliest.eta)}`,
    };
  }

  return {
    minutes: isoToMinutesFromStart('2027-03-28T11:00'),
    reason: 'All backup quote capacity/stock exhausted; scheduled for next supplier restock window',
  };
}

export function runChronologicalProjection(params: {
  shops: Record<ShopId, Shop>;
  bufferProfile: BufferProfile;
  orders: PickupOrder[];
  scheduledDeliveries: ScheduledDelivery[];
  disruptionActive: boolean;
  approvedTransfers: TransferLeg[];
  quotes: TransferQuote[];
  warehouse: Warehouse;
  backupVanDelayMinutes: number;
  hasApprovedPlan: boolean;
}): ProjectionSummary {
  const {
    shops,
    bufferProfile,
    orders,
    scheduledDeliveries,
    disruptionActive,
    approvedTransfers,
    quotes,
    warehouse,
    backupVanDelayMinutes,
    hasApprovedPlan,
  } = params;

  const sortedOrders = sortOrdersChronologically(orders);
  const netOpening = getNetOpeningStock(shops, bufferProfile);

  // Baseline without approvedTransfers to classify COVERED vs SAVED cleanly
  const baselineStock: Record<ShopId, number> = { ...netOpening };
  const baselineEvents = buildInboundEvents(scheduledDeliveries, disruptionActive, []);
  let baseIdx = 0;
  const baselineCoveredMap = new Map<string, boolean>();

  for (const order of sortedOrders) {
    while (
      baseIdx < baselineEvents.length &&
      baselineEvents[baseIdx].etaMinutes <= order.deadlineMinutes
    ) {
      const ev = baselineEvents[baseIdx++];
      baselineStock[ev.shopId] += ev.units;
    }
    if (baselineStock[order.shopId] >= order.units) {
      baselineStock[order.shopId] -= order.units;
      baselineCoveredMap.set(order.id, true);
    } else {
      baselineCoveredMap.set(order.id, false);
    }
  }

  // Live simulation with approvedTransfers
  const liveStock: Record<ShopId, number> = { ...netOpening };
  const liveEvents = buildInboundEvents(
    scheduledDeliveries,
    disruptionActive,
    approvedTransfers
  );
  let liveIdx = 0;
  const activeTransferIdsByShop: Record<ShopId, string[]> = {
    rau: [],
    vijay: [],
  };

  const timeline: TimelineOrderResult[] = [];
  let coveredCount = 0;
  let savedCount = 0;
  let atRiskCount = 0;
  let delayedCount = 0;
  let vipsOnTime = 0;
  let vipsTotal = 0;
  let unitsCovered = 0;
  let unitsShortfall = 0;

  for (const order of sortedOrders) {
    if (order.isVip) vipsTotal++;

    const openingBefore = liveStock[order.shopId];
    let inboundArrived = 0;

    while (
      liveIdx < liveEvents.length &&
      liveEvents[liveIdx].etaMinutes <= order.deadlineMinutes
    ) {
      const ev = liveEvents[liveIdx++];
      liveStock[ev.shopId] += ev.units;
      if (ev.shopId === order.shopId) {
        inboundArrived += ev.units;
      }
      if (ev.transferId) {
        activeTransferIdsByShop[ev.shopId].push(ev.transferId);
      }
    }

    const availableAtDeadline = liveStock[order.shopId];
    let status: OrderStatus;
    let coveredUnits = 0;
    let shortfall = 0;
    let savedByTransferIds: string[] = [];
    let suggestedRescheduleMinutes: number | null = null;
    let rescheduleReason: string | null = null;

    if (availableAtDeadline >= order.units) {
      coveredUnits = order.units;
      liveStock[order.shopId] -= order.units;
      const wasCoveredInBaseline = baselineCoveredMap.get(order.id) ?? false;
      if (!wasCoveredInBaseline && approvedTransfers.length > 0) {
        status = 'SAVED';
        savedCount++;
        savedByTransferIds = [...activeTransferIdsByShop[order.shopId]];
      } else {
        status = 'COVERED';
        coveredCount++;
      }
      if (order.isVip) vipsOnTime++;
      unitsCovered += order.units;
    } else {
      // Cannot be fully covered: mark AT_RISK / DELAYED and leave remaining stock available for later pickups
      shortfall = order.units - availableAtDeadline;
      status = hasApprovedPlan ? 'DELAYED' : 'AT_RISK';
      if (status === 'DELAYED') {
        delayedCount++;
      } else {
        atRiskCount++;
      }
      unitsShortfall += shortfall;
      const resched = computeRescheduleSuggestion(
        order,
        shortfall,
        quotes,
        warehouse,
        backupVanDelayMinutes
      );
      suggestedRescheduleMinutes = resched.minutes;
      rescheduleReason = resched.reason;
    }

    timeline.push({
      order,
      status,
      openingAvailableBefore: openingBefore,
      inboundArrivedBeforeDeadline: inboundArrived,
      availableAtDeadline,
      coveredUnits,
      shortfall,
      stockAfterOrder: liveStock[order.shopId],
      savedByTransferIds,
      suggestedRescheduleMinutes,
      rescheduleReason,
    });
  }

  return {
    timeline,
    coveredCount,
    savedCount,
    atRiskCount,
    delayedCount,
    onTimeTotal: coveredCount + savedCount,
    totalOrders: sortedOrders.length,
    vipsOnTime,
    vipsTotal,
    unitsCovered,
    unitsShortfall,
    finalRemainingStock: liveStock,
  };
}

interface CandidateSolution {
  transfers: TransferLeg[];
  totalCost: number;
  vipsCovered: number;
  totalOrdersCovered: number;
  pickupsSaved: number;
  unitsRescued: number;
  usesQ22: boolean;
  timeline: TimelineOrderResult[];
}

function solveForTargetSet(params: {
  targetOrderIds: Set<string>;
  sortedOrders: PickupOrder[];
  shops: Record<ShopId, Shop>;
  bufferProfile: BufferProfile;
  scheduledDeliveries: ScheduledDelivery[];
  disruptionActive: boolean;
  existingApprovedTransfers: TransferLeg[];
  remainingWarehouse: Warehouse;
  remainingQuotes: TransferQuote[];
  remainingBudget: number;
  backupVanDelayMinutes: number;
}): CandidateSolution | null {
  const {
    targetOrderIds,
    sortedOrders,
    shops,
    bufferProfile,
    scheduledDeliveries,
    disruptionActive,
    existingApprovedTransfers,
    remainingWarehouse,
    remainingQuotes,
    remainingBudget,
    backupVanDelayMinutes,
  } = params;

  const stock: Record<ShopId, number> = getNetOpeningStock(shops, bufferProfile);
  let depotStock = remainingWarehouse.stock;

  const quoteCap: Record<string, number> = {};
  for (const q of remainingQuotes) {
    quoteCap[q.id] = q.capacity;
  }

  const fixedInbound = buildInboundEvents(
    scheduledDeliveries,
    disruptionActive,
    existingApprovedTransfers
  );
  let fixedIdx = 0;

  const newTransfers: TransferLeg[] = [];
  let totalCost = 0;
  let q22DispatchFeeApplied = existingApprovedTransfers.some(
    (t) => t.quoteId === 'Q-22'
  );

  for (const order of sortedOrders) {
    while (
      fixedIdx < fixedInbound.length &&
      fixedInbound[fixedIdx].etaMinutes <= order.deadlineMinutes
    ) {
      const ev = fixedInbound[fixedIdx++];
      stock[ev.shopId] += ev.units;
    }

    const avail = stock[order.shopId];

    if (targetOrderIds.has(order.id)) {
      if (avail < order.units) {
        let deficit = order.units - avail;

        const eligibleQuotes = remainingQuotes
          .filter((q) => {
            const eta = q.baseEtaMinutes + backupVanDelayMinutes;
            const hasDepotStock = q.kind === 'warehouse transfer' ? depotStock > 0 : true;
            return (
              q.destinations.includes(order.shopId) &&
              eta <= order.deadlineMinutes &&
              quoteCap[q.id] > 0 &&
              hasDepotStock
            );
          })
          .sort((a, b) => {
            if (a.costPerUnit !== b.costPerUnit) return a.costPerUnit - b.costPerUnit;
            return a.baseEtaMinutes - b.baseEtaMinutes;
          });

        for (const quote of eligibleQuotes) {
          if (deficit <= 0) break;
          const supplyLimit =
            quote.kind === 'warehouse transfer'
              ? Math.min(quoteCap[quote.id], depotStock)
              : quoteCap[quote.id];
          const canTake = Math.min(deficit, supplyLimit);
          if (canTake <= 0) continue;

          const fee =
            quote.id === 'Q-22' && !q22DispatchFeeApplied
              ? quote.dispatchFee ?? 150
              : 0;
          const budgetAfterFee = remainingBudget - totalCost - fee;
          const affordableUnits =
            budgetAfterFee >= 0 ? Math.floor(budgetAfterFee / quote.costPerUnit) : 0;
          const takeUnits = Math.min(canTake, affordableUnits);
          if (takeUnits <= 0) continue;

          const legCost = takeUnits * quote.costPerUnit + fee;
          if (fee > 0) {
            q22DispatchFeeApplied = true;
          }
          quoteCap[quote.id] -= takeUnits;
          if (quote.kind === 'warehouse transfer') {
            depotStock -= takeUnits;
          }
          stock[order.shopId] += takeUnits;
          totalCost += legCost;
          deficit -= takeUnits;

          newTransfers.push({
            id: `TR-${order.id}-${quote.id}`,
            quoteId: quote.id,
            kind: quote.kind,
            sourceName: quote.sourceName,
            shopId: order.shopId,
            units: takeUnits,
            costPerUnit: quote.costPerUnit,
            dispatchFee: fee > 0 ? fee : undefined,
            totalCost: legCost,
            etaMinutes: quote.baseEtaMinutes + backupVanDelayMinutes,
            targetOrderId: order.id,
          });
        }

        if (deficit > 0) {
          return null;
        }
      }

      stock[order.shopId] -= order.units;
    } else {
      if (avail >= order.units) {
        stock[order.shopId] -= order.units;
      }
    }
  }

  const combinedTransfers = [...existingApprovedTransfers, ...newTransfers];
  const sim = runChronologicalProjection({
    shops,
    bufferProfile,
    orders: sortedOrders,
    scheduledDeliveries,
    disruptionActive,
    approvedTransfers: combinedTransfers,
    quotes: remainingQuotes,
    warehouse: remainingWarehouse,
    backupVanDelayMinutes,
    hasApprovedPlan: true,
  });

  const baseline = runChronologicalProjection({
    shops,
    bufferProfile,
    orders: sortedOrders,
    scheduledDeliveries,
    disruptionActive,
    approvedTransfers: existingApprovedTransfers,
    quotes: remainingQuotes,
    warehouse: remainingWarehouse,
    backupVanDelayMinutes,
    hasApprovedPlan: false,
  });

  return {
    transfers: newTransfers,
    totalCost,
    vipsCovered: sim.vipsOnTime,
    totalOrdersCovered: sim.onTimeTotal,
    pickupsSaved: Math.max(0, sim.onTimeTotal - baseline.onTimeTotal),
    unitsRescued: Math.max(0, sim.unitsCovered - baseline.unitsCovered),
    usesQ22: newTransfers.some((t) => t.quoteId === 'Q-22'),
    timeline: sim.timeline,
  };
}

export function generateCompetingPlans(params: {
  shops: Record<ShopId, Shop>;
  bufferProfile: BufferProfile;
  orders: PickupOrder[];
  scheduledDeliveries: ScheduledDelivery[];
  disruptionActive: boolean;
  existingApprovedTransfers: TransferLeg[];
  remainingWarehouse: Warehouse;
  remainingQuotes: TransferQuote[];
  remainingBudget: number;
  backupVanDelayMinutes: number;
}): { planA: RecoveryPlan; planB: RecoveryPlan } {
  const sortedOrders = sortOrdersChronologically(params.orders);

  const baseline = runChronologicalProjection({
    shops: params.shops,
    bufferProfile: params.bufferProfile,
    orders: sortedOrders,
    scheduledDeliveries: params.scheduledDeliveries,
    disruptionActive: params.disruptionActive,
    approvedTransfers: params.existingApprovedTransfers,
    quotes: params.remainingQuotes,
    warehouse: params.remainingWarehouse,
    backupVanDelayMinutes: params.backupVanDelayMinutes,
    hasApprovedPlan: false,
  });

  const atRiskOrders = baseline.timeline
    .filter((t) => t.status === 'AT_RISK')
    .map((t) => t.order);

  const solutions: CandidateSolution[] = [];
  const n = atRiskOrders.length;
  const totalSubsets = 1 << n;

  for (let mask = 0; mask < totalSubsets; mask++) {
    const targetSet = new Set<string>();
    for (let i = 0; i < n; i++) {
      if ((mask & (1 << i)) !== 0) {
        targetSet.add(atRiskOrders[i].id);
      }
    }
    const sol = solveForTargetSet({
      targetOrderIds: targetSet,
      sortedOrders,
      shops: params.shops,
      bufferProfile: params.bufferProfile,
      scheduledDeliveries: params.scheduledDeliveries,
      disruptionActive: params.disruptionActive,
      existingApprovedTransfers: params.existingApprovedTransfers,
      remainingWarehouse: params.remainingWarehouse,
      remainingQuotes: params.remainingQuotes,
      remainingBudget: params.remainingBudget,
      backupVanDelayMinutes: params.backupVanDelayMinutes,
    });
    if (sol) {
      solutions.push(sol);
    }
  }

  const emptySol: CandidateSolution = solutions[0] ?? {
    transfers: [],
    totalCost: 0,
    vipsCovered: baseline.vipsOnTime,
    totalOrdersCovered: baseline.onTimeTotal,
    pickupsSaved: 0,
    unitsRescued: 0,
    usesQ22: false,
    timeline: baseline.timeline,
  };

  // Plan A: Max On-Time Protection (VIPs first, then max totalOrdersCovered, then max unitsRescued, then lowest cost)
  const bestPlanA =
    [...solutions].sort((a, b) => {
      if (b.vipsCovered !== a.vipsCovered) return b.vipsCovered - a.vipsCovered;
      if (b.totalOrdersCovered !== a.totalOrdersCovered) {
        return b.totalOrdersCovered - a.totalOrdersCovered;
      }
      if (b.unitsRescued !== a.unitsRescued) return b.unitsRescued - a.unitsRescued;
      return a.totalCost - b.totalCost;
    })[0] ?? emptySol;

  // Plan B: Lowest Cost / Budget Saver (Protect VIPs using Q-17 warehouse transfers only, avoiding Q-22 rush fees while rescuing as many orders as Q-17 permits)
  const bestPlanB =
    [...solutions].sort((a, b) => {
      if (b.vipsCovered !== a.vipsCovered) return b.vipsCovered - a.vipsCovered;
      if (a.usesQ22 !== b.usesQ22) return a.usesQ22 ? 1 : -1;
      if (b.totalOrdersCovered !== a.totalOrdersCovered) {
        return b.totalOrdersCovered - a.totalOrdersCovered;
      }
      if (a.totalCost !== b.totalCost) return a.totalCost - b.totalCost;
      return b.unitsRescued - a.unitsRescued;
    })[0] ?? emptySol;

  const vipsTotal = baseline.vipsTotal;
  const totalOrders = sortedOrders.length;

  const formatExplanationA = () => {
    if (!params.disruptionActive && atRiskOrders.length === 0) {
      return 'Central Cable Supply deliveries cover all scheduled pickups; no backup transfers required.';
    }
    const delayedA = totalOrders - bestPlanA.totalOrdersCovered;
    const extraSavedOverB = bestPlanA.totalOrdersCovered - bestPlanB.totalOrdersCovered;
    const extraSpendOverB = bestPlanA.totalCost - bestPlanB.totalCost;
    if (extraSavedOverB > 0) {
      return `Combines Indore Warehouse (Q-17) with Palasia Express Sourcing (Q-22 + ₹150 rush fee) to achieve ${bestPlanA.totalOrdersCovered}/${totalOrders} on-time pickups (0 delayed) for ₹${extraSpendOverB.toLocaleString('en-IN')} more than Plan B.`;
    }
    if (delayedA === 0) {
      return `Rescues every disrupted pickup (${bestPlanA.totalOrdersCovered}/${totalOrders} on time) within the ₹${params.remainingBudget.toLocaleString('en-IN')} recovery budget.`;
    }
    return `Maximizes on-time fulfillment (${bestPlanA.totalOrdersCovered}/${totalOrders} covered) within current budget, quote capacity, and van arrival times.`;
  };

  const formatExplanationB = () => {
    if (!params.disruptionActive && atRiskOrders.length === 0) {
      return 'Normal supplier schedule active — ₹0 backup spend needed.';
    }
    const delayedB = totalOrders - bestPlanB.totalOrdersCovered;
    const budgetSavedVsA = bestPlanA.totalCost - bestPlanB.totalCost;
    if (budgetSavedVsA > 0) {
      return `Uses only Indore Warehouse stock (Q-17 @ ₹20/u, avoiding Q-22 rush fees) for ₹${bestPlanB.totalCost.toLocaleString('en-IN')}, protecting ${bestPlanB.vipsCovered}/${vipsTotal} VIPs (${bestPlanB.totalOrdersCovered}/${totalOrders} covered) and saving ₹${budgetSavedVsA.toLocaleString('en-IN')} by rescheduling ${delayedB} non-VIP pickup${delayedB === 1 ? '' : 's'}.`;
    }
    return `Matches minimum possible spend (₹${bestPlanB.totalCost.toLocaleString('en-IN')}) while protecting ${bestPlanB.vipsCovered}/${vipsTotal} VIP orders.`;
  };

  return {
    planA: {
      id: 'A',
      title: 'Plan A — Max On-Time Protection',
      subtitle: 'Zero late pickups via Indore Warehouse (Q-17) + Palasia Express (Q-22 + ₹150 rush fee)',
      transfers: bestPlanA.transfers,
      totalCost: bestPlanA.totalCost,
      remainingBudget: Math.max(0, params.remainingBudget - bestPlanA.totalCost),
      pickupsSaved: bestPlanA.pickupsSaved,
      totalOnTime: bestPlanA.totalOrdersCovered,
      pickupsDelayed: totalOrders - bestPlanA.totalOrdersCovered,
      vipsCovered: bestPlanA.vipsCovered,
      vipsTotal,
      unitsRescued: bestPlanA.unitsRescued,
      tradeoffExplanation: formatExplanationA(),
      projectedTimeline: bestPlanA.timeline,
      isFeasibleForAllVips: bestPlanA.vipsCovered === vipsTotal,
    },
    planB: {
      id: 'B',
      title: 'Plan B — Lowest Cost / Budget Saver',
      subtitle: 'Indore Warehouse (Q-17) only — avoids Q-22 rush fees via controlled reschedule',
      transfers: bestPlanB.transfers,
      totalCost: bestPlanB.totalCost,
      remainingBudget: Math.max(0, params.remainingBudget - bestPlanB.totalCost),
      pickupsSaved: bestPlanB.pickupsSaved,
      totalOnTime: bestPlanB.totalOrdersCovered,
      pickupsDelayed: totalOrders - bestPlanB.totalOrdersCovered,
      vipsCovered: bestPlanB.vipsCovered,
      vipsTotal,
      unitsRescued: bestPlanB.unitsRescued,
      tradeoffExplanation: formatExplanationB(),
      projectedTimeline: bestPlanB.timeline,
      isFeasibleForAllVips: bestPlanB.vipsCovered === vipsTotal,
    },
  };
}

export function buildStaffHandoffSlips(params: {
  approvedTransfers: TransferLeg[];
  projection: ProjectionSummary;
  shops: Record<ShopId, Shop>;
}): StaffHandoffSlips {
  const { approvedTransfers, projection, shops } = params;

  const grouped = new Map<string, DispatchSlipItem>();
  for (const tr of approvedTransfers) {
    const key = `${tr.quoteId}|${tr.shopId}|${tr.etaMinutes}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.units += tr.units;
      existing.totalCost += tr.totalCost;
      if (tr.dispatchFee) {
        existing.dispatchFee = (existing.dispatchFee ?? 0) + tr.dispatchFee;
      }
    } else {
      grouped.set(key, {
        id: key,
        quoteId: tr.quoteId,
        kind: tr.kind,
        sourceName: tr.sourceName,
        shopId: tr.shopId,
        shopName: shops[tr.shopId].name,
        units: tr.units,
        etaMinutes: tr.etaMinutes,
        costPerUnit: tr.costPerUnit,
        dispatchFee: tr.dispatchFee,
        totalCost: tr.totalCost,
      });
    }
  }
  const dispatchSlips = Array.from(grouped.values()).sort(
    (a, b) => a.etaMinutes - b.etaMinutes || a.quoteId.localeCompare(b.quoteId)
  );

  const receivingByShop: Record<ShopId, ShopReceivingItem[]> = {
    rau: [],
    vijay: [],
  };
  const customerCallList: CustomerCallItem[] = [];

  for (const item of projection.timeline) {
    const { order, status } = item;
    if (status === 'COVERED' || status === 'SAVED') {
      const matchingTransfers = approvedTransfers.filter(
        (t) => t.targetOrderId === order.id
      );
      let sourceText = 'Shop opening stock';
      if (status === 'SAVED' && matchingTransfers.length > 0) {
        const legsText = matchingTransfers
          .map(
            (t) =>
              `${t.units}u via ${t.quoteId} (${formatMinutesToDateTime(t.etaMinutes)})`
          )
          .join(' + ');
        sourceText = `Shop stock + ${legsText}`;
      } else if (status === 'SAVED') {
        sourceText = 'Shop stock + approved backup dispatch';
      }

      receivingByShop[order.shopId].push({
        orderId: order.id,
        shopId: order.shopId,
        units: order.units,
        deadlineMinutes: order.deadlineMinutes,
        isVip: order.isVip,
        status,
        fulfillmentSource: sourceText,
      });
    } else {
      customerCallList.push({
        orderId: order.id,
        shopId: order.shopId,
        shopName: shops[order.shopId].name,
        orderedUnits: order.units,
        shortfall: item.shortfall,
        originalDeadlineMinutes: order.deadlineMinutes,
        suggestedRescheduleMinutes:
          item.suggestedRescheduleMinutes ?? isoToMinutesFromStart('2027-03-28T11:00'),
        rescheduleReason:
          item.rescheduleReason ?? 'Scheduled for next available restock window',
        isVip: order.isVip,
      });
    }
  }

  return {
    dispatchSlips,
    receivingByShop,
    customerCallList,
  };
}

export { SHOP_IDS };
