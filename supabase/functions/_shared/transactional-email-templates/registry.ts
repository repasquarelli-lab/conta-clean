/// <reference types="npm:@types/react@18.3.1" />
import * as React from 'npm:react@18.3.1'

export interface TemplateEntry {
  component: React.ComponentType<Record<string, unknown>>
  subject: string | ((data: Record<string, unknown>) => string)
  to?: string
  displayName?: string
  previewData?: Record<string, unknown>
}

import { template as referralReward } from './referral-reward.tsx'
import { template as dataDeletionWarning } from './data-deletion-warning.tsx'
import { template as dataDeleted } from './data-deleted.tsx'
import { template as familyInvite } from './family-invite.tsx'
import { template as monthlyReport } from './monthly-report.tsx'
import { template as trialEnding } from './trial-ending.tsx'
import { template as subscriptionWelcome } from './subscription-welcome.tsx'
import { template as billsOverdue } from './bills-overdue.tsx'

export const TEMPLATES: Record<string, TemplateEntry> = {
  'referral-reward': referralReward,
  'data-deletion-warning': dataDeletionWarning,
  'data-deleted': dataDeleted,
  'family-invite': familyInvite,
  'monthly-report': monthlyReport,
  'trial-ending': trialEnding,
  'subscription-welcome': subscriptionWelcome,
  'bills-overdue': billsOverdue,
}
