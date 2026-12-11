import * as XLSX from 'xlsx';
import {
  formatINR,
  formatMinutesToDateTime,
  getSafetyBufferUnits,
  INITIAL_SCHEDULED_DELIVERIES,
  INITIAL_WAREHOUSE,
  SCENARIO_META,
} from '../data/initialDataset';
import {
  BufferProfile,
  ProjectionSummary,
  RecoveryPlan,
  Shop,
  ShopId,
  StaffHandoffSlips,
  TransferLeg,
  Warehouse,
} from '../types/supplyChain';

export interface AiAnalysisSnapshot {
  source: 'GEMINI' | 'RULE_BASED_FALLBACK';
  riskAssessment: string;
  recommendedAction: string;
  customerCommsDrafts: { orderId: string; message: string }[];
}

export interface IncidentReportData {
  operatorId: string;
  disruptionActive: boolean;
  bufferProfile: BufferProfile;
  recoveryBudget: number;
  backupVanDelayMinutes: number;
  shops: Record<ShopId, Shop>;
  remainingWarehouse: Warehouse;
  projection: ProjectionSummary;
  approvedPlanId: 'A' | 'B' | null;
  approvedTransfers: TransferLeg[];
  approvedCost: number;
  planA: RecoveryPlan;
  planB: RecoveryPlan;
  staffSlips: StaffHandoffSlips;
  aiAnalysis: AiAnalysisSnapshot;
}

type SheetCell = string | number;

function computeColumnWidths(
  rows: SheetCell[][],
  minWidth = 14,
  maxWidth = 90
): XLSX.ColInfo[] {
  const colWidths: number[] = [];

  for (const row of rows) {
    row.forEach((cell, colIdx) => {
      const text = cell === null || cell === undefined ? '' : String(cell);
      const longestLine = text
        .split(/\r?\n/)
        .reduce((max, line) => Math.max(max, line.length), 0);
      const padded = longestLine + 4;
      colWidths[colIdx] = Math.max(colWidths[colIdx] ?? minWidth, padded);
    });
  }

  return colWidths.map((w) => ({
    wch: Math.min(maxWidth, Math.max(minWidth, w)),
  }));
}

function createFittedSheet(
  rows: SheetCell[][],
  minWidth = 14,
  maxWidth = 90
): XLSX.WorkSheet {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = computeColumnWidths(rows, minWidth, maxWidth);
  return ws;
}

function formatQuotesUsed(plan: RecoveryPlan): string {
  if (plan.transfers.length === 0) {
    return 'None required';
  }
  const uniqueQuotes = Array.from(new Set(plan.transfers.map((t) => t.quoteId)));
  return uniqueQuotes
    .map((qId) =>
      qId === 'Q-17'
        ? 'Q-17 (Indore Warehouse)'
        : qId === 'Q-22'
        ? 'Q-22 (Palasia Express)'
        : qId
    )
    .join(' + ');
}

