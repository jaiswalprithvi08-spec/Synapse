import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardCopy,
  Download,
  Loader2,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import {
  formatINR,
  formatMinutesToDateTime,
  SCENARIO_META,
} from '../data/initialDataset';
import {
  BufferProfile,
  ProjectionSummary,
  RecoveryPlan,
  Shop,
  ShopId,
  TransferLeg,
  Warehouse,
} from '../types/supplyChain';
import { AiAnalysisSnapshot } from '../utils/reportGenerator';

export type ApprovedPlanState = 'PLAN_A' | 'PLAN_B' | null;

interface AiAgentAdvisorProps {
  shops: Record<ShopId, Shop>;
  remainingWarehouse: Warehouse;
  disruptionActive: boolean;
  bufferProfile: BufferProfile;
  recoveryBudget: number;
  backupVanDelayMinutes: number;
  projection: ProjectionSummary;
  planA: RecoveryPlan;
  planB: RecoveryPlan;
  approvedPlanId: 'A' | 'B' | null;
  approvedTransfers: TransferLeg[];
  approvedCost: number;
  fullPlanACost: number;
  onAnalysisChange?: (snapshot: AiAnalysisSnapshot) => void;
  onStatusChange?: (status: { loading: boolean; ready: boolean }) => void;
  onDownloadReport: () => void;
}

function summarizeTransfers(
  transfers: TransferLeg[],
  shops: Record<ShopId, Shop>
): string {
  if (transfers.length === 0) return 'None';
  return transfers
    .map(
      (t) =>
        `${t.quoteId} (${t.units}u -> ${shops[t.shopId].name} for ${t.targetOrderId}, ETA ${formatMinutesToDateTime(
          t.etaMinutes
        )}, ${formatINR(t.totalCost)})`
    )
    .join('; ');
}

