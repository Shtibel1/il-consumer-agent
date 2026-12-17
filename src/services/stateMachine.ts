import type { 
  Request, 
  RequestStatus, 
  StatusTransition,
  Reply
} from '../types';
import { addDays, isAfter, parseISO, formatISO } from 'date-fns';
import { getSlaInfo } from './draftGenerator';
import {
  clampEscalationLevel,
  describeBestChannel,
  getCurrentStep,
  getEscalationOutlook,
} from './escalation';

export const statusTransitions: StatusTransition[] = [
  { from: 'draft', to: 'sent', action: 'Send Request', actionHe: 'שליחת בקשה' },
  { from: 'sent', to: 'awaiting_reply', action: 'Mark Awaiting Reply', actionHe: 'ממתין לתגובה' },
  { from: 'awaiting_reply', to: 'replied', action: 'Reply Received', actionHe: 'התקבלה תגובה' },
  { from: 'replied', to: 'resolved', action: 'Mark Resolved', actionHe: 'סמן כנפתר' },
  { from: 'replied', to: 'escalated', action: 'Escalate', actionHe: 'הסלמה' },
  { from: 'awaiting_reply', to: 'escalated', action: 'Escalate (SLA Breach)', actionHe: 'הסלמה (הפרת SLA)' },
  { from: 'escalated', to: 'awaiting_reply', action: 'Escalation Sent', actionHe: 'הסלמה נשלחה' },
  { from: 'resolved', to: 'verified', action: 'Verify Resolution', actionHe: 'אימות הפתרון' },
  { from: 'verified', to: 'closed', action: 'Close Case', actionHe: 'סגירת תיק' },
  { from: 'resolved', to: 'escalated', action: 'Resolution Failed', actionHe: 'הפתרון נכשל' },
  { from: 'verified', to: 'escalated', action: 'Verification Failed', actionHe: 'האימות נכשל' },
];

export function getAvailableTransitions(currentStatus: RequestStatus): StatusTransition[] {
  return statusTransitions.filter(t => t.from === currentStatus);
}

export function canTransition(from: RequestStatus, to: RequestStatus): boolean {
  return statusTransitions.some(t => t.from === from && t.to === to);
}

export function transitionRequest(
  request: Request, 
  newStatus: RequestStatus,
  notes?: string,
  nowDate: Date = new Date()
): Request {
  if (!canTransition(request.status, newStatus)) {
    throw new Error(
      `Invalid transition from ${request.status} to ${newStatus}`
    );
  }
  
  const now = formatISO(nowDate);
  const updatedRequest: Request = {
    ...request,
    status: newStatus,
    updatedAt: now,
    statusHistory: [
      ...request.statusHistory,
      { status: newStatus, timestamp: now, notes },
    ],
  };
  
  if (newStatus === 'sent' && !request.sentAt) {
    updatedRequest.sentAt = now;
    
    const sla = getSlaInfo(request.companyId, request.scenario);
    if (sla) {
      updatedRequest.slaDeadline = formatISO(
        addDays(nowDate, sla.maxResponseDays)
      );
    }
  }
  
  if (newStatus === 'escalated') {
    // Never climb past the top of the company's ladder (usually the regulator).
    updatedRequest.currentEscalationLevel = clampEscalationLevel(
      request.companyId,
      request.currentEscalationLevel + 1
    );
    // The old deadline belonged to the previous step; a new one starts when
    // the escalation is actually sent.
    updatedRequest.slaDeadline = undefined;
  }

  if (request.status === 'escalated' && newStatus === 'awaiting_reply') {
    const step = getCurrentStep(updatedRequest);
    if (step) {
      updatedRequest.slaDeadline = formatISO(addDays(nowDate, step.typicalResponseDays));
    }
  }
  
  return updatedRequest;
}

export function addReplyToRequest(
  request: Request,
  reply: Omit<Reply, 'id' | 'responseTimeDays'>
): Request {
  const sentAt = request.sentAt ? parseISO(request.sentAt) : new Date();
  const receivedAt = parseISO(reply.receivedAt);
  const responseTimeDays = Math.ceil(
    (receivedAt.getTime() - sentAt.getTime()) / (1000 * 60 * 60 * 24)
  );
  
  const fullReply: Reply = {
    ...reply,
    id: crypto.randomUUID(),
    responseTimeDays,
  };
  
  return {
    ...request,
    replies: [...request.replies, fullReply],
    status: 'replied',
    updatedAt: formatISO(new Date()),
    statusHistory: [
      ...request.statusHistory,
      { 
        status: 'replied', 
        timestamp: formatISO(new Date()),
        notes: `Reply received via ${reply.channel}`,
      },
    ],
  };
}