export function buildIncidentReportWorkbook(
  params: IncidentReportData
): XLSX.WorkBook {
  const {
    operatorId,
    disruptionActive,
    bufferProfile,
    recoveryBudget,
    backupVanDelayMinutes,
    shops,
    remainingWarehouse,
    projection,
    approvedPlanId,
    approvedTransfers,
    approvedCost,
    planA,
    planB,
    staffSlips,
    aiAnalysis,
  } = params;

  const timestamp = new Date().toISOString();
  const bufferUnits = getSafetyBufferUnits(bufferProfile);
  const hasShortfall = projection.atRiskCount + projection.delayedCount > 0;

  const activeApprovedPlanLabel =
    approvedPlanId === 'A'
      ? 'Plan A (Max On-Time Protection)'
      : approvedPlanId === 'B'
      ? 'Plan B (Lowest Cost / Budget Saver)'
      : 'None';

  const disruptionLabel = disruptionActive
    ? 'Active 7-Day Shutdown (Central Cable Supply PO-461 & PO-462 Halted)'
    : 'Nominal (Central Cable Supply PO-461 & PO-462 Active)';

  const bufferLabel =
    bufferProfile === 'exact'
      ? 'EXACT STOCK (0u Reserve)'
      : 'SATURDAY RESERVE (-2u per Shop)';

  const customerCommsText =
    aiAnalysis.customerCommsDrafts.length > 0
      ? aiAnalysis.customerCommsDrafts
          .map((sms) => `[${sms.orderId}] ${sms.message}`)
          .join('\n\n')
      : 'NO OUTREACH NEEDED — All pickup windows on schedule.';

  // =========================================================================
  // TAB 1: Executive Summary
  // =========================================================================
  const executiveRows: SheetCell[][] = [
    ['SAVE THE ORDERS — SUPPLY CHAIN INCIDENT & RECOVERY REPORT', ''],
    ['Scenario / Product', `${SCENARIO_META.name} · ${SCENARIO_META.product}`],
    ['', ''],
    ['Metric / Briefing Field', 'Value / Detail'],
    ['Report Timestamp (UTC)', timestamp],
    ['Terminal Operator', `INDORE2026 (${operatorId})`],
    ['Disruption Status', disruptionLabel],
    ['Buffer Mode', bufferLabel],
    ['Backup Van Delay', `+${(backupVanDelayMinutes / 60).toFixed(1)}h`],
    ['Active Approved Plan', activeApprovedPlanLabel],
    ['Emergency Budget Cap', formatINR(recoveryBudget)],
    ['Total Emergency Spend', formatINR(approvedCost)],
    ['Orders Protected', `${projection.onTimeTotal} / ${projection.totalOrders}`],
    ['VIP Orders Protected', `${projection.vipsOnTime} / ${projection.vipsTotal}`],
    ['Remaining Unit Shortfall', `${projection.unitsShortfall} units`],
    ['', ''],
    ['AI AGENT BRIEFING SECTION', 'GROUNDED OUTPUT'],
    [
      'AI Engine Source',
      aiAnalysis.source === 'GEMINI'
        ? 'Gemini 3.5 Flash Lite (Grounded SOC Advisor)'
        : 'Deterministic Rule-Based Fallback',
    ],
    ['Risk Assessment', aiAnalysis.riskAssessment],
    ['Recommended Action', aiAnalysis.recommendedAction],
    ['Customer Comms Draft', customerCommsText],
  ];

  // =========================================================================
  // TAB 2: Orders & Inventory
  // =========================================================================
  const inboundByShop: Record<ShopId, number> = { rau: 0, vijay: 0 };
  if (!disruptionActive) {
    for (const del of INITIAL_SCHEDULED_DELIVERIES) {
      inboundByShop[del.shopId] += del.units;
    }
  }
  for (const tr of approvedTransfers) {
    inboundByShop[tr.shopId] += tr.units;
  }

  const warehouseCommitted = Math.max(
    0,
    INITIAL_WAREHOUSE.stock - remainingWarehouse.stock
  );
  const rauCommitted = Math.max(
    0,
    shops.rau.openingStock + inboundByShop.rau - projection.finalRemainingStock.rau
  );
  const vijayCommitted = Math.max(
    0,
    shops.vijay.openingStock +
      inboundByShop.vijay -
      projection.finalRemainingStock.vijay
  );

  const ordersAndInventoryRows: SheetCell[][] = [
    ['PICKUP ORDERS TIMELINE (PU-214 TO PU-219)', '', '', '', '', '', '', ''],
    [
      'Order ID',
      'Shop Location',
      'Customer / VIP Tier',
      'Units Required',
      'Available Stock',
      'Shortfall (Units)',
      'Current Status',
      'Revised Pickup Window',
    ],
    ...projection.timeline.map((row) => [
      row.order.id,
      shops[row.order.shopId].name,
      row.order.isVip ? 'VIP (Priority)' : 'Standard',
      row.order.units,
      row.availableAtDeadline,
      row.shortfall,
      row.status,
      row.suggestedRescheduleMinutes
        ? formatMinutesToDateTime(row.suggestedRescheduleMinutes)
        : `On Time (${formatMinutesToDateTime(row.order.deadlineMinutes)})`,
    ]),
    ['', '', '', '', '', '', '', ''],
    ['LOCATION STOCK SUMMARY', '', '', '', '', '', '', ''],
    [
      'Location',
      'Location Type',
      'Opening Stock (Units)',
      'Reserved / Committed Stock (Units)',
      'Net Remaining Stock (Units)',
      'Inbound / Buffer Notes',
      '',
      '',
    ],
    [
      'Indore Warehouse',
      'Regional Depot',
      INITIAL_WAREHOUSE.stock,
      warehouseCommitted,
      remainingWarehouse.stock,
      warehouseCommitted > 0
        ? `${warehouseCommitted}u dispatched via Q-17`
        : '0u dispatched',
      '',
      '',
    ],
    [
      'Rau Shop',
      'Retail Store',
      shops.rau.openingStock,
      rauCommitted,
      projection.finalRemainingStock.rau,
      `Inbound +${inboundByShop.rau}u · Safety Buffer -${bufferUnits}u`,
      '',
      '',
    ],
    [
      'Vijay Nagar Shop',
      'Retail Store',
      shops.vijay.openingStock,
      vijayCommitted,
      projection.finalRemainingStock.vijay,
      `Inbound +${inboundByShop.vijay}u · Safety Buffer -${bufferUnits}u`,
      '',
      '',
    ],
  ];

  // =========================================================================
  // TAB 3: Recovery & Dispatch
  // =========================================================================
  const planAApprovalStatus =
    approvedPlanId === 'A'
      ? 'APPROVED & EXECUTING'
      : approvedPlanId === 'B'
      ? 'NOT SELECTED (Plan B Active)'
      : disruptionActive || hasShortfall
      ? 'PENDING APPROVAL'
      : 'STANDBY (Nominal)';

  const planBApprovalStatus =
    approvedPlanId === 'B'
      ? 'APPROVED & EXECUTING'
      : approvedPlanId === 'A'
      ? 'NOT SELECTED (Plan A Active)'
      : disruptionActive || hasShortfall
      ? 'PENDING APPROVAL'
      : 'STANDBY (Nominal)';

  const recoveryRows: SheetCell[][] = [
    ['PLAN A VS. PLAN B COMPARISON', '', ''],
    [
      'Comparison Metric',
      'Plan A (Max On-Time)',
      'Plan B (Lowest Cost)',
    ],
    [
      'Sourcing Quotes Used',
      formatQuotesUsed(planA),
      formatQuotesUsed(planB),
    ],
    ['Total Cost (₹)', formatINR(planA.totalCost), formatINR(planB.totalCost)],
    [
      'Orders Saved',
      `${planA.totalOnTime} / ${projection.totalOrders} (${planA.pickupsSaved} rescued)`,
      `${planB.totalOnTime} / ${projection.totalOrders} (${planB.pickupsSaved} rescued)`,
    ],
    ['Delayed Orders', planA.pickupsDelayed, planB.pickupsDelayed],
    [
      'VIPs Protected',
      `${planA.vipsCovered} / ${planA.vipsTotal}`,
      `${planB.vipsCovered} / ${planB.vipsTotal}`,
    ],
    ['Approval Status', planAApprovalStatus, planBApprovalStatus],
    ['Trade-Off Summary', planA.tradeoffExplanation, planB.tradeoffExplanation],
    ['', '', ''],
    ['STAFF HANDOFF & DISPATCH CHECKLIST', '', '', '', '', '', ''],
    [
      'Checklist Category',
      'Reference / Quote / Order',
      'Source -> Destination',
      'Units / Shortfall',
      'Window / ETA',
      'Cost (₹) / Priority',
      'Action / Status',
    ],
  ];

  if (staffSlips.dispatchSlips.length === 0) {
    recoveryRows.push([
      'Dispatch Leg',
      'None',
      'No emergency transfers executed',
      0,
      '—',
      formatINR(0),
      disruptionActive || hasShortfall
        ? 'Awaiting Plan A or Plan B approval'
        : 'Nominal — no dispatch needed',
    ]);
  } else {
    for (const d of staffSlips.dispatchSlips) {
      recoveryRows.push([
        'Dispatch Leg',
        d.quoteId,
        `${d.sourceName} -> ${d.shopName}`,
        d.units,
        formatMinutesToDateTime(d.etaMinutes),
        formatINR(d.totalCost),
        'DISPATCH AUTHORIZED',
      ]);
    }
  }

  for (const shopId of ['rau', 'vijay'] as ShopId[]) {
    for (const item of staffSlips.receivingByShop[shopId]) {
      recoveryRows.push([
        'Shop Receiving',
        item.orderId,
        shops[shopId].name,
        item.units,
        formatMinutesToDateTime(item.deadlineMinutes),
        item.isVip ? 'VIP' : 'Standard',
        `${item.status} — ${item.fulfillmentSource}`,
      ]);
    }
  }

  if (staffSlips.customerCallList.length === 0) {
    recoveryRows.push([
      'Customer Reschedule Call',
      'None',
      'All pickup locations',
      0,
      'On Schedule',
      '—',
      'Zero delayed pickups — no customer calls required',
    ]);
  } else {
    for (const call of staffSlips.customerCallList) {
      recoveryRows.push([
        'Customer Reschedule Call',
        call.orderId,
        call.shopName,
        `${call.shortfall}u short of ${call.orderedUnits}u`,
        `${formatMinutesToDateTime(call.originalDeadlineMinutes)} -> ${formatMinutesToDateTime(
          call.suggestedRescheduleMinutes
        )}`,
        call.isVip ? 'VIP' : 'Standard',
        `CALL CUSTOMER — ${call.rescheduleReason}`,
      ]);
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    createFittedSheet(executiveRows, 18, 95),
    'Executive Summary'
  );
  XLSX.utils.book_append_sheet(
    wb,
    createFittedSheet(ordersAndInventoryRows, 14, 52),
    'Orders & Inventory'
  );
  XLSX.utils.book_append_sheet(
    wb,
    createFittedSheet(recoveryRows, 16, 75),
    'Recovery & Dispatch'
  );

  return wb;
}

export function downloadIncidentReportXlsx(params: IncidentReportData): void {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const workbook = buildIncidentReportWorkbook(params);
  XLSX.writeFile(
    workbook,
    `Save_The_Orders_Incident_Report_${dateStamp}.xlsx`
  );
}