function extractPlainTextSections(
  text: string,
  context: {
    approvedPlan: ApprovedPlanState;
    vipOrderIds: string[];
    atRiskOrderIds: string[];
    delayedOrderIds: string[];
  }
): {
  riskAssessment: string;
  recommendedAction: string;
  customerCommsDrafts: { orderId: string; message: string }[];
} {
  const riskMatch = /\[RISK ASSESSMENT\]/i.exec(text);
  const actionMatch = /\[RECOMMENDED ACTION(?:\s*:\s*[^\]]+)?\]/i.exec(text);
  const commsMatch = /\[CUSTOMER COMMS DRAFT\]/i.exec(text);

  const riskStart = riskMatch ? riskMatch.index + riskMatch[0].length : 0;
  const actionStart = actionMatch ? actionMatch.index + actionMatch[0].length : -1;
  const commsStart = commsMatch ? commsMatch.index + commsMatch[0].length : -1;

  const riskEnd =
    actionMatch && actionMatch.index > riskStart
      ? actionMatch.index
      : commsMatch && commsMatch.index > riskStart
      ? commsMatch.index
      : text.length;

  const riskAssessment = riskMatch
    ? text.slice(riskStart, riskEnd).trim()
    : text.trim();

  const actionEnd =
    commsMatch && actionMatch && commsMatch.index > actionStart
      ? commsMatch.index
      : text.length;

  const recommendedAction = actionMatch
    ? text.slice(actionStart, actionEnd).trim()
    : 'See risk assessment details.';

  const commsBlock = commsMatch ? text.slice(commsStart).trim() : '';
  const cleanedComms = commsBlock.replace(/^["']|["']$/g, '').trim();

  let draftLabel = 'DELAYED-ORDERS';
  if (context.approvedPlan === 'PLAN_A') {
    draftLabel =
      context.vipOrderIds.length > 0
        ? `VIP-CONFIRMATION (${context.vipOrderIds.join(', ')})`
        : 'VIP-CONFIRMATION';
  } else if (context.approvedPlan === 'PLAN_B') {
    draftLabel =
      context.delayedOrderIds.length > 0
        ? context.delayedOrderIds.join(', ')
        : 'RESCHEDULED-PICKUP';
  } else if (context.atRiskOrderIds.length > 0) {
    draftLabel = `STANDBY-HOLD (${context.atRiskOrderIds.join(', ')})`;
  }

  const customerCommsDrafts =
    cleanedComms &&
    !/^(none|n\/a|no\s+(delayed|customer|sms|reschedule|outreach))/i.test(cleanedComms)
      ? [{ orderId: draftLabel, message: cleanedComms }]
      : [];

  return {
    riskAssessment: riskAssessment.replace(/^["']|["']$/g, ''),
    recommendedAction: recommendedAction.replace(/^["']|["']$/g, ''),
    customerCommsDrafts,
  };
}

function buildRuleBasedFallback(params: {
  shops: Record<ShopId, Shop>;
  remainingWarehouse: Warehouse;
  disruptionActive: boolean;
  recoveryBudget: number;
  projection: ProjectionSummary;
  planA: RecoveryPlan;
  planB: RecoveryPlan;
  approvedPlan: ApprovedPlanState;
  approvedTransfers: TransferLeg[];
  approvedCost: number;
  fullPlanACost: number;
}): AiAnalysisSnapshot {
  const {
    shops,
    remainingWarehouse,
    disruptionActive,
    recoveryBudget,
    projection,
    planA,
    planB,
    approvedPlan,
    approvedTransfers,
    approvedCost,
    fullPlanACost,
  } = params;

  const atRiskRows = projection.timeline.filter(
    (r) => r.status === 'AT_RISK' || r.status === 'DELAYED'
  );
  const delayedRows = projection.timeline.filter((r) => r.status === 'DELAYED');
  const vipRows = projection.timeline.filter((r) => r.order.isVip);
  const vipOrderIds = vipRows.map((r) => r.order.id).join(', ') || 'PU-214, PU-217';
  const isNominal =
    !disruptionActive && atRiskRows.length === 0 && approvedPlan === null;

  // State 1: Normal Operations
  if (isNominal) {
    return {
      source: 'RULE_BASED_FALLBACK',
      riskAssessment: `Nominal inventory confirmed across Indore Warehouse (${remainingWarehouse.stock}u), Rau Shop (${shops.rau.openingStock}u + PO-461), and Vijay Nagar Shop (${shops.vijay.openingStock}u + PO-462); 0 shortfalls across all ${projection.totalOrders} pickups (PU-214 to PU-219).`,
      recommendedAction: `NO ACTION REQUIRED — All ${projection.totalOrders} pickups (PU-214 to PU-219) covered by baseline stock.`,
      customerCommsDrafts: [],
    };
  }

  // State 3: Plan A Approved
  if (approvedPlan === 'PLAN_A') {
    const q17Legs = approvedTransfers.filter((t) => t.quoteId === 'Q-17');
    const q22Legs = approvedTransfers.filter((t) => t.quoteId === 'Q-22');
    const q17Units = q17Legs.reduce((sum, t) => sum + t.units, 0);
    const q22Units = q22Legs.reduce((sum, t) => sum + t.units, 0);

    const riskAssessment =
      projection.delayedCount === 0
        ? `MITIGATED (PLAN A EXECUTING) — 100% of orders (${projection.onTimeTotal}/${projection.totalOrders}) protected on original deadlines; zero late pickups. Emergency spend: ${formatINR(
            approvedCost
          )} / ${formatINR(recoveryBudget)} budget cap.`
        : `MITIGATED (PLAN A EXECUTING) — ${projection.onTimeTotal}/${projection.totalOrders} orders protected under current budget/delay constraints (${projection.delayedCount} delayed). Emergency spend: ${formatINR(
            approvedCost
          )} / ${formatINR(recoveryBudget)} budget cap.`;

    const recommendedAction = `Plan A execution active (${formatINR(
      approvedCost
    )} committed): 1) Dispatch internal transfer from Indore Warehouse (Q-17, ${q17Units}u: ${summarizeTransfers(
      q17Legs,
      shops
    )}); 2) Trigger Palasia Backup Supplier Express Sourcing (Q-22, ${q22Units}u + ₹150 priority fee: ${summarizeTransfers(
      q22Legs,
      shops
    )}); 3) Verify Staff Handoff Slips are issued to Rau Shop and Vijay Nagar Shop desks.`;

    const customerCommsDrafts = [
      {
        orderId: `VIP-CONFIRMATION (${vipOrderIds})`,
        message: `ALL PICKUPS ON SCHEDULE — Optional confirmation SMS for VIP pickups (${vipOrderIds}) confirming zero delay despite regional supplier outage.\n\nOptional SMS: "Hello, your VIP pickup (${vipOrderIds}) for ${SCENARIO_META.product} remains 100% ON SCHEDULE for your original window. Priority backup inventory has been allocated at no extra cost."`,
      },
    ];

    return {
      source: 'RULE_BASED_FALLBACK',
      riskAssessment,
      recommendedAction,
      customerCommsDrafts,
    };
  }

  // State 4: Plan B Approved
  if (approvedPlan === 'PLAN_B') {
    const q17Legs = approvedTransfers.filter((t) => t.quoteId === 'Q-17');
    const q17Units = q17Legs.reduce((sum, t) => sum + t.units, 0);
    const savingsVsPlanA = Math.max(0, fullPlanACost - approvedCost);
    const delayedSummary =
      delayedRows.map((r) => r.order.id).join(', ') || '1 non-VIP pickup';
    const nextWindow =
      delayedRows.length > 0
        ? delayedRows
            .map(
              (r) =>
                `${r.order.id} -> ${formatMinutesToDateTime(
                  r.suggestedRescheduleMinutes ?? r.order.deadlineMinutes + 1440
                )}`
            )
            .join('; ')
        : 'Next-morning pickup window';

    const riskAssessment = `PARTIALLY MITIGATED (PLAN B EXECUTING) — ${projection.onTimeTotal}/${projection.totalOrders} orders protected (all ${projection.vipsOnTime}/${projection.vipsTotal} VIP orders safe); ${projection.delayedCount} non-VIP pickup${
      projection.delayedCount === 1 ? '' : 's'
    } (${delayedSummary}) intentionally rescheduled to save ${formatINR(
      savingsVsPlanA
    )} in emergency budget (Active spend: ${formatINR(approvedCost)} / ${formatINR(
      recoveryBudget
    )} cap).`;

    const recommendedAction = `Plan B execution active (${formatINR(
      approvedCost
    )} committed): 1) Dispatch low-cost Indore Warehouse (Q-17 @ ₹20/u, ${q17Units}u) stock reallocation only (${summarizeTransfers(
      q17Legs,
      shops
    )}); 2) Cancel/skip expensive Palasia Backup Supplier (Q-22) rush quote and ₹150 priority fee; 3) Log controlled next-morning reschedule window (${nextWindow}) on Staff Handoff Slips and send customer reschedule SMS.`;

    const customerCommsDrafts = delayedRows.map((row) => ({
      orderId: row.order.id,
      message: `Hello, regarding your pickup ${row.order.id} (${row.order.units}x ${SCENARIO_META.product} at ${
        shops[row.order.shopId].name
      }): Due to a regional supplier disruption, ${row.shortfall}u is queued on our next morning van. Your updated priority slot is ${formatMinutesToDateTime(
        row.suggestedRescheduleMinutes ?? row.order.deadlineMinutes + 1440
      )}. As a courtesy for the reschedule, we have applied a 10% priority discount and flagged your order for first-slot dispatch upon arrival. Reply CONFIRM or call the store desk.`,
    }));

    return {
      source: 'RULE_BASED_FALLBACK',
      riskAssessment,
      recommendedAction,
      customerCommsDrafts,
    };
  }

  // State 2: Disruption Active (or Buffer/Deadline Shortfall), No Plan Approved Yet
  const affectedList = atRiskRows
    .map(
      (r) =>
        `${r.order.id} (${shops[r.order.shopId].name}, -${r.shortfall}u due ${formatMinutesToDateTime(
          r.order.deadlineMinutes
        )}${r.order.isVip ? ', VIP' : ''})`
    )
    .join('; ');

  const riskAssessment = disruptionActive
    ? `7-day Central Cable Supply shutdown halts PO-461 & PO-462, creating a ${projection.unitsShortfall}u deficit across ${atRiskRows.length} AT_RISK order(s): ${affectedList}.`
    : `Primary supply active, but ${atRiskRows.length} AT_RISK order(s) face a ${projection.unitsShortfall}u deficit under current buffer/deadline rules: ${affectedList}.`;

  const savingsIfPlanB = Math.max(0, planA.totalCost - planB.totalCost);
  const recommendedAction = `Awaiting operator approval on Ops Board — Compare Plan A (Max On-Time Protection: ${formatINR(
    planA.totalCost
  )} via Q-17 + Q-22 express with ₹150 fee, ${planA.totalOnTime}/${
    projection.totalOrders
  } covered, ${planA.pickupsDelayed} delayed) vs. Plan B (Lowest Cost Budget Saver: ${formatINR(
    planB.totalCost
  )} via Q-17 warehouse-only, ${planB.totalOnTime}/${
    projection.totalOrders
  } covered, ${planB.pickupsDelayed} non-VIP reschedule, saving ${formatINR(
    savingsIfPlanB
  )} while protecting all ${planB.vipsCovered}/${planB.vipsTotal} VIP orders). Approve Plan A or Plan B to lock dispatches.`;

  const customerCommsDrafts = atRiskRows.map((row) => ({
    orderId: `${row.order.id} (STANDBY HOLD)`,
    message: `[STANDBY DRAFT — SEND ONLY IF NOT COVERED BY PLAN A] Order ${row.order.id} (${
      row.order.units
    }x ${SCENARIO_META.product} at ${
      shops[row.order.shopId].name
    }): Regional supply delay puts ${row.shortfall}u at risk for your ${formatMinutesToDateTime(
      row.order.deadlineMinutes
    )} window. Standby revised slot: ${formatMinutesToDateTime(
      row.suggestedRescheduleMinutes ?? row.order.deadlineMinutes + 1440
    )} pending ops confirmation.`,
  }));

  return {
    source: 'RULE_BASED_FALLBACK',
    riskAssessment,
    recommendedAction,
    customerCommsDrafts,
  };
}

export function AiAgentAdvisor({
  shops,
  remainingWarehouse,
  disruptionActive,
  bufferProfile,
  recoveryBudget,
  backupVanDelayMinutes,
  projection,
  planA,
  planB,
  approvedPlanId,
  approvedTransfers,
  approvedCost,
  fullPlanACost,
  onAnalysisChange,
  onStatusChange,
  onDownloadReport,
}: AiAgentAdvisorProps) {
  const [loading, setLoading] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeModel, setActiveModel] = useState<string>('gemini-3.5-flash-lite');
  const [aiSnapshot, setAiSnapshot] = useState<AiAnalysisSnapshot | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const prevStateKeyRef = useRef<string | null>(null);

  const approvedPlan: ApprovedPlanState =
    approvedPlanId === 'A' ? 'PLAN_A' : approvedPlanId === 'B' ? 'PLAN_B' : null;
  const hasShortfall = projection.atRiskCount + projection.delayedCount > 0;
  const isNominal = !disruptionActive && !hasShortfall && approvedPlan === null;
  const savingsVsPlanA =
    approvedPlan === 'PLAN_B'
      ? Math.max(0, fullPlanACost - approvedCost)
      : Math.max(0, planA.totalCost - planB.totalCost);

  const vipOrderIds = useMemo(
    () => projection.timeline.filter((r) => r.order.isVip).map((r) => r.order.id),
    [projection.timeline]
  );
  const atRiskOrderIds = useMemo(
    () =>
      projection.timeline
        .filter((r) => r.status === 'AT_RISK' || r.status === 'DELAYED')
        .map((r) => r.order.id),
    [projection.timeline]
  );
  const delayedOrderIds = useMemo(
    () =>
      projection.timeline
        .filter((r) => r.status === 'DELAYED')
        .map((r) => r.order.id),
    [projection.timeline]
  );

  const fallbackSnapshot = useMemo(
    () =>
      buildRuleBasedFallback({
        shops,
        remainingWarehouse,
        disruptionActive,
        recoveryBudget,
        projection,
        planA,
        planB,
        approvedPlan,
        approvedTransfers,
        approvedCost,
        fullPlanACost,
      }),
    [
      approvedCost,
      approvedPlan,
      approvedTransfers,
      disruptionActive,
      fullPlanACost,
      planA,
      planB,
      projection,
      recoveryBudget,
      remainingWarehouse,
      shops,
    ]
  );

  const activeSnapshot = aiSnapshot ?? fallbackSnapshot;

  useEffect(() => {
    onAnalysisChange?.(activeSnapshot);
  }, [activeSnapshot, onAnalysisChange]);

  useEffect(() => {
    onStatusChange?.({
      loading,
      ready: !loading && lastUpdatedAt !== null,
    });
  }, [loading, lastUpdatedAt, onStatusChange]);

  const buildGroundedPrompt = useCallback(() => {
    const orderLines = projection.timeline
      .map((row) => {
        const shopName = shops[row.order.shopId].name;
        const vipTag = row.order.isVip ? 'VIP (Cannot Slip)' : 'Standard';
        const resched = row.suggestedRescheduleMinutes
          ? formatMinutesToDateTime(row.suggestedRescheduleMinutes)
          : 'On Time';
        return `- ${row.order.id} | ${shopName} | ${row.order.units}u | Due ${formatMinutesToDateTime(
          row.order.deadlineMinutes
        )} | ${vipTag} | Status: ${row.status} | Avail: ${
          row.availableAtDeadline
        }u | Shortfall: ${row.shortfall}u | Revised ETA: ${resched}`;
      })
      .join('\n');

    // State 1 — Normal Operations
    if (isNominal) {
      return `LIVE SOC STATE SNAPSHOT (STATE 1 — NORMAL OPERATIONS):
- approvedPlan: null
- Locations: Indore Warehouse (${remainingWarehouse.stock}u), Rau Shop (Opening: ${shops.rau.openingStock}u), Vijay Nagar Shop (Opening: ${shops.vijay.openingStock}u)
- Product: ${SCENARIO_META.product}
- Central Cable Supply (PO-461, PO-462) Status: ACTIVE (0 shortfalls)
- Buffer Mode: ${bufferProfile === 'exact' ? 'EXACT STOCK (0u)' : 'SATURDAY RESERVE (-2u/shop)'}

PICKUP ORDERS (PU-214 TO PU-219):
${orderLines}

Return PLAIN FORMATTED TERMINAL TEXT (do NOT return JSON or markdown code blocks) using these exact three headers:
[RISK ASSESSMENT]
Confirm nominal inventory across Indore Warehouse, Rau Shop, and Vijay Nagar Shop with 0 shortfalls across PU-214 to PU-219.

[RECOMMENDED ACTION]
Output verbatim: "NO ACTION REQUIRED — All ${projection.totalOrders} pickups (PU-214 to PU-219) covered by baseline stock." Do NOT mention or recommend executing Plan A or Plan B.

[CUSTOMER COMMS DRAFT]
Output verbatim: "NO OUTREACH NEEDED — All pickup windows on schedule."`;
    }

    const formatLegs = (legs: TransferLeg[]) =>
      legs.length === 0
        ? '  None'
        : legs
            .map(
              (t) =>
                `  - ${t.quoteId} (${t.sourceName} -> ${shops[t.shopId].name}): ${t.units}u for ${
                  t.targetOrderId
                }, ETA ${formatMinutesToDateTime(t.etaMinutes)}, Cost ${formatINR(t.totalCost)}`
            )
            .join('\n');

    const baseSnapshot = `LIVE SOC STATE SNAPSHOT:
- approvedPlan: ${approvedPlan ?? 'null'}
- Locations: Indore Warehouse (Remaining: ${remainingWarehouse.stock}u), Rau shop (Opening: ${shops.rau.openingStock}u), Vijay Nagar shop (Opening: ${shops.vijay.openingStock}u)
- Product: ${SCENARIO_META.product}
- Central Cable Supply (PO-461, PO-462) Shutdown Active: ${disruptionActive ? 'YES (7-DAY SHUTDOWN)' : 'NO (ACTIVE)'}
- Buffer Mode: ${bufferProfile === 'exact' ? 'EXACT STOCK (0u)' : 'SATURDAY RESERVE (-2u/shop)'}
- Recovery Budget Cap: ${formatINR(recoveryBudget)} | Active Approved Spend: ${formatINR(approvedCost)} | Van Delay: +${(backupVanDelayMinutes / 60).toFixed(1)}h

PICKUP ORDERS (PU-214 TO PU-219):
${orderLines}

BACKUP QUOTES:
- Q-17: Indore Warehouse Transfer, ₹20/unit, ETA 26 Mar 10:00 (+delay)
- Q-22: Palasia Electrical Wholesale Backup Supplier, ₹40/unit + ₹150 priority dispatch fee, ETA 26 Mar 10:00 (+delay)`;

    // State 3 — Plan A Approved
    if (approvedPlan === 'PLAN_A') {
      return `${baseSnapshot}

EXECUTING PLAN A TRANSFERS (Total Spend ${formatINR(approvedCost)} / ${formatINR(recoveryBudget)} Cap):
${formatLegs(approvedTransfers)}

Return PLAIN FORMATTED TERMINAL TEXT (do NOT return JSON or markdown code blocks) using these exact three headers:
[RISK ASSESSMENT]
Start with: "MITIGATED (PLAN A EXECUTING) — 100% of orders (${projection.onTimeTotal}/${projection.totalOrders}) protected on original deadlines; zero late pickups." Include the exact emergency spend (${formatINR(approvedCost)} / ${formatINR(recoveryBudget)} cap).

[RECOMMENDED ACTION]
Confirm Plan A execution steps cleanly: dispatch internal stock transfer from Indore Warehouse (Q-17) AND trigger Palasia Backup Supplier Express Sourcing (Q-22), citing the exact transfer legs above, and instruct the operator to verify Staff Handoff Slips are issued.

[CUSTOMER COMMS DRAFT]
Start with: "ALL PICKUPS ON SCHEDULE — Optional confirmation SMS for VIP pickups (${vipOrderIds.join(', ')}) confirming zero delay despite regional supplier outage." and provide one short optional VIP confirmation SMS draft.`;
    }

    // State 4 — Plan B Approved
    if (approvedPlan === 'PLAN_B') {
      const delayedList = delayedOrderIds.join(', ') || 'non-VIP pickup';
      return `${baseSnapshot}

EXECUTING PLAN B TRANSFERS (Total Spend ${formatINR(approvedCost)} / ${formatINR(recoveryBudget)} Cap | Saved ${formatINR(savingsVsPlanA)} vs Plan A):
${formatLegs(approvedTransfers)}

Return PLAIN FORMATTED TERMINAL TEXT (do NOT return JSON or markdown code blocks) using these exact three headers:
[RISK ASSESSMENT]
Start with: "PARTIALLY MITIGATED (PLAN B EXECUTING) — ${projection.onTimeTotal}/${projection.totalOrders} orders protected (all ${projection.vipsOnTime}/${projection.vipsTotal} VIP orders safe); ${projection.delayedCount} non-VIP pickup intentionally rescheduled to save ${formatINR(savingsVsPlanA)} in emergency budget." Include active spend (${formatINR(approvedCost)} / ${formatINR(recoveryBudget)} cap).

[RECOMMENDED ACTION]
Confirm Plan B execution steps cleanly: dispatch low-cost Indore Warehouse (Q-17) stock reallocation only (citing the exact Q-17 legs above), cancel/skip expensive Q-22 rush quote, and log the controlled next-morning reschedule window for ${delayedList}.

[CUSTOMER COMMS DRAFT]
Write a ready-to-send polite reschedule SMS addressed specifically to ${delayedList} citing its exact updated morning pickup slot from above and including a courtesy discount and priority dispatch assurance.`;
    }

    // State 2 — Disruption Active, No Plan Approved Yet
    return `${baseSnapshot}

COMPUTED PLANS (AWAITING APPROVAL):
Plan A (Max On-Time Protection): Cost ${formatINR(planA.totalCost)}, Remaining ${formatINR(
      planA.remainingBudget
    )}, Saved ${planA.totalOnTime}/${projection.totalOrders}, Delayed ${
      planA.pickupsDelayed
    }, VIPs ${planA.vipsCovered}/${planA.vipsTotal}
${formatLegs(planA.transfers)}

Plan B (Lowest Cost / Budget Saver): Cost ${formatINR(planB.totalCost)}, Remaining ${formatINR(
      planB.remainingBudget
    )}, Saved ${planB.totalOnTime}/${projection.totalOrders}, Delayed ${
      planB.pickupsDelayed
    }, VIPs ${planB.vipsCovered}/${planB.vipsTotal}, Savings vs Plan A: ${formatINR(
      Math.max(0, planA.totalCost - planB.totalCost)
    )}
${formatLegs(planB.transfers)}

Return PLAIN FORMATTED TERMINAL TEXT (do NOT return JSON or markdown code blocks) using these exact three headers:
[RISK ASSESSMENT]
Highlight exact unit deficits caused by the 7-day Central Cable Supply shutdown (PO-461/PO-462 halted) and list all affected AT_RISK orders with exact units and deadlines from above.

[RECOMMENDED ACTION]
Compare Plan A (Max On-Time Protection: ${formatINR(planA.totalCost)} using Q-17 + Q-22, ${planA.totalOnTime}/${projection.totalOrders} saved, ${planA.pickupsDelayed} delayed) vs. Plan B (Lowest Cost Budget Saver: ${formatINR(planB.totalCost)} using Q-17 only with ${planB.pickupsDelayed} non-VIP reschedule, ${planB.totalOnTime}/${projection.totalOrders} saved, saving ${formatINR(Math.max(0, planA.totalCost - planB.totalCost))}) and prompt the operator to approve one on the Ops Board.

[CUSTOMER COMMS DRAFT]
Provide concise standby hold/delay warning SMS templates for the AT_RISK orders (${atRiskOrderIds.join(', ')}) pending plan approval.`;
  }, [
    approvedCost,
    approvedPlan,
    approvedTransfers,
    atRiskOrderIds,
    backupVanDelayMinutes,
    bufferProfile,
    delayedOrderIds,
    disruptionActive,
    isNominal,
    planA,
    planB,
    projection,
    recoveryBudget,
    remainingWarehouse.stock,
    savingsVsPlanA,
    shops,
    vipOrderIds,
  ]);

  const runAnalysis = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setNotice(null);

    try {
      const response = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: buildGroundedPrompt() }),
      });

      if (seq !== requestSeqRef.current) return;

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        setAiSnapshot(null);
        setLastUpdatedAt(
          new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );
        setNotice(
          'Server AI route unavailable; displaying deterministic rule-based briefing.'
        );
        return;
      }

      const data = (await response.json()) as {
        source?: 'GEMINI';
        model?: string;
        text?: string;
        error?: string;
      };

      if (!response.ok || !data.text) {
        setAiSnapshot(null);
        setLastUpdatedAt(
          new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );
        setNotice(
          data.error ??
            'Server Gemini service unavailable; displaying deterministic rule-based briefing.'
        );
        return;
      }

      const sections = extractPlainTextSections(data.text, {
        approvedPlan,
        vipOrderIds,
        atRiskOrderIds,
        delayedOrderIds,
      });
      if (data.model) setActiveModel(data.model);
      setLastUpdatedAt(
        new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
      setAiSnapshot({
        source: 'GEMINI',
        riskAssessment: sections.riskAssessment,
        recommendedAction: sections.recommendedAction,
        customerCommsDrafts: sections.customerCommsDrafts,
      });
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setAiSnapshot(null);
      setLastUpdatedAt(
        new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
      setNotice(
        err instanceof Error
          ? `${err.message} (showing rule-based fallback)`
          : 'Unable to reach /api/ai/analyze (showing rule-based fallback)'
      );
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [
    approvedPlan,
    atRiskOrderIds,
    buildGroundedPrompt,
    delayedOrderIds,
    vipOrderIds,
  ]);

  useEffect(() => {
    const stateKey = `${disruptionActive}|${hasShortfall}|${bufferProfile}|${
      approvedPlan ?? 'null'
    }|${approvedCost}`;
    if (prevStateKeyRef.current === null) {
      prevStateKeyRef.current = stateKey;
      void runAnalysis();
      return;
    }
    if (prevStateKeyRef.current !== stateKey) {
      prevStateKeyRef.current = stateKey;
      if (autoRefresh) {
        void runAnalysis();
      }
    }
  }, [
    disruptionActive,
    hasShortfall,
    bufferProfile,
    approvedPlan,
    approvedCost,
    autoRefresh,
    runAnalysis,
  ]);

  const handleCopyText = (id: string, msg: string) => {
    navigator.clipboard.writeText(msg).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    });
  };

  const combinedSmsDraft = activeSnapshot.customerCommsDrafts
    .map((d) =>
      d.orderId === 'DELAYED-ORDERS' ? d.message : `[${d.orderId}] ${d.message}`
    )
    .join('\n\n');

  const riskBadgeText =
    approvedPlan === 'PLAN_A'
      ? 'MITIGATED // PLAN A'
      : approvedPlan === 'PLAN_B'
      ? 'PARTIAL // PLAN B'
      : disruptionActive
      ? 'SHUTDOWN ACTIVE'
      : hasShortfall
      ? 'SHORTFALL ACTIVE'
      : 'NOMINAL SUPPLY';

  const riskBadgeColor =
    approvedPlan === 'PLAN_A' || isNominal
      ? 'text-emerald-400'
      : approvedPlan === 'PLAN_B'
      ? 'text-amber-400'
      : 'text-rose-400';

  const actionHeaderTitle =
    isNominal
      ? '[RECOMMENDED ACTION]'
      : approvedPlan === 'PLAN_A'
      ? '[RECOMMENDED ACTION: PLAN A EXECUTING]'
      : approvedPlan === 'PLAN_B'
      ? '[RECOMMENDED ACTION: PLAN B EXECUTING]'
      : '[RECOMMENDED ACTION: PLAN A VS PLAN B]';

  const actionHeaderBadge = isNominal
    ? 'STANDBY'
    : approvedPlan !== null
    ? `APPROVED // ${formatINR(approvedCost)}`
    : `CAP ${formatINR(recoveryBudget)}`;

  const commsSubtitle = isNominal
    ? 'Pickup status communications — all windows on schedule'
    : approvedPlan === 'PLAN_A'
    ? 'All pickups on schedule — optional VIP confirmation SMS'
    : approvedPlan === 'PLAN_B'
    ? 'Ready-to-send reschedule SMS with priority & discount assurance'
    : 'Standby hold/delay warning drafts pending recovery plan approval';

  return (
    <section aria-label="AI Agent Briefing" className="space-y-8">
      {/* Terminal Briefing Control Header */}
      <div className="rounded-lg border border-slate-800 bg-[#0F1623] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Terminal
              className="mt-0.5 h-5 w-5 text-emerald-400 shrink-0"
              aria-hidden="true"
            />
            <div>
              <h1 className="font-mono text-base font-bold tracking-tight text-slate-100">
                AI SUPPLY CHAIN AGENT BRIEFING
              </h1>
              <p className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
                {activeSnapshot.source === 'GEMINI'
                  ? `GROUNDED ${activeModel.toUpperCase()} · INDORE SOC DATASET`
                  : 'DETERMINISTIC RULE-BASED FALLBACK · INDORE SOC DATASET'}
                {approvedPlan ? ` · ${approvedPlan}` : ''}
                {lastUpdatedAt ? ` · UPDATED ${lastUpdatedAt}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={autoRefresh}
              onClick={() => setAutoRefresh((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded border px-3 py-2 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                autoRefresh
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-slate-700 bg-[#090D16] text-slate-400'
              }`}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>AUTO-REFRESH: {autoRefresh ? 'ON' : 'OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => void runAnalysis()}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded border border-emerald-500/60 bg-emerald-600 px-4 py-2 font-mono text-xs font-semibold text-white transition-colors hover:bg-emerald-500 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>[RUNNING AI ANALYSIS...]</span>
                </>
              ) : (
                <span>[RUN AI RISK &amp; RECOVERY ANALYSIS]</span>
              )}
            </button>

            <button
              type="button"
              onClick={onDownloadReport}
              className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-[#090D16] px-4 py-2 font-mono text-xs font-semibold text-slate-200 transition-colors hover:border-emerald-500/50 hover:text-emerald-300 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>[DOWNLOAD INCIDENT REPORT]</span>
            </button>
          </div>
        </div>

        {notice && (
          <div className="mt-4 rounded border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 font-mono text-xs text-amber-300">
            [INFO] {notice}
          </div>
        )}
      </div>

      {/* Three Well-Spaced Terminal Cards */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Card 1: [RISK ASSESSMENT] */}
        <article className="flex flex-col justify-between rounded-lg border border-slate-800 bg-[#0F1623] p-6">
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <h2 className="font-mono text-xs font-semibold text-rose-400">
                [RISK ASSESSMENT]
              </h2>
              <span
                className={`font-mono text-[11px] font-semibold tabular-nums ${riskBadgeColor}`}
              >
                {riskBadgeText}
              </span>
            </div>
            <p className="mt-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-slate-200">
              {activeSnapshot.riskAssessment}
            </p>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 font-mono text-[11px] text-slate-400 tabular-nums">
            <span>
              At-Risk / Delayed: {projection.atRiskCount + projection.delayedCount}/
              {projection.totalOrders}
            </span>
            <span>Unit Shortfall: -{projection.unitsShortfall}u</span>
          </div>
        </article>

        {/* Card 2: [RECOMMENDED ACTION] */}
        <article className="flex flex-col justify-between rounded-lg border border-slate-800 bg-[#0F1623] p-6">
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <h2 className="font-mono text-xs font-semibold text-amber-400">
                {actionHeaderTitle}
              </h2>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {actionHeaderBadge}
              </span>
            </div>
            <p className="mt-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-slate-200">
              {activeSnapshot.recommendedAction}
            </p>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 font-mono text-[11px] text-slate-400 tabular-nums">
            {isNominal ? (
              <>
                <span>Status: Normal Operations</span>
                <span>0 Transfers Queued</span>
              </>
            ) : approvedPlan === 'PLAN_A' ? (
              <>
                <span>Dispatched: Q-17 + Q-22 ({formatINR(approvedCost)})</span>
                <span>
                  On-Time: {projection.onTimeTotal}/{projection.totalOrders} Protected
                </span>
              </>
            ) : approvedPlan === 'PLAN_B' ? (
              <>
                <span>
                  Dispatched: Q-17 Only (Saved {formatINR(savingsVsPlanA)})
                </span>
                <span>
                  VIPs Safe: {projection.vipsOnTime}/{projection.vipsTotal} · Delayed:{' '}
                  {projection.delayedCount}
                </span>
              </>
            ) : (
              <>
                <span>
                  Plan A: {formatINR(planA.totalCost)} ({planA.totalOnTime}/
                  {projection.totalOrders} saved)
                </span>
                <span>
                  Plan B: {formatINR(planB.totalCost)} ({planB.totalOnTime}/
                  {projection.totalOrders} saved)
                </span>
              </>
            )}
          </div>
        </article>
      </div>

      {/* Card 3: [CUSTOMER COMMS DRAFT] */}
      <article className="rounded-lg border border-slate-800 bg-[#0F1623] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h2 className="font-mono text-xs font-semibold text-emerald-400">
              [CUSTOMER COMMS DRAFT]
            </h2>
            <p className="mt-1 font-mono text-[11px] text-slate-400">
              {commsSubtitle}
            </p>
          </div>

          <button
            type="button"
            disabled={!combinedSmsDraft}
            onClick={() => handleCopyText('ALL_SMS', combinedSmsDraft)}
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-[#090D16] px-3 py-1.5 font-mono text-xs font-semibold text-slate-200 transition-colors hover:border-emerald-500/50 hover:text-emerald-300 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
          >
            {copiedId === 'ALL_SMS' ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>[SMS DRAFT COPIED]</span>
              </>
            ) : (
              <>
                <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>[COPY SMS DRAFT]</span>
              </>
            )}
          </button>
        </div>

        {activeSnapshot.customerCommsDrafts.length === 0 ? (
          <div className="mt-4 rounded border border-emerald-500/20 bg-emerald-500/5 px-4 py-5 font-mono text-xs text-emerald-400">
            NO OUTREACH NEEDED — All pickup windows on schedule.
          </div>
        ) : (
          <ul className="mt-4 space-y-4">
            {activeSnapshot.customerCommsDrafts.map((sms) => (
              <li
                key={sms.orderId}
                className="rounded border border-slate-800 bg-[#090D16] p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-slate-100">
                    {sms.orderId}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyText(sms.orderId, sms.message)}
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-400 hover:text-emerald-300 cursor-pointer"
                  >
                    {copiedId === sms.orderId ? (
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
                </div>
                <p className="mt-2 font-mono text-xs leading-relaxed whitespace-pre-wrap text-slate-300">
                  {sms.message}
                </p>
              </li>
            ))}
          </ul>
        )}
      </article>
    </section>
  );
}