export function isSlaBreach(request: Request, now: Date = new Date()): boolean {
  if (!request.slaDeadline) return false;
  if (request.status === 'resolved' || 
      request.status === 'verified' || 
      request.status === 'closed') {
    return false;
  }
  
  return isAfter(now, parseISO(request.slaDeadline));
}

export interface EscalationSuggestion {
  reason: string;
  reasonHe: string;
  suggestedAction: string;
  suggestedActionHe: string;
}

function nextStepAction(request: Request, now: Date): Pick<EscalationSuggestion, 'suggestedAction' | 'suggestedActionHe'> {
  const outlook = getEscalationOutlook(request, now);
  if (outlook.kind === 'next') {
    const { step, level } = outlook.plan;
    const via = describeBestChannel(outlook.plan);
    return {
      suggestedAction: `Escalate to ${step.name} (level ${level})${via?.en ?? ''}`,
      suggestedActionHe: `הסלמה ל${step.nameHe} (רמה ${level})${via?.he ?? ''}`,
    };
  }
  if (outlook.kind === 'exhausted') {
    return {
      suggestedAction: `All escalation steps are used; follow up on the complaint with ${outlook.regulator.name}: ${outlook.regulator.complaintUrl}`,
      suggestedActionHe: `כל שלבי ההסלמה נוצלו; המשך מעקב מול ${outlook.regulator.nameHe}: ${outlook.regulator.complaintUrl}`,
    };
  }
  return {
    suggestedAction: `Escalate to level ${request.currentEscalationLevel + 1}`,
    suggestedActionHe: `הסלמה לרמה ${request.currentEscalationLevel + 1}`,
  };
}

export function getSuggestedEscalation(request: Request, now: Date = new Date()): EscalationSuggestion | null {
  if (request.status === 'resolved' || 
      request.status === 'verified' || 
      request.status === 'closed' ||
      request.status === 'draft') {
    return null;
  }

  if (request.status === 'escalated') {
    const step = getCurrentStep(request);
    if (!step) return null;
    const outlook = getEscalationOutlook({ ...request, currentEscalationLevel: request.currentEscalationLevel - 1 }, now);
    const via = outlook.kind === 'next' ? describeBestChannel(outlook.plan) : null;
    return {
      reason: 'Escalation decided but not sent yet',
      reasonHe: 'הוחלט על הסלמה אך היא טרם נשלחה',
      suggestedAction: `Send the escalation to ${step.name}${via?.en ?? ''}`,
      suggestedActionHe: `שליחת ההסלמה ל${step.nameHe}${via?.he ?? ''}`,
    };
  }
  
  if (isSlaBreach(request, now)) {
    return {
      reason: 'SLA deadline has passed without resolution',
      reasonHe: 'עבר מועד ה-SLA ללא פתרון',
      ...nextStepAction(request, now),
    };
  }
  
  const lastReply = request.replies[request.replies.length - 1];
  if (lastReply?.outcome === 'rejected') {
    return {
      reason: 'Request was rejected by the company',
      reasonHe: 'הבקשה נדחתה על ידי החברה',
      ...nextStepAction(request, now),
    };
  }
  
  return null;
}

export function calculateCostEstimate(request: Request): number {
  let cost = 0.5;
  
  cost += request.replies.length * 0.1;
  
  cost += request.currentEscalationLevel * 0.25;
  
  if (request.status === 'resolved' || request.status === 'verified') {
    cost += 0.1;
  }
  
  return Math.round(cost * 100) / 100;
}

export function getStatusDisplayInfo(status: RequestStatus): {
  label: string;
  labelHe: string;
  color: string;
  icon: string;
} {
  const statusInfo: Record<RequestStatus, { 
    label: string; 
    labelHe: string; 
    color: string;
    icon: string;
  }> = {
    draft: { 
      label: 'Draft', 
      labelHe: 'טיוטה', 
      color: 'gray',
      icon: '📝',
    },
    sent: { 
      label: 'Sent', 
      labelHe: 'נשלח', 
      color: 'blue',
      icon: '📤',
    },
    awaiting_reply: { 
      label: 'Awaiting Reply', 
      labelHe: 'ממתין לתגובה', 
      color: 'yellow',
      icon: '⏳',
    },
    replied: { 
      label: 'Replied', 
      labelHe: 'התקבלה תגובה', 
      color: 'purple',
      icon: '💬',
    },
    escalated: { 
      label: 'Escalated', 
      labelHe: 'הועבר להסלמה', 
      color: 'orange',
      icon: '⬆️',
    },
    resolved: { 
      label: 'Resolved', 
      labelHe: 'נפתר', 
      color: 'green',
      icon: '✅',
    },
    verified: { 
      label: 'Verified', 
      labelHe: 'אומת', 
      color: 'emerald',
      icon: '✓✓',
    },
    closed: { 
      label: 'Closed', 
      labelHe: 'סגור', 
      color: 'slate',
      icon: '🔒',
    },
  };
  
  return statusInfo[status];
}
