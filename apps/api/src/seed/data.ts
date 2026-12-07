import type { AiVerdict, ExpenseCategory, LineItemDetails, Role } from '@ledgerly/shared';

// Demo data: five people and fifteen reports in every state. Addresses use the reserved
// .example domain, so no email ever goes to a real inbox. AI results here are pre-written
// examples of what the n8n reviewer returns; live submissions during the demo go through n8n.

export type Person = 'avery' | 'jordan' | 'dana' | 'sam' | 'riley';

export const PEOPLE: Record<
  Person,
  { name: string; email: string; department: string; roles: Role[]; manager: Person | null }
> = {
  avery: {
    name: 'Avery Chen',
    email: 'avery.chen@ledgerly.example',
    department: 'Operations',
    roles: ['Employee', 'Manager', 'Admin'],
    manager: null,
  },
  jordan: {
    name: 'Jordan Patel',
    email: 'jordan.patel@ledgerly.example',
    department: 'Sales',
    roles: ['Employee', 'Manager'],
    manager: 'avery',
  },
  dana: {
    name: 'Dana Brooks',
    email: 'dana.brooks@ledgerly.example',
    department: 'Sales',
    roles: ['Employee'],
    manager: 'jordan',
  },
  sam: {
    name: 'Sam Rivera',
    email: 'sam.rivera@ledgerly.example',
    department: 'Sales',
    roles: ['Employee'],
    manager: 'jordan',
  },
  riley: {
    name: 'Riley Morgan',
    email: 'riley.morgan@ledgerly.example',
    department: 'Finance',
    roles: ['Employee', 'Finance'],
    manager: 'avery',
  },
};

export interface SeedItem {
  category: ExpenseCategory;
  merchant: string;
  date: string;
  amountCents: number;
  taxCents?: number;
  description?: string;
  details?: LineItemDetails;
  // File name (without .png) in apps/api/seed/receipts.
  receipt?: string;
}

export interface SeedFlag {
  // Index into the report's items, or null for the whole report.
  item: number | null;
  code: string;
  severity: 'low' | 'medium' | 'high';
  reason: string;
}

export type SeedEvent =
  | { type: 'submit'; at: string }
  | { type: 'ai'; riskScore: number; verdict: AiVerdict; summary: string; flags: SeedFlag[] }
  | { type: 'ai_unavailable' }
  | {
      type: 'decide';
      by: Person;
      afterHours: number;
      decision: 'APPROVED' | 'REJECTED' | 'RETURNED';
      comment?: string;
    }
  | { type: 'reimburse'; by: Person; afterHours: number };

export interface SeedReport {
  by: Person;
  title: string;
  purpose: string;
  createdAt: string;
  items: SeedItem[];
  history: SeedEvent[];
  // Used up by the live demo; `--refresh-demo` adds a fresh copy after a rehearsal.
  demoPath?: true;
}

const receiptFlag = (item: number): SeedFlag => ({
  item,
  code: 'missing_receipt',
  severity: 'medium',
  reason: 'Receipt required for items over $25',
});

export const REPORTS: SeedReport[] = [
  {
    by: 'dana',
    title: 'Acme Q4 business review, Chicago',
    demoPath: true,
    purpose: 'Quarterly business review and renewal discussion with Acme Corp.',
    createdAt: '2026-11-22T14:00:00Z',
    items: [
      {
        category: 'AIRFARE',
        merchant: 'SkyWay Airlines',
        date: '2026-11-22',
        amountCents: 41280,
        details: {
          travelClass: 'ECONOMY',
          flightHours: 1.5,
          bookedViaPortal: true,
          engagementCode: 'ENG-4821',
        },
        receipt: 'skyway-airlines',
      },
      {
        category: 'LODGING',
        merchant: 'Lakeshore Grand Hotel',
        date: '2026-11-24',
        amountCents: 49785,
        details: { city: 'Chicago', nights: 2, engagementCode: 'ENG-4821' },
        receipt: 'lakeshore-grand-hotel',
      },
      {
        category: 'GROUND_TRANSPORT',
        merchant: 'Metro Cab Co.',
        date: '2026-11-24',
        amountCents: 3420,
        details: { mode: 'TAXI_RIDESHARE', engagementCode: 'ENG-4821' },
        receipt: 'metro-cab',
      },
      {
        category: 'MEALS',
        merchant: 'Blue Door Bistro',
        date: '2026-11-30',
        amountCents: 6339,
        taxCents: 589,
        description: 'Working dinner before the review',
        details: {
          mealType: 'DINNER',
          city: 'Chicago',
          attendees: ['Dana Brooks', 'Jordan Patel'],
          engagementCode: 'ENG-4821',
        },
        receipt: 'blue-door-bistro',
      },
    ],
    history: [
      { type: 'submit', at: '2026-12-04T16:10:00Z' },
      {
        type: 'ai',
        riskScore: 40,
        verdict: 'REVIEW',
        summary:
          'Expense 4: Human Review\nReason: Meals while traveling allow $40 for dinner; this dinner is $63.39, so $23.39 is over the limit. Expenses 1-3: Approve.\nRouted to the engagement manager for the final decision.',
        flags: [
          {
            item: 3,
            code: 'meal_limit',
            severity: 'high',
            reason: 'Exceeds $40 dinner limit by $23.39',
          },
        ],
      },
    ],
  },
  {
    by: 'sam',
    title: 'Client dinner, Northwind Traders',
    demoPath: true,
    purpose: 'Relationship dinner with the Northwind buying team.',
    createdAt: '2026-12-04T09:00:00Z',
    items: [
      {
        category: 'CLIENT_ENTERTAINMENT',
        merchant: 'Prime Cut Steakhouse',
        date: '2026-12-03',
        amountCents: 143986,
        taxCents: 13386,
        description: 'Client dinner',
        details: { attendees: ['Sam Rivera', 'T. Nguyen'], engagementCode: 'ENG-7730' },
        receipt: 'prime-cut-steakhouse',
      },
    ],
    history: [
      { type: 'submit', at: '2026-12-05T08:45:00Z' },
      {
        type: 'ai',
        riskScore: 90,
        verdict: 'REJECT_RECOMMENDED',
        summary:
          'Expense 1: Reject\nReason: Client entertainment is limited to $100 per person and must name the client. This dinner is $719.93 per person, names no client, and is over $500 without pre-approval. The receipt also shows $700 of wine and champagne, which is not reimbursable.\nRouted to the engagement manager for the final decision.',
        flags: [
          {
            item: 0,
            code: 'entertainment_per_person',
            severity: 'high',
            reason: 'Exceeds $100 per person ($719.93 per person for 2 attendees)',
          },
          {
            item: 0,
            code: 'missing_client_name',
            severity: 'medium',
            reason: 'Missing client name',
          },
          {
            item: 0,
            code: 'preapproval_required',
            severity: 'high',
            reason: 'Single expense over $500 needs pre-approval',
          },
        ],
      },
    ],
  },
  {
    by: 'dana',
    title: 'Team lunch, new-hire onboarding',
    purpose: 'Lunch with a new account executive during onboarding.',
    createdAt: '2026-12-01T18:00:00Z',
    items: [
      {
        category: 'MEALS',
        merchant: 'Corner Deli',
        date: '2026-12-01',
        amountCents: 1709,
        taxCents: 159,
        details: { mealType: 'LUNCH', city: 'Chicago', engagementCode: 'INT-0042' },
        receipt: 'corner-deli',
      },
    ],
    history: [
      { type: 'submit', at: '2026-12-02T09:00:00Z' },
      {
        type: 'ai',
        riskScore: 5,
        verdict: 'APPROVE',
        summary: 'Expense 1: Approve\nReason: Lunch is within the $25 limit and has a receipt.',
        flags: [],
      },
    ],
  },
  {
    by: 'sam',
    title: 'Airport taxi, Chicago trip',
    purpose: 'Taxi from the airport to the Acme office.',
    createdAt: '2026-11-24T20:00:00Z',
    items: [
      {
        category: 'GROUND_TRANSPORT',
        merchant: 'Metro Cab Co.',
        date: '2026-11-24',
        amountCents: 3420,
        details: { mode: 'TAXI_RIDESHARE', engagementCode: 'ENG-4821' },
        receipt: 'metro-cab',
      },
    ],
    history: [
      { type: 'submit', at: '2026-11-25T08:00:00Z' },
      {
        type: 'ai',
        riskScore: 5,
        verdict: 'APPROVE',
        summary: 'Expense 1: Approve\nReason: Taxi fare with a receipt and an engagement code.',
        flags: [],
      },
      { type: 'reimburse', by: 'riley', afterHours: 30 },
    ],
  },
  {
    by: 'jordan',
    title: 'Sales kickoff, Denver',
    purpose: 'Regional sales kickoff and pipeline planning.',
    createdAt: '2026-11-25T12:00:00Z',
    items: [
      {
        category: 'AIRFARE',
        merchant: 'SkyWay Airlines',
        date: '2026-11-25',
        amountCents: 48600,
        details: {
          travelClass: 'ECONOMY',
          flightHours: 2.5,
          bookedViaPortal: true,
          engagementCode: 'INT-0042',
        },
        receipt: 'skyway-airlines-den',
      },
      {
        category: 'MEALS',
        merchant: 'Union Station Grill',
        date: '2026-11-26',
        amountCents: 3515,
        taxCents: 265,
        details: { mealType: 'DINNER', city: 'Denver', engagementCode: 'INT-0042' },
        receipt: 'union-station-grill',
      },
      {
        category: 'LODGING',
        merchant: 'Mile High Suites',
        date: '2026-11-27',
        amountCents: 82500,
        details: { city: 'Denver', nights: 3, preApproved: true, engagementCode: 'INT-0042' },
        receipt: 'mile-high-suites',
      },
    ],
    history: [
      { type: 'submit', at: '2026-11-28T10:00:00Z' },
      {
        type: 'ai',
        riskScore: 40,
        verdict: 'REVIEW',
        summary:
          'Expense 3: Human Review\nReason: Lodging is limited to $250 per night outside high-cost cities; $825.00 for 3 nights is $275.00 per night. Expenses 1-2: Approve.\nRouted to the engagement manager for the final decision.',
        flags: [
          {
            item: 2,
            code: 'lodging_nightly_limit',
            severity: 'high',
            reason: 'Exceeds $250 per night lodging limit by $25 (Denver is not a high-cost city)',
          },
        ],
      },
      {
        type: 'decide',
        by: 'avery',
        afterHours: 20,
        decision: 'APPROVED',
        comment: 'Kickoff hotel was the pre-negotiated group rate including tax.',
      },
    ],
  },
  {
    by: 'dana',
    title: 'FinOps Summit registration',
    purpose: 'Early-bird registration for the FinOps Summit in February.',
    createdAt: '2026-12-02T15:30:00Z',
    items: [
      {
        category: 'OTHER',
        merchant: 'FinOps Summit',
        date: '2026-12-02',
        amountCents: 29900,
        description: 'Early-bird conference pass',
      },
    ],
    history: [],
  },
  {
    by: 'sam',
    title: 'Parking at client site',
    purpose: 'Garage parking during the Northwind workshop.',
    createdAt: '2026-11-28T17:00:00Z',
    items: [
      {
        category: 'GROUND_TRANSPORT',
        merchant: 'Loop Parking Garage',
        date: '2026-11-28',
        amountCents: 4800,
        details: { mode: 'PARKING', engagementCode: 'ENG-7730' },
      },
    ],
    history: [
      { type: 'submit', at: '2026-11-29T09:00:00Z' },
      {
        type: 'ai',
        riskScore: 20,
        verdict: 'REVIEW',
        summary:
          'Expense 1: Human Review\nReason: A receipt is required for any item over $25. Please attach the parking receipt.',
        flags: [receiptFlag(0)],
      },
      {
        type: 'decide',
        by: 'jordan',
        afterHours: 6,
        decision: 'RETURNED',
        comment: 'Please attach the parking receipt; it is required over $25.',
      },
    ],
  },
  {
    by: 'riley',
    title: 'Audit committee meeting, Minneapolis',
    purpose: 'Quarterly audit committee meeting at headquarters.',
    createdAt: '2026-11-20T10:00:00Z',
    items: [
      {
        category: 'LODGING',
        merchant: 'North Loop Hotel',
        date: '2026-11-19',
        amountCents: 21900,
        details: { city: 'Minneapolis', nights: 1, engagementCode: 'INT-0007' },
      },
    ],
    history: [
      { type: 'submit', at: '2026-11-20T11:00:00Z' },
      {
        type: 'ai',
        riskScore: 20,
        verdict: 'REVIEW',
        summary: 'Expense 1: Human Review\nReason: A receipt is required for any item over $25.',
        flags: [receiptFlag(0)],
      },
      {
        type: 'decide',
        by: 'avery',
        afterHours: 4,
        decision: 'APPROVED',
        comment: 'Hotel folio was emailed to Finance directly.',
      },
    ],
  },
  {
    by: 'dana',
    title: 'Mileage, client visits in November',
    purpose: 'Driving to Acme and Contoso sites.',
    createdAt: '2026-11-21T16:00:00Z',
    items: [
      {
        category: 'GROUND_TRANSPORT',
        merchant: 'Personal vehicle',
        date: '2026-11-21',
        amountCents: 8400,
        description: '120 miles, log attached to the engagement file',
        details: { mode: 'PERSONAL_CAR', miles: 120, engagementCode: 'ENG-4821' },
      },
    ],
    history: [
      { type: 'submit', at: '2026-11-22T08:30:00Z' },
      {
        type: 'ai',
        riskScore: 20,
        verdict: 'REVIEW',
        summary:
          'Expense 1: Human Review\nReason: Mileage is within $0.70 per mile (120 miles allows $84.00), but no receipt or log is attached.',
        flags: [receiptFlag(0)],
      },
      {
        type: 'decide',
        by: 'jordan',
        afterHours: 3,
        decision: 'APPROVED',
        comment: 'Mileage log checked against the calendar.',
      },
      { type: 'reimburse', by: 'riley', afterHours: 26 },
    ],
  },
  {
    by: 'sam',
    title: 'Late-night taxi',
    purpose: 'Ride home.',
    createdAt: '2026-11-29T23:30:00Z',
    items: [
      {
        category: 'GROUND_TRANSPORT',
        merchant: 'Metro Cab Co.',
        date: '2026-11-29',
        amountCents: 6200,
        details: { mode: 'TAXI_RIDESHARE' },
      },
    ],
    history: [
      { type: 'submit', at: '2026-11-30T10:00:00Z' },
      {
        type: 'ai',
        riskScore: 35,
        verdict: 'REVIEW',
        summary:
          'Expense 1: Human Review\nReason: Every expense needs an engagement code, and a receipt is required over $25.',
        flags: [
          { item: 0, code: 'missing_field', severity: 'medium', reason: 'Missing engagement code' },
          receiptFlag(0),
        ],
      },
      {
        type: 'decide',
        by: 'jordan',
        afterHours: 5,
        decision: 'REJECTED',
        comment: 'A Saturday night ride home is personal travel, not a business expense.',
      },
    ],
  },
  {
    by: 'jordan',
    title: 'Prospect coffee, Contoso',
    purpose: 'Intro meeting with the Contoso procurement lead.',
    createdAt: '2026-12-02T16:00:00Z',
    items: [
      {
        category: 'CLIENT_ENTERTAINMENT',
        merchant: 'Lakeview Coffee',
        date: '2026-12-02',
        amountCents: 2240,
        details: {
          clientName: 'Contoso',
          attendees: ['Jordan Patel', 'A. Kim'],
          engagementCode: 'ENG-5120',
        },
      },
    ],
    history: [
      { type: 'submit', at: '2026-12-02T17:00:00Z' },
      {
        type: 'ai',
        riskScore: 5,
        verdict: 'APPROVE',
        summary:
          'Expense 1: Approve\nReason: $11.20 per person with the client named; under the $25 receipt threshold.',
        flags: [],
      },
    ],
  },
  {
    by: 'dana',
    title: 'Training day, Minneapolis',
    purpose: 'Product training at headquarters.',
    createdAt: '2026-12-02T20:00:00Z',
    items: [
      {
        category: 'MEALS',
        merchant: 'Brick & Barrel',
        date: '2026-12-02',
        amountCents: 2400,
        details: { mealType: 'LUNCH', city: 'Minneapolis', engagementCode: 'INT-0042' },
      },
      {
        category: 'GROUND_TRANSPORT',
        merchant: 'Metro Transit',
        date: '2026-12-02',
        amountCents: 500,
        details: { mode: 'TRAIN', engagementCode: 'INT-0042' },
      },
    ],
    history: [{ type: 'submit', at: '2026-12-03T08:00:00Z' }, { type: 'ai_unavailable' }],
  },
  {
    by: 'sam',
    title: 'Client workshop supplies',
    purpose: 'Printed materials for the Northwind workshop.',
    createdAt: '2026-11-23T13:00:00Z',
    items: [
      {
        category: 'OTHER',
        merchant: 'Paper & Co.',
        date: '2026-11-23',
        amountCents: 6420,
        description: 'Workshop handouts and easel pads',
        details: { engagementCode: 'ENG-7730' },
      },
    ],
    history: [
      { type: 'submit', at: '2026-11-23T15:00:00Z' },
      {
        type: 'ai',
        riskScore: 35,
        verdict: 'REVIEW',
        summary:
          'Expense 1: Human Review\nReason: Supplies do not match a travel policy category, and a receipt is required over $25.',
        flags: [
          {
            item: 0,
            code: 'uncategorized',
            severity: 'medium',
            reason: 'Expense does not match a policy category',
          },
          receiptFlag(0),
        ],
      },
      {
        type: 'decide',
        by: 'jordan',
        afterHours: 2,
        decision: 'APPROVED',
        comment: 'Billable to the Northwind engagement.',
      },
      { type: 'reimburse', by: 'riley', afterHours: 48 },
    ],
  },
  {
    by: 'jordan',
    title: 'Q1 planning offsite',
    purpose: 'Venue deposit for the Q1 planning offsite.',
    createdAt: '2026-12-03T11:00:00Z',
    items: [],
    history: [],
  },
  {
    by: 'jordan',
    title: 'Boston client visit',
    purpose: 'Executive sponsor meeting with Fabrikam.',
    createdAt: '2026-11-17T09:00:00Z',
    items: [
      {
        category: 'AIRFARE',
        merchant: 'SkyWay Airlines',
        date: '2026-11-17',
        amountCents: 42000,
        details: {
          travelClass: 'ECONOMY',
          flightHours: 2,
          bookedViaPortal: true,
          engagementCode: 'ENG-3310',
        },
      },
      {
        category: 'LODGING',
        merchant: 'Harborview Inn',
        date: '2026-11-18',
        amountCents: 69000,
        details: { city: 'Boston', nights: 2, preApproved: true, engagementCode: 'ENG-3310' },
      },
    ],
    history: [
      { type: 'submit', at: '2026-11-19T09:00:00Z' },
      {
        type: 'ai',
        riskScore: 35,
        verdict: 'REVIEW',
        summary:
          'Expenses 1-2: Human Review\nReason: Both are within policy (Boston is a high-cost city, $345 per night), but receipts are missing.',
        flags: [receiptFlag(0), receiptFlag(1)],
      },
      {
        type: 'decide',
        by: 'avery',
        afterHours: 5,
        decision: 'APPROVED',
        comment: 'Receipts are in the travel portal.',
      },
      {
        type: 'decide',
        by: 'riley',
        afterHours: 20,
        decision: 'APPROVED',
        comment: 'Matched to the travel portal booking.',
      },
      { type: 'reimburse', by: 'riley', afterHours: 24 },
    ],
  },
];
